import {createHash, randomUUID} from "node:crypto";
import {normalizePublicProductName, type createProductProfileResolver} from "../../product-knowledge/src/product-profile-resolver.js";
import {parseConsultationRequest, parseInventoryEvidenceSnapshot, type ConsultationRoute, type EvidenceSnapshotV3,
  type EvidenceValidation, type SentProductAnchor} from "../../product-knowledge/src/contracts.js";
import {fingerprintInventoryEvidence} from "../../product-knowledge/src/reply-facts.js";
import {renderInventoryItems} from "./authoritative-inventory-display.js";
import type {CustomerInventoryPreviewResponse} from "./customer-inventory-preview.js";
import type {AuthoritativeInventoryLookupResult, createAuthoritativeInventoryLookup} from "./authoritative-inventory-lookup.js";
import type {ProductCandidate} from "./inventory-tools.js";
import {latestDeclaredStockProduct,stockFollowupUsesDeclaredProduct} from "./customer-stock-context.js";

type Lookup = Pick<ReturnType<typeof createAuthoritativeInventoryLookup>, "lookup" | "readSelected">;
type ConsultationResult = EvidenceSnapshotV3["results"][number];

export interface AutoCountSentAnchor {
  readonly source: "autocount";
  readonly conversationId: string;
  readonly messageId: string;
  readonly sentAt: string;
  readonly candidates: readonly ProductCandidate[];
  readonly selectedProductCode: string | null;
}

export interface AuthoritativeInventoryContext {
  readonly conversationId: string;
  readonly conversationVersion: number;
  readonly inventoryAnchors: readonly AutoCountSentAnchor[];
  readonly productAnchors?: readonly SentProductAnchor[];
  readonly publicMessages?: readonly string[];
}

export type AuthoritativeInventoryEvidence = EvidenceSnapshotV3;

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const same = (a: string, b: string) => normalizePublicProductName(a) === normalizePublicProductName(b);

function currentAnchor(context: AuthoritativeInventoryContext, now: number): AutoCountSentAnchor | undefined {
  return context.inventoryAnchors.filter(anchor => anchor.source === "autocount" &&
    anchor.conversationId === context.conversationId && Number.isFinite(Date.parse(anchor.sentAt)) &&
    now - Date.parse(anchor.sentAt) >= 0 && now - Date.parse(anchor.sentAt) <= 30 * 60_000)
    .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))[0];
}

function currentProductAnchor(context: AuthoritativeInventoryContext, now: number): SentProductAnchor | undefined {
  return context.productAnchors?.filter(anchor => anchor.conversationId === context.conversationId &&
    Number.isFinite(Date.parse(anchor.sentAt)) && now - Date.parse(anchor.sentAt) >= 0 &&
    now - Date.parse(anchor.sentAt) <= 30 * 60_000)
    .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))[0];
}

function anchoredProduct(product: ConsultationRoute["products"][number], message: string,
  anchor: AutoCountSentAnchor | undefined): ProductCandidate | undefined {
  if (!anchor) return undefined;
  if (typeof product.reference === "number") return anchor.candidates[product.reference - 1];
  if (product.reference === "current") {
    return anchor.candidates.find(candidate => candidate.productCode === anchor.selectedProductCode) ??
      (anchor.candidates.length === 1 ? anchor.candidates[0] : undefined);
  }
  if (product.keyword !== null && !normalizePublicProductName(message).includes(normalizePublicProductName(product.keyword))) {
    const matching = anchor.candidates.filter(candidate => same(candidate.productName, product.keyword!));
    return matching.length === 1 ? matching[0] : undefined;
  }
  return undefined;
}

function buildExecution(route: ConsultationRoute, conversationVersion: number, results: readonly ConsultationResult[], conversational = true) {
  const {status, customerText} = renderInventoryItems(route.replyLanguage, results, conversational);
  const queriedAt = results.filter((result): result is Extract<AuthoritativeInventoryLookupResult, {kind: "resolved"}> =>
    result.kind === "resolved").map(result => result.queriedAt)
    .reduce<string | null>((latest, time) => latest === null || Date.parse(time) > Date.parse(latest) ? time : latest, null);
  const evidence = parseInventoryEvidenceSnapshot({schemaVersion: 3,
    replyKind: status === "reply_ready" ? "inventory" : "clarification", locale: route.replyLanguage,
    conversationVersion, request: route, results,
    missing: status === "human_required" ? ["source_unavailable"] : status === "clarification_required" ? ["product_selection"] : [],
    queriedAt});
  const response: CustomerInventoryPreviewResponse = {status, customerText, replyLanguage: route.replyLanguage,
    requiresHumanApproval: true, delivery: "local_only", ...(queriedAt === null ? {} : {queriedAt})};
  return {response, evidence, factFingerprint: fingerprintInventoryEvidence(evidence), modelAttempts: [] as const};
}

export function renderAuthoritativeInventoryEvidence(value: EvidenceSnapshotV3) {
  const snapshot=parseInventoryEvidenceSnapshot(value);
  return buildExecution(snapshot.request,snapshot.conversationVersion,snapshot.results,false).response;
}

function safeCandidates(result: ConsultationResult): ConsultationResult {
  return result.kind === "candidates" &&
    new Set(result.candidates.map(candidate => normalizePublicProductName(candidate.productName))).size !== result.candidates.length
    ? {source: "autocount", kind: "clarify", keyword: result.keyword, observedAt: result.observedAt} : result;
}

export function createAuthoritativeInventoryConsultation(options: {readonly lookup: Lookup; readonly now: () => Date;
  readonly productResolver?: ReturnType<typeof createProductProfileResolver>}) {
  return Object.freeze({
    async execute(routeInput: ConsultationRoute, requestId: string, message: string,
      context: AuthoritativeInventoryContext) {
      const route = parseConsultationRequest(routeInput);
      if (route.action !== "product_consultation" || route.products.length === 0 || route.needs.length !== 0 ||
          route.products.some(product => product.intents.length !== 1 || product.intents[0] !== "inventory")) {
        throw new Error("invalid_inventory_consultation");
      }
      const now = options.now().getTime();
      const anchor = currentAnchor(context, now);
      const productAnchor = currentProductAnchor(context, now);
      const useProductAnchor = productAnchor !== undefined && (anchor === undefined || Date.parse(productAnchor.sentAt) > Date.parse(anchor.sentAt));
      const contextualName=route.products.length===1 && stockFollowupUsesDeclaredProduct(message)
        ? latestDeclaredStockProduct(context.publicMessages??[]) : undefined;
      const results: ConsultationResult[] = [];
      for (const [index, product] of route.products.entries()) {
        const explicit = product.keyword !== null && normalizePublicProductName(message).includes(normalizePublicProductName(product.keyword));
        const selected = explicit || useProductAnchor ? undefined : anchoredProduct(product, message, anchor);
        let result: ConsultationResult;
        if (contextualName && product.reference === "current" && product.keyword === null)
          result = await options.lookup.lookup({keyword:contextualName, requestId:`${requestId}:${index}`});
        else if (selected) result = await options.lookup.readSelected({product: selected, requestId: `${requestId}:${index}`});
        else if (explicit && product.keyword !== null) result = await options.lookup.lookup({keyword: product.keyword,
          requestId: `${requestId}:${index}`});
        else if (useProductAnchor && options.productResolver) {
          // A sent knowledge answer supplies identity only. Resolve its current public name,
          // then independently find the exact product and fresh stock in AutoCount.
          result = {source: "autocount", kind: "clarify", keyword: product.keyword ?? "", observedAt: options.now().toISOString()};
          try {
            const identity = await options.productResolver.resolve({conversationId: context.conversationId,
              keyword: null, reference: product.reference ?? "current", locale: route.replyLanguage,
              now: options.now().toISOString(), anchors: context.productAnchors ?? []});
            if (identity.status === "selected" && identity.product.profile.state === "active" &&
                (product.keyword === null || [identity.product.profile.publicName, ...identity.product.profile.aliases.map(alias => alias.text)]
                  .some(name => same(name, product.keyword!)))) {
              result = await options.lookup.lookup({keyword: identity.product.profile.publicName, requestId: `${requestId}:${index}`});
            }
          } catch {
            result = {source: "autocount", kind: "unavailable", keyword: product.keyword ?? "",
              observedAt: options.now().toISOString(), reason: "source_unavailable"};
          }
        }
        else result = {source: "autocount", kind: "clarify",
          keyword: product.keyword ?? "", observedAt: options.now().toISOString()};
        results.push(safeCandidates(result));
      }
      return buildExecution(route, context.conversationVersion, results);
    },
    async refresh(snapshotInput: AuthoritativeInventoryEvidence) {
      const snapshot = parseInventoryEvidenceSnapshot(snapshotInput);
      const results: ConsultationResult[] = [];
      for (const [index, saved] of snapshot.results.entries()) {
        const requestId = `${randomUUID()}:${index}:refresh`;
        const current = saved.kind === "resolved"
          ? await options.lookup.readSelected({product: saved.product, requestId})
          : saved.kind === "clarify" || saved.keyword.trim().length === 0
            ? {source: "autocount" as const, kind: "clarify" as const, keyword: saved.keyword,
              observedAt: options.now().toISOString()}
            : await options.lookup.lookup({keyword: saved.keyword, requestId});
        results.push(safeCandidates(current));
      }
      return buildExecution(snapshot.request, snapshot.conversationVersion, results);
    },
    async validate(evidence: AuthoritativeInventoryEvidence): Promise<EvidenceValidation> {
      const validatedAt = options.now().toISOString();
      for (const [index, saved] of evidence.results.entries()) {
        const observedAge = Date.parse(validatedAt) - Date.parse(saved.observedAt);
        if (!Number.isFinite(observedAge) || observedAge < 0 || observedAge > 120_000 ||
            (saved.kind === "resolved" && (Date.parse(validatedAt) - Date.parse(saved.queriedAt) > 120_000 ||
              Date.parse(saved.queriedAt) > Date.parse(validatedAt)))) {
          return {status: "stale", validatedAt, reason: "facts_changed"};
        }
        if (saved.kind === "clarify") continue;
        let current: AuthoritativeInventoryLookupResult;
        const requestId = `${randomUUID()}:${index}`;
        try {
          current = saved.kind === "resolved"
            ? await options.lookup.readSelected({product: saved.product, requestId})
            : await options.lookup.lookup({keyword: saved.keyword, requestId});
        } catch { return {status: "unavailable", validatedAt, reason: "source_unavailable"}; }
        if (current.kind === "unavailable") return {status: "unavailable", validatedAt, reason: "source_unavailable"};
        const comparable = (value: AuthoritativeInventoryLookupResult) => value.kind === "resolved"
          ? {kind: value.kind, product: value.product, total: value.total, stockFingerprint: value.stockFingerprint}
          : value.kind === "candidates" ? {kind: value.kind, candidates: value.candidates, hasMore: value.hasMore}
          : {kind: value.kind};
        if (digest(comparable(saved)) !== digest(comparable(current))) {
          return {status: "stale", validatedAt, reason: "facts_changed"};
        }
      }
      return {status: "valid", validatedAt, factFingerprint: fingerprintInventoryEvidence(evidence)};
    },
  });
}
