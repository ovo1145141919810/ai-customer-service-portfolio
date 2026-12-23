import {profileMarker} from '../../customer-profiles/src/profile-page.js';
import { z } from "zod";

import {join} from "node:path";

import {currentInboundProcessing,inboundMutationNames,queueBusinessDialogueResultSchema,observeInboundProcessingStage,type QueueBusinessDialogueResult} from "../../messaging/src/inbound-processing-contracts.js";
import {parseQueueBusinessDialogueInput,type QueueBusinessDialogueInput} from "./contracts.js";
import type {CatalogueAnchor} from '../../product-knowledge/src/workbook-catalogue-contracts.js';
import {loadWorkbookCatalogue} from '../../product-knowledge/src/workbook-catalogue.js';
import {parseBusinessDialogueEvidence} from '../../auto-reply/src/business-dialogue.js';
import {companyFactsForSource,companyDialogueSourceStampFor} from '../../auto-reply/src/company-business-facts.js';
import {parseConsultationEvidence} from "../../product-knowledge/src/mixed-source-evidence.js";
import {boundPublicContext, sanitizePublicRequestText, productSelectionClarificationText} from "../../product-knowledge/src/public-reply-organizer.js";
import {parseSupportHelpEvidence,supportHelpText} from "../../auto-reply/src/support-help.js";
import {parseUnverifiedFactNoticeEvidence,unverifiedFactNoticeText} from "../../auto-reply/src/unverified-fact-notice.js";
import {companyCategorySourceStamp,renderCompanyCategoryReply} from "../../auto-reply/src/company-category-replies.js";
import {parsePurchaseHistoryStatusEvidence,purchaseHistoryStatusText} from "../../auto-reply/src/purchase-history-status.js";
import { createSandboxStyleLearner } from "../../sales-workspace/src/sandbox-employee-style.js";

import type { DeliveryUpdate } from "../../channel-contracts/src/whatsapp-contracts.js";
import {
  parseEvidenceSnapshot,
  parseInventoryEvidenceSnapshot,
  parseSentProductAnchor,
  parseSentProductAnchors,
  type SentProductAnchor,
  type EvidenceSnapshotV2,type EvidenceSnapshotV3,
} from "../../product-knowledge/src/contracts.js";
import type {AutoCountSentAnchor} from "../../inventory-agent/src/authoritative-inventory-consultation.js";
import type {
  DeliveryUpdateRepository,
  DeliveryUpdateResult,
} from "../../messaging/src/types.js";
import { DeliveryReceiptNotFoundError } from "../../messaging/src/types.js";
import type { ReviewActor } from "../../review-auth/src/supabase-review-auth.js";
import {
  parseApproveInventoryDraftInput,
  parseApproveGroundedDraftInput,
  parseReplaceGroundedPreviewInput,
  parseApproveInventoryDraftResult,
  parseAutomaticReplyActivities,
  parseConversationHistoryPage,
  parseFinalizeInventoryPreviewInput,
  parseFinalizeConsultationPreviewInput,
  parseFinalizeAuthoritativeInventoryPreviewInput,
  parseFinalizeAutomaticAuthoritativeInventoryPreviewInput,
  parseFinalizeAutomaticConsultationPreviewInput,
  parseFinalizeMissingFactNoticeInput,
  parseFinalizeSupportHelpInput,
  parseQueuePrivateAcknowledgementInput,
  parseFinalizeCompanyCategoryInput,
  parseFinalizePurchaseHistoryStatusInput,
  parseStartModelAttemptInput,
  parseFinishModelAttemptInput,
  parseFinalizeInventoryPreviewResult,
  parseLoadSentProductAnchorsInput,
  parseRefreshInventoryPreviewInput,
  parseReleaseInboundReservationInput,
  parseReleaseInboundReservationResult,
  parseReserveInboundEventInput,
  parseReserveInboundEventResult,
  parseRegisterInboundFailureInput,
  parseRegisterInboundFailureResult,
  parseRejectInventoryDraftInput,
  parseReplaceStalePreviewInput,
  parseReviewDetail,
  parseReviewQueueItems,
  type ApproveInventoryDraftInput,
  type ApproveGroundedDraftInput,
  type ReplaceGroundedPreviewInput,
  type ApproveInventoryDraftResult,
  type AutomaticReplyActivity,
  type ConversationHistoryPage,
  type FinalizeInventoryPreviewInput,
  type FinalizeConsultationPreviewInput,
  type FinalizeAuthoritativeInventoryPreviewInput,
  type FinalizeAutomaticAuthoritativeInventoryPreviewInput,
  type FinalizeAutomaticConsultationPreviewInput,
  type FinalizeMissingFactNoticeInput,
  type FinalizeSupportHelpInput,
  type QueuePrivateAcknowledgementInput,
  type FinalizeCompanyCategoryInput,
  type FinalizePurchaseHistoryStatusInput,
  type StartModelAttemptInput,
  type FinishModelAttemptInput,
  type ModelAttemptResult,
  type FinalizeInventoryPreviewResult,
  type LoadSentProductAnchorsInput,
  type PersistedInventoryRoute,
  type RegisterInboundFailureInput,
  type RegisterInboundFailureResult,
  type RefreshInventoryPreviewInput,
  type ReleaseInboundReservationInput,
  type ReleaseInboundReservationResult,
  type ReserveInboundEventInput,
  type ReserveInboundEventResult,
  type RejectInventoryDraftInput,
  type ReplaceStalePreviewInput,
  type ReviewDetail,
  type ReviewQueueItem,
} from "./contracts.js";
import type { SupabaseReviewClients } from "./supabase-clients.js";

export type ReviewStoreErrorCategory =
  | "store_unavailable"
  | "conflict"
  | "forbidden"
  | "not_found"
  | "invalid_response";

export class ReviewStoreError extends Error {
  constructor(readonly category: ReviewStoreErrorCategory) {
    super(category);
    this.name = "ReviewStoreError";
  }
}

export interface ReviewModelStore {
  loadConsultationMessages(input: {readonly requestId: string; readonly before: Date; readonly channelMessageId?: string; readonly includeCustomerMessageIds?:true;readonly excludeProfileReplies?:true}): Promise<readonly {readonly role: "user" | "assistant"; readonly content: string; readonly sourceMessageId?:string}[]>;
  approveGroundedDraft(actor: ReviewActor, input: ApproveGroundedDraftInput): Promise<ApproveInventoryDraftResult>;
  replaceGroundedPreview(actor: ReviewActor, accessToken: string, input: ReplaceGroundedPreviewInput): Promise<ReviewDetail>;
  loadRecentCustomerVisibleReplies(input:
    | {
        readonly kind: "inbound_request";
        readonly requestId: string;
        readonly before: string;
      }
    | {
        readonly kind: "conversation";
        readonly conversationId: string;
        readonly before: string;
      }
  ): Promise<readonly string[]>;
  finalizeConsultationPreview(input: FinalizeConsultationPreviewInput): Promise<FinalizeInventoryPreviewResult>;
  startModelAttempt(input: StartModelAttemptInput): Promise<ModelAttemptResult>;
  finishModelAttempt(input: FinishModelAttemptInput): Promise<ModelAttemptResult>;
  loadInboundGenerationContext(requestId: string, options?:{readonly requireAiAssist:true}): Promise<{ readonly conversationId: string; readonly conversationVersion: number }>;
  loadBusinessProject?(requestId:string):Promise<unknown>;
}

export interface ReviewStore extends DeliveryUpdateRepository, Partial<ReviewModelStore> {
  groundedAutomaticReady?(mode?: "unlimited" | "all_private"): Promise<boolean>;
  authoritativeInventoryReady?(): Promise<boolean>;
  finalizeAuthoritativeInventoryPreview?(input: FinalizeAuthoritativeInventoryPreviewInput): Promise<FinalizeInventoryPreviewResult>;
  finalizeAutomaticAuthoritativeInventoryPreview?(input: FinalizeAutomaticAuthoritativeInventoryPreviewInput): Promise<FinalizeInventoryPreviewResult>;
  finalizeAutomaticConsultationPreview?(input: FinalizeAutomaticConsultationPreviewInput): Promise<FinalizeInventoryPreviewResult>;
  unverifiedFactNoticeReady?(): Promise<boolean>;
  finalizeMissingFactNotice?(input: FinalizeMissingFactNoticeInput): Promise<FinalizeInventoryPreviewResult>;
  supportHelpReady?(): Promise<boolean>;
  finalizeSupportHelp?(input: FinalizeSupportHelpInput): Promise<FinalizeInventoryPreviewResult>;
  queuePrivateAcknowledgement?(input: QueuePrivateAcknowledgementInput): Promise<boolean>;
  queueBusinessDialogue?(input:QueueBusinessDialogueInput):Promise<boolean|QueueBusinessDialogueResult>;
  companyCategoryReady?(): Promise<boolean>;
  resolveCompanyContext?(requestId:string):Promise<{locale:"zh"|"en"|"ms";topic:string}|null>;
  finalizeCompanyCategory?(input: FinalizeCompanyCategoryInput): Promise<FinalizeInventoryPreviewResult>;
  purchaseHistoryStatusReady?(): Promise<boolean>;
  finalizePurchaseHistoryStatus?(input: FinalizePurchaseHistoryStatusInput): Promise<FinalizeInventoryPreviewResult>;
  loadKnowledgeTemplateFallback?(actor: ReviewActor, draftId: string): Promise<boolean>;
  reserveInboundEvent(input: ReserveInboundEventInput): Promise<ReserveInboundEventResult>;
  releaseInboundReservation(input: ReleaseInboundReservationInput): Promise<ReleaseInboundReservationResult>;
  finalizeInventoryPreview(input: FinalizeInventoryPreviewInput): Promise<FinalizeInventoryPreviewResult>;
  registerInboundFailure(input: RegisterInboundFailureInput): Promise<RegisterInboundFailureResult>;
  loadRecentCustomerVisibleReplies(input:
    | {
        readonly kind: "inbound_request";
        readonly requestId: string;
        readonly before: string;
      }
    | {
        readonly kind: "conversation";
        readonly conversationId: string;
        readonly before: string;
      }
  ): Promise<readonly string[]>;
  loadSentProductAnchors(
    input: LoadSentProductAnchorsInput,
  ): Promise<readonly SentProductAnchor[]>;
  loadSentInventoryAnchors?(input: LoadSentProductAnchorsInput): Promise<readonly AutoCountSentAnchor[]>;
  loadSentAnchors?(input: LoadSentProductAnchorsInput): Promise<{
    readonly anchors: readonly SentProductAnchor[];
    readonly inventoryAnchors: readonly AutoCountSentAnchor[];
    readonly catalogueAnchor?:CatalogueAnchor;
  }>;
  approveInventoryDraft(actor: ReviewActor, input: ApproveInventoryDraftInput): Promise<ApproveInventoryDraftResult>;
  listPending(actor: ReviewActor, accessToken: string): Promise<readonly ReviewQueueItem[]>;
  listAutomaticReplies(
    actor: ReviewActor,
    accessToken: string,
  ): Promise<readonly AutomaticReplyActivity[]>;
  getHistory(
    actor: ReviewActor,
    accessToken: string,
    draftId: string,
    offset: number,
  ): Promise<ConversationHistoryPage>;
  getDetail(actor: ReviewActor, accessToken: string, draftId: string): Promise<ReviewDetail>;
  refresh(actor: ReviewActor, accessToken: string, input: RefreshInventoryPreviewInput): Promise<ReviewDetail>;
  replaceStale(actor: ReviewActor, accessToken: string, input: ReplaceStalePreviewInput): Promise<ReviewDetail>;
  reject(actor: ReviewActor, input: RejectInventoryDraftInput): Promise<{ readonly status: "rejected" }>;
}

type InventoryAnchorLoader = {
  loadSentInventoryAnchors(input: LoadSentProductAnchorsInput): Promise<readonly AutoCountSentAnchor[]>;
};

const uuid = z.uuid();
const timestamp = z.iso.datetime({ offset: true });
const finalizationRow = z.object({
  conversation_id: uuid,
  draft_id: uuid,
  delivery_id: uuid.nullable(),
  duplicate: z.boolean(),
  review_status: z.enum(["pending_review", "superseded", "automatic_queued"]),
}).strict();
const inboundFailureRow = z.object({
  conversation_id: uuid,
  duplicate: z.boolean(),
}).strict();
const reservationRow = z.object({
  status: z.enum(["reserved", "duplicate", "in_progress"]),
}).strict();
const reservationReleaseRow = z.object({
  status: z.enum(["released", "completed", "missing", "lease_lost"]),
}).strict();
const approvalRow = z.object({
  draft_id: uuid,
  delivery_id: uuid,
  state: z.literal("queued"),
}).strict();
const mutationRow = z.object({
  draft_id: uuid,
  conversation_version: z.number().int().positive(),
}).strict();
const rejectionRow = z.object({
  draft_id: uuid,
  status: z.literal("rejected"),
}).strict();
const deliveryUpdateRow = z.object({
  delivery_id: uuid,
  state: z.enum(["accepted", "delivered", "read", "failed", "uncertain"]),
}).strict();
const rawDraftBase = z.object({
  id: uuid,
  source_message_id: uuid,
  conversation_id: uuid,
  conversation_version: z.number().int().positive(),
  content: z.string().min(1).max(4_096),
  reply_language: z.enum(["zh", "en", "ms"]),
  route_action: z.enum(["inventory_search", "product_consultation", "too_many_products", "unsupported"]),
  query_keywords: z.array(z.string().min(2).max(80)).max(5),
  preview_status: z.enum(["reply_ready", "clarification_required", "human_required"]),
  status: z.literal("pending_review"),
  fact_fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  queried_at: timestamp.nullable(),
  draft_kind: z.enum(["inventory", "knowledge", "mixed", "clarification"]).default("inventory"),
  created_at: timestamp,
  conversations: z.object({
    assigned_to: uuid.nullable(),
    version: z.number().int().positive(),
  }).strict(),
}).strict();
const rawDraft = rawDraftBase.extend({
  source_metadata: z.array(z.unknown()).max(1).default([]),
  validated_at: timestamp.nullable().optional(),
}).strict().refine((value) =>
  value.route_action === "inventory_search"
    ? value.query_keywords.length >= 1
    : value.query_keywords.length === 0,
).superRefine((value, context) => {
  try {
    if (value.source_metadata.length === 0) {
      if (value.draft_kind !== "inventory" || value.route_action === "product_consultation") throw new Error();
      return;
    }
    const rawEvidence = value.source_metadata[0];
    const evidence = parseConsultationEvidence(rawEvidence);
    const queryTimeMatches = evidence.queriedAt === value.queried_at ||
      (evidence.queriedAt !== null && value.queried_at !== null &&
        Date.parse(evidence.queriedAt) === Date.parse(value.queried_at));
    if (value.query_keywords.length !== 0 || evidence.replyKind !== value.draft_kind ||
        evidence.locale !== value.reply_language || evidence.conversationVersion !== value.conversation_version ||
        evidence.request.action !== value.route_action || !queryTimeMatches) throw new Error();
  } catch { context.addIssue({ code: "custom", message: "invalid_reply_evidence" }); }
});
const rawMessage = z.object({ body_text: z.string().min(1).max(4_096) }).strict();
const contextEvent = z.object({ conversation_id: uuid.nullable() }).strict();
const recentRepliesInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("inbound_request"),
    requestId: uuid,
    before: timestamp,
  }).strict(),
  z.object({
    kind: z.literal("conversation"),
    conversationId: uuid,
    before: timestamp,
  }).strict(),
]);
const rawHistoryMessage = z.object({
  id: uuid,
  direction: z.enum(["inbound", "outbound"]),
  sender_kind: z.enum(["customer", "staff", "system"]),
  body_text: z.string().min(1).max(4_096),
  occurred_at: timestamp,
}).strict();
const rawSentAnchorMessage = z.object({
  id: uuid,
  conversation_id: uuid,
  body_text: z.string().min(1).max(4_096),
  occurred_at: timestamp,
  outbound_deliveries: z.array(z.object({
    state: z.enum(["accepted", "delivered", "read"]),
    drafts: z.object({ source_metadata: z.unknown() }).strict(),
  }).strict()).min(1),
}).strict();
// Protected replies must stay hidden. Only a reproducible public recommendation can supply a product name.
function recommendationMarker(metadata:unknown,content:string){
  if(!Array.isArray(metadata)||metadata.length!==1)return;
  try{
    const saved=parseBusinessDialogueEvidence(metadata[0]),proof=saved.catalogue;
    if(!proof?.requested.includes('recommendation')||proof.missing.length||saved.text!==content||saved.humanQuestions.length||
      !saved.answerParts?.parts.every(p=>p.source==='workbook'&&p.status==='answered'&&p.catalogueRow===proof.document.row))return;
    const catalogue=loadWorkbookCatalogue(process.cwd());
    if(catalogue?.sourceSha256!==proof.sourceSha256)return;
    const rendered=catalogue.renderReply({locale:proof.locale,selections:[{document:proof.document,requested:proof.requested}]});
    if(rendered?.text===content)return `[Catalogue recommendation: ${proof.document.publicName}]`;
  }catch{/* Missing or inconsistent evidence cannot restore a protected turn. */}
}
function isNeutralSupportHelp(evidence:unknown,content:string):boolean {
  try{if((evidence as {schemaVersion?:unknown})?.schemaVersion===6)return content===purchaseHistoryStatusText(parsePurchaseHistoryStatusEvidence(evidence).locale);}catch{return false;}
  try{const parsed=parseSupportHelpEvidence(evidence);return content===supportHelpText(parsed.locale,parsed.intent);}catch{return false;}
}
function sentAnchorEvidence(value:unknown,content:string,kind:'inventory'|'knowledge'):unknown{
  if(value&&typeof value==='object'&&'schemaVersion' in value&&value.schemaVersion===9){
    const business=parseBusinessDialogueEvidence(value);
    if(business.text!==content)throw Error('changed_sent_reply');
    const proofs=[...(business.lookup?[business.lookup.evidence]:[]),...(business.answerParts?.lookups?.map(q=>q.evidence)??[])];
    const matching=proofs.flatMap<EvidenceSnapshotV2|EvidenceSnapshotV3>(proof=>kind==='inventory'?proof.schemaVersion===3?[proof]:proof.schemaVersion===8?[proof.inventory]:[]:
      proof.schemaVersion===2?[proof]:proof.schemaVersion===8?[proof.knowledge]:[]);
    const ids=new Set(matching.flatMap(proof=>proof.schemaVersion===3?proof.results.flatMap(result=>result.kind==='resolved'?[result.product.productCode]:[]):
      proof.products.map(product=>product.productId)));
    // Multiple actual products require clarification; never silently select the last source query.
    return ids.size<=1?matching[0]??null:null;
  }
  return value;
}
function automaticProductEvidence(metadata:readonly unknown[],content:string){
  try{
    const productEvidence:NonNullable<AutomaticReplyActivity['productEvidence']>[number][]=[];
    let proofs:ReturnType<typeof parseConsultationEvidence>[],queriedAt:string|undefined;
    if((metadata[0] as {schemaVersion?:unknown})?.schemaVersion===9){
      const saved=parseBusinessDialogueEvidence(metadata[0]);if(saved.text!==content)throw Error('changed_reply');
      const source=companyDialogueSourceStampFor(saved)!;
      const companyFacts=companyFactsForSource(saved.sourceVersion)!;
      for(const fact of companyFacts)if(saved.sourceTopics.includes(fact.topic))productEvidence.push({source:'Company',
        productName:`Sandbox ${fact.topic.slice('company:'.length)}`,detail:fact.reply[saved.locale],checkedAt:source.verifiedAt});
      for(const proof of [...(saved.catalogue?[saved.catalogue]:[]),...(saved.answerParts?.catalogues??[])]){
        productEvidence.push(...Object.entries(proof.document.facts).map(([kind,text])=>({source:'Workbook' as const,
          productName:proof.document.publicName,detail:`${kind}: ${text} · ${proof.document.cells[kind as keyof typeof proof.document.cells]} · ${proof.document.references.join(', ')}`.slice(0,500),
          checkedAt:proof.checkedAt})));
      }
      proofs=[...(saved.lookup?[saved.lookup.evidence]:[]),...(saved.answerParts?.lookups?.map(q=>q.evidence)??[])];
    }else proofs=[parseConsultationEvidence(metadata[0])];
    for(const evidence of proofs){
    const inventory=evidence.schemaVersion===8?evidence.inventory:evidence.schemaVersion===3?evidence:undefined;
    const knowledge=evidence.schemaVersion===8?evidence.knowledge:evidence.schemaVersion===2?evidence:undefined;
    for(const result of inventory?.results??[])if(result.kind==='resolved')productEvidence.push({source:'AutoCount',
      productName:result.product.productName,detail:`${result.total} ${result.product.unit}`,checkedAt:result.queriedAt});
    for(const product of knowledge?.products??[])if(product.source?.kind==='sourceset')productEvidence.push({source:'SOURCESET',
      productName:(evidence.schemaVersion===8?evidence.knowledgeNames:knowledge?.candidates)?.find(name=>name.productId===product.productId)?.publicName??
        (knowledge?.products.length===1&&knowledge.request.action==='product_consultation'&&knowledge.request.products.length===1?
          knowledge.request.products[0]?.keyword??'Selected product':'Selected product'),
      detail:'Approved public product information',checkedAt:product.source.queriedAt});
      if(inventory?.queriedAt&&(!queriedAt||Date.parse(inventory.queriedAt)>Date.parse(queriedAt)))queriedAt=inventory.queriedAt;
    }
    return productEvidence.length?{productEvidence,...(queriedAt?{queriedAt}:{})}:{};
  }catch{return {};}
}
const rawAutomaticDelivery = z.object({
  state: z.enum([
    "queued",
    "sending",
    "accepted",
    "delivered",
    "read",
    "failed",
    "uncertain",
    "cancelled",
  ]),
  source: z.literal("automatic"),
  drafts: z.object({
    id:uuid.optional(),
    content: z.string().min(1).max(4_096),
    reply_language: z.enum(["zh", "en", "ms"]),
    queried_at: timestamp.nullable(),
    conversations: z.object({ assigned_to: uuid.nullable() }).strict(),
    source_message: z.object({body_text:z.string().max(4096)}).strict(),
  }).strict(),
}).strict();

const draftSelection = [
  "id",
  "source_message_id",
  "conversation_id",
  "conversation_version",
  "content",
  "reply_language",
  "route_action",
  "query_keywords",
  "preview_status",
  "status",
  "fact_fingerprint",
  "queried_at",
  "draft_kind",
  "created_at",
  "conversations!inner(assigned_to,version)",
].join(",");
const draftEvidenceSelection = `source_metadata,validated_at,${draftSelection}`;
const automaticDeliverySelection =
  "state,source,drafts!outbound_deliveries_draft_id_fkey!inner(id,content,reply_language,queried_at," +
  "conversations!inner(assigned_to)," +
  "source_message:messages!drafts_source_message_id_fkey(body_text))";

function hasOnlyPlainData(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertySymbols(value).length > 0) return false;
    return Object.entries(Object.getOwnPropertyDescriptors(value)).every(([key, descriptor]) =>
      key === "length" || (
        !descriptor.get && !descriptor.set && descriptor.enumerable === true && hasOnlyPlainData(descriptor.value)
      ));
  }
  if (Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every((descriptor) =>
    !descriptor.get && !descriptor.set && descriptor.enumerable === true && hasOnlyPlainData(descriptor.value));
}

function parseRaw<T>(schema: z.ZodType<T>, value: unknown): T {
  if (!hasOnlyPlainData(value)) throw new ReviewStoreError("invalid_response");
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ReviewStoreError("invalid_response");
  return parsed.data;
}

function databaseError(error: unknown): never {
  const code = error && typeof error === "object" && "code" in error
    ? String((error as { code?: unknown }).code)
    : "";
  if (code === "P0001" || code === "23505") throw new ReviewStoreError("conflict");
  if (code === "42501") throw new ReviewStoreError("forbidden");
  throw new ReviewStoreError("store_unavailable");
}

function rpcRow<T>(result: { data: unknown; error: unknown }, schema: z.ZodType<T>): T {
  if (result.error) return databaseError(result.error);
  const rows = parseRaw(z.array(schema).length(1), result.data);
  return rows[0]!;
}

function keywords(route: PersistedInventoryRoute): readonly string[] {
  return route.action === "inventory_search"
    ? route.products.map((product) => product.keyword)
    : [];
}

function persistedRoute(row: z.infer<typeof rawDraft>): PersistedInventoryRoute | import("../../product-knowledge/src/contracts.js").ConsultationRequest {
  if (row.source_metadata.length === 1) {
    const evidence = row.source_metadata[0];
    return parseConsultationEvidence(evidence).request;
  }
  if (row.route_action === "inventory_search") {
    return {
      action: "inventory_search",
      products: row.query_keywords.map((keyword) => ({ keyword })),
      replyLanguage: row.reply_language,
    };
  }
  if (row.route_action === "product_consultation") throw new ReviewStoreError("invalid_response");
  return { action: row.route_action, replyLanguage: row.reply_language };
}

function queueValue(row: z.infer<typeof rawDraft>): ReviewQueueItem {
  return {
    draftId: row.id,
    conversationId: row.conversation_id,
    conversationVersion: row.conversation_version,
    customerText: row.content,
    replyLanguage: row.reply_language,
    previewStatus: row.preview_status,
    status: row.status,
    ...(row.queried_at === null ? {} : { queriedAt: row.queried_at }),
    assignedTo: row.conversations.assigned_to,
    createdAt: row.created_at,
  };
}

function enforceActorRow(actor: ReviewActor, row: z.infer<typeof rawDraftBase>): void {
  if (actor.role === "agent" && row.conversations.assigned_to !== actor.id) {
    throw new ReviewStoreError("forbidden");
  }
}

export function createSupabaseReviewStore(options: {
  readonly clients: SupabaseReviewClients;
}): ReviewStore & ReviewModelStore & InventoryAnchorLoader {
  const learnDeliveredReply=createSandboxStyleLearner(options.clients.serviceClient,process.env);
  const reliableQueueMs = 12_000;
  function inboundRpc(name:string,args:Record<string,unknown>={}) {
    const context=currentInboundProcessing();
    if(!context||!inboundMutationNames.has(name))return options.clients.serviceClient.rpc(name,args);
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    const operation=options.clients.serviceClient.rpc("ri_mutate",{p_name:name,p_args:args,p_context:context}).abortSignal(controller.signal);
    const pending=Promise.race([operation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>{
      controller.abort();reject(new ReviewStoreError("store_unavailable"));
    },name==="n26_queue_business_dialogue" ? reliableQueueMs : 8_000);})]).then(result=>{
      const code=(result.error as {code?:unknown}|null)?.code;
      observeInboundProcessingStage(name,result.error?"store_error":"returned",typeof code==="string"&&/^[A-Z0-9_]{1,32}$/.test(code)?code:null);
      return result;
    },error=>{observeInboundProcessingStage(name,"unavailable","STORE_UNAVAILABLE");throw error;}).finally(()=>clearTimeout(timer));
    // The reliable RPC owns its abort timer, including SDK pre-fetch waits.
    const compatible=Object.assign(pending,{abortSignal:(_signal:AbortSignal)=>compatible});
    return compatible as unknown as ReturnType<typeof options.clients.serviceClient.rpc>;
  }
  async function loadSentAnchorRows(inputValue: LoadSentProductAnchorsInput) {
    const input = parseLoadSentProductAnchorsInput(inputValue);
    const cutoff = new Date(new Date(input.before).getTime() - 30 * 60_000).toISOString();
    const result = await options.clients.serviceClient.from("messages")
      .select("id,conversation_id,body_text,occurred_at," +
        "outbound_deliveries!inner(state,drafts!outbound_deliveries_draft_id_fkey!inner(source_metadata))")
      .eq("conversation_id", input.conversationId)
      .eq("direction", "outbound")
      .eq("sender_kind", "system")
      .in("outbound_deliveries.state", ["accepted", "delivered", "read"])
      .gte("occurred_at", cutoff)
      .lt("occurred_at", input.before)
      .order("occurred_at", {ascending: false})
      .order("id", {ascending: false})
      .limit(6);
    if (result.error) databaseError(result.error);
    const rows=parseRaw(z.array(rawSentAnchorMessage).max(6), result.data);
    if(rows.some(row=>row.conversation_id!==input.conversationId||Date.parse(row.occurred_at)<Date.parse(cutoff)||
      Date.parse(row.occurred_at)>=Date.parse(input.before)))throw new ReviewStoreError('invalid_response');
    return rows;
  }

  function productAnchorsFromRows(rows: readonly z.infer<typeof rawSentAnchorMessage>[]): readonly SentProductAnchor[] {
    const anchors: SentProductAnchor[] = [];
    for (const row of rows) {
      // A newer reply without a trustworthy typed anchor supersedes older lists.
      if (row.outbound_deliveries.length !== 1) break;
      const metadata = row.outbound_deliveries[0]!.drafts.source_metadata;
      if (!Array.isArray(metadata) || metadata.length !== 1) break;
      if(isNeutralSupportHelp(metadata[0],row.body_text))continue;
      try {
        let saved=sentAnchorEvidence(metadata[0],row.body_text,'knowledge');
        if(saved&&typeof saved==='object'&&'schemaVersion' in saved&&saved.schemaVersion===8){
          const mixed=parseConsultationEvidence(saved);if(mixed.schemaVersion===8)saved=mixed.knowledge;
        }
        if((saved as {schemaVersion?:unknown})?.schemaVersion===4){
          const notice=parseUnverifiedFactNoticeEvidence(saved);
          if(row.body_text!==unverifiedFactNoticeText(notice.locale))break;
          anchors.push(parseSentProductAnchor({conversationId:row.conversation_id,messageId:row.id,sentAt:row.occurred_at,
            candidates:[],selectedProductId:notice.productId}));
          continue;
        }
        const evidence = parseEvidenceSnapshot(saved);
        if(evidence.schemaVersion===2 && evidence.replyKind==="clarification" && evidence.products.length===0 &&
          evidence.candidates.length===0 && evidence.selection.length===0 && evidence.missing.length===1 &&
          evidence.missing[0]==="product_selection" && evidence.request.action==="product_consultation" &&
          evidence.request.needs.length===0 && evidence.request.products.length===1 &&
          evidence.request.products[0]!.keyword===null && typeof evidence.request.products[0]!.reference==="number" &&
          row.body_text===productSelectionClarificationText(evidence.locale))continue;
        const selectedProductId = evidence.products.length === 1 &&
          (evidence.candidates.length === 0 || evidence.candidates.some((candidate) =>
            candidate.productId === evidence.products[0]!.productId))
          ? evidence.products[0]!.productId
          : null;
        anchors.push(parseSentProductAnchor({
          conversationId: row.conversation_id,
          messageId: row.id,
          sentAt: row.occurred_at,
          candidates: evidence.schemaVersion === 1 ? evidence.candidates : evidence.candidates.map(candidate => ({...candidate, articleId: null, articleVersion: null})),
          selectedProductId,
        }));
      } catch {
        break;
      }
    }
    return parseSentProductAnchors(anchors);
  }

  function inventoryAnchorsFromRows(rows: readonly z.infer<typeof rawSentAnchorMessage>[]): readonly AutoCountSentAnchor[] {
    const anchors: AutoCountSentAnchor[] = [];
    for (const row of rows) {
      // An untyped/newer reply must not authorize an older AutoCount selection.
      if (row.outbound_deliveries.length !== 1) break;
      const metadata = row.outbound_deliveries[0]!.drafts.source_metadata;
      if (!Array.isArray(metadata) || metadata.length !== 1) break;
      if(isNeutralSupportHelp(metadata[0],row.body_text))continue;
      try {
        let saved=sentAnchorEvidence(metadata[0],row.body_text,'inventory');
        if(saved&&typeof saved==='object'&&'schemaVersion' in saved&&saved.schemaVersion===8){
          const mixed=parseConsultationEvidence(saved);if(mixed.schemaVersion===8)saved=mixed.inventory;
        }
        const evidence = parseInventoryEvidenceSnapshot(saved);
        if (evidence.results.length !== 1) break;
        const result = evidence.results[0]!;
        const candidates = result.kind === "resolved" ? [result.product] :
          result.kind === "candidates" ? result.candidates : [];
        if (candidates.length === 0) break;
        anchors.push(Object.freeze({source: "autocount", conversationId: row.conversation_id,
          messageId: row.id, sentAt: row.occurred_at, candidates,
          selectedProductCode: result.kind === "resolved" ? result.product.productCode : null}));
      } catch { break; }
    }
    return Object.freeze(anchors);
  }

  async function readAuthorizedDrafts(
    actor: ReviewActor,
    visibleRows: readonly z.infer<typeof rawDraftBase>[],
  ): Promise<z.infer<typeof rawDraft>[]> {
    if (visibleRows.length === 0) return [];
    for (const row of visibleRows) enforceActorRow(actor, row);
    // The user-scoped query proves access before protected server-only evidence is read.
    const result = await options.clients.serviceClient.from("drafts")
      .select(draftEvidenceSelection)
      .in("id", visibleRows.map((row) => row.id))
      .eq("status", "pending_review")
      .limit(visibleRows.length);
    if (result.error) databaseError(result.error);
    const rows = parseRaw(z.array(rawDraft).max(200), result.data);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const visibleIds = new Set(visibleRows.map((row) => row.id));
    if (byId.size !== rows.length || rows.some((row) => !visibleIds.has(row.id))) {
      throw new ReviewStoreError("invalid_response");
    }
    return visibleRows.flatMap((visible) => {
      const row = byId.get(visible.id);
      if (!row) return [];
      if (row.conversation_id !== visible.conversation_id ||
          row.fact_fingerprint !== visible.fact_fingerprint) {
        throw new ReviewStoreError("invalid_response");
      }
      enforceActorRow(actor, row);
      if (row.conversation_version !== visible.conversation_version ||
          row.conversations.version !== visible.conversations.version) return [];
      return [row];
    });
  }

  async function getDetail(
    actor: ReviewActor,
    accessToken: string,
    draftId: string,
  ): Promise<ReviewDetail> {
    const parsedDraftId = uuid.safeParse(draftId);
    if (!parsedDraftId.success) throw new ReviewStoreError("not_found");
    const client = options.clients.forUser(accessToken);
    const draftResult = await client
      .from("drafts")
      .select(draftSelection)
      .eq("id", parsedDraftId.data)
      .eq("status", "pending_review")
      .maybeSingle();
    if (draftResult.error) databaseError(draftResult.error);
    if (draftResult.data === null) throw new ReviewStoreError("not_found");
    const visible = parseRaw(rawDraftBase, draftResult.data);
    const [row] = await readAuthorizedDrafts(actor, [visible]);
    if (!row) throw new ReviewStoreError("not_found");

    const messageResult = await client
      .from("messages")
      .select("body_text")
      .eq("id", row.source_message_id)
      .eq("conversation_id", row.conversation_id)
      .eq("direction", "inbound")
      .maybeSingle();
    if (messageResult.error) databaseError(messageResult.error);
    if (messageResult.data === null) throw new ReviewStoreError("not_found");
    const message = parseRaw(rawMessage, messageResult.data);

    return parseReviewDetail({
      ...queueValue(row),
      customerMessage: message.body_text,
      route: persistedRoute(row),
      factFingerprint: row.fact_fingerprint,
      ...(row.validated_at == null ? {} : { validatedAt: row.validated_at }),
      ...(row.source_metadata.length === 0 ? {} : { evidence: row.source_metadata[0] }),
    });
  }

  const store: ReviewStore & ReviewModelStore & InventoryAnchorLoader = {
    async authoritativeInventoryReady() {
      try {
        const result = await inboundRpc("n10_authoritative_inventory_ready", {})
          .abortSignal(AbortSignal.timeout(5_000));
        return result.error === null && result.data === true;
      } catch { return false; }
    },
    async unverifiedFactNoticeReady() {
      try {
        const result = await inboundRpc("n11_partial_fact_notice_ready", {})
          .abortSignal(AbortSignal.timeout(5_000));
        return result.error === null && result.data === true;
      } catch { return false; }
    },
    async companyCategoryReady() {
      try {
        const result=await inboundRpc("n14_company_category_ready",{p_source_hash:companyCategorySourceStamp.sourceHash})
          .abortSignal(AbortSignal.timeout(5_000));
        return result.error===null&&result.data===true;
      } catch {return false;}
    },
    async supportHelpReady() {
      try {
        const result=await inboundRpc("n12_support_help_ready",{})
          .abortSignal(AbortSignal.timeout(5_000));
        return result.error===null&&result.data===true;
      } catch {return false;}
    },
    async purchaseHistoryStatusReady() {
      try {
        const result=await inboundRpc("n13_purchase_history_status_ready",{})
          .abortSignal(AbortSignal.timeout(5_000));
        return result.error===null&&result.data===true;
      } catch {return false;}
    },
    async groundedAutomaticReady(mode) {
      try {
        const result = await inboundRpc(mode === "all_private" ? "n9_private_automatic_ready" : mode === "unlimited" ? "n8_grounded_unlimited_ready" : "n7_grounded_automatic_ready", {})
          .abortSignal(AbortSignal.timeout(5_000));
        return result.error === null && result.data === true;
      } catch { return false; }
    },
    async loadKnowledgeTemplateFallback(actor, draftId) {
      if (!uuid.safeParse(draftId).success) throw new ReviewStoreError("not_found");
      const result = await inboundRpc("pk_get_reply_preview_metadata", { p_actor_id: actor.id, p_draft_id: draftId });
      if (result.error) databaseError(result.error);
      return parseRaw(z.boolean(), result.data);
    },
    async approveGroundedDraft(actor, inputValue) {
      const input = parseApproveGroundedDraftInput(inputValue);
      const result = await inboundRpc("pk_approve_grounded_draft", { p_actor_id: actor.id, p_input: input });
      const row = rpcRow(result, approvalRow);
      return parseApproveInventoryDraftResult({ draftId: row.draft_id, deliveryId: row.delivery_id, state: row.state });
    },
    async replaceGroundedPreview(actor, accessToken, inputValue) {
      const input = parseReplaceGroundedPreviewInput(inputValue);
      const result = await inboundRpc("pk_replace_grounded_preview", {
        p_actor_id: actor.id, p_draft_id: input.draftId, p_expected_conversation_version: input.expectedConversationVersion,
        p_preview: { route: input.route, previewStatus: input.previewStatus, customerText: input.customerText,
          factFingerprint: input.factFingerprint, queriedAt: input.queriedAt ?? null, evidence: input.evidence },
      });
      const row = rpcRow(result, mutationRow);
      return getDetail(actor, accessToken, row.draft_id);
    },
    async loadBusinessProject(requestId) {
      const result=await inboundRpc("n26_business_project",{p_request_id:uuid.parse(requestId)}).abortSignal(AbortSignal.timeout(8_000));
      if(result.error)databaseError(result.error);
      return result.data;
    },
    async loadInboundGenerationContext(requestId, guard) {
      const parsedId = uuid.safeParse(requestId);
      if (!parsedId.success) throw new ReviewStoreError("invalid_response");
      const result = await options.clients.serviceClient.from("inbound_events")
        .select("conversation_id,reserved_conversation_version").eq("request_id", parsedId.data).eq("status", "received").maybeSingle();
      if (result.error) databaseError(result.error);
      const row = parseRaw(z.object({ conversation_id: uuid, reserved_conversation_version: z.number().int().positive() }).strict(), result.data);
      if(guard?.requireAiAssist){
        const current=await options.clients.serviceClient.from("conversations").select("mode,status,version").eq("id",row.conversation_id).maybeSingle();
        if(current.error)databaseError(current.error);
        const conversation=parseRaw(z.object({mode:z.enum(["ai_assist","human_only"]),status:z.string(),version:z.number().int().positive()}).strict(),current.data);
        if(conversation.mode!=="ai_assist"||conversation.status==="closed"||conversation.version!==row.reserved_conversation_version)
          throw new ReviewStoreError("conflict");
      }
      return Object.freeze({ conversationId: row.conversation_id, conversationVersion: row.reserved_conversation_version });
    },
    async startModelAttempt(inputValue) {
      const input = parseStartModelAttemptInput(inputValue);
      const result = await inboundRpc("pk_start_model_attempt", { p_input: input });
      return rpcRow(result, z.object({ status: z.enum(["recorded", "already_finished"]) }).strict());
    },
    async finishModelAttempt(inputValue) {
      const input = parseFinishModelAttemptInput(inputValue);
      const result = await inboundRpc("pk_finish_model_attempt", { p_input: input });
      return rpcRow(result, z.object({ status: z.enum(["recorded", "already_finished"]) }).strict());
    },
    async finalizeConsultationPreview(inputValue) {
      const input = parseFinalizeConsultationPreviewInput(inputValue);
      const result = await inboundRpc("pk_finalize_consultation_preview", { p_input: input });
      const row = rpcRow(result, finalizationRow);
      if (row.delivery_id !== null || row.review_status === "automatic_queued") throw new ReviewStoreError("invalid_response");
      return parseFinalizeInventoryPreviewResult({ conversationId: row.conversation_id, draftId: row.draft_id,
        duplicate: row.duplicate, reviewStatus: row.review_status });
    },
    async finalizeAuthoritativeInventoryPreview(inputValue) {
      const input = parseFinalizeAuthoritativeInventoryPreviewInput(inputValue);
      const result = await inboundRpc("pk_finalize_consultation_preview", {p_input: input});
      const row = rpcRow(result, finalizationRow);
      if (row.delivery_id !== null || row.review_status === "automatic_queued") throw new ReviewStoreError("invalid_response");
      return parseFinalizeInventoryPreviewResult({conversationId: row.conversation_id, draftId: row.draft_id,
        duplicate: row.duplicate, reviewStatus: row.review_status});
    },
    async finalizeAutomaticAuthoritativeInventoryPreview(inputValue) {
      const input = parseFinalizeAutomaticAuthoritativeInventoryPreviewInput(inputValue);
      const result = await inboundRpc(input.recipientScope
        ? "n9_finalize_private_consultation_preview" : "n8_finalize_unlimited_consultation_preview", {p_input: input});
      const row = rpcRow(result, finalizationRow);
      return parseFinalizeInventoryPreviewResult({conversationId: row.conversation_id, draftId: row.draft_id,
        ...(row.delivery_id === null ? {} : {deliveryId: row.delivery_id}), duplicate: row.duplicate,
        reviewStatus: row.review_status});
    },
    async finalizeAutomaticConsultationPreview(inputValue) {
      const input = parseFinalizeAutomaticConsultationPreviewInput(inputValue);
      const result = await inboundRpc(input.recipientScope ? "n9_finalize_private_consultation_preview" : input.dailyLimit === "unlimited"
        ? "n8_finalize_unlimited_consultation_preview" : "n7_finalize_consultation_preview", { p_input: input });
      const row = rpcRow(result, finalizationRow);
      if (row.review_status === "automatic_queued" && input.decision !== "automatic") throw new ReviewStoreError("invalid_response");
      return parseFinalizeInventoryPreviewResult({ conversationId: row.conversation_id, draftId: row.draft_id,
        ...(row.delivery_id === null ? {} : { deliveryId: row.delivery_id }), duplicate: row.duplicate, reviewStatus: row.review_status });
    },
    async finalizeMissingFactNotice(inputValue) {
      const input = parseFinalizeMissingFactNoticeInput(inputValue);
      const result = await inboundRpc("n11_finalize_private_missing_fact_notice", { p_input: input });
      const row = rpcRow(result, finalizationRow);
      return parseFinalizeInventoryPreviewResult({ conversationId: row.conversation_id, draftId: row.draft_id,
        ...(row.delivery_id === null ? {} : { deliveryId: row.delivery_id }), duplicate: row.duplicate,
        reviewStatus: row.review_status });
    },
    async finalizeCompanyCategory(inputValue) {
      const input=parseFinalizeCompanyCategoryInput(inputValue);
      const result=await inboundRpc("n14_finalize_private_company_category",{p_input:{...input,customerText:renderCompanyCategoryReply(input.topic,input.locale)}});
      const row=rpcRow(result,finalizationRow);
      return parseFinalizeInventoryPreviewResult({conversationId:row.conversation_id,draftId:row.draft_id,
        ...(row.delivery_id===null?{}:{deliveryId:row.delivery_id}),duplicate:row.duplicate,reviewStatus:row.review_status});
    },
    async resolveCompanyContext(requestId) {
      const result=await inboundRpc("n21_company_context",{p_request_id:parseRaw(uuid,requestId)});
      if(result.error)databaseError(result.error);
      return parseRaw(z.object({locale:z.enum(["zh","en","ms"]),topic:z.string().min(1).max(120)}).strict().nullable(),result.data);
    },
    async finalizeSupportHelp(inputValue) {
      const input=parseFinalizeSupportHelpInput(inputValue);
      const result=await inboundRpc("n12_finalize_private_support_help",{p_input:input});
      const row=rpcRow(result,finalizationRow);
      return parseFinalizeInventoryPreviewResult({conversationId:row.conversation_id,draftId:row.draft_id,
        ...(row.delivery_id===null?{}:{deliveryId:row.delivery_id}),duplicate:row.duplicate,reviewStatus:row.review_status});
    },
    async queuePrivateAcknowledgement(inputValue) {
      const input=parseQueuePrivateAcknowledgementInput(inputValue);
      const result=await inboundRpc(input.conversationIntent ? "n25_queue_conversation_reply" : "n15_queue_private_acknowledgement",{p_input:input}).abortSignal(AbortSignal.timeout(8_000));
      if(result.error || typeof result.data!=="boolean")throw new ReviewStoreError("store_unavailable");
      return result.data;
    },
    async queueBusinessDialogue(inputValue){
      const input=parseQueueBusinessDialogueInput(inputValue);
      const result=await inboundRpc("n26_queue_business_dialogue",{p_input:input}).abortSignal(AbortSignal.timeout(8_000));
      if(result.error)throw new ReviewStoreError("store_unavailable");
      if(currentInboundProcessing()){
        const parsed=queueBusinessDialogueResultSchema.safeParse(result.data);
        if(!parsed.success)throw new ReviewStoreError("invalid_response");
        return parsed.data;
      }
      if(typeof result.data!=="boolean")throw new ReviewStoreError("invalid_response");
      return result.data;
    },
    async finalizePurchaseHistoryStatus(inputValue) {
      const input=parseFinalizePurchaseHistoryStatusInput(inputValue);
      const result=await inboundRpc("n13_finalize_private_purchase_history_status",{p_input:input});
      const row=rpcRow(result,finalizationRow);
      return parseFinalizeInventoryPreviewResult({conversationId:row.conversation_id,draftId:row.draft_id,
        ...(row.delivery_id===null?{}:{deliveryId:row.delivery_id}),duplicate:row.duplicate,reviewStatus:row.review_status});
    },
    async applyDeliveryUpdate(update: DeliveryUpdate): Promise<DeliveryUpdateResult> {
      const providerOnly = (update.state === "delivered" || update.state === "read") &&
        update.deliveryId === undefined;
      let result: { data: unknown; error: unknown };
      try {
        // Finish before the connector's five-second receipt report deadline.
        result = await (providerOnly
          ? inboundRpc("n5_apply_delivery_receipt", {
            p_provider_message_id: update.providerMessageId,
            p_state: update.state,
          })
          : inboundRpc("n5_apply_delivery_update", {
            p_delivery_id: update.deliveryId,
            p_state: update.state,
            p_provider_message_id: "providerMessageId" in update
              ? update.providerMessageId
              : null,
            p_error_category: "errorCategory" in update
              ? update.errorCategory
              : null,
          })).abortSignal(AbortSignal.timeout(4_000));
      } catch {
        throw new ReviewStoreError("store_unavailable");
      }
      if (
        providerOnly &&
        result.error &&
        typeof result.error === "object" &&
        "code" in result.error &&
        "message" in result.error &&
        String(result.error.code) === "P0001" &&
        String(result.error.message) === "delivery_receipt_not_found"
      ) {
        throw new DeliveryReceiptNotFoundError();
      }
      const row = rpcRow(result, deliveryUpdateRow);
      if (!providerOnly && row.delivery_id !== update.deliveryId) {
        throw new ReviewStoreError("invalid_response");
      }
      if (row.state === "delivered" || row.state === "read") {
        void learnDeliveredReply?.(row.delivery_id).catch(()=>console.warn("WhatsApp plugin delivery pending"));
      }
      return { id: row.delivery_id, state: row.state };
    },

    async reserveInboundEvent(inputValue) {
      const input = parseReserveInboundEventInput(inputValue);
      const result = await inboundRpc("n5_reserve_inbound_event", {
        p_request_id: input.requestId,
        p_channel_message_id: input.channelMessageId,
        p_authorization_jid: input.authorizationJid,
        p_chat_jid: input.chatJid,
        p_body_text: input.bodyText,
        p_occurred_at: input.occurredAt,
      });
      const row = rpcRow(result, reservationRow);
      return parseReserveInboundEventResult({ status: row.status });
    },

    async loadConsultationMessages(inputValue) {
      if (!(inputValue.before instanceof Date) || !Number.isFinite(inputValue.before.getTime())) throw new ReviewStoreError("not_found");
      const input = parseRaw(z.object({requestId: uuid, before: timestamp,channelMessageId:z.string().min(1).max(256).optional(),includeCustomerMessageIds:z.literal(true).optional(),excludeProfileReplies:z.literal(true).optional()}).strict(),
        {...inputValue, before: inputValue.before.toISOString()});
      const generation = await this.loadInboundGenerationContext(input.requestId);
      const before = new Date(input.before).getTime(), cutoff = before - 30 * 60 * 1000;
      let receivedBefore:string|undefined;
      if(input.channelMessageId){
        const current=await options.clients.serviceClient.from("messages").select("received_at")
          .eq("conversation_id",generation.conversationId).eq("direction","inbound")
          .eq("channel_message_id",input.channelMessageId).eq("occurred_at",input.before).maybeSingle();
        if(current.error)databaseError(current.error);
        if(current.data!==null)receivedBefore=parseRaw(z.object({received_at:timestamp}).strict(),current.data).received_at;
      }
      const receiptOrder=(value:string|undefined)=>value===undefined?0:
        Date.parse(value)*1000+Number((value.match(/\.(\d+)/u)?.[1]??"").padEnd(6,"0").slice(3,6));
      const rows = [];
      for (const direction of ["inbound", "outbound"] as const) {
        const proof=direction==="outbound"&&input.excludeProfileReplies&&input.includeCustomerMessageIds
          ? ",drafts!outbound_deliveries_draft_id_fkey(source_metadata)" : "";
        let query = options.clients.serviceClient.from("messages")
          .select(`id,conversation_id,direction,sender_kind,body_text,occurred_at,received_at,outbound_deliveries${direction === "outbound" ? "!inner" : ""}(state${proof})`)
          .eq("conversation_id", generation.conversationId).eq("direction", direction)
          .eq("message_type", "text").neq("body_text", "");
        query = direction === "inbound" ? query.eq("sender_kind", "customer") :
          query.in("sender_kind", ["staff", "system"]).in("outbound_deliveries.state", ["accepted", "delivered", "read"]);
        query = direction==="inbound"&&receivedBefore ? query.lte("occurred_at",input.before)
          .or(`occurred_at.lt.${input.before},and(occurred_at.eq.${input.before},received_at.lt.${receivedBefore})`) :
          query.lt("occurred_at",input.before);
        const result = await query.gte("occurred_at", new Date(cutoff).toISOString())
          .order("occurred_at", {ascending: false}).order("received_at", {ascending: false}).order("id", {ascending: false}).limit(6);
        if (result.error) databaseError(result.error);
        rows.push(...parseRaw(z.array(z.object({id: uuid, conversation_id: uuid, direction: z.enum(["inbound", "outbound"]),
        sender_kind: z.enum(["customer", "staff", "system"]), body_text: z.string().min(1).max(4096), occurred_at: timestamp,received_at:timestamp.optional(),
          outbound_deliveries: z.array(z.object({state: z.string(),drafts:z.object({source_metadata:z.unknown()}).strict().nullish()}).strict()).max(1)}).strict()).max(6), result.data));
      }
      let hiddenProfileReplies:readonly string[]=[];
      if(input.excludeProfileReplies){
        const ids=rows.filter(row=>row.direction==='outbound').map(row=>row.id);
        if(ids.length){
          const hidden=await options.clients.serviceClient.rpc('customer_profile_hidden_replies',{p_conversation_id:generation.conversationId,p_message_ids:ids})
            .abortSignal(AbortSignal.timeout(2000));
          if(hidden.error)databaseError(hidden.error);
          hiddenProfileReplies=parseRaw(z.array(uuid).max(6),hidden.data);
        }
      }
      // Financial worksheet and connector-side receipt storage are outside this export.
      const messages = rows.filter(row => {
        if(hiddenProfileReplies.includes(row.id)){
          const marker=row.sender_kind==='system'&&(profileMarker(row.body_text)??
            recommendationMarker(row.outbound_deliveries[0]?.drafts?.source_metadata,row.body_text));
          if(!marker)return false;
          row.body_text=marker;
        }
        const time = new Date(row.occurred_at).getTime();
        const earlier=time<before || time===before && row.direction==="inbound" && receivedBefore!==undefined &&
          row.received_at!==undefined && receiptOrder(row.received_at)<receiptOrder(receivedBefore);
        return row.conversation_id === generation.conversationId && time >= cutoff && earlier &&
          (row.direction === "inbound" && row.sender_kind === "customer" || row.direction === "outbound" && row.sender_kind !== "customer" &&
            row.outbound_deliveries.length === 1 && ["accepted", "delivered", "read"].includes(row.outbound_deliveries[0]!.state));
      }).sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime() ||
        receiptOrder(a.received_at)-receiptOrder(b.received_at)||a.id.localeCompare(b.id)).slice(-6)
        .map(row => ({role: row.direction === "inbound" ? "user" as const : "assistant" as const,id:row.id,
          content: sanitizePublicRequestText(row.body_text, []) ? row.body_text : (row.direction === "outbound" ? "[Reply content omitted]" : "")})).filter(m => m.content.length > 0);
      const bounded = boundPublicContext(messages.map(m => m.content), [], "stored");
      return Object.freeze(bounded.map((content, index) => Object.freeze({role: messages[index]!.role, content,
        ...(input.includeCustomerMessageIds&&messages[index]!.role==='user'?{sourceMessageId:messages[index]!.id}:{})})));
    },

    async loadRecentCustomerVisibleReplies(inputValue) {
      const parsed = recentRepliesInput.safeParse(inputValue);
      if (!parsed.success) throw new ReviewStoreError("not_found");
      let conversationId: string;
      if (parsed.data.kind === "inbound_request") {
        const eventResult = await options.clients.serviceClient
          .from("inbound_events")
          .select("conversation_id")
          .eq("request_id", parsed.data.requestId)
          .eq("status", "received")
          .maybeSingle();
        if (eventResult.error) databaseError(eventResult.error);
        if (eventResult.data === null) throw new ReviewStoreError("not_found");
        const event = parseRaw(contextEvent, eventResult.data);
        if (event.conversation_id === null) throw new ReviewStoreError("not_found");
        conversationId = event.conversation_id;
      } else {
        conversationId = parsed.data.conversationId;
      }

      const beforeTime = new Date(parsed.data.before).getTime();
      const cutoff = new Date(beforeTime - 30 * 60 * 1_000).toISOString();
      const messageResult = await options.clients.serviceClient
        .from("messages")
        .select("body_text")
        .eq("conversation_id", conversationId)
        .eq("direction", "outbound")
        .eq("sender_kind", "system")
        .gte("occurred_at", cutoff)
        .lt("occurred_at", parsed.data.before)
        .order("occurred_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(6);
      if (messageResult.error) databaseError(messageResult.error);
      return Object.freeze(parseRaw(z.array(rawMessage).max(6), messageResult.data)
        .map((message) => message.body_text));
    },

    async loadSentProductAnchors(inputValue) {
      return productAnchorsFromRows(await loadSentAnchorRows(inputValue));
    },

    async loadSentInventoryAnchors(inputValue) {
      return inventoryAnchorsFromRows(await loadSentAnchorRows(inputValue));
    },

    async loadSentAnchors(inputValue) {
      const rows = await loadSentAnchorRows(inputValue);
      let catalogueAnchor:CatalogueAnchor|undefined;
      for(const row of rows){
        if(row.outbound_deliveries.length!==1)break;
        const metadata=row.outbound_deliveries[0]!.drafts.source_metadata;
        if(!Array.isArray(metadata)||metadata.length!==1)break;
        if(isNeutralSupportHelp(metadata[0],row.body_text))continue;
        try{
          const saved=parseBusinessDialogueEvidence(metadata[0]);if(saved.text!==row.body_text)break;
          if(saved.catalogue)catalogueAnchor={row:saved.catalogue.document.row,sourceSha256:saved.catalogue.sourceSha256};
          if(saved.topic==='general'&&!saved.lookup&&!saved.answerParts?.parts.some(part=>part.source==='AutoCount'||part.source==='SOURCESET'||part.status==='clarify'))continue;
        }catch{/* Untyped messages cannot establish a catalogue anchor. */}
        break;
      }
      return { anchors: productAnchorsFromRows(rows), inventoryAnchors: inventoryAnchorsFromRows(rows),...(catalogueAnchor?{catalogueAnchor}:{}) };
    },

    async releaseInboundReservation(inputValue) {
      const input = parseReleaseInboundReservationInput(inputValue);
      const result = await inboundRpc("n5_release_inbound_reservation", {
        p_request_id: input.requestId,
        p_channel_message_id: input.channelMessageId,
      }).abortSignal(AbortSignal.timeout(8_000));
      const row = rpcRow(result, reservationReleaseRow);
      return parseReleaseInboundReservationResult({ status: row.status });
    },

    async finalizeInventoryPreview(inputValue) {
      const input = parseFinalizeInventoryPreviewInput(inputValue);
      const result = await inboundRpc("n6_finalize_inventory_preview", {
        p_request_id: input.requestId,
        p_channel_message_id: input.channelMessageId,
        p_authorization_jid: input.authorizationJid,
        p_chat_jid: input.chatJid,
        p_body_text: input.bodyText,
        p_occurred_at: input.occurredAt,
        p_model: input.model,
        p_prompt_version: input.promptVersion,
        p_reply_language: input.route.replyLanguage,
        p_route_action: input.route.action,
        p_query_keywords: keywords(input.route),
        p_preview_status: input.preview.status,
        p_content: input.preview.customerText,
        p_fact_fingerprint: input.factFingerprint,
        p_queried_at: input.preview.queriedAt ?? null,
        p_latency_ms: input.latencyMs,
        p_prompt_tokens: input.usage.promptTokens,
        p_completion_tokens: input.usage.completionTokens,
        p_total_tokens: input.usage.totalTokens,
        p_decision: input.decision,
        p_automatic_allowed_jids: input.automaticAllowedJids,
        p_arm_observed_at: input.armObservedAt ?? null,
        p_freshness_cutoff: input.freshnessCutoff ?? null,
      });
      const row = rpcRow(result, finalizationRow);
      return parseFinalizeInventoryPreviewResult({
        conversationId: row.conversation_id,
        draftId: row.draft_id,
        ...(row.delivery_id === null ? {} : { deliveryId: row.delivery_id }),
        duplicate: row.duplicate,
        reviewStatus: row.review_status,
      });
    },

    async registerInboundFailure(inputValue) {
      const input = parseRegisterInboundFailureInput(inputValue);
      const result = await inboundRpc("n5_register_inbound_failure", {
        p_request_id: input.requestId,
        p_channel_message_id: input.channelMessageId,
        p_authorization_jid: input.authorizationJid,
        p_chat_jid: input.chatJid,
        p_body_text: input.bodyText,
        p_occurred_at: input.occurredAt,
        p_error_category: input.errorCategory,
      }).abortSignal(AbortSignal.timeout(8_000));
      const row = rpcRow(result, inboundFailureRow);
      return parseRegisterInboundFailureResult({
        conversationId: row.conversation_id,
        duplicate: row.duplicate,
      });
    },

    async approveInventoryDraft(actor, inputValue) {
      const input = parseApproveInventoryDraftInput(inputValue);
      const result = await inboundRpc("n5_approve_inventory_draft", {
        p_actor_id: actor.id,
        p_draft_id: input.draftId,
        p_expected_conversation_version: input.expectedConversationVersion,
        p_expected_fact_fingerprint: input.expectedFactFingerprint,
        p_refreshed_content: input.refreshedContent,
        p_refreshed_queried_at: input.refreshedQueriedAt,
        p_allowed_jids: input.allowedJids,
      });
      const row = rpcRow(result, approvalRow);
      return parseApproveInventoryDraftResult({
        draftId: row.draft_id,
        deliveryId: row.delivery_id,
        state: row.state,
      });
    },

    async listPending(actor, accessToken) {
      const client = options.clients.forUser(accessToken);
      const result = await client
        .from("drafts")
        .select(draftSelection)
        .eq("status", "pending_review")
        .order("created_at", { ascending: true })
        .limit(200);
      if (result.error) databaseError(result.error);
      const rows = parseRaw(z.array(rawDraftBase).max(200), result.data);
      const currentRows = rows.filter(
        (row) => row.conversation_version === row.conversations.version,
      );
      const authorizedRows = await readAuthorizedDrafts(actor, currentRows);
      return parseReviewQueueItems(authorizedRows.map(queueValue));
    },

    async listAutomaticReplies(actor, accessToken) {
      const client = options.clients.forUser(accessToken);
      const result = await client
        .from("outbound_deliveries")
        .select(automaticDeliverySelection)
        .eq("source", "automatic")
        .order("queued_at", { ascending: false })
        .limit(200);
      if (result.error) databaseError(result.error);
      const rows = parseRaw(z.array(rawAutomaticDelivery).max(200), result.data);
      for (const row of rows) {
        if (
          actor.role === "agent" &&
          row.drafts.conversations.assigned_to !== actor.id
        ) {
          throw new ReviewStoreError("forbidden");
        }
      }
      // RLS proves the visible draft IDs before protected evidence is read server-side.
      const ids=[...new Set(rows.flatMap(row=>row.drafts.id?[row.drafts.id]:[]))];
      const evidenceById=new Map<string,{content:string;source_metadata:unknown[]}>();
      if(ids.length){
        const proof=await options.clients.serviceClient.from('drafts').select('id,content,source_metadata,conversations!inner(assigned_to)')
          .in('id',ids).limit(ids.length).abortSignal(AbortSignal.timeout(8_000));
        if(proof.error)databaseError(proof.error);
        const evidenceRows=parseRaw(z.array(z.object({id:uuid,content:z.string(),source_metadata:z.array(z.unknown()).max(1),
          conversations:z.object({assigned_to:uuid.nullable()}).strict()}).strict()).max(200),proof.data);
        for(const proofRow of evidenceRows){
          if(!ids.includes(proofRow.id)||evidenceById.has(proofRow.id))throw new ReviewStoreError('invalid_response');
          if(actor.role==='agent'&&proofRow.conversations.assigned_to!==actor.id)throw new ReviewStoreError('forbidden');
          evidenceById.set(proofRow.id,proofRow);
        }
      }
      return parseAutomaticReplyActivities(rows.map((row) => ({
        customerMessage: row.drafts.source_message.body_text||({zh:"[客户发送的媒体消息]",en:"[Media message from customer]",ms:"[Mesej media daripada pelanggan]"}[row.drafts.reply_language]),
        customerReply: row.drafts.content,
        language: row.drafts.reply_language,
        queriedAt: row.drafts.queried_at,
        deliveryState: row.state,
        investigationStatus:
          row.state === "failed" || row.state === "uncertain"
            ? "required" as const
            : "not_required" as const,
        ...(row.drafts.id&&evidenceById.get(row.drafts.id)?.content===row.drafts.content?
          automaticProductEvidence(evidenceById.get(row.drafts.id)!.source_metadata,row.drafts.content):{}),
      })));
    },

    getDetail,

    async getHistory(actor, accessToken, draftId, offset) {
      const parsedDraftId = uuid.safeParse(draftId);
      if (!parsedDraftId.success || !Number.isInteger(offset) || offset < 0 || offset > 99_999_999) {
        throw new ReviewStoreError("not_found");
      }
      const client = options.clients.forUser(accessToken);
      const draftResult = await client
        .from("drafts")
        .select(draftSelection)
        .eq("id", parsedDraftId.data)
        .eq("status", "pending_review")
        .maybeSingle();
      if (draftResult.error) databaseError(draftResult.error);
      if (draftResult.data === null) throw new ReviewStoreError("not_found");
      const visible = parseRaw(rawDraftBase, draftResult.data);
      const [draft] = await readAuthorizedDrafts(actor, [visible]);
      if (!draft) throw new ReviewStoreError("not_found");

      const messageResult = await client
        .from("messages")
        .select("id,direction,sender_kind,body_text,occurred_at")
        .eq("conversation_id", draft.conversation_id)
        .order("occurred_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + 50);
      if (messageResult.error) databaseError(messageResult.error);
      const rows = parseRaw(z.array(rawHistoryMessage).max(51), messageResult.data);
      const pageRows = rows.slice(0, 50).reverse();
      return parseConversationHistoryPage({
        items: pageRows.map((message) => ({
          id: message.id,
          direction: message.direction,
          senderKind: message.sender_kind,
          bodyText: message.body_text,
          occurredAt: message.occurred_at,
        })),
        nextOffset: rows.length > 50 ? offset + 50 : null,
      });
    },

    async refresh(actor, accessToken, inputValue) {
      const input = parseRefreshInventoryPreviewInput(inputValue);
      const result = await inboundRpc("n5_refresh_inventory_preview", {
        p_actor_id: actor.id,
        p_draft_id: input.draftId,
        p_expected_conversation_version: input.expectedConversationVersion,
        p_expected_fact_fingerprint: input.expectedFactFingerprint,
        p_content: input.customerText,
        p_queried_at: input.queriedAt ?? null,
      });
      const row = rpcRow(result, mutationRow);
      return getDetail(actor, accessToken, row.draft_id);
    },

    async replaceStale(actor, accessToken, inputValue) {
      const input = parseReplaceStalePreviewInput(inputValue);
      const result = await inboundRpc("n5_replace_stale_inventory_preview", {
        p_actor_id: actor.id,
        p_draft_id: input.draftId,
        p_expected_conversation_version: input.expectedConversationVersion,
        p_reply_language: input.route.replyLanguage,
        p_route_action: input.route.action,
        p_query_keywords: keywords(input.route),
        p_preview_status: input.previewStatus,
        p_content: input.customerText,
        p_fact_fingerprint: input.factFingerprint,
        p_queried_at: input.queriedAt ?? null,
      });
      const row = rpcRow(result, mutationRow);
      return getDetail(actor, accessToken, row.draft_id);
    },

    async reject(actor, inputValue) {
      const input = parseRejectInventoryDraftInput(inputValue);
      const result = await inboundRpc("n5_reject_inventory_draft", {
        p_actor_id: actor.id,
        p_draft_id: input.draftId,
        p_expected_conversation_version: input.expectedConversationVersion,
        p_comment: input.comment ?? null,
      });
      rpcRow(result, rejectionRow);
      return Object.freeze({ status: "rejected" as const });
    },
  };
  // AbortSignal alone does not cover an SDK wait before fetch starts (for example auth).
  const deadline=<Args extends unknown[],Value>(operation:(...args:Args)=>Promise<Value>,ms=8_000)=>async(...args:Args):Promise<Value>=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{return await Promise.race([operation(...args),new Promise<never>((_resolve,reject)=>{
      timer=setTimeout(()=>reject(new ReviewStoreError('store_unavailable')),ms);
    })]);}finally{clearTimeout(timer);}
  };
  store.loadInboundGenerationContext=deadline(store.loadInboundGenerationContext.bind(store));
  store.loadConsultationMessages=deadline(store.loadConsultationMessages.bind(store));
  store.loadRecentCustomerVisibleReplies=deadline(store.loadRecentCustomerVisibleReplies.bind(store));
  if(store.loadSentAnchors)store.loadSentAnchors=deadline(store.loadSentAnchors.bind(store));
  if(store.loadBusinessProject)store.loadBusinessProject=deadline(store.loadBusinessProject.bind(store));
  if(store.queueBusinessDialogue){
    const queue=store.queueBusinessDialogue.bind(store);
    const legacyQueue=deadline(queue);
    const reliableQueue=deadline(queue,reliableQueueMs);
    // A lost HTTP response can hide a committed outbox row. Read the exact event and delivery, never replay the write.
    const reconcile=deadline(async(input:QueueBusinessDialogueInput)=>{
      const client=options.clients.serviceClient,signal=AbortSignal.timeout(2500);
      const event=await client.from("inbound_events").select("message_id,conversation_id")
        .eq("request_id",input.requestId).eq("channel_account_id",input.recipientScope.accountId)
        .eq("channel_message_id",input.channelMessageId).eq("status","processed").abortSignal(signal).maybeSingle();
      const saved=z.object({message_id:uuid,conversation_id:uuid}).safeParse(event.data);
      if(event.error||!saved.success)return;
      const delivery=await client.from("outbound_deliveries")
        .select("id,draft_id,state,drafts!outbound_deliveries_draft_id_fkey!inner(source_message_id,conversation_id)")
        .eq("source","automatic").eq("drafts.source_message_id",saved.data.message_id)
        .eq("drafts.conversation_id",saved.data.conversation_id).abortSignal(signal).maybeSingle();
      const row=z.object({id:uuid,draft_id:uuid,state:z.enum(["queued","sending","accepted","delivered","read"])}).safeParse(delivery.data);
      if(!delivery.error&&row.success)return {status:"already_queued" as const,draftId:row.data.draft_id,deliveryId:row.data.id};
    },2500);
    store.queueBusinessDialogue=async input=>{
      try{return await (currentInboundProcessing()?reliableQueue:legacyQueue)(input);}catch(error){
        const owner=currentInboundProcessing();
        if(!(error instanceof ReviewStoreError)||error.category!=="store_unavailable"||!owner||
          owner.requestId!==input.requestId||owner.channelMessageId!==input.channelMessageId||owner.accountId!==input.recipientScope.accountId)throw error;
        const committed=await reconcile(input).catch(()=>undefined);
        observeInboundProcessingStage("business_queue_check",committed?"already_queued":"unconfirmed");
        if(!committed)throw error;
        return committed;
      }
    };
  }
  if(store.queuePrivateAcknowledgement)store.queuePrivateAcknowledgement=deadline(store.queuePrivateAcknowledgement.bind(store));
  store.releaseInboundReservation=deadline(store.releaseInboundReservation.bind(store));
  store.registerInboundFailure=deadline(store.registerInboundFailure.bind(store));
  return Object.freeze(store);
}
