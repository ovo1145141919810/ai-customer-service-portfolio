import {AsyncLocalStorage} from "node:async_hooks";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import type {NormalizedInboundEvent} from "../../channel-contracts/src/whatsapp-contracts.js";

export const processingLeaseSchema=z.object({token:z.uuid(),expiresAt:z.iso.datetime({offset:true}),conversationVersion:z.number().int().nonnegative()}).strict();
export type ProcessingLease=z.infer<typeof processingLeaseSchema>;
export const queueBusinessDialogueResultSchema=z.discriminatedUnion("status",[
  z.object({status:z.enum(["queued","already_queued"]),draftId:z.uuid(),deliveryId:z.uuid()}).strict(),
  z.object({status:z.enum(["superseded","human_only","expired","lease_lost"])}).strict(),
]);
export type QueueBusinessDialogueResult=z.infer<typeof queueBusinessDialogueResultSchema>;
export type InboundProcessingContext={requestId:string;channelMessageId:string;accountId:string;boundaryId:string;
  token:string;firstObservedAt:string;deadlineAt:string;lease?:ProcessingLease};
const contexts=new AsyncLocalStorage<InboundProcessingContext>();
type Lifecycle={controller:AbortController;stopped:boolean;timer?:ReturnType<typeof setTimeout>};
const lifecycles=new WeakMap<InboundProcessingContext,Lifecycle>();
export const currentInboundProcessing=()=>contexts.getStore();
export function observeInboundProcessingStage(stage:string,outcome:string,safeErrorCode:string|null=null){
  const context=contexts.getStore();if(!context)return;
  console.info(JSON.stringify({event:"reliable_inbound_stage",requestId:context.requestId,attemptToken:context.token,stage,
    elapsedMs:Math.max(0,Date.now()-Date.parse(context.firstObservedAt)),safeErrorCode,outcome}));
}
export const inboundProcessingSignal=()=>{const context=contexts.getStore();return context?lifecycles.get(context)?.controller.signal:undefined;};
export function installInboundLeaseRenewal(renew:()=>Promise<boolean>){
  const context=contexts.getStore(),life=context?lifecycles.get(context):undefined;if(!life||life.timer)return;
  let retryMs=500;
  async function tick(){
    if(!life||life.stopped)return;
    const started=Date.now();
    let delay:number;
    try{
      if(!await renew()){life.controller.abort();return;}
      retryMs=500;
      delay=Math.max(500,5000-(Date.now()-started));
    }catch{
      // Retrying only the token-bound heartbeat is safe. A full 5s pause after
      // a 5s timeout would put the next request at the 15s lease boundary.
      delay=retryMs;
      retryMs=Math.min(2000,retryMs*2);
    }
    if(!life.stopped)life.timer=setTimeout(tick,delay);
  }
  life.timer=setTimeout(tick,5000);
}
export function withInboundProcessing<T>(event:NormalizedInboundEvent,work:()=>Promise<T>):Promise<T>{
  if(event.schemaVersion!==2||!event.recovery)return work();
  const firstObservedAt=event.recovery.firstObservedAt;
  const context:InboundProcessingContext={requestId:event.requestId,channelMessageId:event.channelMessageId,accountId:event.channelAccountId,
    boundaryId:event.recovery.boundaryId,token:randomUUID(),firstObservedAt,
    deadlineAt:new Date(Date.parse(firstObservedAt)+90_000).toISOString()};
  const life:Lifecycle={controller:new AbortController(),stopped:false};lifecycles.set(context,life);
  return contexts.run(context,async()=>{try{return await work();}finally{life.stopped=true;clearTimeout(life.timer);life.controller.abort();}});
}
export const inboundMutationNames=new Set([
  "pk_start_model_attempt","pk_finish_model_attempt","pk_finalize_consultation_preview",
  "n7_finalize_consultation_preview","n8_finalize_unlimited_consultation_preview","n9_finalize_private_consultation_preview",
  "n11_finalize_private_missing_fact_notice","n12_finalize_private_support_help","n13_finalize_private_purchase_history_status",
  "n14_finalize_private_company_category","n15_queue_private_acknowledgement","n25_queue_conversation_reply","n26_queue_business_dialogue",
  "n5_release_inbound_reservation","n5_register_inbound_failure","n6_finalize_inventory_preview",
]);
