import {renderMixedSourceReply,mixedSourceStatus,fingerprintMixedSourceEvidence} from "../../product-knowledge/src/mixed-source-evidence.js";
import { createHash } from "node:crypto";
import {partialPublicReplyTextMatches} from "../../product-knowledge/src/partial-public-reply.js";
import { z } from "zod";
import {parseConsultationEvidence,type MixedSourceEvidence} from "../../product-knowledge/src/mixed-source-evidence.js";

import { allPrivateReplyScopeSchema, oneToOneJidSchema, type AllPrivateReplyScope, type LivePrivateInboundScope } from "../../channel-contracts/src/whatsapp-contracts.js";
import { parseConsultationRequest, parseEvidenceSnapshot, parseInventoryEvidenceSnapshot, parseKnowledgeEvidencePreview, parseModelAttempt, type ConsultationRequest, type EvidenceSnapshot, type EvidenceSnapshotV3, type KnowledgeEvidencePreview, type ModelAttempt } from "../../product-knowledge/src/contracts.js";
import { fingerprintInventoryEvidence, fingerprintReplyFacts } from "../../product-knowledge/src/reply-facts.js";
import { unverifiedFactNoticeText, noticeFactsAreConsistent } from "../../auto-reply/src/unverified-fact-notice.js";
import { matchSupportHelp } from "../../auto-reply/src/support-help.js";
import { conversationIntentSchema } from "../../auto-reply/src/conversation-replies.js";
import {businessDialoguePlanSchema,businessDialogueLookupSchema,parseBusinessDialogueEvidence} from "../../auto-reply/src/business-dialogue.js";
import {businessAnswerPartsEvidenceSchema} from '../../inventory-agent/src/business-answer-parts.js';
import {selectCompanyDialogueSource} from '../../auto-reply/src/company-business-facts.js';
import {parseCatalogueEvidence} from '../../product-knowledge/src/workbook-catalogue-contracts.js';
import { companyContextQuestionMatches,matchCompanyCategoryQuestion } from "../../auto-reply/src/company-category-replies.js";
import { matchOwnPurchaseHistory } from "../../auto-reply/src/purchase-history-status.js";

export type ReplyLanguage = "zh" | "en" | "ms";
export type PreviewStatus = "reply_ready" | "clarification_required" | "human_required";

export type PersistedInventoryRoute =
  | {
      readonly action: "inventory_search";
      readonly products: readonly { readonly keyword: string }[];
      readonly replyLanguage: ReplyLanguage;
    }
  | { readonly action: "too_many_products"; readonly replyLanguage: ReplyLanguage }
  | { readonly action: "unsupported"; readonly replyLanguage: ReplyLanguage };

export interface CustomerSafePreview {
  readonly status: PreviewStatus;
  readonly customerText: string;
  readonly replyLanguage: ReplyLanguage;
  readonly requiresHumanApproval: true;
  readonly delivery: "local_only";
  readonly queriedAt?: string;
}

export interface RegisterInventoryPreviewInput {
  readonly requestId: string;
  readonly channelMessageId: string;
  readonly authorizationJid: string;
  readonly chatJid: string;
  readonly bodyText: string;
  readonly occurredAt: string;
  readonly route: PersistedInventoryRoute;
  readonly model: "MiniMax-M3";
  readonly promptVersion: "n4b-inventory-route-v4" | "pk-consult-route-v1";
  readonly latencyMs: number;
  readonly usage: {
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
  };
  readonly preview: CustomerSafePreview;
  readonly factFingerprint: string;
}

export interface RegisterInventoryPreviewResult {
  readonly conversationId: string;
  readonly draftId: string;
  readonly duplicate: boolean;
  readonly reviewStatus: "pending_review" | "superseded";
}

export type FinalizeInventoryDecision =
  | "automatic"
  | "human_review"
  | "unready";

export interface FinalizeInventoryPreviewInput
  extends RegisterInventoryPreviewInput {
  readonly decision: FinalizeInventoryDecision;
  readonly automaticAllowedJids: readonly string[];
  readonly armObservedAt?: string;
  readonly freshnessCutoff?: string;
}

export interface FinalizeInventoryPreviewResult {
  readonly conversationId: string;
  readonly draftId: string;
  readonly deliveryId?: string;
  readonly duplicate: boolean;
  readonly reviewStatus:
    | "pending_review"
    | "superseded"
    | "automatic_queued";
}

export interface FinalizeConsultationPreviewInput extends Omit<RegisterInventoryPreviewInput, "route" | "model" | "promptVersion" | "usage"> {
  readonly model: "MiniMax-M3" | null;
  readonly route: ConsultationRequest;
  readonly promptVersion: "pk-consult-route-v1" | "pk-consult-route-v2";
  readonly usage: RegisterInventoryPreviewInput["usage"] | null;
  readonly decision: "human_review";
  readonly expectedConversationVersion: number;
  readonly evidence: EvidenceSnapshot | MixedSourceEvidence;
  readonly modelAttempts: readonly ModelAttempt[];
}

export interface FinalizeAuthoritativeInventoryPreviewInput extends Omit<FinalizeConsultationPreviewInput, "evidence"> {
  readonly evidence: EvidenceSnapshotV3;
}

export interface FinalizeAutomaticAuthoritativeInventoryPreviewInput extends Omit<FinalizeAuthoritativeInventoryPreviewInput, "decision"> {
  readonly decision: "automatic";
  readonly automaticAllowedJids: readonly string[];
  readonly armObservedAt: string;
  readonly freshnessCutoff: string;
  readonly dailyLimit: "unlimited";
  readonly policyVersion: "grounded-auto-v1";
  readonly recipientScope?: AllPrivateReplyScope & LivePrivateInboundScope;
}

export interface StartModelAttemptInput {
  readonly requestId: string;
  readonly phase: ModelAttempt["phase"];
  readonly promptVersion: ModelAttempt["promptVersion"];
}

export interface FinalizeAutomaticConsultationPreviewInput extends Omit<FinalizeConsultationPreviewInput, "decision"> {
  readonly decision: FinalizeInventoryDecision;
  readonly automaticAllowedJids: readonly string[];
  readonly armObservedAt?: string;
  readonly freshnessCutoff?: string;
  readonly dailyLimit: number | "unlimited";
  readonly policyVersion: "grounded-auto-v1";
  readonly recipientScope?: AllPrivateReplyScope & LivePrivateInboundScope;
}
export interface FinalizeMissingFactNoticeInput extends Omit<FinalizeAutomaticConsultationPreviewInput, "decision" | "recipientScope" | "armObservedAt" | "freshnessCutoff"> {
  readonly decision: "automatic";
  readonly recipientScope: AllPrivateReplyScope & LivePrivateInboundScope;
  readonly armObservedAt: string;
  readonly freshnessCutoff: string;
  readonly notice: { readonly locale: ReplyLanguage; readonly templateVersion: "missing-fact-notice-v1"; readonly textHash: string };
}
export interface FinishModelAttemptInput {
  readonly requestId: string;
  readonly attempt: ModelAttempt;
}
export interface ModelAttemptResult { readonly status: "recorded" | "already_finished" }

export type InboundFailureCategory =
  | "provider_authentication"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_invalid_response"
  | "provider_error"
  | "invalid_request"
  | "inventory_unit_mismatch"
  | "inventory_mapping_incomplete"
  | "inventory_changed_during_query"
  | "query_timeout"
  | "permission_denied"
  | "source_unavailable"
  | "malformed_source_result";

export interface RegisterInboundFailureInput {
  readonly requestId: string;
  readonly channelMessageId: string;
  readonly authorizationJid: string;
  readonly chatJid: string;
  readonly bodyText: string;
  readonly occurredAt: string;
  readonly errorCategory: InboundFailureCategory;
}

export interface RegisterInboundFailureResult {
  readonly conversationId: string;
  readonly duplicate: boolean;
}

export interface ReserveInboundEventInput {
  readonly requestId: string;
  readonly channelMessageId: string;
  readonly authorizationJid: string;
  readonly chatJid: string;
  readonly bodyText: string;
  readonly occurredAt: string;
}

export interface ReserveInboundEventResult {
  readonly status: "reserved" | "duplicate" | "in_progress";
}

export interface ReleaseInboundReservationInput {
  readonly requestId: string;
  readonly channelMessageId: string;
}

export interface ReleaseInboundReservationResult {
  readonly status: "released" | "completed" | "missing" | "lease_lost";
}

export interface ApproveInventoryDraftInput {
  readonly draftId: string;
  readonly expectedConversationVersion: number;
  readonly expectedFactFingerprint: string;
  readonly refreshedContent: string;
  readonly refreshedQueriedAt: string;
  readonly allowedJids: readonly string[];
}

export interface ApproveInventoryDraftResult {
  readonly draftId: string;
  readonly deliveryId: string;
  readonly state: "queued";
}

export interface ReviewQueueItem {
  readonly draftId: string;
  readonly conversationId: string;
  readonly conversationVersion: number;
  readonly customerText: string;
  readonly replyLanguage: ReplyLanguage;
  readonly previewStatus: PreviewStatus;
  readonly status: "pending_review";
  readonly queriedAt?: string;
  readonly assignedTo: string | null;
  readonly validatedAt?: string;
  readonly legalHoldActive?: boolean;
  readonly createdAt: string;
}

export interface ReviewDetail extends ReviewQueueItem {
  readonly customerMessage: string;
  readonly route: PersistedInventoryRoute | ConsultationRequest;
  readonly factFingerprint: string;
  readonly evidence?: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence;
  readonly knowledgeEvidence?: KnowledgeEvidencePreview | null;
}

export interface ApproveGroundedDraftInput {
  readonly draftId: string;
  readonly expectedConversationVersion: number;
  readonly expectedFactFingerprint: string;
  readonly validatedAt: string;
  readonly allowedJids: readonly string[];
}

export interface ReplaceGroundedPreviewInput extends Omit<ReplaceStalePreviewInput, "route"> {
  readonly route: ConsultationRequest;
  readonly evidence: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence;
}

export interface ConversationMessage {
  readonly id: string;
  readonly direction: "inbound" | "outbound";
  readonly senderKind: "customer" | "staff" | "system";
  readonly bodyText: string;
  readonly occurredAt: string;
}

export interface ConversationHistoryPage {
  readonly items: readonly ConversationMessage[];
  readonly nextOffset: number | null;
}

export interface LoadSentProductAnchorsInput {
  readonly conversationId: string;
  readonly before: string;
}

export type AutomaticDeliveryState =
  | "queued"
  | "sending"
  | "accepted"
  | "delivered"
  | "read"
  | "failed"
  | "uncertain"
  | "cancelled";

export interface AutomaticReplyActivity {
  readonly customerMessage: string;
  readonly customerReply: string;
  readonly language: ReplyLanguage;
  readonly queriedAt: string | null;
  readonly deliveryState: AutomaticDeliveryState;
  readonly investigationStatus: "not_required" | "required";
  readonly productEvidence?: readonly {readonly source:"AutoCount"|"SOURCESET"|"Workbook"|"Company";readonly productName:string;readonly detail:string;readonly checkedAt:string}[];
}

export type SystemComponentStatus = "disabled" | "unready" | "ready";

export interface SystemStatus {
  readonly knowledge?: SystemComponentStatus;
  readonly api: SystemComponentStatus;
  readonly connector: SystemComponentStatus;
  readonly worker: SystemComponentStatus;
  readonly autoCount: SystemComponentStatus;
  readonly miniMax: SystemComponentStatus;
  readonly supabase: SystemComponentStatus;
  readonly review: SystemComponentStatus;
  readonly humanApprovedSend: SystemComponentStatus;
  readonly automaticSend: SystemComponentStatus;
}

export interface RefreshInventoryPreviewInput {
  readonly draftId: string;
  readonly expectedConversationVersion: number;
  readonly expectedFactFingerprint: string;
  readonly customerText: string;
  readonly queriedAt?: string;
}

export interface ReplaceStalePreviewInput {
  readonly draftId: string;
  readonly expectedConversationVersion: number;
  readonly route: PersistedInventoryRoute;
  readonly previewStatus: PreviewStatus;
  readonly customerText: string;
  readonly factFingerprint: string;
  readonly queriedAt?: string;
}

export interface RejectInventoryDraftInput {
  readonly draftId: string;
  readonly expectedConversationVersion: number;
  readonly comment?: string;
}

export class ReviewContractError extends Error {
  constructor() {
    super("invalid_review_contract");
    this.name = "ReviewContractError";
  }
}

const uuid = z.uuid();
const timestamp = z.iso.datetime({ offset: true });
const language = z.enum(["zh", "en", "ms"]);
const previewStatus = z.enum(["reply_ready", "clarification_required", "human_required"]);
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const customerText = z.string().min(1).max(4_096);
const conversationVersion = z.number().int().positive();
const keyword = z.string().min(2).max(80).refine(
  (value) => value.trim() === value && !/\p{C}/u.test(value),
);
const inventoryRoute = z.object({
  action: z.literal("inventory_search"),
  products: z.array(z.object({ keyword }).strict()).min(1).max(5),
  replyLanguage: language,
}).strict();
const route = z.discriminatedUnion("action", [
  inventoryRoute,
  z.object({ action: z.literal("too_many_products"), replyLanguage: language }).strict(),
  z.object({ action: z.literal("unsupported"), replyLanguage: language }).strict(),
]);
const safePreview = z.object({
  status: previewStatus,
  customerText,
  replyLanguage: language,
  requiresHumanApproval: z.literal(true),
  delivery: z.literal("local_only"),
  queriedAt: timestamp.optional(),
}).strict();

const registerInput = z.object({
  requestId: uuid,
  channelMessageId: z.string().regex(/^[A-Za-z0-9._:-]{6,128}$/),
  authorizationJid: oneToOneJidSchema,
  chatJid: oneToOneJidSchema,
  bodyText: z.string().min(1).max(4_096),
  occurredAt: timestamp,
  route,
  model: z.literal("MiniMax-M3"),
  promptVersion: z.enum(["n4b-inventory-route-v4", "pk-consult-route-v1"]),
  latencyMs: z.number().int().nonnegative(),
  usage: z.object({
    promptTokens: z.number().int().nonnegative(),
    completionTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
  }).strict(),
  preview: safePreview,
  factFingerprint: fingerprint,
}).strict().refine(
  (value) => value.route.replyLanguage === value.preview.replyLanguage,
);

const queueItem = z.object({
  draftId: uuid,
  conversationId: uuid,
  conversationVersion,
  customerText,
  replyLanguage: language,
  previewStatus,
  status: z.literal("pending_review"),
  queriedAt: timestamp.optional(),
  assignedTo: uuid.nullable(),
  validatedAt: timestamp.optional(),
  legalHoldActive: z.boolean().optional(),
  createdAt: timestamp,
}).strict();

const detail = queueItem.extend({
  customerMessage: z.string().min(1).max(4_096),
  route: z.union([route, z.unknown().transform((value, context) => {
    try { return parseConsultationRequest(value); } catch { context.addIssue({ code: "custom", message: "invalid_route" }); return z.NEVER; }
  })]),
  factFingerprint: fingerprint,
  evidence: z.unknown().transform((value, context) => {
    try { return parseConsultationEvidence(value); }
    catch { context.addIssue({ code: "custom", message: "invalid_evidence" }); return z.NEVER; }
  }).optional(),
  knowledgeEvidence: z.unknown().transform((value, context) => {
    if (value === null) return null;
    try { return parseKnowledgeEvidencePreview(value); } catch { context.addIssue({ code: "custom", message: "invalid_knowledge_evidence" }); return z.NEVER; }
  }).optional(),
}).strict().refine((value) => value.route.replyLanguage === value.replyLanguage);
const conversationMessage = z.object({
  id: uuid,
  direction: z.enum(["inbound", "outbound"]),
  senderKind: z.enum(["customer", "staff", "system"]),
  bodyText: customerText,
  occurredAt: timestamp,
}).strict();
const conversationHistoryPage = z.object({
  items: z.array(conversationMessage).max(50),
  nextOffset: z.number().int().positive().nullable(),
}).strict();
const loadSentProductAnchorsInput = z.object({
  conversationId: uuid,
  before: timestamp,
}).strict();

const automaticDeliveryState = z.enum([
  "queued",
  "sending",
  "accepted",
  "delivered",
  "read",
  "failed",
  "uncertain",
  "cancelled",
]);
const automaticReplyActivity = z.object({
  customerMessage: customerText,
  customerReply: customerText,
  language,
  queriedAt: timestamp.nullable(),
  deliveryState: automaticDeliveryState,
  investigationStatus: z.enum(["not_required", "required"]),
  productEvidence:z.array(z.object({source:z.enum(['AutoCount','SOURCESET','Workbook','Company']),productName:z.string().min(1).max(300),
    detail:z.string().min(1).max(500),checkedAt:timestamp}).strict()).max(10).optional(),
}).strict().refine(
  (value) =>
    value.investigationStatus ===
      (value.deliveryState === "failed" || value.deliveryState === "uncertain"
        ? "required"
        : "not_required"),
);
const systemComponentStatus = z.enum(["disabled", "unready", "ready"]);
const systemStatus = z.object({
  knowledge: systemComponentStatus.optional(),
  api: systemComponentStatus,
  connector: systemComponentStatus,
  worker: systemComponentStatus,
  autoCount: systemComponentStatus,
  miniMax: systemComponentStatus,
  supabase: systemComponentStatus,
  review: systemComponentStatus,
  humanApprovedSend: systemComponentStatus,
  automaticSend: systemComponentStatus,
}).strict();

const refreshInput = z.object({
  draftId: uuid,
  expectedConversationVersion: conversationVersion,
  expectedFactFingerprint: fingerprint,
  customerText,
  queriedAt: timestamp.optional(),
}).strict();

const replacementInput = z.object({
  draftId: uuid,
  expectedConversationVersion: conversationVersion,
  route,
  previewStatus,
  customerText,
  factFingerprint: fingerprint,
  queriedAt: timestamp.optional(),
}).strict();

const rejectionInput = z.object({
  draftId: uuid,
  expectedConversationVersion: conversationVersion,
  comment: z.string().min(1).max(1_000).refine((value) => value.trim() === value).optional(),
}).strict();

const registrationResult = z.object({
  conversationId: uuid,
  draftId: uuid,
  duplicate: z.boolean(),
  reviewStatus: z.enum(["pending_review", "superseded"]),
}).strict();
const automaticAllowedJids = z.array(oneToOneJidSchema).max(100).refine(
  (value) => new Set(value).size === value.length,
);
const finalizeInput = registerInput.safeExtend({
  decision: z.enum(["automatic", "human_review", "unready"]),
  automaticAllowedJids,
  armObservedAt: timestamp.optional(),
  freshnessCutoff: timestamp.optional(),
}).strict().superRefine((value, context) => {
  if (value.decision !== "automatic") {
    if (
      value.automaticAllowedJids.length !== 0 ||
      value.armObservedAt !== undefined ||
      value.freshnessCutoff !== undefined
    ) {
      context.addIssue({ code: "custom", message: "invalid_finalization_controls" });
    }
    return;
  }

  const armObservedAt = value.armObservedAt === undefined
    ? Number.NaN
    : new Date(value.armObservedAt).getTime();
  const freshnessCutoff = value.freshnessCutoff === undefined
    ? Number.NaN
    : new Date(value.freshnessCutoff).getTime();
  const queriedAt = value.preview.queriedAt === undefined
    ? Number.NaN
    : new Date(value.preview.queriedAt).getTime();
  if (
    value.automaticAllowedJids.length === 0 ||
    value.promptVersion !== "n4b-inventory-route-v4" ||
    !value.automaticAllowedJids.includes(value.authorizationJid) ||
    value.route.action !== "inventory_search" ||
    value.preview.status === "human_required" ||
    !Number.isFinite(armObservedAt) ||
    !Number.isFinite(freshnessCutoff) ||
    armObservedAt - freshnessCutoff !== 120_000 ||
    !Number.isFinite(queriedAt) ||
    queriedAt < freshnessCutoff ||
    queriedAt > armObservedAt
  ) {
    context.addIssue({ code: "custom", message: "invalid_automatic_finalization" });
  }
});
const finalizeResult = z.object({
  conversationId: uuid,
  draftId: uuid,
  deliveryId: uuid.optional(),
  duplicate: z.boolean(),
  reviewStatus: z.enum([
    "pending_review",
    "superseded",
    "automatic_queued",
  ]),
}).strict().superRefine((value, context) => {
  if (
    (value.reviewStatus === "automatic_queued") !==
    (value.deliveryId !== undefined)
  ) {
    context.addIssue({ code: "custom", message: "invalid_finalization_result" });
  }
});

const inboundFailureCategory = z.enum([
  "provider_authentication",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_invalid_response",
  "provider_error",
  "invalid_request",
  "inventory_unit_mismatch",
  "inventory_mapping_incomplete",
  "inventory_changed_during_query",
  "query_timeout",
  "permission_denied",
  "source_unavailable",
  "malformed_source_result",
]);
const inboundFailureInput = z.object({
  requestId: uuid,
  channelMessageId: z.string().regex(/^[A-Za-z0-9._:-]{6,128}$/),
  authorizationJid: oneToOneJidSchema,
  chatJid: oneToOneJidSchema,
  bodyText: z.string().min(1).max(4_096),
  occurredAt: timestamp,
  errorCategory: inboundFailureCategory,
}).strict();
const inboundFailureResult = z.object({
  conversationId: uuid,
  duplicate: z.boolean(),
}).strict();
const reserveInboundEventInput = z.object({
  requestId: uuid,
  channelMessageId: z.string().regex(/^[A-Za-z0-9._:-]{6,128}$/),
  authorizationJid: oneToOneJidSchema,
  chatJid: oneToOneJidSchema,
  bodyText: z.string().min(1).max(4_096),
  occurredAt: timestamp,
}).strict();
const supportHelpInput = reserveInboundEventInput.extend({expectedConversationVersion:z.number().int().positive(),
  locale:z.enum(["zh","en","ms"]),intent:z.enum(["greeting","capabilities"]),
  recipientScope:allPrivateReplyScopeSchema.extend({startedAt:timestamp}).strict(),
  armObservedAt:timestamp,freshnessCutoff:timestamp}).strict();
const privateAcknowledgementInput = reserveInboundEventInput.extend({
  locale:z.enum(["zh","en","ms"]),general:z.boolean(),
  failureCategory:inboundFailureCategory.optional(),
  runtimeUnavailable:z.literal(true).optional(),
  conversationIntent:conversationIntentSchema.optional(),
  recipientScope:allPrivateReplyScopeSchema.extend({startedAt:timestamp}).strict(),armObservedAt:timestamp,
}).strict();
export type QueuePrivateAcknowledgementInput = z.infer<typeof privateAcknowledgementInput>;
const businessDialogueInput=reserveInboundEventInput.extend({expectedConversationVersion:z.number().int().positive(),
  customerProfileProof:z.string().regex(/^[a-f0-9]{64}$/u).optional(),
  plan:businessDialoguePlanSchema,lookup:businessDialogueLookupSchema.optional(),catalogue:z.unknown().transform(parseCatalogueEvidence).optional(),
  answerParts:businessAnswerPartsEvidenceSchema.optional(),
  recipientScope:allPrivateReplyScopeSchema.extend({startedAt:timestamp}).strict(),armObservedAt:timestamp}).strict();
export type QueueBusinessDialogueInput=z.infer<typeof businessDialogueInput>;
export const parseQueueBusinessDialogueInput=(value:unknown):QueueBusinessDialogueInput=>{
  const input=parseClosed(businessDialogueInput,value);
  if(input.plan.action!=="reply"&&!input.lookup&&!input.answerParts)throw new ReviewContractError();
  if(!input.plan.answerParts||!input.answerParts)throw new ReviewContractError();
  if(JSON.stringify(input.plan.projectHandoff)!==JSON.stringify(input.answerParts.projectHandoff))throw new ReviewContractError();
  if(JSON.stringify(input.plan.taskRoutes)!==JSON.stringify(input.answerParts.taskRoutes))throw new ReviewContractError();
  if((input.plan.projectHandoff||input.plan.taskRoutes)&&JSON.stringify(input.plan.answerParts)!==
    JSON.stringify(input.answerParts.parts.map(({binding,...part})=>part)))throw new ReviewContractError();
  if(input.answerParts.parts.some(p=>p.source==='staff'&&input.plan.projectHandoff?.partIds.includes(p.id)&&
    !input.plan.taskRoutes?.some(r=>r.id===p.id)))throw new ReviewContractError();
  if(input.catalogue&&(input.plan.topic!=='catalogue'||input.lookup&&!input.answerParts||input.catalogue.text!==input.plan.text||input.catalogue.locale!==input.plan.locale||
   input.catalogue.conversationVersion!==input.expectedConversationVersion||input.plan.catalogueSelection?.row!==input.catalogue.document.row||
   JSON.stringify(input.plan.catalogueSelection.requested)!==JSON.stringify(input.catalogue.requested)))throw new ReviewContractError();
  if(input.plan.catalogueSelection&&!input.catalogue)throw new ReviewContractError();
  if(input.answerParts){
    if(input.plan.answerParts!.length!==input.answerParts.parts.length||input.plan.answerParts!.some(part=>!input.answerParts!.parts.some(bound=>
      bound.id===part.id&&bound.question===part.question&&bound.source===part.source&&bound.productName===part.productName&&
      bound.catalogueRow===part.catalogueRow&&bound.catalogueIntent===part.catalogueIntent&&bound.lookupProductIndex===part.lookupProductIndex&&bound.lookupIntent===part.lookupIntent)))throw new ReviewContractError();
    const prefix=[...(input.lookup?[input.lookup.text]:[]),...(input.answerParts.lookups?.map(q=>q.text)??[])].join('\n\n');
    const text=[prefix,input.plan.text].filter(Boolean).join('\n\n');
    const companySource=selectCompanyDialogueSource(input.plan.sourceTopics);
    try{parseBusinessDialogueEvidence({schemaVersion:9,replyKind:'clarification',locale:input.plan.locale,requestId:input.requestId,
      conversationVersion:input.expectedConversationVersion,text,textHash:createHash('sha256').update(text).digest('hex'),
      sourceVersion:companySource.sourceVersion,sourceHash:companySource.sourceHash,expiresAt:companySource.expiresAt,
      project:input.plan.project,sourceTopics:input.plan.sourceTopics,
      humanQuestions:input.plan.humanQuestions,review:'approved',queriedAt:null,...(input.plan.topic?{topic:input.plan.topic}:{}),...(input.plan.replaceProject?{replaceProject:true}:{}),
      ...(input.lookup?{lookup:input.lookup}:{}),...(input.catalogue?{catalogue:input.catalogue}:{}),answerParts:input.answerParts});}
    catch{throw new ReviewContractError();}
  }
  return input;
};
export function parseQueuePrivateAcknowledgementInput(value:unknown):QueuePrivateAcknowledgementInput {
  const input=parseClosed(privateAcknowledgementInput,value);
  if (input.runtimeUnavailable && (input.failureCategory!=='source_unavailable'||input.conversationIntent)) throw new ReviewContractError();
  if (input.conversationIntent && (input.failureCategory || !input.general)) throw new ReviewContractError();
  return input;
}
export type FinalizeSupportHelpInput=z.infer<typeof supportHelpInput>;
export function parseFinalizeSupportHelpInput(value:unknown):FinalizeSupportHelpInput {
  const input=parseClosed(supportHelpInput,value),match=matchSupportHelp(input.bodyText);
  if(!match||match.locale!==input.locale||match.kind!==input.intent||
    Date.parse(input.recipientScope.startedAt)>Date.parse(input.occurredAt)||
    Date.parse(input.occurredAt)>Date.parse(input.armObservedAt)||
    Date.parse(input.armObservedAt)-Date.parse(input.freshnessCutoff)!==120_000)throw new ReviewContractError();
  return deepFreeze(input);
}
const companyCategoryInput=supportHelpInput.extend({intent:z.literal("category_overview"),topic:z.string().min(1).max(120)}).strict();
export type FinalizeCompanyCategoryInput=z.infer<typeof companyCategoryInput>;
export function parseFinalizeCompanyCategoryInput(value:unknown):FinalizeCompanyCategoryInput {
  const input=parseClosed(companyCategoryInput,value),match=matchCompanyCategoryQuestion(input.bodyText);
  if(!(match?.locale===input.locale&&match.topic===input.topic)&&!companyContextQuestionMatches(input.bodyText,input.topic,input.locale)||
    Date.parse(input.recipientScope.startedAt)>Date.parse(input.occurredAt)||
    Date.parse(input.occurredAt)>Date.parse(input.armObservedAt)||
    Date.parse(input.armObservedAt)-Date.parse(input.freshnessCutoff)!==120_000)throw new ReviewContractError();
  return deepFreeze(input);
}
const purchaseHistoryStatusInput=supportHelpInput.extend({intent:z.literal("own_purchase_history")}).strict();
export type FinalizePurchaseHistoryStatusInput=z.infer<typeof purchaseHistoryStatusInput>;
export function parseFinalizePurchaseHistoryStatusInput(value:unknown):FinalizePurchaseHistoryStatusInput {
  const input=parseClosed(purchaseHistoryStatusInput,value),match=matchOwnPurchaseHistory(input.bodyText);
  if(!match||match.locale!==input.locale||Date.parse(input.recipientScope.startedAt)>Date.parse(input.occurredAt)||
    Date.parse(input.occurredAt)>Date.parse(input.armObservedAt)||
    Date.parse(input.armObservedAt)-Date.parse(input.freshnessCutoff)!==120_000)throw new ReviewContractError();
  return deepFreeze(input);
}
const reserveInboundEventResult = z.object({
  status: z.enum(["reserved", "duplicate", "in_progress"]),
}).strict();
const releaseInboundReservationInput = z.object({
  requestId: uuid,
  channelMessageId: z.string().regex(/^[A-Za-z0-9._:-]{6,128}$/),
}).strict();
const releaseInboundReservationResult = z.object({
  status: z.enum(["released", "completed", "missing", "lease_lost"]),
}).strict();
const approveInventoryDraftInput = z.object({
  draftId: uuid,
  expectedConversationVersion: conversationVersion,
  expectedFactFingerprint: fingerprint,
  refreshedContent: customerText,
  refreshedQueriedAt: timestamp,
  allowedJids: z.array(oneToOneJidSchema).min(1).max(100),
}).strict().refine((value) => new Set(value.allowedJids).size === value.allowedJids.length);
const approveInventoryDraftResult = z.object({
  draftId: uuid,
  deliveryId: uuid,
  state: z.literal("queued"),
}).strict();
const approveGroundedDraftInput = z.object({
  draftId: uuid, expectedConversationVersion: conversationVersion, expectedFactFingerprint: fingerprint,
  validatedAt: timestamp, allowedJids: z.array(oneToOneJidSchema).min(1).max(100),
}).strict().refine((value) => new Set(value.allowedJids).size === value.allowedJids.length);

function hasOnlyPlainData(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false;
    if (Object.getOwnPropertySymbols(value).length > 0) return false;
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (key === "length") continue;
      if (descriptor.get || descriptor.set || descriptor.enumerable !== true ||
          !hasOnlyPlainData(descriptor.value)) return false;
    }
    return true;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;
  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
    if (descriptor.get || descriptor.set || descriptor.enumerable !== true ||
        !hasOnlyPlainData(descriptor.value)) return false;
  }
  return true;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function parseClosed<T>(schema: z.ZodType<T>, input: unknown): T {
  if (!hasOnlyPlainData(input)) throw new ReviewContractError();
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ReviewContractError();
  return deepFreeze(parsed.data);
}

export function parseRegisterInventoryPreviewInput(input: unknown): RegisterInventoryPreviewInput {
  return parseClosed(registerInput, input) as RegisterInventoryPreviewInput;
}

export function parseRegisterInventoryPreviewResult(input: unknown): RegisterInventoryPreviewResult {
  return parseClosed(registrationResult, input) as RegisterInventoryPreviewResult;
}

export function parseFinalizeInventoryPreviewInput(
  input: unknown,
): FinalizeInventoryPreviewInput {
  return parseClosed(finalizeInput, input) as FinalizeInventoryPreviewInput;
}

const consultationInput = z.object({ ...registerInput.shape,
    route: z.unknown(), model: z.literal("MiniMax-M3").nullable(), promptVersion: z.enum(["pk-consult-route-v1", "pk-consult-route-v2"]),
    usage: z.object({ promptTokens: z.number().int().nonnegative(), completionTokens: z.number().int().nonnegative(), totalTokens: z.number().int().nonnegative() }).strict().nullable(),
    decision: z.literal("human_review"), expectedConversationVersion: conversationVersion,
    evidence: z.unknown(), modelAttempts: z.array(z.unknown()).max(2),
  }).strict();

export function parseFinalizeConsultationPreviewInput(value: unknown): FinalizeConsultationPreviewInput {
  const input = parseClosed(consultationInput, value);
  try {
    const evidence = parseConsultationEvidence(input.evidence);
    if(evidence.schemaVersion===3)throw new ReviewContractError();
    const request = parseConsultationRequest(input.route);
    const attempts = input.modelAttempts.map(parseModelAttempt);
    if (input.expectedConversationVersion !== evidence.conversationVersion ||
        JSON.stringify(request) !== JSON.stringify(evidence.request) ||
        input.preview.replyLanguage !== evidence.locale ||
        (input.preview.queriedAt ?? null) !== evidence.queriedAt ||
        JSON.stringify(evidence).length > 20_000) throw new ReviewContractError();
    if(evidence.schemaVersion===8&&(input.preview.customerText!==renderMixedSourceReply(evidence)||
      input.preview.status!==mixedSourceStatus(evidence)||input.factFingerprint!==fingerprintMixedSourceEvidence(evidence)))throw new ReviewContractError();
    const live = input.promptVersion === "pk-consult-route-v2";
    if (live !== (evidence.schemaVersion === 2||evidence.schemaVersion===8)) throw new ReviewContractError();
    if (input.model === null) {
      if (!live || input.usage !== null || input.latencyMs !== 0 || attempts.length > 1 ||
          attempts.some(a => a.phase !== "organize" || a.promptVersion !== "pk-public-organize-v2")) throw new ReviewContractError();
    } else {
      const routing = attempts[0];
      if (!routing || routing.phase !== "route" || routing.promptVersion !== input.promptVersion ||
          routing.status !== "completed" || routing.latencyMs !== input.latencyMs || JSON.stringify(routing.usage) !== JSON.stringify(input.usage) ||
          (attempts.length === 2 && (attempts[1]!.phase !== "organize" || attempts[1]!.promptVersion !== (live ? "pk-public-organize-v2" : "pk-public-organize-v1")))) throw new ReviewContractError();
    }
    return deepFreeze({ ...input, route: request, evidence, modelAttempts: attempts }) as FinalizeConsultationPreviewInput;
  } catch { throw new ReviewContractError(); }
}

export function parseFinalizeAuthoritativeInventoryPreviewInput(value: unknown): FinalizeAuthoritativeInventoryPreviewInput {
  const input = parseClosed(consultationInput, value);
  try {
    const evidence = parseInventoryEvidenceSnapshot(input.evidence);
    const route = parseConsultationRequest(input.route);
    const attempts = input.modelAttempts.map(parseModelAttempt);
    const expectedStatus = evidence.missing.includes("source_unavailable") ? "human_required" :
      evidence.missing.includes("product_selection") ? "clarification_required" : "reply_ready";
    if (input.promptVersion !== "pk-consult-route-v2" || input.expectedConversationVersion !== evidence.conversationVersion ||
        JSON.stringify(route) !== JSON.stringify(evidence.request) || input.preview.replyLanguage !== evidence.locale ||
        input.preview.status !== expectedStatus || (input.preview.queriedAt ?? null) !== evidence.queriedAt ||
        input.factFingerprint !== fingerprintInventoryEvidence(evidence)) throw new ReviewContractError();
    if (input.model === null) {
      if (input.usage !== null || input.latencyMs !== 0 || attempts.length !== 0) throw new ReviewContractError();
    } else {
      const routing = attempts[0];
      if (attempts.length !== 1 || !routing || routing.phase !== "route" || routing.promptVersion !== input.promptVersion ||
          routing.status !== "completed" || routing.latencyMs !== input.latencyMs ||
          JSON.stringify(routing.usage) !== JSON.stringify(input.usage)) throw new ReviewContractError();
    }
    return deepFreeze({...input, route, evidence, modelAttempts: attempts}) as FinalizeAuthoritativeInventoryPreviewInput;
  } catch { throw new ReviewContractError(); }
}

export function parseFinalizeAutomaticAuthoritativeInventoryPreviewInput(value: unknown): FinalizeAutomaticAuthoritativeInventoryPreviewInput {
  const input = parseClosed(consultationInput.extend({decision: z.literal("automatic"),
    automaticAllowedJids, armObservedAt: timestamp, freshnessCutoff: timestamp,
    dailyLimit: z.literal("unlimited"), policyVersion: z.literal("grounded-auto-v1"),
    recipientScope: allPrivateReplyScopeSchema.extend({startedAt: timestamp}).strict().optional(),
  }).strict(), value);
  const {automaticAllowedJids: allowed, armObservedAt, freshnessCutoff, dailyLimit: _limit,
    policyVersion: _policy, recipientScope, ...base} = input;
  const valid = parseFinalizeAuthoritativeInventoryPreviewInput({...base, decision: "human_review"});
  const observed = Date.parse(armObservedAt), cutoff = Date.parse(freshnessCutoff);
  if (observed - cutoff !== 120_000 || valid.preview.status === "human_required" ||
      valid.modelAttempts.some(attempt => attempt.status !== "completed") ||
      (recipientScope ? allowed.length !== 0 || Date.parse(recipientScope.startedAt) > Date.parse(valid.occurredAt) ||
        Date.parse(valid.occurredAt) > observed : allowed.length === 0 || !allowed.includes(valid.authorizationJid)) ||
      valid.evidence.results.some(result => Date.parse(result.observedAt) < cutoff || Date.parse(result.observedAt) > observed ||
        result.kind === "resolved" && (Date.parse(result.queriedAt) < cutoff || Date.parse(result.queriedAt) > observed))) {
    throw new ReviewContractError();
  }
  return deepFreeze({...input, route: valid.route, evidence: valid.evidence,
    modelAttempts: valid.modelAttempts}) as FinalizeAutomaticAuthoritativeInventoryPreviewInput;
}

export function parseFinalizeAutomaticConsultationPreviewInput(value: unknown): FinalizeAutomaticConsultationPreviewInput {
  const input = parseClosed(consultationInput.extend({
    decision: z.enum(["automatic", "human_review", "unready"]), automaticAllowedJids,
    armObservedAt: timestamp.optional(), freshnessCutoff: timestamp.optional(),
    dailyLimit: z.union([z.number().int().min(1).max(1000), z.literal("unlimited")]), policyVersion: z.literal("grounded-auto-v1"),
    recipientScope: allPrivateReplyScopeSchema.extend({startedAt:timestamp}).strict().optional(),
  }).strict(), value);
  const { decision, automaticAllowedJids: allowed, armObservedAt, freshnessCutoff, dailyLimit: _limit, policyVersion: _policy, recipientScope, ...base } = input;
  const valid = parseFinalizeConsultationPreviewInput({ ...base, decision: "human_review" });
  if (decision === "automatic") {
    if ((recipientScope?allowed.length!==0||input.dailyLimit!=="unlimited"||Date.parse(recipientScope.startedAt)>Date.parse(valid.occurredAt):
      allowed.length === 0 || !allowed.includes(valid.authorizationJid)) || armObservedAt === undefined || freshnessCutoff === undefined ||
      Date.parse(armObservedAt) - Date.parse(freshnessCutoff) !== 120_000 || valid.promptVersion !== "pk-consult-route-v2" ||
      (valid.evidence.schemaVersion !== 2 && valid.evidence.schemaVersion!==8) || valid.route.action !== "product_consultation" || valid.preview.status === "human_required" ||
      valid.factFingerprint !== (valid.evidence.schemaVersion===8?fingerprintMixedSourceEvidence(valid.evidence):fingerprintReplyFacts(valid.evidence)) || valid.modelAttempts.some(attempt => attempt.status !== "completed")) throw new ReviewContractError();
    if(recipientScope&&Date.parse(valid.occurredAt)>Date.parse(armObservedAt))throw new ReviewContractError();
    if(valid.evidence.schemaVersion===8){
      const cutoff=Date.parse(freshnessCutoff),observed=Date.parse(armObservedAt);
      if(valid.evidence.knowledge.products.some(p=>Date.parse(p.source.queriedAt)<cutoff||Date.parse(p.source.queriedAt)>observed)||
        valid.evidence.inventory.results.some(r=>Date.parse(r.observedAt)<cutoff||Date.parse(r.observedAt)>observed||
          r.kind==="resolved"&&(Date.parse(r.queriedAt)<cutoff||Date.parse(r.queriedAt)>observed)))throw new ReviewContractError();
    }
    if(valid.evidence.schemaVersion===2&&valid.evidence.missing.includes("public_fact") &&
      (valid.preview.status!=="reply_ready" || !partialPublicReplyTextMatches(valid.evidence,valid.preview.customerText))) throw new ReviewContractError();
  } else if (recipientScope!==undefined || allowed.length !== 0 || armObservedAt !== undefined || freshnessCutoff !== undefined) throw new ReviewContractError();
  return deepFreeze({ ...input, route: valid.route, evidence: valid.evidence, modelAttempts: valid.modelAttempts }) as FinalizeAutomaticConsultationPreviewInput;
}

export function parseFinalizeMissingFactNoticeInput(value: unknown): FinalizeMissingFactNoticeInput {
  const input = parseClosed(consultationInput.extend({
    decision: z.literal("automatic"), automaticAllowedJids, armObservedAt: timestamp,
    freshnessCutoff: timestamp, dailyLimit: z.literal("unlimited"), policyVersion: z.literal("grounded-auto-v1"),
    recipientScope: allPrivateReplyScopeSchema.extend({ startedAt: timestamp }).strict(),
    notice: z.object({ locale: z.enum(["zh", "en", "ms"]), templateVersion: z.literal("missing-fact-notice-v1"),
      textHash: z.string().regex(/^[0-9a-f]{64}$/u) }).strict(),
  }).strict(), value);
  const { notice, automaticAllowedJids: allowed, recipientScope, armObservedAt, freshnessCutoff,
    dailyLimit: _limit, policyVersion: _policy, ...base } = input;
  const valid = parseFinalizeConsultationPreviewInput({ ...base, decision: "human_review" });
  const evidence = valid.evidence;
  if (evidence.schemaVersion !== 2 || evidence.replyKind !== "knowledge" ||
      valid.promptVersion !== "pk-consult-route-v2" || valid.route.action !== "product_consultation" ||
      valid.route.products.length !== 1 || valid.route.needs.length !== 0 ||
      valid.route.products[0]!.intents.includes("inventory") ||
      evidence.products.length !== 1 || evidence.candidates.length !== 0 ||
      evidence.missing.length !== 1 || !["public_fact", "approved_translation"].includes(evidence.missing[0]!) ||
      !noticeFactsAreConsistent(evidence.products[0]!,evidence.selection) || evidence.stockFingerprint !== null || evidence.queriedAt !== null ||
      JSON.stringify(evidence.products[0]!.intents) !== JSON.stringify(valid.route.products[0]!.intents) ||
      valid.preview.status !== (evidence.products[0]!.facts.length===0?"clarification_required":"reply_ready") || valid.preview.queriedAt !== undefined ||
      valid.factFingerprint !== fingerprintReplyFacts(evidence) ||
      valid.modelAttempts.some(attempt => attempt.status !== "completed") ||
      notice.locale !== evidence.locale ||
      notice.textHash !== createHash("sha256").update(unverifiedFactNoticeText(notice.locale)).digest("hex") ||
      allowed.length !== 0 || Date.parse(recipientScope.startedAt) > Date.parse(valid.occurredAt) ||
      Date.parse(valid.occurredAt) > Date.parse(armObservedAt) ||
      Date.parse(armObservedAt) - Date.parse(freshnessCutoff) !== 120_000 ||
      Date.parse(evidence.products[0]!.source.queriedAt) < Date.parse(freshnessCutoff) ||
      Date.parse(evidence.products[0]!.source.queriedAt) > Date.parse(armObservedAt)) throw new ReviewContractError();
  return deepFreeze({ ...input, route: valid.route, evidence, modelAttempts: valid.modelAttempts }) as FinalizeMissingFactNoticeInput;
}

export function parseStartModelAttemptInput(value: unknown): StartModelAttemptInput {
  return parseClosed(z.object({ requestId: uuid, phase: z.enum(["route", "organize"]),
    promptVersion: z.enum(["n4b-inventory-route-v4", "pk-consult-route-v1", "pk-public-organize-v1", "pk-consult-route-v2", "pk-public-organize-v2"]),
  }).strict().refine((input) => (input.phase === "organize") === /pk-public-organize-v[12]/u.test(input.promptVersion)), value);
}
export function parseFinishModelAttemptInput(value: unknown): FinishModelAttemptInput {
  const input = parseClosed(z.object({ requestId: uuid, attempt: z.unknown() }).strict(), value);
  try { return deepFreeze({ requestId: input.requestId, attempt: parseModelAttempt(input.attempt) }); }
  catch { throw new ReviewContractError(); }
}

export function parseFinalizeInventoryPreviewResult(
  input: unknown,
): FinalizeInventoryPreviewResult {
  return parseClosed(finalizeResult, input) as FinalizeInventoryPreviewResult;
}

export function parseRegisterInboundFailureInput(input: unknown): RegisterInboundFailureInput {
  return parseClosed(inboundFailureInput, input) as RegisterInboundFailureInput;
}

export function parseRegisterInboundFailureResult(input: unknown): RegisterInboundFailureResult {
  return parseClosed(inboundFailureResult, input) as RegisterInboundFailureResult;
}

export function parseReserveInboundEventInput(input: unknown): ReserveInboundEventInput {
  return parseClosed(reserveInboundEventInput, input) as ReserveInboundEventInput;
}

export function parseReserveInboundEventResult(input: unknown): ReserveInboundEventResult {
  return parseClosed(reserveInboundEventResult, input) as ReserveInboundEventResult;
}

export function parseReleaseInboundReservationInput(input: unknown): ReleaseInboundReservationInput {
  return parseClosed(releaseInboundReservationInput, input) as ReleaseInboundReservationInput;
}

export function parseReleaseInboundReservationResult(input: unknown): ReleaseInboundReservationResult {
  return parseClosed(releaseInboundReservationResult, input) as ReleaseInboundReservationResult;
}

export function parseApproveInventoryDraftInput(input: unknown): ApproveInventoryDraftInput {
  return parseClosed(approveInventoryDraftInput, input) as ApproveInventoryDraftInput;
}

export function parseApproveInventoryDraftResult(input: unknown): ApproveInventoryDraftResult {
  return parseClosed(approveInventoryDraftResult, input) as ApproveInventoryDraftResult;
}

export function parseReviewQueueItem(input: unknown): ReviewQueueItem {
  return parseClosed(queueItem, input) as ReviewQueueItem;
}

export function parseReviewQueueItems(input: unknown): readonly ReviewQueueItem[] {
  return parseClosed(z.array(queueItem).max(200), input) as readonly ReviewQueueItem[];
}

export function parseReviewDetail(input: unknown): ReviewDetail {
  return parseClosed(detail, input) as ReviewDetail;
}

export function parseApproveGroundedDraftInput(input: unknown): ApproveGroundedDraftInput {
  return parseClosed(approveGroundedDraftInput, input);
}

export function parseReplaceGroundedPreviewInput(value: unknown): ReplaceGroundedPreviewInput {
  const input = parseClosed(z.object({
    draftId: uuid, expectedConversationVersion: conversationVersion, route: z.unknown(),
    previewStatus: z.enum(["reply_ready", "clarification_required", "human_required"]),
    customerText, factFingerprint: fingerprint, queriedAt: timestamp.optional(), evidence: z.unknown(),
  }).strict(), value);
  const evidence = parseConsultationEvidence(input.evidence);
  const route = parseConsultationRequest(input.route);
  if (evidence.conversationVersion !== input.expectedConversationVersion ||
      evidence.queriedAt !== (input.queriedAt ?? null) || JSON.stringify(route) !== JSON.stringify(evidence.request) ||
      (evidence.schemaVersion === 3 && fingerprintInventoryEvidence(evidence) !== input.factFingerprint) ||
      (evidence.schemaVersion === 8 && (input.customerText !== renderMixedSourceReply(evidence) ||
        input.previewStatus !== mixedSourceStatus(evidence) || input.factFingerprint !== fingerprintMixedSourceEvidence(evidence)))) {
    throw new ReviewContractError();
  }
  return Object.freeze({ ...input, evidence, route }) as ReplaceGroundedPreviewInput;
}

export function parseConversationHistoryPage(input: unknown): ConversationHistoryPage {
  return parseClosed(conversationHistoryPage, input) as ConversationHistoryPage;
}

export function parseLoadSentProductAnchorsInput(input: unknown): LoadSentProductAnchorsInput {
  return parseClosed(loadSentProductAnchorsInput, input) as LoadSentProductAnchorsInput;
}

export function parseAutomaticReplyActivity(input: unknown): AutomaticReplyActivity {
  return parseClosed(automaticReplyActivity, input) as AutomaticReplyActivity;
}

export function parseAutomaticReplyActivities(
  input: unknown,
): readonly AutomaticReplyActivity[] {
  return parseClosed(
    z.array(automaticReplyActivity).max(200),
    input,
  ) as readonly AutomaticReplyActivity[];
}

export function parseSystemStatus(input: unknown): SystemStatus {
  return parseClosed(systemStatus, input) as SystemStatus;
}

export function parseRefreshInventoryPreviewInput(input: unknown): RefreshInventoryPreviewInput {
  return parseClosed(refreshInput, input) as RefreshInventoryPreviewInput;
}

export function parseReplaceStalePreviewInput(input: unknown): ReplaceStalePreviewInput {
  return parseClosed(replacementInput, input) as ReplaceStalePreviewInput;
}

export function parseRejectInventoryDraftInput(input: unknown): RejectInventoryDraftInput {
  return parseClosed(rejectionInput, input) as RejectInventoryDraftInput;
}
