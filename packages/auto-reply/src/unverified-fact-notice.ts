import { createHash } from "node:crypto";
import { z } from "zod";
import { allPrivateReplyScopeSchema, resolveLivePrivateAuthorization } from "../../channel-contracts/src/whatsapp-contracts.js";
import { parseEvidenceSnapshot, parseConsultationRequest, type EvidenceValidation, type PublicProductSource,
  type ReplyLanguage, type PublicFact } from "../../product-knowledge/src/contracts.js";
import { fingerprintPublicFacts, fingerprintReplyFacts } from "../../product-knowledge/src/reply-facts.js";
import { isIngredientBenefitIntent } from "../../product-knowledge/src/partial-public-reply.js";
import type { GroundedAutoReplyContext } from "./grounded-auto-reply-policy.js";
import { unverifiedFactNoticeText } from "./unverified-fact-notice-text.js";
export { unverifiedFactNoticeText } from "./unverified-fact-notice-text.js";

const TEMPLATE_VERSION = "missing-fact-notice-v1";
const SHA256 = /^[a-f0-9]{64}$/;
const localeSchema = z.enum(["zh", "en", "ms"]);
const noticeEvidenceSchema = z.object({
  schemaVersion: z.literal(4), replyKind: z.literal("clarification"), locale: localeSchema,
  conversationVersion: z.number().int().positive(), requestId: z.uuid(), originalDraftId: z.uuid(),
  productId: z.uuid(), profileVersion: z.number().int().positive(),
  source: z.object({kind: z.literal("sourceset"), sourceId: z.string().trim().min(1).max(200),
    versionHash: z.string().regex(SHA256), policyHash: z.string().regex(SHA256),
    queriedAt: z.iso.datetime({ offset: true })}).strict(),
  intents: z.array(z.enum(["ingredients", "benefits", "needs", "usage", "precautions", "faq", "recommendation"]))
    .min(1).max(7).refine(values => new Set(values).size === values.length),
  missing: z.enum(["public_fact", "approved_translation"]),
  templateVersion: z.literal(TEMPLATE_VERSION), textHash: z.string().regex(SHA256), queriedAt: z.null(),
}).strict();

export type UnverifiedFactNoticeEvidence = z.infer<typeof noticeEvidenceSchema>;
export function noticeFactsAreConsistent(product:{readonly facts:readonly PublicFact[];readonly factHash:string},selection:readonly string[]):boolean {
  return product.factHash===fingerprintPublicFacts(product.facts)&&
    (product.facts.length===0?selection.length===0:selection.length>0)&&
    selection.every(ref=>product.facts.some((_,index)=>ref===`f${index+1}`))&&
    product.facts.every((fact,index)=>!fact.required||selection.includes(`f${index+1}`));
}
export function parseUnverifiedFactNoticeEvidence(value: unknown): UnverifiedFactNoticeEvidence {
  const parsed = noticeEvidenceSchema.parse(value);
  if (createHash("sha256").update(unverifiedFactNoticeText(parsed.locale)).digest("hex") !== parsed.textHash) {
    throw new Error("invalid_notice_template_hash");
  }
  return parsed;
}

export function createUnverifiedFactNoticeValidator(options: {
  readonly source: Pick<PublicProductSource, "read">;
  readonly now: () => Date;
}): (evidence: UnverifiedFactNoticeEvidence) => Promise<EvidenceValidation> {
  return async value => {
    let evidence: UnverifiedFactNoticeEvidence;
    try { evidence = parseUnverifiedFactNoticeEvidence(value); }
    catch { return {status: "stale", validatedAt: options.now().toISOString(), reason: "facts_changed"}; }
    try {
      const product = await options.source.read({productId: evidence.productId, locale: evidence.locale,
        intents: evidence.intents});
      const validatedAt = options.now().toISOString();
      if (!product) return {status: "stale", validatedAt, reason: "facts_changed"};
      const age = Date.parse(validatedAt) - Date.parse(product.source.queriedAt);
      if (product.profile.id !== evidence.productId || product.profile.state !== "active" ||
        product.profile.profileVersion !== evidence.profileVersion ||
        product.profile.sourceset?.sourceId !== evidence.source.sourceId ||
        product.source.sourceId !== evidence.source.sourceId ||
        product.source.versionHash !== evidence.source.versionHash ||
        product.source.policyHash !== evidence.source.policyHash ||
        !Number.isFinite(age) || age < 0 || age > 120_000 ||
        product.missing.length !== 1 || product.missing[0] !== evidence.missing) {
        return {status: "stale", validatedAt, reason: "facts_changed"};
      }
      return {status: "valid", validatedAt, factFingerprint: evidence.textHash};
    } catch { return {status: "unavailable", validatedAt: options.now().toISOString(), reason: "source_unavailable"}; }
  };
}

export function selectUnverifiedFactNotice(context: GroundedAutoReplyContext): {
  readonly requestId: string;
  readonly locale: ReplyLanguage;
  readonly text: string;
  readonly textHash: string;
  readonly templateVersion: typeof TEMPLATE_VERSION;
} | null {
  try {
    const config = context.config, inbound = context.privateInbound;
    if (!context.groundedEnabled || !config?.recipientScope || !inbound || context.armState !== "armed" ||
      context.processingFailure !== undefined || context.hasExistingDelivery ||
      !allPrivateReplyScopeSchema.safeParse(config.recipientScope).success || config.allowedJids.size !== 0 ||
      inbound.scope.accountId !== config.recipientScope.accountId ||
      resolveLivePrivateAuthorization(inbound.event, inbound.scope, context.now) !== context.authorizationJid ||
      context.promptVersion !== "pk-consult-route-v2") return null;
    const route = parseConsultationRequest(context.route), evidence = parseEvidenceSnapshot(context.evidence);
    if (evidence.schemaVersion !== 2 || route.action !== "product_consultation" ||
      evidence.replyKind !== "knowledge" || JSON.stringify(route) !== JSON.stringify(evidence.request) ||
      route.products.length !== 1 || route.needs.length !== 0 ||
      route.products[0]!.intents.includes("inventory") || route.products[0]!.intents.every(isIngredientBenefitIntent) ||
      evidence.products.length !== 1 || evidence.candidates.length !== 0 ||
      evidence.missing.length !== 1 || !["public_fact", "approved_translation"].includes(evidence.missing[0]!) ||
      evidence.queriedAt !== null || evidence.stockFingerprint !== null ||
      evidence.products[0]!.intents.includes("inventory") ||
      !noticeFactsAreConsistent(evidence.products[0]!,evidence.selection) ||
      JSON.stringify(evidence.products[0]!.intents) !== JSON.stringify(route.products[0]!.intents) ||
      context.preview.status !== (evidence.products[0]!.facts.length===0?"clarification_required":"reply_ready") || context.preview.requiresHumanApproval !== true ||
      context.preview.delivery !== "local_only" || context.preview.replyLanguage !== evidence.locale ||
      !context.preview.customerText || context.preview.customerText.length > 4096 ||
      context.preview.queriedAt !== undefined ||
      context.draftConversationVersion !== context.currentConversationVersion ||
      context.draftConversationVersion !== evidence.conversationVersion ||
      !SHA256.test(context.draftFactFingerprint) ||
      context.draftFactFingerprint !== context.currentFactFingerprint ||
      context.draftFactFingerprint !== fingerprintReplyFacts(evidence)) return null;
    const age = context.now.getTime() - Date.parse(evidence.products[0]!.source.queriedAt);
    if (!Number.isFinite(age) || age < 0 || age > config.freshnessMs || config.freshnessMs <= 0) return null;
    const text = unverifiedFactNoticeText(evidence.locale);
    return { requestId: inbound.event.requestId, locale: evidence.locale, text,
      textHash: createHash("sha256").update(text).digest("hex"), templateVersion: TEMPLATE_VERSION };
  } catch { return null; }
}
