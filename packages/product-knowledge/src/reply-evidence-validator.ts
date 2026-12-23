import { createHash, randomUUID } from "node:crypto";
import { renderCustomerInventoryReply } from "../../inventory-agent/src/customer-inventory-renderer.js";
import {renderInventoryItems} from "../../inventory-agent/src/authoritative-inventory-display.js";
import type {createAuthoritativeInventoryConsultation} from "../../inventory-agent/src/authoritative-inventory-consultation.js";
import { rebuildInventoryDraftResponse, type InventoryDraftHandler } from "../../inventory-agent/src/inventory-orchestrator.js";
import {
  parseEvidenceSnapshot, parseInventoryEvidenceSnapshot, type ConsultationExecution, type EvidenceSnapshot, type EvidenceSnapshotV3, type EvidenceValidation,
  type MissingKind, type PublicReplyPacket, type ResolvedPublicProduct, type PublicProductSource, type PublicFact,
} from "./contracts.js";
import type { ProductKnowledgeStore } from "./product-knowledge-store.js";
import { buildPublicReplyPacket, buildTrustedReplyPlan, renderPublicReply } from "./public-reply-organizer.js";
import { fingerprintPublicFacts, fingerprintReplyFacts } from "./reply-facts.js";
import { resolveLiveProduct } from "./product-profile-resolver.js";
import { PUBLIC_NEEDS } from "./product-consultation.js";
import {requestsProductNameCandidates} from "../../inventory-agent/src/product-knowledge-intent.js";
import {specificationFromNeeds,matchesSalesSpecification} from "./sales-inquiry.js";
import {renderSalesCandidates,selectSalesCandidates,renderSalesFollowup} from "./sales-reply.js";
import {factAnswersIntent} from "./partial-public-reply.js";
import {parseMixedSourceEvidence,fingerprintMixedSourceEvidence,renderMixedSourceReply,matchesStoredMixedSourceReply,mixedSourceStatus,type MixedSourceEvidence} from "./mixed-source-evidence.js";

export { fingerprintReplyFacts } from "./reply-facts.js";
export type ReplyEvidenceValidator = ReturnType<typeof createReplyEvidenceValidator>;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");

export function createReplyEvidenceValidator(options: ({ readonly store: ProductKnowledgeStore; readonly source?: never } |
  { readonly source: PublicProductSource; readonly store?: never }) & {
  readonly inventoryHandler: InventoryDraftHandler;
  readonly now: () => Date;
  readonly authoritativeInventory?: Pick<ReturnType<typeof createAuthoritativeInventoryConsultation>, "validate" | "refresh">;
}): {
  validate(snapshot: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence, text?: string): Promise<EvidenceValidation>;
  validateLookupText(snapshot: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence, text: string): Promise<EvidenceValidation>;
  refresh(snapshot: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence, context?:{readonly customerMessage:string}): Promise<
    ConsultationExecution | (Omit<ConsultationExecution, "evidence"> & { readonly evidence: MixedSourceEvidence }) |
    Awaited<ReturnType<ReturnType<typeof createAuthoritativeInventoryConsultation>["refresh"]>>>;
} {
  async function read(snapshot: EvidenceSnapshot) {
    const selected: Array<{ product: ResolvedPublicProduct; intents: EvidenceSnapshot["products"][number]["intents"] }> = [];
    const candidates: ResolvedPublicProduct[] = [];
    const stocks: PublicReplyPacket["stocks"][number][] = [];
    const stockFacts: unknown[] = [];
    const missing = new Set<MissingKind>();
    let changed = options.source !== undefined && snapshot.schemaVersion === 1;
    let queriedAt: string | null = null;
    for (const saved of [...snapshot.products, ...snapshot.candidates]) {
      const live = options.source ? await options.source.read({productId: saved.productId, locale: snapshot.locale,
        intents: "intents" in saved ? saved.intents : ["faq"]}) : null;
      const current = options.source ? live && resolveLiveProduct(live) : await options.store.getPublished(saved.productId, snapshot.locale);
      if (current === null) { changed = true; missing.add("product_selection"); continue; }
      if (current.profile.id !== saved.productId || current.profile.state === "disabled") throw new Error("source_unavailable");
      changed ||= current.profile.profileVersion !== saved.profileVersion;
      if ("source" in saved) {
        if (!live || new Date(live.source.queriedAt).getTime() > options.now().getTime()) throw new Error("source_unavailable");
        changed ||= live.source.sourceId !== saved.source.sourceId || live.source.versionHash !== saved.source.versionHash ||
          live.source.policyHash !== saved.source.policyHash;
        const facts = saved.facts.map(fact => live.facts.find(current => current.factId === fact.factId));
        changed ||= !facts.every((fact): fact is PublicFact => fact !== undefined) ||
          fingerprintPublicFacts(facts) !== saved.factHash || fingerprintPublicFacts(saved.facts) !== saved.factHash;
        if(snapshot.missing.includes("public_fact")) {
          const relevant=live.facts.filter(fact=>factAnswersIntent(fact,saved.intents)||fact.kind==="precautions"&&fact.required);
          changed ||= relevant.length!==saved.facts.length || relevant.some(fact=>!saved.facts.some(value=>value.factId===fact.factId));
        }
      } else if ("articleId" in saved && !options.source) {
        changed ||= (current.article?.articleId ?? null) !== saved.articleId || (current.article?.version ?? null) !== saved.articleVersion;
        if ("factIds" in saved) {
          const facts = saved.factIds.map(id => current.article?.facts.find(fact => fact.factId === id));
          changed ||= facts.some(fact => fact === undefined) || hash(facts) !== saved.factHash;
        }
      }
      if ("intents" in saved) {
        for (const kind of live?.missing ?? []) missing.add(kind);
        if(live && saved.intents.some(intent=>intent!=="inventory"&&!live.facts.some(fact=>factAnswersIntent(fact,[intent])))) missing.add("public_fact");
        selected.push({ product: current, intents: saved.intents });
      } else {
        changed ||= current.profile.publicName !== saved.publicName;
        candidates.push(current);
      }
    }
    for (const [index, item] of selected.entries()) {
      if (!item.intents.includes("inventory")) continue;
      const link = item.product.profile.autocount;
      if (link === null || link.source !== "autocount" || link.uom === null) {
        missing.add("inventory_mapping"); continue;
      }
      const answer = rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
        { kind: "get_product_inventory", productCode: link.sourceId }, `${randomUUID()}:${index}:validate`,
      ));
      if (answer.tool !== "get_product_inventory" || answer.result.product.productCode !== link.sourceId ||
          answer.result.unit !== link.uom || answer.result.product.unit !== link.uom ||
          answer.result.hasNegativeInventory || answer.result.status === "inventory_negative" ||
          new Date(answer.queriedAt).getTime() > options.now().getTime()) throw new Error("source_unavailable");
      stockFacts.push({ productId: item.product.profile.id, productCode: link.sourceId, total: answer.result.totalBookQuantity,
        uom: answer.result.unit, warehouses: answer.result.warehouses });
      const time = `${new Date(new Date(answer.queriedAt).getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19)}+08:00`;
      stocks.push({ ref: `s${stocks.length + 1}`, productRef: `p${index + 1}`, customerText: renderCustomerInventoryReply({
        replyLanguage: snapshot.locale, queriedAt: time, items: [{ kind: "resolved",
          productName: item.product.profile.publicName, total: answer.result.totalBookQuantity, uom: answer.result.unit }],
      }).customerText });
      if (queriedAt === null || new Date(time) > new Date(queriedAt)) queriedAt = time;
    }
    changed ||= (stockFacts.length === 0 ? null : hash(stockFacts)) !== snapshot.stockFingerprint;
    // Unresolved request parts are retained; refreshing resolved identities must not silently drop them.
    if (snapshot.missing.includes("product_selection") && (snapshot.candidates.length > 0 ||
        (snapshot.request.action === "product_consultation" && snapshot.request.products.length > snapshot.products.length))) {
      missing.add("product_selection");
    }
    if(snapshot.missing.includes("public_fact")) changed ||= JSON.stringify([...missing].sort())!==JSON.stringify([...snapshot.missing].sort());
    return { selected, candidates, stocks, stockFacts, missing, changed, queriedAt };
  }
  const validator: ReplyEvidenceValidator = Object.freeze({
    async validateLookupText(value: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence, text: string): Promise<EvidenceValidation> {
      const validatedAt=options.now().toISOString();
      const mismatch=():EvidenceValidation=>({status:"stale",validatedAt,reason:"lookup_text_mismatch"});
      try {
        if(value.schemaVersion===3){
          const snapshot=parseInventoryEvidenceSnapshot(value);
          if(text!==renderInventoryItems(snapshot.locale,snapshot.results).customerText &&
            text!==renderInventoryItems(snapshot.locale,snapshot.results,true).customerText)return mismatch();
          return validator.validate(snapshot);
        }
        if(value.schemaVersion===8){
          const snapshot=parseMixedSourceEvidence(value);
          if(!matchesStoredMixedSourceReply(snapshot,text))return mismatch();
          return validator.validate(snapshot);
        }
        const snapshot=parseEvidenceSnapshot(value);
        if(snapshot.schemaVersion!==2 || !options.source)return {status:"unavailable",validatedAt,reason:"lookup_text_unsupported"};
        // Rebuild from one current read; neither the saved facts nor a recomputed text hash establishes the reply's content.
        const refreshed=await validator.refresh(snapshot);
        if(refreshed.factFingerprint!==fingerprintReplyFacts(snapshot))return {status:"stale",validatedAt:options.now().toISOString(),reason:"facts_changed"};
        return text===refreshed.response.customerText
          ? {status:"valid",validatedAt:options.now().toISOString(),factFingerprint:refreshed.factFingerprint}
          : mismatch();
      } catch {
        return {status:"unavailable",validatedAt:options.now().toISOString(),reason:"source_unavailable"};
      }
    },
    async validate(value, text) {
      if(text!==undefined)return validator.validateLookupText(value,text);
      if(value.schemaVersion===8){
        const validatedAt=options.now().toISOString();
        if(!options.source||!options.authoritativeInventory)return {status:"unavailable",validatedAt,reason:"source_unavailable"};
        try{
          const snapshot=parseMixedSourceEvidence(value),current=await read(snapshot.knowledge);
          const names=current.selected.map(item=>({productId:item.product.profile.id,publicName:item.product.profile.publicName}));
          if(current.changed||JSON.stringify(names)!==JSON.stringify(snapshot.knowledgeNames))return {status:"stale",validatedAt,reason:"facts_changed"};
          const inventory=await options.authoritativeInventory.validate(snapshot.inventory);
          return inventory.status==="valid"
            ? {status:"valid",validatedAt:options.now().toISOString(),factFingerprint:fingerprintMixedSourceEvidence(snapshot)}
            : inventory;
        }catch{return {status:"unavailable",validatedAt,reason:"source_unavailable"};}
      }
      if (value.schemaVersion === 3) {
        const validatedAt = options.now().toISOString();
        if (!options.authoritativeInventory) return {status: "unavailable", validatedAt, reason: "source_unavailable"};
        try { return await options.authoritativeInventory.validate(parseInventoryEvidenceSnapshot(value)); }
        catch { return {status: "unavailable", validatedAt, reason: "source_unavailable"}; }
      }
      const snapshot = parseEvidenceSnapshot(value);
      if (snapshot.schemaVersion === 2 && !options.source) return {status: "unavailable", validatedAt: options.now().toISOString(), reason: "source_unavailable"};
      try {
        const current = await read(snapshot);
        return current.changed
          ? { status: "stale", validatedAt: options.now().toISOString(), reason: "facts_changed" }
          : { status: "valid", validatedAt: options.now().toISOString(), factFingerprint: fingerprintReplyFacts(snapshot) };
      } catch {
        return { status: "unavailable", validatedAt: options.now().toISOString(), reason: "source_unavailable" };
      }
    },
    async refresh(value, context) {
      if (value.schemaVersion === 8) {
        if (!options.source || !options.authoritativeInventory) throw new Error("source_unavailable");
        const snapshot = parseMixedSourceEvidence(value);
        const current = await read(snapshot.knowledge);
        const names = current.selected.map(({product}) => ({productId: product.profile.id, publicName: product.profile.publicName}));
        if (current.changed || JSON.stringify(names) !== JSON.stringify(snapshot.knowledgeNames)) throw new Error("mixed_facts_changed");
        const knowledge = {...snapshot.knowledge, products: snapshot.knowledge.products.map((product, index) => {
          const live = current.selected[index]?.product.live;
          if (!live) throw new Error("source_unavailable");
          return {...product, source: live.source};
        })};
        const inventory = (await options.authoritativeInventory.refresh(snapshot.inventory)).evidence;
        const evidence = parseMixedSourceEvidence({...snapshot, knowledge, inventory, queriedAt: inventory.queriedAt});
        const factFingerprint = fingerprintMixedSourceEvidence(evidence);
        if (factFingerprint !== fingerprintMixedSourceEvidence(snapshot)) throw new Error("mixed_facts_changed");
        return {evidence, factFingerprint, modelAttempts: [], response: {
          status: mixedSourceStatus(evidence), customerText: renderMixedSourceReply(evidence), replyLanguage: evidence.locale,
          requiresHumanApproval: true, delivery: "local_only", ...(evidence.queriedAt === null ? {} : {queriedAt: evidence.queriedAt}),
        }};
      }
      if (value.schemaVersion === 3) {
        if (!options.authoritativeInventory) throw new Error("source_unavailable");
        return options.authoritativeInventory.refresh(parseInventoryEvidenceSnapshot(value));
      }
      const snapshot = parseEvidenceSnapshot(value);
      const message=context?.customerMessage??"Refresh the reviewed product reply.";
      const specification=snapshot.request.action==="product_consultation"?specificationFromNeeds(snapshot.request.needs):undefined;
      const broad=options.source!==undefined&&snapshot.request.action==="product_consultation"&&
        snapshot.request.products.length===0&&snapshot.request.needs.length>0&&!requestsProductNameCandidates(message);
      if (snapshot.schemaVersion === 2 && !options.source) throw new Error("source_unavailable");
      const current = await read(snapshot).catch(() => { throw new Error("source_unavailable"); });
      if(specification&&current.candidates.some(product=>!matchesSalesSpecification(product.profile.publicName,specification))){
        throw new Error("source_unavailable");
      }
      const selected = current.selected.map((item) => {
        if (!item.intents.includes("recommendation") || (!item.product.live && item.product.article === null) ||
            snapshot.request.action !== "product_consultation" || snapshot.request.products.length > 0) return item;
        const publicFacts = item.product.live?.facts ?? item.product.article!.facts;
        const tags = item.product.live?.needTags ?? item.product.article!.needTags;
        const needs = snapshot.request.needs.map(need => PUBLIC_NEEDS[need.normalize("NFKC").trim().toLowerCase()] ?? need);
        const ids = new Set(tags.filter(tag => needs.includes(tag.tag)).flatMap(tag => tag.factIds));
        const facts = publicFacts.filter(fact => ids.has(fact.factId) || (fact.kind === "precautions" && fact.required));
        return { ...item, product: item.product.live ? {...item.product, live: {...item.product.live, facts}} :
          {profile: item.product.profile, article: {...item.product.article!, facts}} };
      });
      const codes = [...selected.map((item) => item.product), ...current.candidates].flatMap((item) =>
        [item.profile.autocount?.sourceId, item.profile.sourceset?.sourceId].filter((code): code is string => code !== undefined));
      const packet = buildPublicReplyPacket({
        locale: snapshot.locale, message, context: [],
        products: selected.map((item) => item.product), stocks: current.stocks, intents: [],
        productIntents: selected.map((item) => item.intents), knownInternalCodes: codes, missing: [...current.missing],
      });
      const plan = buildTrustedReplyPlan(packet, options.source !== undefined);
      const candidateMode=current.candidates.length>0&&packet.missing.includes("product_selection");
      const displayPlan=candidateMode||broad&&selected.length>0?{...plan,blocks:plan.blocks.filter(block=>block.kind!=="question")}:plan;
      let customerText = renderPublicReply(displayPlan, packet, { onDemand: options.source !== undefined });
      const visibleCandidates=selectSalesCandidates(current.candidates,broad);
      if (current.candidates.length > 0 && packet.missing.includes("product_selection")) {
        const names = visibleCandidates.map((product) => buildPublicReplyPacket({
          locale: snapshot.locale, message: "Choose a product.", context: [], products: [product], stocks: [],
          intents: [], knownInternalCodes: codes, missing: [],
        }).products[0]!.publicName);
        const candidateText=renderSalesCandidates({locale:snapshot.locale,names,message,broad,
          ...(specification?{specification}:{}),includeAcknowledgement:selected.length===0});
        customerText=[selected.length===0?"":customerText,candidateText].filter(Boolean).join("\n");
      }
      if(broad&&!candidateMode&&selected.length>0){
        customerText+=`\n\n${renderSalesFollowup({locale:snapshot.locale,message,count:selected.length,broad,...(specification?{specification}:{})})}`;
      }
      if (snapshot.request.action !== "product_consultation") {
        customerText = renderCustomerInventoryReply({ replyLanguage: snapshot.locale, routeOutcome: snapshot.request.action }).customerText;
      }
      if ([...customerText].length > 4096) throw new Error("source_unavailable");
      const evidence = parseEvidenceSnapshot({
        ...snapshot, schemaVersion: options.source ? 2 : 1, replyKind: selected.length === 0 ? "clarification" : snapshot.replyKind,
        products: selected.map((item, index) => {
          const used = new Set<string>();
          const facts = packet.facts.filter((fact) => fact.productRef === `p${index + 1}`).map((fact) => {
            const source = (item.product.live?.facts ?? item.product.article!.facts).find((source) => !used.has(source.factId) &&
              source.text === fact.text && source.kind === fact.kind && source.required === fact.required)!;
            used.add(source.factId); return source;
          });
          if (item.product.live) return {productId: item.product.profile.id, profileVersion: item.product.profile.profileVersion,
            source: item.product.live.source, intents: item.intents, facts, factHash: fingerprintPublicFacts(facts)};
          return { productId: item.product.profile.id, profileVersion: item.product.profile.profileVersion,
            articleId: item.product.article?.articleId ?? null, articleVersion: item.product.article?.version ?? null,
            intents: item.intents, factIds: facts.map((fact) => fact.factId), factHash: hash(facts) };
        }),
        candidates: visibleCandidates.map((item) => ({ productId: item.profile.id, profileVersion: item.profile.profileVersion,
          ...(options.source ? {} : {articleId: item.article?.articleId ?? null, articleVersion: item.article?.version ?? null}), publicName: item.profile.publicName })),
        selection: plan.evidence, stockFingerprint: current.stockFacts.length === 0 ? null : hash(current.stockFacts),
        missing: packet.missing, queriedAt: current.queriedAt,
      });
      return { evidence, factFingerprint: fingerprintReplyFacts(evidence), modelAttempts: [],
        response: { status: plan.evidence.length > 0 ? "reply_ready" : "clarification_required", customerText,
          replyLanguage: snapshot.locale, requiresHumanApproval: true, delivery: "local_only",
          ...(evidence.queriedAt === null ? {} : { queriedAt: evidence.queriedAt }) } };
    },
  });
  return validator;
}
