import type { N5AutoReplyConfig } from "../../config/src/runtime-config.js";
import type {
  CustomerSafePreview,
  InboundFailureCategory,
  PersistedInventoryRoute,
} from "../../review-store/src/contracts.js";
import type { AutoReplyArmState } from "./arm-state.js";

export type AutoReplyReason =
  | "feature_disabled"
  | "arm_disarmed"
  | "arm_unready"
  | "authorization_not_allowed"
  | "processing_failed"
  | "route_not_eligible"
  | "preview_not_eligible"
  | "invalid_language"
  | "invalid_customer_text"
  | "stale_conversation"
  | "stale_fingerprint"
  | "query_time_missing"
  | "query_time_stale"
  | "delivery_exists";

export type AutoReplyDecision =
  | { readonly kind: "automatic" }
  | { readonly kind: "human_review"; readonly reason: AutoReplyReason }
  | { readonly kind: "unready"; readonly reason: AutoReplyReason };

export interface AutoReplyContext {
  readonly config: N5AutoReplyConfig | null;
  readonly connectorAllowedJids: ReadonlySet<string>;
  readonly armState: AutoReplyArmState;
  readonly authorizationJid: string;
  readonly now: Date;
  readonly route: PersistedInventoryRoute;
  readonly preview: CustomerSafePreview;
  readonly draftConversationVersion: number;
  readonly currentConversationVersion: number;
  readonly draftFactFingerprint: string;
  readonly currentFactFingerprint: string;
  readonly hasExistingDelivery: boolean;
  readonly processingFailure?: InboundFailureCategory;
  readonly sourceMetadata?: readonly unknown[];
  readonly promptVersion?: string;
}

const LANGUAGES = new Set(["zh", "en", "ms"]);
const FINGERPRINT = /^[0-9a-f]{64}$/;

function human(reason: AutoReplyReason): AutoReplyDecision {
  return { kind: "human_review", reason };
}

function unready(reason: AutoReplyReason): AutoReplyDecision {
  return { kind: "unready", reason };
}

export function decideAutoReply(context: AutoReplyContext): AutoReplyDecision {
  if ((context.sourceMetadata !== undefined && context.sourceMetadata.length !== 0) ||
      (context.promptVersion !== undefined && context.promptVersion !== "n4b-inventory-route-v4")) {
    return human("route_not_eligible");
  }
  if (context.config === null) return unready("feature_disabled");
  if (context.armState === "disarmed") return unready("arm_disarmed");
  if (context.armState !== "armed") return unready("arm_unready");
  if (
    !context.config.allowedJids.has(context.authorizationJid) ||
    !context.connectorAllowedJids.has(context.authorizationJid)
  ) {
    return unready("authorization_not_allowed");
  }

  if (context.processingFailure !== undefined) {
    return human("processing_failed");
  }
  if (
    !LANGUAGES.has(context.route.replyLanguage) ||
    !LANGUAGES.has(context.preview.replyLanguage) ||
    context.route.replyLanguage !== context.preview.replyLanguage
  ) {
    return human("invalid_language");
  }
  if (
    context.route.action !== "inventory_search" ||
    context.route.products.length < 1 ||
    context.route.products.length > 5
  ) {
    return human("route_not_eligible");
  }
  if (
    (context.preview.status !== "reply_ready" &&
      context.preview.status !== "clarification_required") ||
    context.preview.requiresHumanApproval !== true ||
    context.preview.delivery !== "local_only"
  ) {
    return human("preview_not_eligible");
  }
  if (
    typeof context.preview.customerText !== "string" ||
    context.preview.customerText.length < 1 ||
    context.preview.customerText.length > 4_096
  ) {
    return human("invalid_customer_text");
  }
  if (
    !Number.isInteger(context.draftConversationVersion) ||
    context.draftConversationVersion < 1 ||
    context.draftConversationVersion !== context.currentConversationVersion
  ) {
    return human("stale_conversation");
  }
  if (
    !FINGERPRINT.test(context.draftFactFingerprint) ||
    !FINGERPRINT.test(context.currentFactFingerprint) ||
    context.draftFactFingerprint !== context.currentFactFingerprint
  ) {
    return human("stale_fingerprint");
  }
  if (context.hasExistingDelivery) return human("delivery_exists");
  if (context.preview.queriedAt === undefined) {
    return human("query_time_missing");
  }

  const nowMs = context.now.getTime();
  const queriedAtMs = new Date(context.preview.queriedAt).getTime();
  const ageMs = nowMs - queriedAtMs;
  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(queriedAtMs) ||
    ageMs < 0 ||
    ageMs > context.config.freshnessMs
  ) {
    return human("query_time_stale");
  }

  return { kind: "automatic" };
}
