import { z } from "zod";
import {INGREDIENT_COVERAGE_FACT_ID,storedPartialPublicReplyTextMatches} from "../../product-knowledge/src/partial-public-reply.js";
import { allPrivateReplyScopeSchema, oneToOneJidSchema, type AllPrivateReplyScope, type SendResult } from "../../channel-contracts/src/whatsapp-contracts.js";
import type { AutoReplyArmState } from "../../auto-reply/src/arm-state.js";
import type { UnverifiedFactNoticeEvidence } from "../../auto-reply/src/unverified-fact-notice.js";
import type { SupportHelpEvidence } from "../../auto-reply/src/support-help.js";
import type { CompanyCategoryEvidence } from "../../auto-reply/src/company-category-replies.js";
import {validateBusinessDialogueEvidence,type BusinessDialogueEvidence} from "../../auto-reply/src/business-dialogue.js";
import {validateWorkbookCatalogueEvidence} from '../../product-knowledge/src/workbook-catalogue.js';
import type { PurchaseHistoryStatusEvidence } from "../../auto-reply/src/purchase-history-status.js";
import type { OutboundGateway } from "../../messaging/src/types.js";
import type { EvidenceSnapshot, EvidenceSnapshotV3, EvidenceValidation, ReplyKind } from "../../product-knowledge/src/contracts.js";
import {matchesStoredMixedSourceReply,type MixedSourceEvidence} from "../../product-knowledge/src/mixed-source-evidence.js";
import {renderInventoryItems} from '../../inventory-agent/src/authoritative-inventory-display.js';

export type DeliverySource = "human_approved" | "automatic";

export interface ClaimedDelivery {
  readonly deliveryId: string;
  readonly draftId: string;
  readonly authorizationJid: string;
  readonly chatJid: string;
  readonly content: string;
  readonly attemptCount: number;
  readonly source: DeliverySource;
  readonly replyKind: ReplyKind;
  readonly evidence: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence | UnverifiedFactNoticeEvidence | SupportHelpEvidence | PurchaseHistoryStatusEvidence | CompanyCategoryEvidence | BusinessDialogueEvidence | null;
  readonly queriedAt: string | null;
  readonly automaticQueuedAt?: string;
  readonly privateAccountId?: string;
}

export type CompletedDeliveryState =
  | "accepted"
  | "delivered"
  | "read"
  | "failed"
  | "uncertain";

export interface ApprovedDeliveryStore {
  observeClaimTime?(workerId:string,deliveryId:string):Promise<string>;
  authorizeClaimed(workerId: string, deliveryId: string, validation: EvidenceValidation, controls?: {
    readonly automaticAllowedJids: readonly string[];
    readonly automaticFreshnessCutoff: string;
  }): Promise<"authorized" | "cancelled">;
  recoverAbandoned(claimedBefore: string): Promise<number>;
  cancelQueuedAutomatic(): Promise<number>;
  expireQueuedAutomatic(freshnessCutoff: string): Promise<number>;
  claim(
    workerId: string,
    humanAllowedJids: readonly string[],
    automaticAllowedJids: readonly string[],
    automaticFreshnessCutoff: string,
    onlyDeliveryId?: string,
  ): Promise<ClaimedDelivery | null>;
  complete(
    workerId: string,
    deliveryId: string,
    result: SendResult,
  ): Promise<CompletedDeliveryState>;
  release(
    workerId: string,
    deliveryId: string,
    automaticRequeueAllowed: boolean,
    automaticFreshnessCutoff: string,
  ): Promise<"queued" | "cancelled">;
}

export interface ApprovedDeliveryWorker {
  start(): Promise<void>;
  stop(): Promise<void>;
  pollOnce(): Promise<"idle" | "processed">;
}

export type ApprovedDeliveryWorkerEvent =
  | {
      readonly event: "approved_delivery_clock_wait";
      readonly service: "outbound-worker";
      readonly delayMs: number;
    }
  | {
      readonly event: "approved_delivery_processed";
      readonly service: "outbound-worker";
      readonly deliveryId: string;
      readonly state: CompletedDeliveryState;
      readonly source: DeliverySource;
      readonly attemptCount: number;
      readonly latencyMs: number;
    }
  | {
      readonly event: "approved_delivery_poll_failed";
      readonly service: "outbound-worker";
    }
  | {
      readonly event: "mixed_automatic_delivery_timing";
      readonly service: "outbound-worker";
      readonly state: CompletedDeliveryState;
      readonly pollToClaimMs: number;
      readonly sourceValidationMs: number;
      readonly authorizationMs: number;
      readonly connectorMs: number;
      readonly completionMs: number;
    };

export interface ApprovedDeliveryWorkerOptions {
  readonly workerId: string;
  readonly store: ApprovedDeliveryStore;
  readonly gateway: OutboundGateway;
  readonly channelAccountId?: string;
  readonly beforeSend?: (workerId:string,deliveryId:string)=>Promise<boolean>;
  readonly allowedJids: readonly string[];
  readonly onlyDeliveryId?: string;
  readonly groundedAutomatic?: boolean;
  readonly authoritativeInventoryEnabled?: boolean;
  readonly automaticDelivery?: {
    readonly allowedJids: readonly string[];
    readonly freshnessMs: number;
    readonly readArmState: () => Promise<AutoReplyArmState>;
    readonly recipientScope?: AllPrivateReplyScope;
  };
  readonly pollIntervalMs: number;
  readonly abandonedSendingAfterMs: number;
  readonly now?: () => number;
  readonly validateEvidence?: (snapshot: EvidenceSnapshot | EvidenceSnapshotV3 | MixedSourceEvidence,lookupText?:string) => Promise<EvidenceValidation>;
  readonly validateNoticeEvidence?: (snapshot: UnverifiedFactNoticeEvidence) => Promise<EvidenceValidation>;
  readonly validateSupportHelpEvidence?: (snapshot: SupportHelpEvidence) => Promise<EvidenceValidation>;
  readonly validateCompanyCategoryEvidence?: (snapshot: CompanyCategoryEvidence) => Promise<EvidenceValidation>;
  readonly validatePurchaseHistoryStatusEvidence?: (snapshot: PurchaseHistoryStatusEvidence) => Promise<EvidenceValidation>;
  readonly logger?: (event: ApprovedDeliveryWorkerEvent) => void;
}

export class ApprovedDeliveryWorkerImpl implements ApprovedDeliveryWorker {
  private readonly allowedJids: ReadonlySet<string>;
  private readonly automaticAllowedJids: ReadonlySet<string>;
  private readonly now: () => number;
  private readonly onlyDeliveryId: string | undefined;
  private targetAttempted = false;
  private timer: NodeJS.Timeout | undefined;
  private active: Promise<"idle" | "processed"> | undefined;
  private started = false;
  private stopped = false;

  constructor(private readonly options: ApprovedDeliveryWorkerOptions) {
    if(options.automaticDelivery?.recipientScope&&(!allPrivateReplyScopeSchema.safeParse(options.automaticDelivery.recipientScope).success||
      options.groundedAutomatic!==true||options.allowedJids.length!==0||options.automaticDelivery.allowedJids.length!==0||options.automaticDelivery.freshnessMs!==120_000))
      throw new Error("invalid_private_delivery_scope");
    if (options.onlyDeliveryId !== undefined && (!z.uuid().safeParse(options.onlyDeliveryId).success ||
        options.allowedJids.length !== 1 || !/^\d+@s\.whatsapp\.net$/.test(options.allowedJids[0]!) ||
        options.automaticDelivery !== undefined || options.groundedAutomatic === true || !options.validateEvidence)) {
      throw new Error("invalid_target_delivery");
    }
    this.onlyDeliveryId = options.onlyDeliveryId;
    this.allowedJids = new Set(options.allowedJids);
    this.automaticAllowedJids = new Set(options.automaticDelivery?.allowedJids ?? []);
    this.now = options.now ?? Date.now;
  }

  async start(): Promise<void> {
    if (this.onlyDeliveryId !== undefined) throw new Error("targeted_delivery_manual_only");
    if (this.started) return;
    if (this.stopped) throw new Error("worker_stopped");
    await this.options.store.recoverAbandoned(
      new Date(this.now() - this.options.abandonedSendingAfterMs).toISOString(),
    );
    if (this.stopped) return;
    this.started = true;
    this.timer = setInterval(() => {
      void this.pollOnce().catch(() => {
        this.options.logger?.({
          event: "approved_delivery_poll_failed",
          service: "outbound-worker",
        });
      });
    }, this.options.pollIntervalMs);
  }

  pollOnce(): Promise<"idle" | "processed"> {
    if (this.stopped) return Promise.resolve("idle");
    if (this.active) return this.active;
    const operation = this.runPoll();
    this.active = operation;
    void operation.finally(() => {
      if (this.active === operation) this.active = undefined;
    }).catch(() => undefined);
    return operation;
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.stopped = true;
    await this.active;
  }

  private automaticFresh(delivery: ClaimedDelivery, cutoff: string): boolean {
    if (delivery.source !== "automatic") return true;
    const grounded = this.options.groundedAutomatic === true;
    const time = grounded ? delivery.automaticQueuedAt : delivery.queriedAt;
    const inventoryV3 = this.options.authoritativeInventoryEnabled === true && delivery.evidence?.schemaVersion === 3 &&
      delivery.evidence.replyKind === delivery.replyKind && delivery.evidence.results.every(result =>
        Date.parse(result.observedAt) >= Date.parse(cutoff) && Date.parse(result.observedAt) <= this.now() &&
        (result.kind !== "resolved" || Date.parse(result.queriedAt) >= Date.parse(cutoff) && Date.parse(result.queriedAt) <= this.now()));
    const fixedNotice = this.options.automaticDelivery?.recipientScope !== undefined &&
      (delivery.evidence?.schemaVersion === 4 || delivery.evidence?.schemaVersion === 5 || delivery.evidence?.schemaVersion === 6 || delivery.evidence?.schemaVersion === 7 || delivery.evidence?.schemaVersion===9) && delivery.evidence.replyKind === delivery.replyKind &&
      delivery.replyKind === "clarification" &&
      delivery.privateAccountId === this.options.automaticDelivery.recipientScope.accountId;
    const mixed=grounded&&this.options.authoritativeInventoryEnabled===true&&delivery.evidence?.schemaVersion===8&&delivery.replyKind==="mixed"&&
      delivery.evidence.knowledge.products.every(product=>Date.parse(product.source.queriedAt)>=Date.parse(cutoff)&&Date.parse(product.source.queriedAt)<=this.now())&&
      delivery.evidence.inventory.results.every(result=>Date.parse(result.observedAt)>=Date.parse(cutoff)&&Date.parse(result.observedAt)<=this.now()&&
        (result.kind!=="resolved"||Date.parse(result.queriedAt)>=Date.parse(cutoff)&&Date.parse(result.queriedAt)<=this.now()));
    return (grounded ? delivery.evidence?.schemaVersion === 2 && delivery.evidence.replyKind === delivery.replyKind || inventoryV3 || mixed || fixedNotice
      : delivery.replyKind === "inventory" && delivery.evidence === null) && typeof time === "string" &&
      Date.parse(time) >= Date.parse(cutoff) && Date.parse(time) <= this.now();
  }

  private automaticRecipientAllowed(delivery: ClaimedDelivery): boolean {
    const scope=this.options.automaticDelivery?.recipientScope;
    return scope?delivery.source==="automatic"&&delivery.privateAccountId===scope.accountId&&
      oneToOneJidSchema.safeParse(delivery.authorizationJid).success&&oneToOneJidSchema.safeParse(delivery.chatJid).success:
      this.automaticAllowedJids.has(delivery.authorizationJid);
  }

  private async runPoll(): Promise<"idle" | "processed"> {
    const pollStartedAt = this.options.logger ? performance.now() : 0;
    const targeted = this.onlyDeliveryId !== undefined;
    if (targeted && this.targetAttempted) return "idle";
    if (!targeted) {
      await this.options.store.recoverAbandoned(
        new Date(this.now() - this.options.abandonedSendingAfterMs).toISOString(),
      );
    }
    if (this.stopped) return "idle";
    if (this.options.gateway.isReady) {
      let ready = false;
      try {
        ready = await this.options.gateway.isReady();
      } catch {
        ready = false;
      }
      if (!ready || this.stopped) return "idle";
    }

    let freshnessCutoff = new Date(
      this.now() - (this.options.automaticDelivery?.freshnessMs ?? 120_000),
    ).toISOString();
    let automaticAllowedJids: readonly string[] = [];
    let privateArmed=false;
    if (!targeted && this.options.automaticDelivery) {
      let armState: AutoReplyArmState = "unready";
      try {
        armState = await this.options.automaticDelivery.readArmState();
      } catch {
        armState = "unready";
      }
      await this.options.store.expireQueuedAutomatic(freshnessCutoff);
      if (armState === "armed") {
        automaticAllowedJids = [...this.automaticAllowedJids];
        privateArmed=this.options.automaticDelivery.recipientScope!==undefined;
      } else {
        await this.options.store.cancelQueuedAutomatic();
      }
    } else if (!targeted) {
      await this.options.store.cancelQueuedAutomatic();
    }

    if (this.allowedJids.size === 0 && automaticAllowedJids.length === 0 && !privateArmed) {
      return "idle";
    }
    // Consume the single attempt before the RPC, including errors or an absent target.
    if (targeted) this.targetAttempted = true;
    const delivery = await this.options.store.claim(
      this.options.workerId,
      [...this.allowedJids],
      automaticAllowedJids,
      freshnessCutoff,
      ...(this.onlyDeliveryId === undefined ? [] : [this.onlyDeliveryId] as const),
    );
    if (!delivery) return "idle";
    if (targeted && (delivery.deliveryId !== this.onlyDeliveryId || delivery.source !== "human_approved" ||
        delivery.attemptCount !== 1 || delivery.evidence === null || !this.allowedJids.has(delivery.authorizationJid))) {
      throw new Error("target_delivery_mismatch");
    }

    const startedAt = this.now();
    const timings = this.options.logger && delivery.source === "automatic" && delivery.evidence?.schemaVersion === 8
      ? {pollToClaimMs: Math.round(performance.now() - pollStartedAt), sourceValidationMs: 0, authorizationMs: 0, connectorMs: 0}
      : undefined;
    let result: SendResult;
    const sourceAllowed = delivery.source === "automatic"
      ? this.automaticRecipientAllowed(delivery) &&
        (privateArmed||automaticAllowedJids.includes(delivery.authorizationJid))
      : this.allowedJids.has(delivery.authorizationJid);
    if(sourceAllowed&&delivery.source==="automatic"&&this.options.groundedAutomatic===true){
      const aheadMs=Date.parse(delivery.automaticQueuedAt??"")-this.now();
      if(aheadMs>0&&aheadMs<=1000){
        this.options.logger?.({event:"approved_delivery_clock_wait",service:"outbound-worker",delayMs:Math.ceil(aheadMs)});
        await new Promise<void>(resolve=>setTimeout(resolve,Math.ceil(aheadMs)));
        freshnessCutoff=new Date(this.now()-(this.options.automaticDelivery?.freshnessMs??120_000)).toISOString();
        if(this.stopped){
          await this.options.store.release(this.options.workerId,delivery.deliveryId,false,freshnessCutoff);
          return "processed";
        }
      }
    }
    const automaticFresh = this.automaticFresh(delivery, freshnessCutoff);
    if(delivery.evidence?.schemaVersion===8&&!matchesStoredMixedSourceReply(delivery.evidence,delivery.content)){
      await this.options.store.release(this.options.workerId,delivery.deliveryId,false,freshnessCutoff);return "processed";
    }
    if(delivery.source==="automatic" && delivery.evidence?.schemaVersion===2 && delivery.evidence.missing.includes("public_fact") &&
      !storedPartialPublicReplyTextMatches(delivery.evidence,delivery.content)) {
      await this.options.store.release(this.options.workerId,delivery.deliveryId,false,freshnessCutoff);
      return "processed";
    }
    if (delivery.source === "automatic" && (!sourceAllowed || !automaticFresh)) {
      await this.options.store.release(
        this.options.workerId,
        delivery.deliveryId,
        false,
        freshnessCutoff,
      );
      return "processed";
    }
    if (!sourceAllowed) {
      result = { state: "failed", errorCategory: "recipient_not_allowlisted" };
    } else {
      if (delivery.evidence !== null || delivery.replyKind !== "inventory") {
        const validationStartedAt = timings ? performance.now() : 0;
        let validation: EvidenceValidation = {
          status: "unavailable", validatedAt: new Date(this.now()).toISOString(), reason: "source_unavailable",
        };
        if (delivery.evidence?.schemaVersion===9){
          validation=validateBusinessDialogueEvidence(delivery.evidence,new Date(this.now()));
          for(const catalogue of [...(delivery.evidence.catalogue?[delivery.evidence.catalogue]:[]),...(delivery.evidence.answerParts?.catalogues??[])]){
            if(validation.status!=='valid')break;
            const currentCatalogue=validateWorkbookCatalogueEvidence(catalogue,process.cwd(),new Date(this.now()));
            if(currentCatalogue.status!=='valid')validation=currentCatalogue;
          }
          for(const lookup of [...(delivery.evidence.lookup?[delivery.evidence.lookup]:[]),...(delivery.evidence.answerParts?.lookups??[])]){
            if(validation.status!=='valid')break;
            const proof=lookup.evidence;
            if(proof.schemaVersion===3&&![false,true].some(conversational=>
              lookup.text===renderInventoryItems(proof.locale,proof.results,conversational).customerText)||
              proof.schemaVersion===8&&!matchesStoredMixedSourceReply(proof,lookup.text)){
              validation={status:'stale',validatedAt:new Date(this.now()).toISOString(),reason:'facts_changed'};break;
            }
            try{const current=await this.options.validateEvidence?.(lookup.evidence,lookup.text);
              if(!current)validation={status:"unavailable",validatedAt:new Date(this.now()).toISOString(),reason:"source_unavailable"};
              else if(current.status!=="valid")validation=current;
            }catch{validation={status:"unavailable",validatedAt:new Date(this.now()).toISOString(),reason:"source_unavailable"};}
          }
        } else if (delivery.evidence?.schemaVersion === 7 && this.options.validateCompanyCategoryEvidence) {
          try {validation=await this.options.validateCompanyCategoryEvidence(delivery.evidence);}catch{/* Fail closed. */}
        } else if (delivery.evidence?.schemaVersion === 6 && this.options.validatePurchaseHistoryStatusEvidence) {
          try {validation=await this.options.validatePurchaseHistoryStatusEvidence(delivery.evidence);}catch{/* Fail closed. */}
        } else if (delivery.evidence?.schemaVersion === 5 && this.options.validateSupportHelpEvidence) {
          try {validation=await this.options.validateSupportHelpEvidence(delivery.evidence);}catch{/* Fail closed. */}
        } else if (delivery.evidence?.schemaVersion === 4 && this.options.validateNoticeEvidence) {
          try { validation = await this.options.validateNoticeEvidence(delivery.evidence); } catch { /* Fail closed. */ }
        } else if (delivery.evidence !== null && delivery.evidence.schemaVersion !== 4 && delivery.evidence.schemaVersion !== 5 && delivery.evidence.schemaVersion !== 6 && delivery.evidence.schemaVersion !== 7 && this.options.validateEvidence) {
          try {
            validation = delivery.evidence.schemaVersion === 2 && delivery.evidence.products.some(product=>product.facts.some(fact=>
              fact.factId===INGREDIENT_COVERAGE_FACT_ID&&fact.kind==="ingredients"&&fact.required))
              ? await this.options.validateEvidence(delivery.evidence,delivery.content)
              : await this.options.validateEvidence(delivery.evidence);
          } catch { /* Fail closed. */ }
        }
        const authorizationStartedAt = timings ? performance.now() : 0;
        if (timings) timings.sourceValidationMs = Math.round(authorizationStartedAt - validationStartedAt);
        if(delivery.source==="automatic"&&validation.status==="valid"&&
          (delivery.evidence?.schemaVersion===8||this.options.store.observeClaimTime&&
            (delivery.evidence?.schemaVersion===2||delivery.evidence?.schemaVersion===3||
             delivery.evidence?.schemaVersion===5||delivery.evidence?.schemaVersion===9))){
          try{
            if(!this.options.store.observeClaimTime)throw new Error("claim_clock_unavailable");
            const observed=await this.options.store.observeClaimTime(this.options.workerId,delivery.deliveryId);
            const time=Date.parse(observed);
            if(!Number.isFinite(time)||time<Date.parse(delivery.automaticQueuedAt!)||
              time<this.now()-30_000||time>this.now()+5_000)throw new Error("claim_clock_invalid");
            // Source rereads have completed. Only the receipt uses the database clock.
            validation={...validation,validatedAt:observed};
          }catch{
            await this.options.store.release(this.options.workerId,delivery.deliveryId,false,freshnessCutoff);
            return "processed";
          }
        }
        if (await this.options.store.authorizeClaimed(this.options.workerId, delivery.deliveryId, validation,
          ...(this.options.groundedAutomatic === true ? [{ automaticAllowedJids,
            automaticFreshnessCutoff: new Date(this.now() - (this.options.automaticDelivery?.freshnessMs ?? 120_000)).toISOString() }] as const : [])) !== "authorized") {
          return "processed";
        }
        if (this.options.groundedAutomatic === true && delivery.source === "automatic" && validation.status !== "valid") {
          await this.options.store.release(this.options.workerId, delivery.deliveryId, false, freshnessCutoff);
          return "processed";
        }
        if (timings) timings.authorizationMs = Math.round(performance.now() - authorizationStartedAt);
      }
      // Claim/validation can yield to shutdown or to the automatic kill switch.
      const currentCutoff = new Date(this.now() - (this.options.automaticDelivery?.freshnessMs ?? 120_000)).toISOString();
      let currentAutomaticAllowed = false;
      if (delivery.source === "automatic" && this.options.automaticDelivery) {
        try { currentAutomaticAllowed = await this.options.automaticDelivery.readArmState() === "armed"; } catch { /* Fail closed. */ }
        currentAutomaticAllowed &&= this.automaticRecipientAllowed(delivery) && this.automaticFresh(delivery, currentCutoff);
      }
      if (this.stopped || (delivery.source === "automatic" ? !currentAutomaticAllowed : !this.allowedJids.has(delivery.authorizationJid))) {
        await this.options.store.release(this.options.workerId, delivery.deliveryId, false, currentCutoff);
        return "processed";
      }
      const connectorStartedAt = timings ? performance.now() : 0;
      if (this.options.beforeSend && !await this.options.beforeSend(this.options.workerId,delivery.deliveryId)) return "processed";
      try {
        const request={
          schemaVersion: 1,
          deliveryId: delivery.deliveryId,
          authorizationJid: delivery.authorizationJid,
          chatJid: delivery.chatJid,
          text: delivery.content,
        } as const;
        const scope=this.options.automaticDelivery?.recipientScope;
        const accountId=scope?.accountId ?? this.options.channelAccountId;
        const queuedAt=scope ? delivery.automaticQueuedAt! : new Date(this.now()).toISOString();
        result = await this.options.gateway.send(accountId?{...request,schemaVersion:2,channelAccountId:accountId,
          authorizationJid:delivery.authorizationJid ?? delivery.chatJid,
          queuedAt,expiresAt:new Date(Date.parse(queuedAt)+120_000).toISOString()}:request);
      } catch {
        result = { state: "uncertain", errorCategory: "transport_throw" };
      }
      if (timings) timings.connectorMs = Math.round(performance.now() - connectorStartedAt);
    }

    if (result.state === "failed" && result.errorCategory === "not_connected") {
      let automaticRequeueAllowed = false;
      if (delivery.source === "automatic" && this.options.automaticDelivery) {
        let armState: AutoReplyArmState = "unready";
        try {
          armState = await this.options.automaticDelivery.readArmState();
        } catch {
          armState = "unready";
        }
        automaticRequeueAllowed = armState === "armed" &&
          this.automaticRecipientAllowed(delivery) && this.automaticFresh(delivery,
            new Date(this.now() - this.options.automaticDelivery.freshnessMs).toISOString());
      }
      const released = await this.options.store.release(
        this.options.workerId,
        delivery.deliveryId,
        automaticRequeueAllowed,
        new Date(this.now() - (this.options.automaticDelivery?.freshnessMs ?? 120_000)).toISOString(),
      );
      return released === "queued" ? "idle" : "processed";
    }

    const completionStartedAt = timings ? performance.now() : 0;
    const state = await this.options.store.complete(
      this.options.workerId,
      delivery.deliveryId,
      result,
    );
    if (timings) {
      this.options.logger?.({
        event: "mixed_automatic_delivery_timing",
        service: "outbound-worker",
        state,
        ...timings,
        completionMs: Math.round(performance.now() - completionStartedAt),
      });
    }
    this.options.logger?.({
      event: "approved_delivery_processed",
      service: "outbound-worker",
      deliveryId: delivery.deliveryId,
      state,
      source: delivery.source,
      attemptCount: delivery.attemptCount,
      latencyMs: Math.max(0, this.now() - startedAt),
    });
    return "processed";
  }
}
