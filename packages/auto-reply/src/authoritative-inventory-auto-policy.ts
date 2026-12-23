import {allPrivateReplyScopeSchema, resolveLivePrivateAuthorization} from "../../channel-contracts/src/whatsapp-contracts.js";
import {parseConsultationRequest, parseInventoryEvidenceSnapshot, type EvidenceSnapshotV3} from "../../product-knowledge/src/contracts.js";
import {fingerprintInventoryEvidence} from "../../product-knowledge/src/reply-facts.js";
import type {AutoReplyDecision, AutoReplyReason} from "./auto-reply-policy.js";
import type {GroundedAutoReplyContext} from "./grounded-auto-reply-policy.js";

export interface AuthoritativeInventoryAutoReplyContext extends Omit<GroundedAutoReplyContext, "evidence"> {
  readonly evidence: EvidenceSnapshotV3;
}

const human = (reason: AutoReplyReason): AutoReplyDecision => ({kind: "human_review", reason});
const unready = (reason: AutoReplyReason): AutoReplyDecision => ({kind: "unready", reason});

export function decideAuthoritativeInventoryAutoReply(context: AuthoritativeInventoryAutoReplyContext): AutoReplyDecision {
  if (context.groundedEnabled !== true || context.config === null) return unready("feature_disabled");
  if (context.armState === "disarmed") return unready("arm_disarmed");
  if (context.armState !== "armed") return unready("arm_unready");
  if (context.config.recipientScope) {
    const inbound = context.privateInbound;
    if (!allPrivateReplyScopeSchema.safeParse(context.config.recipientScope).success || context.config.allowedJids.size !== 0 ||
        !inbound || inbound.scope.accountId !== context.config.recipientScope.accountId ||
        resolveLivePrivateAuthorization(inbound.event, inbound.scope, context.now) !== context.authorizationJid) {
      return unready("authorization_not_allowed");
    }
  } else if (!context.config.allowedJids.has(context.authorizationJid) ||
      !context.connectorAllowedJids.has(context.authorizationJid)) return unready("authorization_not_allowed");
  if (context.processingFailure !== undefined) return human("processing_failed");
  try {
    const evidence = parseInventoryEvidenceSnapshot(context.evidence);
    const route = parseConsultationRequest(context.route);
    if (context.promptVersion !== "pk-consult-route-v2" || route.action !== "product_consultation" ||
        JSON.stringify(route) !== JSON.stringify(evidence.request)) return human("route_not_eligible");
    if (context.preview.replyLanguage !== evidence.locale || context.preview.replyLanguage !== route.replyLanguage) {
      return human("invalid_language");
    }
    const status = evidence.missing.includes("source_unavailable") ? "human_required" :
      evidence.missing.includes("product_selection") ? "clarification_required" : "reply_ready";
    if (status === "human_required" || context.preview.status !== status ||
        context.preview.requiresHumanApproval !== true || context.preview.delivery !== "local_only") {
      return human("preview_not_eligible");
    }
    if (typeof context.preview.customerText !== "string" || context.preview.customerText.length < 1 ||
        context.preview.customerText.length > 4096) return human("invalid_customer_text");
    if (!Number.isInteger(context.draftConversationVersion) || context.draftConversationVersion < 1 ||
        context.draftConversationVersion !== context.currentConversationVersion ||
        context.draftConversationVersion !== evidence.conversationVersion) return human("stale_conversation");
    const fingerprint = fingerprintInventoryEvidence(evidence);
    if (context.draftFactFingerprint !== fingerprint || context.currentFactFingerprint !== fingerprint) {
      return human("stale_fingerprint");
    }
    if (context.hasExistingDelivery) return human("delivery_exists");
    if ((context.preview.queriedAt ?? null) !== evidence.queriedAt) return human("query_time_missing");
    const now = context.now.getTime(), freshness = Math.min(context.config.freshnessMs, 120_000);
    if (!Number.isFinite(now) || !Number.isFinite(freshness) || freshness <= 0) return human("query_time_stale");
    const fresh = (time: string) => {const age = now - Date.parse(time); return Number.isFinite(age) && age >= 0 && age <= freshness;};
    if (evidence.results.some(result => !fresh(result.observedAt) ||
        result.kind === "resolved" && !fresh(result.queriedAt))) return human("query_time_stale");
    return {kind: "automatic"};
  } catch { return human("route_not_eligible"); }
}
