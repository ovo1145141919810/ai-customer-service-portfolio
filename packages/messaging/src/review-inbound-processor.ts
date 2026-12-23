import {pageRequest,sourcePage} from '../../customer-profiles/src/profile-page.js';
import { livePrivateInboundScopeSchema, resolveLivePrivateAuthorization, type LivePrivateInboundScope, type NormalizedInboundEvent } from "../../channel-contracts/src/whatsapp-contracts.js";
import type {CustomerIdentityRuntime} from "../../customer-identity/src/runtime.js";
import {withInboundProcessing,currentInboundProcessing,inboundProcessingSignal} from "./inbound-processing-contracts.js";
import type { createMarketingLookup } from "../../marketing/src/inbound.js";
import {setMarketingContext,withWhatsAppPluginTurn,whatsappCustomerKey,observeWhatsAppCustomer} from "../../agent/src/whatsapp-plugin-context.js";
import {CustomerIdentityStoreError} from '../../customer-identity/src/store.js';
import { decideAutoReply } from "../../auto-reply/src/auto-reply-policy.js";
import { decideGroundedAutoReply } from "../../auto-reply/src/grounded-auto-reply-policy.js";
import { selectUnverifiedFactNotice } from "../../auto-reply/src/unverified-fact-notice.js";
import { classifySupportAcknowledgement, matchProductPopularityQuestion, matchSupportHelp } from "../../auto-reply/src/support-help.js";
import { companyContextQuestionMatches,isCompanyCategorySourceCurrent,matchCompanyCategoryQuestion } from "../../auto-reply/src/company-category-replies.js";
import { matchOwnPurchaseHistory } from "../../auto-reply/src/purchase-history-status.js";
import {decideAuthoritativeInventoryAutoReply} from "../../auto-reply/src/authoritative-inventory-auto-policy.js";
import {decideMixedSourceAutoReply} from "../../auto-reply/src/mixed-source-auto-policy.js";
import type { AutoReplyArmState } from "../../auto-reply/src/arm-state.js";
import type { GroundedAutoReplyConfig, N5AutoReplyConfig } from "../../config/src/runtime-config.js";
import type { CustomerInventoryPreviewPipeline } from "../../inventory-agent/src/customer-inventory-preview.js";
import { InventoryDraftError } from "../../inventory-agent/src/inventory-orchestrator.js";
import { CustomerInventoryPreviewError, type RoutingFailureDiagnostic } from "../../inventory-agent/src/minimax-inventory-router.js";
import { detectProductKnowledgeIntents, needsProductConversationContext } from "../../inventory-agent/src/product-knowledge-intent.js";
import { requiresBusinessEvidence, type ConversationReply } from "../../inventory-agent/src/conversation-router.js";
import {declaredStockProduct,explicitStockConversationLanguage} from "../../inventory-agent/src/customer-stock-context.js";
import {normalizePublicProductName} from '../../product-knowledge/src/product-profile-resolver.js';
import type {BusinessDialogue,BusinessDialogueOperation} from "../../inventory-agent/src/business-dialogue.js";
import {verifyPreparedBusinessDialogue} from '../../inventory-agent/src/business-answer-part-results.js';
import {customerReplyContextForModel,getCustomerProfileDisclosureProof} from '../../customer-profiles/src/reply-context.js';
import type { FinalizeAuthoritativeInventoryPreviewInput, FinalizeConsultationPreviewInput, InboundFailureCategory } from "../../review-store/src/contracts.js";
import type { ModelAttemptObserver } from "../../product-knowledge/src/contracts.js";
import { isIngredientBenefitIntent } from "../../product-knowledge/src/partial-public-reply.js";
import type { ReplyLanguage } from "../../inventory-agent/src/customer-inventory-contracts.js";
import {
  ReviewStoreError,
  type ReviewStore,
} from "../../review-store/src/supabase-review-store.js";
import type { InboundMessageProcessor, ProcessInboundResult } from "./inbound-processor.js";

const INVENTORY_FAILURES = new Set<string>([
  "invalid_request",
  "inventory_unit_mismatch",
  "inventory_mapping_incomplete",
  "inventory_changed_during_query",
  "query_timeout",
  "permission_denied",
  "source_unavailable",
  "malformed_source_result",
]);

function failureCategory(error: unknown): InboundFailureCategory | undefined {
  if (error instanceof CustomerInventoryPreviewError) return error.category;
  if (error instanceof InventoryDraftError && INVENTORY_FAILURES.has(error.category)) {
    return error.category as InboundFailureCategory;
  }
  return undefined;
}

async function matchBeforeDraft(work: Promise<boolean | void>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.then(saved => saved === true, () => false),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 12_000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class ReviewInboundProcessor implements InboundMessageProcessor {
  constructor(private readonly options: {
    readonly customerIdentity?:CustomerIdentityRuntime;
    readonly previewPipeline?: CustomerInventoryPreviewPipeline;
    readonly conversationReply?: ConversationReply;
    readonly businessDialogue?:BusinessDialogue;
    readonly loadApprovedCustomerContext?: (conversationId: string, page?: number) => Promise<string | null>;
    readonly reviewStore: Pick<
      ReviewStore,
      "reserveInboundEvent" |
      "loadRecentCustomerVisibleReplies" |
      "releaseInboundReservation" |
      "finalizeInventoryPreview" |
      "registerInboundFailure"
    > & Partial<Pick<ReviewStore, "finalizeConsultationPreview" | "finalizeAutomaticConsultationPreview" | "loadInboundGenerationContext" |
      "finalizeMissingFactNotice" | "finalizeSupportHelp" | "queuePrivateAcknowledgement" | "queueBusinessDialogue" | "loadBusinessProject" | "finalizePurchaseHistoryStatus" | "finalizeCompanyCategory" | "resolveCompanyContext" |
      "loadSentProductAnchors" | "loadSentInventoryAnchors" | "loadSentAnchors" | "startModelAttempt" | "finishModelAttempt" | "loadConsultationMessages" |
      "finalizeAuthoritativeInventoryPreview" | "finalizeAutomaticAuthoritativeInventoryPreview">>;
    readonly allowedJids: ReadonlySet<string>;
    readonly autoReplyConfig: N5AutoReplyConfig | null;
    readonly groundedAutoReplyConfig?: GroundedAutoReplyConfig | null;
    readonly completeFactsOnly?: boolean;
    readonly unverifiedFactNoticeReady?: boolean;
    readonly supportHelpReady?: boolean;
    readonly privateAcknowledgements?: boolean;
    readonly preferredReplyLanguage?: (event: NormalizedInboundEvent, authorizationJid: string) => Promise<ReplyLanguage | undefined>;
    readonly companyCategoryReady?: boolean;
    readonly purchaseHistoryStatusReady?: boolean;
    readonly readArmState: (path: string) => Promise<AutoReplyArmState>;
    readonly now: () => Date;
    readonly dailyDraft?: {readonly startedAt:Date};
    readonly livePrivate?: LivePrivateInboundScope;
    readonly marketingLookup?: ReturnType<typeof createMarketingLookup>;
    readonly observeFailure?: (observation: {
      stage: "reserve" | "preview";
      category: "store_unavailable" | "conflict" | "forbidden" |
        "not_found" | "invalid_response" | "unexpected" | InboundFailureCategory;
      routing?: RoutingFailureDiagnostic;
    }) => void;
  }) {
    if(options.dailyDraft&&(!Number.isFinite(options.dailyDraft.startedAt.getTime())||!options.customerIdentity||
      !options.previewPipeline?.consultationEnabled||!options.previewPipeline.onDemand))throw new Error("daily_draft_dependencies_required");
    if(options.livePrivate&&(!livePrivateInboundScopeSchema.safeParse(options.livePrivate).success||!options.customerIdentity||
      !options.businessDialogue&&(!options.previewPipeline?.consultationEnabled||!options.previewPipeline.onDemand)))throw new Error("private_inbound_dependencies_required");
  }

  processForReview(event: NormalizedInboundEvent): Promise<ProcessInboundResult> {
    if (event.schemaVersion !== 2 || this.options.customerIdentity?.status !== "ready") {
      return Promise.resolve({kind:"retry_later"});
    }
    return this.process(event, true);
  }

  async process(event: NormalizedInboundEvent, reviewOnly = false): Promise<ProcessInboundResult> {
    const scope=this.options.livePrivate;
    const jid=scope?resolveLivePrivateAuthorization(event,scope,this.options.now()):null;
    const pluginEvent=scope&&jid&&event.schemaVersion===2&&event.messageType==="text"&&!reviewOnly?{
      schemaVersion:1 as const,accountId:scope.accountId,customerKey:whatsappCustomerKey(scope.accountId,jid),
      eventId:event.requestId,role:"user" as const,text:event.bodyText,occurredAt:event.occurredAt,
    }:undefined;
    return withWhatsAppPluginTurn(pluginEvent,()=>withInboundProcessing<ProcessInboundResult>(event,async()=>{
      const {ingredientBenefitGap,...result} = await this.processMessage(event, reviewOnly);
      if(result.kind==="automatic_queued"||result.kind==="pending_review")await observeWhatsAppCustomer();
      const durable=event.schemaVersion===2&&event.recovery;
      let completed:ProcessInboundResult=result;
      if(["pending_review","duplicate"].includes(result.kind)&&!(durable&&result.kind==="duplicate"))
        completed=await this.queueAcknowledgement(event,reviewOnly,undefined,ingredientBenefitGap)?{kind:"automatic_queued"}:result;
      if(durable&&completed.kind!=="retry_later"){
        try{
          // A completed release confirms a persisted terminal. An unfinished own lease is released for recovery.
          const proof=await this.options.reviewStore.releaseInboundReservation({requestId:event.requestId,channelMessageId:event.channelMessageId});
          if(proof.status!=="completed")return {kind:"retry_later"};
        }catch{return {kind:"retry_later"};}
      }
      return completed;
    }));
  }

  private async queueAcknowledgement(event: NormalizedInboundEvent, reviewOnly: boolean,
    failure?: InboundFailureCategory, ingredientBenefitGap = false,
    conversation?: NonNullable<Awaited<ReturnType<ConversationReply>>>,runtime?:{locale?:ReplyLanguage}): Promise<boolean> {
    const {livePrivate,autoReplyConfig:auto,groundedAutoReplyConfig:grounded,reviewStore} = this.options;
    if (reviewOnly || !this.options.privateAcknowledgements || this.options.dailyDraft || !livePrivate ||
        !auto?.enabled || auto.allowedJids.size || auto.recipientScope?.accountId !== livePrivate.accountId ||
        !grounded?.enabled || grounded.dailyLimit !== "unlimited" || !reviewStore.queuePrivateAcknowledgement) return false;
    const now = this.options.now();
    const authorizationJid = resolveLivePrivateAuthorization(event,livePrivate,now);
    if (!authorizationJid || Date.parse(event.occurredAt) < now.getTime()-auto.freshnessMs ||
        await this.options.readArmState(auto.armFilePath).catch(()=>"unready") !== "armed") return false;
    const classification = conversation ? {locale:conversation.locale,general:true} : classifySupportAcknowledgement(event.bodyText);
    const message = event.bodyText.normalize("NFKC");
    const intents = detectProductKnowledgeIntents(message);
    // The fixed acknowledgement reports a verification step. Leave scoped product questions with staff.
    const minimumOrderQuestion = /\b(?:moq|minimum order|minimum tempahan|tempahan minimum|kuantiti pesanan minimum|pesanan minimum)\b|起订量|最低起订|起订多少|多少起订|最低订购(?:量|数量)|最少要订/iu.test(message);
    if (!runtime && !classification.general && !minimumOrderQuestion &&
        (ingredientBenefitGap || intents.length > 0 && intents.every(isIngredientBenefitIntent))) return false;
    const preferred = failure || conversation ? undefined : await this.options.preferredReplyLanguage?.(event,authorizationJid).catch(()=>undefined);
    return reviewStore.queuePrivateAcknowledgement({
      requestId:event.requestId,channelMessageId:event.channelMessageId,authorizationJid,chatJid:event.chatJid,
      bodyText:event.bodyText,occurredAt:event.occurredAt,...classification,locale:runtime?.locale??preferred??classification.locale,
      ...(failure?{failureCategory:failure}:{}),
      ...(runtime?{runtimeUnavailable:true}:{}),
      ...(conversation?{conversationIntent:conversation.intent}:{}),
      recipientScope:{...auto.recipientScope,startedAt:livePrivate.startedAt},armObservedAt:now.toISOString(),
    });
  }

  private async processMessage(event: NormalizedInboundEvent, reviewOnly: boolean): Promise<ProcessInboundResult & {readonly ingredientBenefitGap?: true}> {
    if (event.fromMe) return { kind: "ignored", reason: "self_authored" };
    const privateAuthorization=this.options.livePrivate?resolveLivePrivateAuthorization(event,this.options.livePrivate,this.options.now()):null;
    if(this.options.livePrivate&&privateAuthorization===null)return {kind:"ignored",reason:"not_allowlisted"};
    if(this.options.livePrivate&&this.options.customerIdentity?.status!=="ready")return {kind:"retry_later"};
    if(this.options.dailyDraft){
      const occurred=Date.parse(event.occurredAt);
      if(event.schemaVersion!==2||!Number.isFinite(occurred)||occurred<this.options.dailyDraft.startedAt.getTime()||occurred>this.options.now().getTime())
        return {kind:"ignored",reason:"outside_test_scope"};
      if(this.options.customerIdentity?.status!=="ready")return {kind:"retry_later"};
    }
    if (!this.options.livePrivate && !this.options.allowedJids.has(event.senderJid) && !this.options.allowedJids.has(event.chatJid)) {
      return { kind: "ignored", reason: "not_allowlisted" };
    }
    const authorizationJid = privateAuthorization ?? (this.options.allowedJids.has(event.senderJid)
      ? event.senderJid
      : event.chatJid);
    let reservation;
    let startIdentityMatch: () => Promise<boolean | void> | undefined = () => undefined;
    try {
      const identity=this.options.customerIdentity;
      if(event.schemaVersion===2 && identity?.status==="unready")await identity.initialize();
      if(event.schemaVersion===2 && identity?.status==="ready"){
        reservation=await identity.reserveInbound(event,authorizationJid);
        const reservedIdentity=reservation;
        // The pilot's signed display capture already saved the canonical message.
        // Other profiles defer this lookup until their existing finalizer saves it.
        let match: Promise<boolean | void> | undefined;
        startIdentityMatch = () => {
          if (!match) {
            match = this.options.loadApprovedCustomerContext && identity.matchForDraft
              ? identity.matchForDraft(reservedIdentity) : identity.matchReserved(reservedIdentity);
            void match.catch(() => undefined);
          }
          return match;
        };
      }else reservation = await this.options.reviewStore.reserveInboundEvent({
        requestId: event.requestId,
        channelMessageId: event.channelMessageId,
        authorizationJid,
        chatJid: event.chatJid,
        bodyText: event.bodyText,
        occurredAt: event.occurredAt,
      });
    } catch (error) {
      // A timed-out response can follow a committed reservation. Release through the
      // existing serialized RPC so the retry need not wait out a five-minute lease.
      if(error instanceof CustomerIdentityStoreError&&['store_unavailable','invalid_response'].includes(error.category)||
          error instanceof ReviewStoreError&&error.category==='store_unavailable'){
        await this.options.reviewStore.releaseInboundReservation({requestId:event.requestId,channelMessageId:event.channelMessageId})
          .catch(()=>undefined);
      }
      this.options.observeFailure?.({
        stage: "reserve",
        category: error instanceof ReviewStoreError
          ? error.category
          : "unexpected",
      });
      throw error;
    }
    if (reservation.status === "duplicate") return { kind: "duplicate" };
    if (reservation.status === "in_progress") return { kind: "retry_later" };
    if (!reviewOnly && this.options.livePrivate && this.options.marketingLookup && event.schemaVersion === 2 &&
        "contactId" in reservation && typeof reservation.contactId === "string") {
      setMarketingContext(await this.options.marketingLookup(event, reservation.contactId));
    }
    const loadApprovedContext = this.options.loadApprovedCustomerContext;
    const pilotMatch = loadApprovedContext ? startIdentityMatch() : undefined;

    const releaseAfterPersistenceFailure = async (
      persistenceError: unknown,
    ): Promise<ProcessInboundResult> => {
      let releaseStatus: "released" | "completed" | "missing" | "lease_lost" | undefined;
      try {
        releaseStatus = (await this.options.reviewStore.releaseInboundReservation({
          requestId: event.requestId,
          channelMessageId: event.channelMessageId,
        })).status;
      } catch {
        // The API returns a retryable error; a later retry can recover the reservation.
      }
      if (releaseStatus === "completed") return { kind: "duplicate" };
      if (releaseStatus === "lease_lost") return { kind: "retry_later" };
      throw persistenceError;
    };

    const help=matchSupportHelp(event.bodyText),auto=reviewOnly ? null : this.options.autoReplyConfig,grounded=this.options.groundedAutoReplyConfig;
    const history=matchOwnPurchaseHistory(event.bodyText);
    if(history&&this.options.purchaseHistoryStatusReady===true&&!this.options.dailyDraft&&this.options.livePrivate&&
      grounded?.enabled===true&&grounded.dailyLimit==="unlimited"&&auto?.recipientScope&&auto.allowedJids.size===0&&
      auto.recipientScope.accountId===this.options.livePrivate.accountId&&"contactId" in reservation&&
      typeof reservation.contactId==="string"&&"identityVersion" in reservation&&typeof reservation.identityVersion==="number"&&
      this.options.customerIdentity?.status==="ready"&&
      this.options.reviewStore.finalizePurchaseHistoryStatus&&this.options.reviewStore.loadInboundGenerationContext){
      let arm:AutoReplyArmState="unready";
      try{arm=await this.options.readArmState(auto.armFilePath);}catch{/* Keep the existing path. */}
      if(arm==="armed"){
        try{
          const reservedIdentity={status:"reserved" as const,contactId:reservation.contactId,identityVersion:reservation.identityVersion};
          const generation=await this.options.reviewStore.loadInboundGenerationContext(event.requestId,{requireAiAssist:true});
          // Capture has saved the private message; the finalizer independently checks that canonical request.
          await this.options.customerIdentity.matchReserved(reservedIdentity);
          const now=this.options.now();
          const saved=await this.options.reviewStore.finalizePurchaseHistoryStatus({requestId:event.requestId,channelMessageId:event.channelMessageId,
            authorizationJid,chatJid:event.chatJid,bodyText:event.bodyText,occurredAt:event.occurredAt,
            expectedConversationVersion:generation.conversationVersion,locale:history.locale,intent:history.intent,
            recipientScope:{...auto.recipientScope,startedAt:this.options.livePrivate.startedAt},armObservedAt:now.toISOString(),
            freshnessCutoff:new Date(now.getTime()-auto.freshnessMs).toISOString()});
          return saved.duplicate?{kind:"duplicate"}:saved.reviewStatus==="superseded"?{kind:"superseded"}:
            saved.reviewStatus==="automatic_queued"?{kind:"automatic_queued"}:{kind:"pending_review"};
        }catch(error){
          if(error instanceof ReviewStoreError&&error.category==="conflict"){
            const released=await this.options.reviewStore.releaseInboundReservation({requestId:event.requestId,channelMessageId:event.channelMessageId});
            return released.status==="completed"?{kind:"duplicate"}:{kind:"retry_later"};
          }
          return releaseAfterPersistenceFailure(error);
        }
      }
    }
    if(help&&this.options.supportHelpReady===true&&!this.options.dailyDraft&&this.options.livePrivate&&
      grounded?.enabled===true&&grounded.dailyLimit==="unlimited"&&auto?.recipientScope&&auto.allowedJids.size===0&&
      auto.recipientScope.accountId===this.options.livePrivate.accountId&&
      this.options.reviewStore.finalizeSupportHelp&&this.options.reviewStore.loadInboundGenerationContext){
      let arm:AutoReplyArmState="unready";
      try{arm=await this.options.readArmState(auto.armFilePath);}catch{/* Keep the existing path. */}
      if(arm==="armed"){
        try{
          const generation=await this.options.reviewStore.loadInboundGenerationContext(event.requestId,{requireAiAssist:true});
          const now=this.options.now();
          const saved=await this.options.reviewStore.finalizeSupportHelp({requestId:event.requestId,channelMessageId:event.channelMessageId,
            authorizationJid,chatJid:event.chatJid,bodyText:event.bodyText,occurredAt:event.occurredAt,
            expectedConversationVersion:generation.conversationVersion,locale:help.locale,intent:help.kind,
            recipientScope:{...auto.recipientScope,startedAt:this.options.livePrivate.startedAt},armObservedAt:now.toISOString(),
            freshnessCutoff:new Date(now.getTime()-auto.freshnessMs).toISOString()});
          startIdentityMatch();
          return saved.duplicate?{kind:"duplicate"}:saved.reviewStatus==="superseded"?{kind:"superseded"}:
            saved.reviewStatus==="automatic_queued"?{kind:"automatic_queued"}:{kind:"pending_review"};
        }catch(error){
          if(error instanceof ReviewStoreError&&error.category==="conflict"){
            const released=await this.options.reviewStore.releaseInboundReservation({requestId:event.requestId,channelMessageId:event.channelMessageId});
            return released.status==="completed"?{kind:"duplicate"}:{kind:"retry_later"};
          }
          return releaseAfterPersistenceFailure(error);
        }
      }
    }
    const standaloneCategory=matchCompanyCategoryQuestion(event.bodyText);
    const contextualCategory=!standaloneCategory&&companyContextQuestionMatches(event.bodyText)&&this.options.reviewStore.resolveCompanyContext;
    if(!this.options.businessDialogue&&(standaloneCategory||contextualCategory)&&this.options.companyCategoryReady===true&&
      !this.options.dailyDraft&&this.options.livePrivate&&
      grounded?.enabled===true&&grounded.dailyLimit==="unlimited"&&auto?.recipientScope&&auto.allowedJids.size===0&&
      auto.recipientScope.accountId===this.options.livePrivate.accountId&&
      this.options.reviewStore.finalizeCompanyCategory&&this.options.reviewStore.loadInboundGenerationContext){
      let arm:AutoReplyArmState="unready";
      try{arm=await this.options.readArmState(auto.armFilePath);}catch{/* Keep the existing path. */}
      const category=arm==="armed" ? standaloneCategory??await (contextualCategory ? this.options.reviewStore
        .resolveCompanyContext?.(event.requestId).catch(()=>null) : null) : null;
      if(category&&isCompanyCategorySourceCurrent(category.topic,this.options.now().getTime())){
        try{
          const generation=await this.options.reviewStore.loadInboundGenerationContext(event.requestId,{requireAiAssist:true});
          const now=this.options.now();
          const saved=await this.options.reviewStore.finalizeCompanyCategory({requestId:event.requestId,channelMessageId:event.channelMessageId,
            authorizationJid,chatJid:event.chatJid,bodyText:event.bodyText,occurredAt:event.occurredAt,
            expectedConversationVersion:generation.conversationVersion,locale:category.locale,topic:category.topic,intent:"category_overview",
            recipientScope:{...auto.recipientScope,startedAt:this.options.livePrivate.startedAt},armObservedAt:now.toISOString(),
            freshnessCutoff:new Date(now.getTime()-auto.freshnessMs).toISOString()});
          startIdentityMatch();
          return saved.duplicate?{kind:"duplicate"}:saved.reviewStatus==="superseded"?{kind:"superseded"}:
            saved.reviewStatus==="automatic_queued"?{kind:"automatic_queued"}:{kind:"pending_review"};
        }catch(error){
          if(error instanceof ReviewStoreError&&error.category==="conflict"){
            const released=await this.options.reviewStore.releaseInboundReservation({requestId:event.requestId,channelMessageId:event.channelMessageId});
            return released.status==="completed"?{kind:"duplicate"}:{kind:"retry_later"};
          }
          return releaseAfterPersistenceFailure(error);
        }
      }
    }
    if (matchProductPopularityQuestion(event.bodyText)) {
      try {
        if (await this.queueAcknowledgement(event,reviewOnly,"source_unavailable")) {
          startIdentityMatch();
          return {kind:"automatic_queued"};
        }
      } catch (error) {
        return releaseAfterPersistenceFailure(error);
      }
    }
    let context;
    let customerProfileProof:string|undefined;
    let customerMessageIds:readonly (string|null)[]|undefined;
    let observer: ModelAttemptObserver | undefined;
    if (this.options.previewPipeline?.consultationEnabled === true || this.options.businessDialogue && this.options.livePrivate) {
      const store = this.options.reviewStore;
      if (!store.loadInboundGenerationContext || !store.loadSentProductAnchors || !store.loadRecentCustomerVisibleReplies ||
          !store.startModelAttempt || !store.finishModelAttempt || !store.finalizeConsultationPreview) {
        return releaseAfterPersistenceFailure(new ReviewStoreError("store_unavailable"));
      }
      const inventoryEnabled = this.options.previewPipeline?.authoritativeInventoryEnabled === true;
      if (inventoryEnabled && !store.loadSentAnchors && !store.loadSentInventoryAnchors) {
        return releaseAfterPersistenceFailure(new ReviewStoreError("store_unavailable"));
      }
      try {
        const guardGeneration = reviewOnly || this.options.dailyDraft || this.options.livePrivate || loadApprovedContext;
        const generation = guardGeneration
          ? await store.loadInboundGenerationContext(event.requestId,{requireAiAssist:true})
          : await store.loadInboundGenerationContext(event.requestId);
        await observeWhatsAppCustomer();
        const consultation = this.options.previewPipeline?.onDemand === true || this.options.businessDialogue && this.options.livePrivate;
        const messages=consultation&&store.loadConsultationMessages?await store.loadConsultationMessages({requestId:event.requestId,before:new Date(event.occurredAt),
          ...(loadApprovedContext?{excludeProfileReplies:true}:{}),
          ...(event.schemaVersion===2?{channelMessageId:event.channelMessageId}:{}),...(this.options.businessDialogue&&this.options.livePrivate?{includeCustomerMessageIds:true}:{})}):undefined;
        let approvedContext: string | null = null;
        const phone = event.schemaVersion === 2 ? event.identity.phone : undefined;
        if (loadApprovedContext && pilotMatch && (this.options.previewPipeline?.onDemand || this.options.businessDialogue) && phone?.state === "available" &&
            ["whatsapp_pn", "whatsapp_payload", "whatsapp_mapping"].includes(phone.origin)) {
          const matchSaved = await matchBeforeDraft(pilotMatch);
          if (matchSaved){
            const last=messages?.at(-1);
            const page=pageRequest(event.bodyText,last?.role==='assistant'?last.content:'');
            approvedContext=page&&sourcePage(page)>1?await loadApprovedContext(generation.conversationId,sourcePage(page)):await loadApprovedContext(generation.conversationId);
          }
          console.info(JSON.stringify({event:"customer_reply_context_loaded",requestId:event.requestId,matchSaved,contextLoaded:approvedContext!==null,
            customerRecord:approvedContext?.startsWith("Customer record context: ")??false,authorized:approvedContext?.includes('"verificationRequired":false')??false}));
          if(approvedContext){
            customerProfileProof=getCustomerProfileDisclosureProof([approvedContext]);
          }
          await store.loadInboundGenerationContext(event.requestId, { requireAiAssist: true });
        }
        const anchorInput = { conversationId: generation.conversationId, before: event.occurredAt };
        const sentAnchors:Awaited<ReturnType<NonNullable<ReviewStore['loadSentAnchors']>>> = store.loadSentAnchors
          ? await store.loadSentAnchors(anchorInput)
          : {
            anchors: await store.loadSentProductAnchors(anchorInput),
            inventoryAnchors: inventoryEnabled ? await store.loadSentInventoryAnchors!(anchorInput) : [],
          };
        if(approvedContext){
          const last=messages?.at(-1);
          const turn=this.options.livePrivate&&this.options.businessDialogue&&!reviewOnly&&phone?.state==='available'&&
            'contactId' in reservation&&typeof reservation.contactId==='string'&&
            'identityVersion' in reservation&&typeof reservation.identityVersion==='number'?
            {accountId:this.options.livePrivate.accountId,contactId:reservation.contactId,identityVersion:reservation.identityVersion,
             phone:phone.e164,at:Date.parse(event.occurredAt),message:event.bodyText,previous:last?.role==='assistant'?last.content:''}:undefined;
          approvedContext=customerReplyContextForModel(approvedContext,turn);
        }
        if(messages?.some(m=>m.sourceMessageId))customerMessageIds=messages.map(m=>m.role==='user'?m.sourceMessageId??null:null);
        context = Object.freeze({ ...generation, ...sentAnchors,
          publicMessages: consultation
            ? messages ? messages
                .map(m => `${m.role === "user" ? "Customer" : "Sent reply"}: ${m.content}`).concat(approvedContext ? [approvedContext] : [])
              : (() => {throw new ReviewStoreError("store_unavailable");})()
            : needsProductConversationContext(event.bodyText)
            ? await store.loadRecentCustomerVisibleReplies({ kind: "inbound_request", requestId: event.requestId, before: event.occurredAt }) : [],
        });
        observer = {
          start: async (input) => {
            const result = await store.startModelAttempt!({ requestId: event.requestId, ...input });
            return result.status === "recorded" ? "reserved" : "already_finished";
          },
          finish: async (attempt) => { await store.finishModelAttempt!({ requestId: event.requestId, attempt }); },
        };
      } catch (error) {
        if((reviewOnly||this.options.dailyDraft||this.options.livePrivate||loadApprovedContext)&&error instanceof ReviewStoreError&&error.category==="conflict"){
          const released=await store.releaseInboundReservation({requestId:event.requestId,channelMessageId:event.channelMessageId});
          return released.status==="completed"?{kind:"duplicate"}:released.status==="lease_lost"?{kind:"retry_later"}:{kind:"superseded"};
        }
        return releaseAfterPersistenceFailure(error);
      }
    } else if (needsProductConversationContext(event.bodyText)) {
      try {
        context = Object.freeze({
          recentCustomerVisibleReplies:
            await this.options.reviewStore.loadRecentCustomerVisibleReplies({
              kind: "inbound_request",
              requestId: event.requestId,
              before: event.occurredAt,
            }),
        });
      } catch (error) {
        return releaseAfterPersistenceFailure(error);
      }
    }

    const dialogue=this.options.businessDialogue;
    if(dialogue&&context&&"publicMessages" in context&&context.publicMessages&&!reviewOnly&&!this.options.dailyDraft&&
      this.options.livePrivate&&this.options.reviewStore.queueBusinessDialogue&&auto?.enabled&&grounded?.enabled&&
      auto.recipientScope?.accountId===this.options.livePrivate.accountId&&
      await this.options.readArmState(auto.armFilePath).catch(()=>"unready")==="armed"){
      const preferred=await this.options.preferredReplyLanguage?.(event,authorizationJid).catch(()=>undefined);
      const project=await this.options.reviewStore.loadBusinessProject?.(event.requestId).catch(()=>undefined);
      const dialogueContext=context;
      const stockAnchor='inventoryAnchors' in dialogueContext?dialogueContext.inventoryAnchors?.[0]:undefined;
      const knowledgeAnchor=dialogueContext.anchors?.[0];
      const selectedAnchors=[
        ...(stockAnchor?[{sentAt:stockAnchor.sentAt,name:stockAnchor.candidates.find(product=>product.productCode===stockAnchor.selectedProductCode)?.productName}]:[]),
        ...(knowledgeAnchor?[{sentAt:knowledgeAnchor.sentAt,name:knowledgeAnchor.candidates.find(product=>product.productId===knowledgeAnchor.selectedProductId)?.publicName}]:[]),
      ].filter(anchor=>Number.isFinite(Date.parse(anchor.sentAt))).sort((a,b)=>Date.parse(b.sentAt)-Date.parse(a.sentAt));
      const latest=selectedAnchors[0],sameTime=selectedAnchors.filter(anchor=>anchor.sentAt===latest?.sentAt);
      const controlledCurrentProduct=latest?.name&&sameTime.every(anchor=>anchor.name&&normalizePublicProductName(anchor.name)===normalizePublicProductName(latest.name!))?latest.name:undefined;
      const executeQuery:NonNullable<BusinessDialogueOperation['executeQuery']>=async(route,signal)=>{
        signal.throwIfAborted();
        if(!this.options.previewPipeline?.previewPlanned)return null;
        let abort:(()=>void)|undefined;
        const cancelled=new Promise<never>((_resolve,reject)=>{
          abort=()=>reject(signal.reason??Error('lookup_cancelled'));
          if(signal.aborted)abort();else signal.addEventListener('abort',abort,{once:true});
        });
        try{
          const found=await Promise.race([this.options.previewPipeline.previewPlanned(route,event.bodyText,event.requestId,
            {...dialogueContext,deterministicFacts:true},observer),cancelled]);
          signal.throwIfAborted();
          const evidence=found.execution.mixedEvidence??found.execution.inventoryEvidence??found.execution.evidence;
          if(!evidence||found.execution.response.replyLanguage!==route.replyLanguage)return null;
          if(found.execution.response.status==='clarification_required'&&evidence.missing.length===1&&evidence.missing[0]==='product_selection')return {clarification:true};
          if(found.execution.response.status!=='reply_ready'||evidence.missing.length)return null;
          return {text:found.execution.response.customerText,evidence,
            ...(found.execution.publicProducts?{publicProducts:found.execution.publicProducts}:{})};
        }finally{if(abort)signal.removeEventListener('abort',abort);}
      };
      let generationTimer:ReturnType<typeof setTimeout>|undefined;
      const generationController=new AbortController();
      const processingDeadline=currentInboundProcessing()?.deadlineAt;
      const remaining=processingDeadline?Date.parse(processingDeadline)-this.options.now().getTime():Infinity;
      const generationBudget=Math.max(1,Math.min(75_000,remaining-8000,75_000-(this.options.now().getTime()-Date.parse(event.occurredAt))));
      const leaseSignal=inboundProcessingSignal();
      const dialogueSignal=leaseSignal?AbortSignal.any([generationController.signal,leaseSignal]):generationController.signal;
      const prepared=await Promise.race([dialogue(event.bodyText,dialogueContext.publicMessages,preferred,project,dialogueContext.catalogueAnchor,{signal:dialogueSignal,requestId:event.requestId,
        conversationVersion:dialogueContext.conversationVersion,executeQuery,...(processingDeadline?{budgetMs:generationBudget}:{}),...(customerMessageIds?{customerMessageIds}:{}),...(controlledCurrentProduct?{controlledCurrentProduct}:{})}),
        new Promise<never>((_resolve,reject)=>{generationTimer=setTimeout(()=>{generationController.abort();reject(Error('dialogue_turn_deadline'));},generationBudget);})])
        .then(value=>{dialogueSignal.throwIfAborted();return verifyPreparedBusinessDialogue(value,{requestId:event.requestId,conversationVersion:dialogueContext.conversationVersion});})
        .finally(()=>{clearTimeout(generationTimer);generationController.abort();}).catch(error=>{
        console.warn(JSON.stringify({event:'business_dialogue_failed',requestId:event.requestId,
          reason:error instanceof CustomerInventoryPreviewError?error.category:error instanceof Error&&/^dialogue_|^company_facts_expired$/u.test(error.message)?error.message:'provider_invalid_response'}));
        try{this.options.observeFailure?.({stage:"preview",category:"provider_invalid_response"});}catch{/* Keep diagnostics from blocking fallback. */}
        return null;
      });
      if(!prepared){
        try{
          if(await this.queueAcknowledgement(event,reviewOnly,"source_unavailable",false,undefined,preferred?{locale:preferred}:{})){startIdentityMatch();return {kind:"automatic_queued"};}
          const stored=await this.options.reviewStore.registerInboundFailure({requestId:event.requestId,channelMessageId:event.channelMessageId,
            authorizationJid,chatJid:event.chatJid,bodyText:event.bodyText,occurredAt:event.occurredAt,errorCategory:'source_unavailable'});
          startIdentityMatch();return stored.duplicate?{kind:'duplicate'}:{kind:'human_required'};
        }
        catch(error){return releaseAfterPersistenceFailure(error);}
      }
      const next=prepared.plan,catalogue=prepared.catalogue,answerParts=prepared.answerParts;
      console.info(JSON.stringify({event:'business_dialogue_prepared',requestId:event.requestId,action:next.action,lookups:answerParts.lookups?.length??0}));
      {
        const persistenceStarted=Date.now();
        try{
          console.info(JSON.stringify({event:'business_dialogue_persisting',requestId:event.requestId,hasLookup:!!answerParts.lookups?.length}));
          const queued=await this.options.reviewStore.queueBusinessDialogue({requestId:event.requestId,channelMessageId:event.channelMessageId,
            authorizationJid,chatJid:event.chatJid,bodyText:event.bodyText,occurredAt:event.occurredAt,
            expectedConversationVersion:dialogueContext.conversationVersion,plan:next,
            ...(customerProfileProof?{customerProfileProof}:{}),
            ...(catalogue?{catalogue}:{}),...(answerParts?{answerParts}:{}),
            recipientScope:{...auto.recipientScope,startedAt:this.options.livePrivate.startedAt},
            armObservedAt:this.options.now().toISOString()});
          console.info(JSON.stringify({event:'business_dialogue_persisted',requestId:event.requestId,queued,elapsedMs:Date.now()-persistenceStarted}));
          if(typeof queued!=="boolean"){
            if(queued.status==="queued"||queued.status==="already_queued"){startIdentityMatch();return {kind:"automatic_queued"};}
            if(queued.status==="lease_lost")return {kind:"retry_later"};
            return {kind:"superseded"};
          }
          if(queued){startIdentityMatch();return {kind:"automatic_queued"};}
          return {kind:"superseded"};
        }catch(error){
          console.warn(JSON.stringify({event:'business_dialogue_persist_failed',requestId:event.requestId,
            elapsedMs:Date.now()-persistenceStarted,category:error instanceof ReviewStoreError?error.category:'invalid_response'}));
          return releaseAfterPersistenceFailure(error);
        }
      }
    }
    const reply = dialogue?undefined:this.options.conversationReply;
    const productDeclaration = declaredStockProduct(event.bodyText);
    if (reply && context && "publicMessages" in context && context.publicMessages && !reviewOnly &&
        this.options.privateAcknowledgements && !this.options.dailyDraft && this.options.livePrivate &&
        grounded?.enabled && grounded.dailyLimit === "unlimited" && auto?.enabled &&
        auto.recipientScope?.accountId === this.options.livePrivate.accountId &&
        this.options.reviewStore.queuePrivateAcknowledgement &&
        !standaloneCategory && !contextualCategory && (productDeclaration || !requiresBusinessEvidence(event.bodyText)) &&
        await this.options.readArmState(auto.armFilePath).catch(()=>"unready") === "armed") {
      const recentTurns = context.publicMessages.filter(line=>line.startsWith("Customer: ") || line.startsWith("Sent reply: "));
      const preferred = await this.options.preferredReplyLanguage?.(event,authorizationJid).catch(()=>undefined);
      const conversation = productDeclaration ? {intent:"chat_invite" as const,
        locale:explicitStockConversationLanguage(event.bodyText,recentTurns)??preferred??classifySupportAcknowledgement(event.bodyText).locale} :
        await reply(event.bodyText,recentTurns,preferred).catch(()=>null);
      if (conversation) {
        try {
          if (await this.queueAcknowledgement(event,false,undefined,false,conversation)) {
            startIdentityMatch();
            return {kind:"automatic_queued"};
          }
        } catch (error) {
          return releaseAfterPersistenceFailure(error);
        }
      }
    }

    let preview;
    try {
      if (!this.options.previewPipeline) {
        throw new CustomerInventoryPreviewError("provider_unavailable");
      }
      preview = observer !== undefined
        ? await this.options.previewPipeline.preview({ message: event.bodyText }, event.requestId, context, observer)
        : context === undefined
        ? await this.options.previewPipeline.preview(
            { message: event.bodyText },
            event.requestId,
          )
        : await this.options.previewPipeline.preview(
            { message: event.bodyText },
            event.requestId,
            context,
          );
    } catch (error) {
      // The reservation can expire while loading context, before a model call starts.
      if(error instanceof ReviewStoreError&&error.category==="conflict")return releaseAfterPersistenceFailure(error);
      const category = failureCategory(error) ?? "provider_error";
      try {
        this.options.observeFailure?.({stage: "preview", category,
          ...(error instanceof CustomerInventoryPreviewError && error.diagnostic ? {routing: error.diagnostic} : {})});
      } catch { /* Diagnostics must not prevent durable failure recording. */ }
      try {
        if (await this.queueAcknowledgement(event,reviewOnly,category)) {
          startIdentityMatch();
          return {kind:"automatic_queued"};
        }
        const stored = await this.options.reviewStore.registerInboundFailure({
          requestId: event.requestId,
          channelMessageId: event.channelMessageId,
          authorizationJid,
          chatJid: event.chatJid,
          bodyText: event.bodyText,
          occurredAt: event.occurredAt,
          errorCategory: category,
        });
        startIdentityMatch();
        return stored.duplicate ? { kind: "duplicate" } : { kind: "human_required" };
      } catch (persistenceError) {
        return releaseAfterPersistenceFailure(persistenceError);
      }
    }

    if (preview.execution.inventoryEvidence !== undefined) {
      const store = this.options.reviewStore;
      if (this.options.previewPipeline?.authoritativeInventoryEnabled !== true || !store.finalizeAuthoritativeInventoryPreview ||
          observer === undefined || preview.routing.promptVersion !== "pk-consult-route-v2" ||
          preview.routing.route.action !== "product_consultation" || !context || !("conversationVersion" in context)) {
        return releaseAfterPersistenceFailure(new ReviewStoreError("store_unavailable"));
      }
      try {
        const response = preview.execution.response;
        const input: FinalizeAuthoritativeInventoryPreviewInput = {
          requestId: event.requestId, channelMessageId: event.channelMessageId, authorizationJid,
          chatJid: event.chatJid, bodyText: event.bodyText, occurredAt: event.occurredAt,
          route: preview.execution.inventoryEvidence.request, model: preview.routing.model,
          promptVersion: preview.routing.promptVersion, latencyMs: preview.routing.latencyMs, usage: preview.routing.usage,
          preview: {status: response.status, customerText: response.customerText, replyLanguage: response.replyLanguage,
            requiresHumanApproval: true, delivery: "local_only", ...(response.queriedAt === undefined ? {} : {queriedAt: response.queriedAt})},
          factFingerprint: preview.execution.factFingerprint, decision: "human_review",
          expectedConversationVersion: context.conversationVersion, evidence: preview.execution.inventoryEvidence,
          modelAttempts: preview.execution.modelAttempts ?? [],
        };
        let stored;
        const grounded = this.options.groundedAutoReplyConfig;
        const autoConfig = auto;
        if (!this.options.dailyDraft && this.options.previewPipeline.onDemand === true &&
            (!this.options.completeFactsOnly || input.evidence.results.every(result => result.kind === "resolved")) &&
            grounded?.enabled === true && grounded.dailyLimit === "unlimited" && autoConfig !== null &&
            store.finalizeAutomaticAuthoritativeInventoryPreview) {
          let armState: AutoReplyArmState = "unready";
          try {armState = await this.options.readArmState(autoConfig.armFilePath);} catch { /* Human fallback. */ }
          const now = this.options.now();
          const decision = decideAuthoritativeInventoryAutoReply({groundedEnabled: true, config: autoConfig,
            connectorAllowedJids: this.options.allowedJids, armState, authorizationJid, now,
            ...(this.options.livePrivate ? {privateInbound: {scope: this.options.livePrivate, event}} : {}),
            route: input.route, evidence: input.evidence, promptVersion: input.promptVersion, preview: input.preview,
            draftConversationVersion: input.expectedConversationVersion, currentConversationVersion: input.expectedConversationVersion,
            draftFactFingerprint: input.factFingerprint, currentFactFingerprint: input.factFingerprint,
            hasExistingDelivery: false,
            ...(input.modelAttempts.some(attempt => attempt.status !== "completed")
              ? {processingFailure: "provider_invalid_response" as const} : {})});
          if (decision.kind === "automatic") {
            stored = await store.finalizeAutomaticAuthoritativeInventoryPreview({...input, decision: "automatic",
              automaticAllowedJids: [...autoConfig.allowedJids],
              ...(autoConfig.recipientScope && this.options.livePrivate
                ? {recipientScope: {...autoConfig.recipientScope, startedAt: this.options.livePrivate.startedAt}} : {}),
              armObservedAt: now.toISOString(), freshnessCutoff: new Date(now.getTime() - autoConfig.freshnessMs).toISOString(),
              dailyLimit: "unlimited", policyVersion: "grounded-auto-v1"});
          }
        }
        stored ??= await store.finalizeAuthoritativeInventoryPreview(input);
        startIdentityMatch();
        return stored.duplicate ? {kind: "duplicate"} : stored.reviewStatus === "superseded" ? {kind: "superseded"} :
          stored.reviewStatus === "automatic_queued" ? {kind: "automatic_queued"} : {kind: "pending_review"};
      } catch (error) { return releaseAfterPersistenceFailure(error); }
    }
    if (preview.execution.evidence !== undefined || preview.execution.mixedEvidence!==undefined) {
      const evidence = preview.execution.mixedEvidence??preview.execution.evidence!;
      if (!this.options.reviewStore.finalizeConsultationPreview || observer === undefined ||
          (preview.routing.promptVersion !== "pk-consult-route-v1" && preview.routing.promptVersion !== "pk-consult-route-v2")) {
        return releaseAfterPersistenceFailure(new ReviewStoreError("store_unavailable"));
      }
      try {
        const response = preview.execution.response;
        const input: FinalizeConsultationPreviewInput = {
          requestId: event.requestId, channelMessageId: event.channelMessageId, authorizationJid,
          chatJid: event.chatJid, bodyText: event.bodyText, occurredAt: event.occurredAt,
          route: evidence.request, model: preview.routing.model, promptVersion: preview.routing.promptVersion,
          latencyMs: preview.routing.latencyMs, usage: preview.routing.usage,
          preview: { status: response.status, customerText: response.customerText, replyLanguage: response.replyLanguage,
            requiresHumanApproval: true, delivery: "local_only", ...(response.queriedAt === undefined ? {} : { queriedAt: response.queriedAt }) },
          factFingerprint: preview.execution.factFingerprint, decision: "human_review",
          expectedConversationVersion: context && "conversationVersion" in context ? context.conversationVersion : 0,
          evidence, modelAttempts: preview.execution.modelAttempts ?? [],
        };
        let stored;
        const grounded = this.options.groundedAutoReplyConfig;
        const automaticStore = this.options.reviewStore.finalizeAutomaticConsultationPreview;
        const autoConfig = auto;
        if (!this.options.dailyDraft && this.options.previewPipeline?.onDemand === true && grounded?.enabled === true &&
          (!this.options.completeFactsOnly || input.preview.status === "reply_ready" && evidence.missing.length === 0 &&
            (evidence.schemaVersion !== 8 || evidence.inventory.results.every(result => result.kind === "resolved"))) &&
          automaticStore && autoConfig !== null) {
          let armState: AutoReplyArmState = "unready";
          try { armState = await this.options.readArmState(autoConfig.armFilePath); } catch { /* Keep the human fallback. */ }
          const now = this.options.now();
          const decisionContext={
            groundedEnabled: true, config: autoConfig, connectorAllowedJids: this.options.allowedJids, armState, authorizationJid, now,
            ...(this.options.livePrivate?{privateInbound:{scope:this.options.livePrivate,event}}:{}),
            route: evidence.request, evidence, promptVersion: preview.routing.promptVersion, preview: input.preview,
            draftConversationVersion: input.expectedConversationVersion, currentConversationVersion: input.expectedConversationVersion,
            draftFactFingerprint: input.factFingerprint, currentFactFingerprint: input.factFingerprint, hasExistingDelivery: false,
            ...(input.modelAttempts.some(attempt => attempt.status !== "completed") ? { processingFailure: "provider_invalid_response" as const } : {}),
          };
          const decision=evidence.schemaVersion===8?decideMixedSourceAutoReply({...decisionContext,evidence}):decideGroundedAutoReply({...decisionContext,evidence});
          if (decision.kind === "automatic") {
            stored = await automaticStore.call(this.options.reviewStore, { ...input, decision: "automatic", automaticAllowedJids: [...autoConfig.allowedJids],
              ...(autoConfig.recipientScope&&this.options.livePrivate?{recipientScope:{...autoConfig.recipientScope,startedAt:this.options.livePrivate.startedAt}}:{}),
              armObservedAt: now.toISOString(), freshnessCutoff: new Date(now.getTime() - autoConfig.freshnessMs).toISOString(),
              dailyLimit: grounded.dailyLimit, policyVersion: "grounded-auto-v1" });
          }
          if (!stored && evidence.schemaVersion!==8 && this.options.unverifiedFactNoticeReady === true &&
              this.options.reviewStore.finalizeMissingFactNotice) {
            const notice = selectUnverifiedFactNotice({
              groundedEnabled: true, config: autoConfig, connectorAllowedJids: this.options.allowedJids,
              armState, authorizationJid, now,
              ...(this.options.livePrivate ? {privateInbound:{scope:this.options.livePrivate,event}} : {}),
              route: evidence.request, evidence, promptVersion: preview.routing.promptVersion,
              preview: input.preview, draftConversationVersion: input.expectedConversationVersion,
              currentConversationVersion: input.expectedConversationVersion,
              draftFactFingerprint: input.factFingerprint, currentFactFingerprint: input.factFingerprint,
              hasExistingDelivery: false,
              ...(input.modelAttempts.some(attempt => attempt.status !== "completed")
                ? {processingFailure:"provider_invalid_response" as const} : {}),
            });
            if (notice && grounded.dailyLimit === "unlimited" && autoConfig.recipientScope && this.options.livePrivate) {
              stored = await this.options.reviewStore.finalizeMissingFactNotice({ ...input, decision:"automatic",
                automaticAllowedJids: [], recipientScope:{...autoConfig.recipientScope,startedAt:this.options.livePrivate.startedAt},
                armObservedAt:now.toISOString(),freshnessCutoff:new Date(now.getTime()-autoConfig.freshnessMs).toISOString(),
                dailyLimit:"unlimited",policyVersion:"grounded-auto-v1",notice:{locale:notice.locale,
                  templateVersion:notice.templateVersion,textHash:notice.textHash} });
            }
          }
        }
        stored ??= await this.options.reviewStore.finalizeConsultationPreview(input);
        startIdentityMatch();
        if (stored.duplicate) return {kind:"duplicate"};
        if (stored.reviewStatus === "superseded") return {kind:"superseded"};
        if (stored.reviewStatus === "automatic_queued") return {kind:"automatic_queued"};
        const knowledge = evidence.schemaVersion === 8 && evidence.inventory.results.every(result=>result.kind==="resolved")
          ? evidence.knowledge : evidence;
        const request = knowledge.request;
        const ingredientBenefitGap = request.action === "product_consultation" && request.needs.length === 0 &&
          request.products.length > 0 && request.products.every(product => product.intents.every(isIngredientBenefitIntent)) &&
          knowledge.missing.some(kind => kind === "public_fact" || kind === "approved_translation" || kind === "source_unavailable");
        return {kind:"pending_review",...(ingredientBenefitGap?{ingredientBenefitGap:true as const}:{})};
      } catch (error) { return releaseAfterPersistenceFailure(error); }
    }
    if (preview.routing.route.action === "product_consultation" && observer !== undefined) {
      try {
        if (await this.queueAcknowledgement(event,reviewOnly,"source_unavailable")) {
          startIdentityMatch();
          return {kind:"automatic_queued"};
        }
        const stored = await this.options.reviewStore.registerInboundFailure({
          requestId: event.requestId, channelMessageId: event.channelMessageId, authorizationJid,
          chatJid: event.chatJid, bodyText: event.bodyText, occurredAt: event.occurredAt, errorCategory: "source_unavailable",
        });
        startIdentityMatch();
        return stored.duplicate ? { kind: "duplicate" } : { kind: "human_required" };
      } catch (error) { return releaseAfterPersistenceFailure(error); }
    }
    if (preview.routing.model === null || preview.routing.usage === null || preview.routing.promptVersion === "pk-consult-route-v2" ||
        preview.routing.route.action === "product_consultation" ||
        (preview.routing.promptVersion !== "n4b-inventory-route-v4" && observer === undefined)) {
      return releaseAfterPersistenceFailure(new ReviewStoreError("store_unavailable"));
    }
    const route = preview.routing.route.action === "inventory_search"
      ? {
          action: "inventory_search" as const,
          products: preview.routing.route.products.map(({ keyword }) => ({ keyword })),
          replyLanguage: preview.routing.route.replyLanguage,
        }
      : {
          action: preview.routing.route.action,
          replyLanguage: preview.routing.route.replyLanguage,
        };
    const response = preview.execution.response;
    const safePreview = {
      status: response.status,
      customerText: response.customerText,
      replyLanguage: response.replyLanguage,
      requiresHumanApproval: true as const,
      delivery: "local_only" as const,
      ...(response.queriedAt === undefined ? {} : { queriedAt: response.queriedAt }),
    };
    const autoReplyConfig = this.options.dailyDraft ? null : auto;
    let armState: AutoReplyArmState = "disarmed";
    if (autoReplyConfig !== null) {
      try {
        armState = await this.options.readArmState(autoReplyConfig.armFilePath);
      } catch {
        armState = "unready";
      }
    }
    const now = this.options.now();
    const decision = decideAutoReply({
      config: autoReplyConfig,
      connectorAllowedJids: this.options.allowedJids,
      armState,
      authorizationJid,
      now,
      route,
      promptVersion: preview.routing.promptVersion,
      sourceMetadata: [],
      preview: safePreview,
      // A fresh reservation has no draft or delivery yet. The database repeats
      // these checks against the locked conversation before it queues anything.
      draftConversationVersion: 1,
      currentConversationVersion: 1,
      draftFactFingerprint: preview.execution.factFingerprint,
      currentFactFingerprint: preview.execution.factFingerprint,
      hasExistingDelivery: false,
    });
    const automaticControls = decision.kind === "automatic" && autoReplyConfig !== null
      ? {
          decision: "automatic" as const,
          automaticAllowedJids: [...autoReplyConfig.allowedJids],
          armObservedAt: now.toISOString(),
          freshnessCutoff: new Date(
            now.getTime() - autoReplyConfig.freshnessMs,
          ).toISOString(),
        }
      : {
          decision: decision.kind === "automatic" ? "unready" as const : decision.kind,
          automaticAllowedJids: [] as readonly string[],
        };

    try {
      const stored = await this.options.reviewStore.finalizeInventoryPreview({
        requestId: event.requestId,
        channelMessageId: event.channelMessageId,
        authorizationJid,
        chatJid: event.chatJid,
        bodyText: event.bodyText,
        occurredAt: event.occurredAt,
        route,
        model: preview.routing.model,
        promptVersion: preview.routing.promptVersion,
        latencyMs: preview.routing.latencyMs,
        usage: {
          promptTokens: preview.routing.usage.promptTokens,
          completionTokens: preview.routing.usage.completionTokens,
          totalTokens: preview.routing.usage.totalTokens,
        },
        preview: safePreview,
        factFingerprint: preview.execution.factFingerprint,
        ...automaticControls,
      });
      startIdentityMatch();
      if (stored.duplicate) return { kind: "duplicate" };
      if (stored.reviewStatus === "superseded") return { kind: "superseded" };
      if (stored.reviewStatus === "automatic_queued") {
        return { kind: "automatic_queued" };
      }
      return { kind: "pending_review" };
    } catch (persistenceError) {
      return releaseAfterPersistenceFailure(persistenceError);
    }
  }
}
