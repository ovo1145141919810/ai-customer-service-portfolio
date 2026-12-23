import {parseCaptureResult,type CaptureResult,type DisplayBatch} from "../../conversation-inbox/src/contracts.js";
import type {NormalizedInboundEvent} from "../../channel-contracts/src/whatsapp-contracts.js";
import type {InboundSpool,InboundSpoolRecord} from "./inbound-spool.js";

export function createDurableInboundForwarder(options:{spool:InboundSpool;
  capture:(batch:DisplayBatch,signal:AbortSignal)=>Promise<{status:number;result?:CaptureResult}>;
  process:(event:NormalizedInboundEvent)=>Promise<{status:number;terminal?:boolean;disposition?:"display_only"}>;
  onError:()=>void;retryDelayMs?:number}){
  const controller=new AbortController();let stopped=false,running:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  let lastAttempted:string|undefined;
  async function attempt(record:InboundSpoolRecord){
    if(stopped||record.stage==="normalizing_pending")return;
    try{
      if(record.stage==="capture_pending"){
        const result=await options.capture({...record.batch,liveBoundaryId:record.boundaryId},AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)]));
        if(result.status<200||result.status>=300)throw new Error("capture_unavailable");
        const captured=parseCaptureResult(result.result);
        if(!captured.businessEventIds.includes(record.batch.messages[0]!.eventId)){
          await options.spool.markComplete(record.key);return;
        }
        await options.spool.markCaptured(record.key);
      }
      for(const event of record.events){
        if(stopped)return;
        const result=await options.process(event);
        if(result.disposition!=="display_only"&&!(result.status===200&&result.terminal===true))return;
      }
      if(!stopped)await options.spool.markComplete(record.key);
    }catch{if(!stopped)options.onError();}
  }
  function start(){
    if(stopped||running)return;
    clearTimeout(timer);
    running=(async()=>{
      const records=(await options.spool.loadPending()).filter(record=>record.stage!=="normalizing_pending");
      const start=lastAttempted?records.findIndex(record=>record.key===lastAttempted)+1:0;
      const selected=[...records.slice(start),...records.slice(0,start)].slice(0,20);
      if(selected.length)lastAttempted=selected.at(-1)!.key;
      await Promise.all(selected.map(attempt));
    })()
      .catch(()=>{if(!stopped)options.onError();}).finally(()=>{
        running=undefined;if(!stopped)timer=setTimeout(start,options.retryDelayMs??1000);
      });
  }
  return {
    start,
    async enqueue(record:InboundSpoolRecord){await options.spool.putIfAbsent(record);start();},
    async stop(){stopped=true;clearTimeout(timer);controller.abort();await running;},
  };
}
