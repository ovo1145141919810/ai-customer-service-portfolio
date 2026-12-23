import { createHash } from "node:crypto";

import { renderCustomerInventoryReply } from "../../inventory-agent/src/customer-inventory-renderer.js";
import { rebuildInventoryDraftResponse, type InventoryDraftHandler } from "../../inventory-agent/src/inventory-orchestrator.js";
import { resolveProductConversationContext } from "../../inventory-agent/src/product-conversation-context.js";
import { detectProductKnowledgeIntent, requestsProductNameCandidates } from "../../inventory-agent/src/product-knowledge-intent.js";
import {
  parseConsultationRequest, parseEvidenceSnapshot,
  type ConsultationExecution, type ConsultationRequest, type KnowledgeIntent, type MissingKind,
  type PublicReplyPacket, type ResolvedPublicProduct, type SentProductAnchor, type ModelAttemptObserver, type PublicProductSource,
} from "./contracts.js";
import type { ProductKnowledgeStore } from "./product-knowledge-store.js";
import { fingerprintPublicFacts, fingerprintReplyFacts } from "./reply-facts.js";
import { resolveLiveProduct, type createProductProfileResolver } from "./product-profile-resolver.js";
import { buildPublicReplyPacket, buildTrustedReplyPlan, renderPublicReply, sanitizePublicRequestText, type createPublicReplyOrganizer } from "./public-reply-organizer.js";
import {specificationFromNeeds} from "./sales-inquiry.js";
import {selectSalesCandidates,renderSalesCandidates,renderSalesFollowup} from "./sales-reply.js";
import type {CatalogueAnchor} from './workbook-catalogue-contracts.js';

export interface ProductConsultationContext {
  readonly conversationId: string;
  readonly conversationVersion: number;
  readonly anchors: readonly SentProductAnchor[];
  readonly publicMessages: readonly string[];
  readonly deterministicFacts?: true;
  readonly catalogueAnchor?: CatalogueAnchor;
}

export type ProductConsultation = ReturnType<typeof createProductConsultation>;

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

function malaysiaIso(value: string): string {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) throw new Error("invalid_query_time");
  return `${new Date(time + 8 * 60 * 60 * 1_000).toISOString().slice(0, 19)}+08:00`;
}

const NAME_MATCH_KEYWORDS: Readonly<Record<string, string>> = {
  moisturizing: "moistur", acne: "acne", brightening: "bright", sunscreen: "spf",
};

export const PUBLIC_NEEDS: Readonly<Record<string, string>> = {
  acne: "acne", 痘痘: "acne", 长痘: "acne", jerawat: "acne",
  moisturizing: "moisturizing", 保湿: "moisturizing", 保湿护肤品: "moisturizing", pelembapan: "moisturizing",
  brightening: "brightening", 提亮: "brightening", pencerahan: "brightening",
  sunscreen: "sunscreen", sunblock: "sunscreen", "sun protection": "sunscreen", 防晒: "sunscreen", 防晒霜: "sunscreen",
  "pelindung matahari": "sunscreen", "perlindungan matahari": "sunscreen",
  skin_conditioning: "skin_conditioning", "skin conditioning": "skin_conditioning", 皮肤调理: "skin_conditioning", "pengkondisian kulit": "skin_conditioning",
};

export function createProductConsultation(options: ({readonly store: ProductKnowledgeStore; readonly source?: never} |
  {readonly source: PublicProductSource; readonly store?: never}) & {
  readonly resolver: ReturnType<typeof createProductProfileResolver>;
  readonly organizer: ReturnType<typeof createPublicReplyOrganizer>;
  readonly inventoryHandler: InventoryDraftHandler;
  readonly now: () => Date;
}): {
  execute(route: ConsultationRequest, requestId: string, message: string, context: ProductConsultationContext, observer?: ModelAttemptObserver): Promise<ConsultationExecution>;
} {
  return Object.freeze({
    async execute(routeInput, requestId, message, context, observer) {
      const route = parseConsultationRequest(routeInput);
      const locale = route.replyLanguage;
      const specification=route.action==="product_consultation"?specificationFromNeeds(route.needs):undefined;
      const categoryNeeds=route.action==="product_consultation"?route.needs.filter(need=>need!==`specification:${specification}`):[];
      const selected: Array<{ product: ResolvedPublicProduct; intents: readonly KnowledgeIntent[]; missing: MissingKind[] }> = [];
      const candidates: ResolvedPublicProduct[] = [];
      const missing = new Set<MissingKind>();
      let nameOnlyCandidates = false;
      let needQuestion = route.action === "unsupported" && detectProductKnowledgeIntent(message) === "recommendation";

      if (route.action === "product_consultation" && route.products.length === 0) {
        try {
          const needs = options.source ? [...new Set(categoryNeeds.map(need => PUBLIC_NEEDS[need.normalize("NFKC").trim().toLowerCase()]).filter((need): need is string => need !== undefined))] : categoryNeeds;
          if (options.source && categoryNeeds.some(need => PUBLIC_NEEDS[need.normalize("NFKC").trim().toLowerCase()] === undefined)) missing.add("public_fact");
          let purposeLookupFailed = false;
          let recommended: readonly ResolvedPublicProduct[] = [];
          const nameKeyword = needs.length === 1 ? NAME_MATCH_KEYWORDS[needs[0]!] : undefined;
          const namesFirst = options.source && nameKeyword !== undefined && categoryNeeds.length === 1 &&
            (specification!==undefined||requestsProductNameCandidates(message));
          if (options.source && needs.length && !namesFirst) {
            try { recommended = (await options.source.recommend({needs, locale, limit: 3})).map(resolveLiveProduct); }
            catch { purposeLookupFailed = true; }
          } else if (!options.source) {
            recommended = await options.store.recommendPublished({ needTags: route.needs, locale, limit: 3 });
          }
          for (const product of selectSalesCandidates(recommended,options.source!==undefined&&!requestsProductNameCandidates(message))) {
            const tags = product.live?.needTags ?? product.article!.needTags;
            const publicFacts = product.live?.facts ?? product.article!.facts;
            const factIds = new Set(tags
              .filter((need) => needs.includes(need.tag)).flatMap((need) => need.factIds));
            const facts = publicFacts.filter((fact) => factIds.has(fact.factId) || (fact.kind === "precautions" && fact.required));
            if (factIds.size === 0) continue;
            const filtered = product.live ? {...product, live: {...product.live, facts}} :
              {profile: product.profile, article: {...product.article!, facts}};
            selected.push({ product: filtered,
              intents: [...new Set<KnowledgeIntent>(["recommendation", ...facts.map((fact) => fact.kind)])], missing: [] });
            candidates.push(product);
          }
          if (selected.length === 0 && options.source && nameKeyword !== undefined && categoryNeeds.length === 1) {
            const matches = await options.source.search({keyword: nameKeyword, locale, limit: 9,...(specification?{specification}:{})});
            candidates.push(...matches.products.map(resolveLiveProduct));
            nameOnlyCandidates = candidates.length > 0;
            if (nameOnlyCandidates) missing.add("product_selection");
          }
          if (purposeLookupFailed && !nameOnlyCandidates) missing.add("source_unavailable");
        } catch { missing.add("source_unavailable"); }
        needQuestion = selected.length === 0 && (!options.source || route.needs.length === 0);
        if (selected.length === 0 && !nameOnlyCandidates) missing.add("public_fact");
      } else if (route.action === "product_consultation") {
        for (const requested of route.products) {
          try {
            let resolution = await options.resolver.resolve({
              conversationId: context.conversationId, keyword: requested.keyword, reference: requested.reference,
              locale, now: options.now().toISOString(), anchors: context.anchors,
              ...(options.source && requested.intents.every(intent=>intent!=="inventory") ? {allowUnqualifiedSize:true} : {}),
            });
            // Legacy sent text supplies only a name, never facts or a cross-source binding.
            if (!options.source && requested.keyword === null && resolution.status === "clarify" && context.anchors.length === 0) {
              const legacy = resolveProductConversationContext(
                typeof requested.reference === "number" ? `product ${requested.reference}` : "this product",
                { recentCustomerVisibleReplies: context.publicMessages.slice(0, 6) },
              );
              if (legacy?.status === "resolved") {
                resolution = await options.resolver.resolve({
                  conversationId: context.conversationId, keyword: legacy.productName, reference: null,
                  locale, now: options.now().toISOString(), anchors: [],
                });
              }
            }
            if (resolution.status === "clarify") { missing.add(resolution.missing); continue; }
            if (resolution.status === "candidates") {
              candidates.push(...resolution.products);
              missing.add("product_selection");
              continue;
            }
            let product = resolution.product;
            const productMissing: MissingKind[] = [];
            try {
              if (options.source) {
                const prior = selected.find(value => value.product.profile.id === product.profile.id);
                if (prior) prior.intents = [...new Set([...prior.intents, ...requested.intents])];
                else selected.push({product, intents: requested.intents, missing: []});
                continue;
              }
              const current = await options.store.getPublished(product.profile.id, locale);
              if (current === null) { missing.add("product_selection"); continue; }
              product = current;
            } catch {
              // Only the just-resolved binding may support an independent stock query.
              // Cached public facts cannot be used after a failed current read.
              productMissing.push("source_unavailable");
              missing.add("source_unavailable");
              product = { profile: product.profile, article: null };
            }
            const prior = selected.find((value) => value.product.profile.id === product.profile.id);
            if (prior) prior.intents = [...new Set([...prior.intents, ...requested.intents])];
            else selected.push({ product, intents: requested.intents, missing: productMissing });
          } catch { missing.add("source_unavailable"); }
        }
      }

      // Resolve identity first, then read each selected product once with all requested intents.
      if (options.source && route.action === "product_consultation" && route.products.length > 0) {
        for (let index = selected.length - 1; index >= 0; index -= 1) {
          const item = selected[index]!;
          try {
            const current = await options.source.read({productId: item.product.profile.id, locale, intents: item.intents});
            if (current === null) {selected.splice(index, 1); missing.add("product_selection"); continue;}
            item.product = resolveLiveProduct(current);
          } catch {
            missing.add("source_unavailable"); item.missing.push("source_unavailable");
            // Retain identity for an independent stock check, never the failed read's public facts.
            if (item.product.live) item.product = {...item.product, live: {...item.product.live, facts: [], needTags: [], missing: ["source_unavailable"]}};
          }
        }
      }

      const stocks: PublicReplyPacket["stocks"][number][] = [];
      const stockFacts: unknown[] = [];
      let queriedAt: string | null = null;
      for (const [index, item] of selected.entries()) {
        if (!item.intents.includes("inventory")) continue;
        const link = item.product.profile.autocount;
        if (link === null || link.source !== "autocount" || link.uom === null) {
          missing.add("inventory_mapping");
          item.missing.push("inventory_mapping");
          continue;
        }
        try {
          const answer = rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
            { kind: "get_product_inventory", productCode: link.sourceId }, `${requestId}:${index}:inventory`,
          ));
          if (answer.tool !== "get_product_inventory" || answer.result.product.productCode !== link.sourceId ||
              answer.result.unit !== link.uom || answer.result.product.unit !== link.uom ||
              answer.result.status === "inventory_negative" || answer.result.hasNegativeInventory) {
            throw new Error("invalid_stock_result");
          }
          const time = malaysiaIso(answer.queriedAt);
          if (new Date(time).getTime() > options.now().getTime()) throw new Error("future_query_time");
          const rendered = renderCustomerInventoryReply({ replyLanguage: locale, queriedAt: time, items: [{
            kind: "resolved", productName: item.product.profile.publicName, total: answer.result.totalBookQuantity, uom: answer.result.unit,
          }] });
          stocks.push({ ref: `s${stocks.length + 1}`, productRef: `p${index + 1}`, customerText: rendered.customerText });
          stockFacts.push({ productId: item.product.profile.id, productCode: link.sourceId, total: answer.result.totalBookQuantity,
            uom: answer.result.unit, warehouses: answer.result.warehouses });
          if (queriedAt === null || new Date(time) > new Date(queriedAt)) queriedAt = time;
        } catch { missing.add("source_unavailable"); item.missing.push("source_unavailable"); }
      }

      const packet = buildPublicReplyPacket({
        locale, message, context: options.source || route.action === "product_consultation" && route.products.some((product) => product.keyword === null)
          ? context.publicMessages : [],
        products: selected.map((item) => item.product), stocks,
        intents: [], productIntents: selected.map((item) => item.intents),
        productMissing: selected.map((item) => item.missing),
        knownInternalCodes: selected.flatMap((item) => [item.product.profile.autocount?.sourceId, item.product.profile.sourceset?.sourceId]
          .filter((code): code is string => code !== undefined)), missing: [...missing],
      });
      const organized = context.deterministicFacts === true && options.source
        ? {plan:buildTrustedReplyPlan(packet,true),attempt:null}
        : await options.organizer.organize(packet, observer);
      const plan = needQuestion ? { ...buildTrustedReplyPlan(packet, options.source !== undefined), blocks: [
        ...packet.missing.map((type) => ({ kind: "missing" as const, type })),
        { kind: "question" as const, type: "customer_need" as const },
      ] } : options.source && route.action === "product_consultation" && route.needs.length > 0
        ? {...organized.plan, blocks: organized.plan.blocks.filter(block => block.kind !== "question" || block.type !== "customer_need")}
        : organized.plan;
      const candidateMode=candidates.length>0&&missing.has("product_selection");
      const broad=options.source!==undefined&&route.action==="product_consultation"&&route.products.length===0&&categoryNeeds.length>0;
      const displayPlan=candidateMode||broad&&selected.length>0?{...plan,blocks:plan.blocks.filter(block=>block.kind!=="question")}:plan;
      let customerText = renderPublicReply(displayPlan, packet, { onDemand: options.source !== undefined });
      const visibleCandidates = selectSalesCandidates([...new Map(candidates.map((product) => [product.profile.id, product])).values()],broad&&!requestsProductNameCandidates(message));
      if (candidates.length > 0 && missing.has("product_selection")) {
        const safeNames = visibleCandidates.map((product) => buildPublicReplyPacket({
          locale, message, context: [], products: [product], stocks: [], intents: [],
          knownInternalCodes: [product.profile.autocount?.sourceId, product.profile.sourceset?.sourceId]
            .filter((code): code is string => code !== undefined), missing: [],
        }).products[0]!.publicName);
        const candidateText = renderSalesCandidates({locale,names:safeNames,message,broad:broad&&!requestsProductNameCandidates(message),
          ...(specification?{specification}:{}),includeAcknowledgement:selected.length===0});
        customerText = selected.length === 0 ? candidateText : `${customerText}\n${candidateText}`;
        if ([...customerText].length > 4_096) throw new Error("public_reply_too_large");
      }
      if(broad&&!candidateMode&&selected.length>0){
        customerText+=`\n\n${renderSalesFollowup({locale,message,count:selected.length,broad:!requestsProductNameCandidates(message),...(specification?{specification}:{})})}`;
        if([...customerText].length>4096)throw new Error("public_reply_too_large");
      }
      if (route.action !== "product_consultation" && !needQuestion) {
        customerText = renderCustomerInventoryReply({ replyLanguage: locale, routeOutcome: route.action }).customerText;
      }
      const usedFacts = packet.facts.filter((fact) => plan.evidence.includes(fact.ref));
      const usedStocks = packet.stocks.filter((stock) => plan.evidence.includes(stock.ref));
      if (usedStocks.length === 0) queriedAt = null;
      const allIntents = route.action === "product_consultation"
        ? [...route.products.flatMap((item) => item.intents), ...(route.needs.length > 0 ? ["recommendation" as const] : [])] : [];
      const replyKind = selected.length === 0 ? "clarification" : allIntents.includes("inventory")
        ? allIntents.some((intent) => intent !== "inventory") ? "mixed" : "inventory" : "knowledge";
      const identities = [...selected.map((item) => item.product), ...visibleCandidates];
      const internalCodes = identities.flatMap((item) => [item.profile.autocount?.sourceId, item.profile.sourceset?.sourceId])
        .filter((value): value is string => value !== undefined);
      const safeRequest = route.action !== "product_consultation" ? route : parseConsultationRequest({
        ...route, products: route.products.map((item) => {
          const identity = item.keyword === null ? undefined : identities.find((product) =>
            [product.profile.autocount?.sourceId, product.profile.sourceset?.sourceId].some((code) =>
              code !== undefined && code.toLowerCase() === item.keyword!.toLowerCase()));
          return { ...item, keyword: item.keyword === null ? null : identity?.profile.publicName ??
            (sanitizePublicRequestText(item.keyword, internalCodes).slice(0, 300).trim() || "the referenced product") };
        }), needs: [...new Set(route.needs.map((need) => sanitizePublicRequestText(need, internalCodes).slice(0, 300).trim()).filter(Boolean))],
      });
      const evidence = parseEvidenceSnapshot({
        schemaVersion: options.source ? 2 : 1, replyKind, locale, conversationVersion: context.conversationVersion, request: safeRequest,
        products: selected.map((item, index) => {
          const factIds = new Set<string>();
          const facts = usedFacts.filter((fact) => fact.productRef === `p${index + 1}`).map((fact) => {
            const source = (item.product.live?.facts ?? item.product.article!.facts).find((source) => source.text === fact.text &&
              source.kind === fact.kind && source.required === fact.required && !factIds.has(source.factId))!;
            factIds.add(source.factId);
            return source;
          });
          if (item.product.live) return {productId: item.product.profile.id, profileVersion: item.product.profile.profileVersion,
            source: item.product.live.source, intents: item.intents, facts, factHash: fingerprintPublicFacts(facts)};
          return { productId: item.product.profile.id, profileVersion: item.product.profile.profileVersion,
            articleId: item.product.article?.articleId ?? null, articleVersion: item.product.article?.version ?? null,
            intents: item.intents, factIds: [...new Set(facts.map((fact) => fact.factId))], factHash: hash(facts) };
        }), selection: plan.evidence,
        candidates: visibleCandidates.map((product) => ({ productId: product.profile.id, profileVersion: product.profile.profileVersion,
          ...(options.source ? {} : {articleId: product.article?.articleId ?? null, articleVersion: product.article?.version ?? null}), publicName: product.profile.publicName })),
        stockFingerprint: usedStocks.length > 0 ? hash(stockFacts) : null, missing: packet.missing, queriedAt,
      });
      const status = route.action === "unsupported" && !needQuestion ? "human_required" : usedFacts.length + usedStocks.length > 0 ? "reply_ready"
        : packet.missing.includes("source_unavailable") && !needQuestion ? "human_required" : "clarification_required";
      return {
        response: Object.freeze({ status, customerText, replyLanguage: locale, requiresHumanApproval: true, delivery: "local_only",
          ...(queriedAt === null ? {} : { queriedAt }) }),
        factFingerprint: fingerprintReplyFacts(evidence), evidence,
        modelAttempts: organized.attempt === null ? [] : [organized.attempt],
        publicProducts:selected.map(item=>({productId:item.product.profile.id,publicName:item.product.profile.publicName})),
      };
    },
  });
}
