import { createHash } from "node:crypto";
import { allPrivateReplyScopeSchema, resolveLivePrivateAuthorization, type LivePrivateInboundScope, type NormalizedInboundEvent } from "../../channel-contracts/src/whatsapp-contracts.js";
import { parseConsultationRequest, parseEvidenceSnapshot, type ConsultationRequest, type EvidenceSnapshot } from "../../product-knowledge/src/contracts.js";
import { fingerprintReplyFacts } from "../../product-knowledge/src/reply-facts.js";
import {isPartialPublicReply, partialPublicReplyTextMatches} from "../../product-knowledge/src/partial-public-reply.js";
import type { AutoReplyContext, AutoReplyDecision, AutoReplyReason } from "./auto-reply-policy.js";

export interface GroundedAutoReplyContext extends Omit<AutoReplyContext, "route" | "sourceMetadata" | "promptVersion"> {
  readonly groundedEnabled: boolean;
  readonly route: ConsultationRequest;
  readonly evidence: EvidenceSnapshot;
  readonly promptVersion: string;
  readonly privateInbound?: { readonly scope: LivePrivateInboundScope; readonly event: NormalizedInboundEvent };
}
const human = (reason: AutoReplyReason): AutoReplyDecision => ({ kind: "human_review", reason });
const unready = (reason: AutoReplyReason): AutoReplyDecision => ({ kind: "unready", reason });
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fingerprint = /^[a-f0-9]{64}$/;

export function decideGroundedAutoReply(context: GroundedAutoReplyContext): AutoReplyDecision {
  if (context.groundedEnabled !== true || context.config === null) return unready("feature_disabled");
  if (context.armState === "disarmed") return unready("arm_disarmed");
  if (context.armState !== "armed") return unready("arm_unready");
  if(context.config.recipientScope){
    const inbound=context.privateInbound;
    if(!allPrivateReplyScopeSchema.safeParse(context.config.recipientScope).success||context.config.allowedJids.size!==0||
      !inbound||inbound.scope.accountId!==context.config.recipientScope.accountId||
      resolveLivePrivateAuthorization(inbound.event,inbound.scope,context.now)!==context.authorizationJid)return unready("authorization_not_allowed");
  }else if (!context.config.allowedJids.has(context.authorizationJid) || !context.connectorAllowedJids.has(context.authorizationJid)) return unready("authorization_not_allowed");
  if (context.processingFailure !== undefined) return human("processing_failed");
  try {
    const evidence = parseEvidenceSnapshot(context.evidence), route = parseConsultationRequest(context.route);
    if (context.promptVersion !== "pk-consult-route-v2" || evidence.schemaVersion !== 2 ||
      route.action !== "product_consultation" || JSON.stringify(route) !== JSON.stringify(evidence.request)) return human("route_not_eligible");
    if (context.preview.replyLanguage !== evidence.locale || context.preview.replyLanguage !== route.replyLanguage) return human("invalid_language");
    const clarification = evidence.replyKind === "clarification" && context.preview.status === "clarification_required" &&
      evidence.missing.length === 1 && evidence.missing[0] === "product_selection";
    const partial = isPartialPublicReply(evidence) && partialPublicReplyTextMatches(evidence, context.preview.customerText);
    if ((!clarification && ((!partial && evidence.missing.length !== 0) || context.preview.status !== "reply_ready")) ||
      context.preview.requiresHumanApproval !== true || context.preview.delivery !== "local_only") return human("preview_not_eligible");
    if (typeof context.preview.customerText !== "string" || context.preview.customerText.length === 0 || context.preview.customerText.length > 4096) return human("invalid_customer_text");
    if (!Number.isInteger(context.draftConversationVersion) || context.draftConversationVersion < 1 ||
      context.draftConversationVersion !== context.currentConversationVersion || context.draftConversationVersion !== evidence.conversationVersion) return human("stale_conversation");
    if (!fingerprint.test(context.draftFactFingerprint) || !fingerprint.test(context.currentFactFingerprint) ||
      context.draftFactFingerprint !== context.currentFactFingerprint || context.draftFactFingerprint !== fingerprintReplyFacts(evidence)) return human("stale_fingerprint");
    if (context.hasExistingDelivery) return human("delivery_exists");
    if ((context.preview.queriedAt ?? null) !== evidence.queriedAt) return human("query_time_missing");
    const at = context.now.getTime(), freshness = context.config.freshnessMs;
    const fresh = (value: string) => { const age = at - Date.parse(value); return Number.isFinite(age) && age >= 0 && age <= freshness; };
    if (!Number.isFinite(at) || !Number.isFinite(freshness) || freshness <= 0) return human("query_time_stale");
    if (evidence.products.some(p => !fresh(p.source.queriedAt))) return human("query_time_stale");
    if (evidence.products.some(p => hash(p.facts) !== p.factHash)) return human("route_not_eligible");
    if (clarification) return { kind: "automatic" };
    if (evidence.products.length === 0 || evidence.selection.length === 0) return human("preview_not_eligible");
    const facts = evidence.products.flatMap(p => p.facts), stocks = evidence.products.filter(p => p.intents.includes("inventory"));
    const refs = new Set([...facts.map((_, i) => `f${i + 1}`), ...stocks.map((_, i) => `s${i + 1}`)]);
    if (evidence.selection.some(ref => !refs.has(ref)) || facts.some((fact, i) => fact.required && !evidence.selection.includes(`f${i + 1}`))) return human("route_not_eligible");
    let offset = 0;
    for (const product of evidence.products) {
      const selected = product.facts.filter((_, i) => evidence.selection.includes(`f${offset + i + 1}`));
      if (!partial && product.intents.some(intent => intent !== "inventory" &&
        !selected.some(fact => fact.kind === (intent === "recommendation" ? "needs" : intent)))) return human("preview_not_eligible");
      offset += product.facts.length;
    }
    if (stocks.length > 0 && (evidence.queriedAt === null || context.preview.queriedAt === undefined ||
      Date.parse(context.preview.queriedAt) !== Date.parse(evidence.queriedAt) || !fresh(evidence.queriedAt) ||
      stocks.some((_, i) => !evidence.selection.includes(`s${i + 1}`)))) return human("query_time_stale");
    return { kind: "automatic" };
  } catch { return human("route_not_eligible"); }
}
