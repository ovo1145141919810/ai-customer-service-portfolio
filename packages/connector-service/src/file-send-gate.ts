import { lstat, mkdir, open, opendir, readFile, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { sendResultSchema, type SendResult } from "../../channel-contracts/src/whatsapp-contracts.js";

export interface DeliverySendGate {
  send(deliveryId:string,fingerprint:string,dispatch:()=>Promise<SendResult>):Promise<SendResult>;
}
export class DeliverySendGateError extends Error {
  constructor(readonly category:"invalid"|"conflict"|"unavailable"){super(`delivery_send_gate_${category}`);}
}
const markerSchema=z.object({schemaVersion:z.literal(2),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),createdAt:z.iso.datetime()}).strict();
const retentionMs=60*24*60*60*1000;

export async function createFileDeliverySendGate(directory:string,now:()=>number=Date.now):Promise<DeliverySendGate>{
  if(!isAbsolute(directory))throw new DeliverySendGateError("invalid");
  const root=resolve(directory),canonical=(path:string)=>process.platform==="win32"?path.toLowerCase():path;
  let lastTime=now(),nextExpiry=Infinity;
  function checkRetention():number{
    const at=now();
    if(!Number.isFinite(at)||!Number.isFinite(lastTime)||at<lastTime||Math.abs(at)>8.64e15||at>=nextExpiry)
      throw new DeliverySendGateError("unavailable");
    lastTime=at;return at;
  }
  async function readMarker(path:string){
    const stat=await lstat(path);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>256)throw new Error();
    const marker=markerSchema.parse(JSON.parse(await readFile(path,"utf8"))),created=Date.parse(marker.createdAt);
    if(created>checkRetention())throw new Error();
    nextExpiry=Math.min(nextExpiry,created+retentionMs);checkRetention();return marker;
  }
  try{
    checkRetention();
    await mkdir(root,{recursive:true,mode:0o700});
    const stat=await lstat(root);
    if(!stat.isDirectory()||stat.isSymbolicLink()||canonical(await realpath(root))!==canonical(root))throw new Error();
    // No verified general legal-hold authority exists yet. Stop when review is due; never purge or reset the anchor.
    for await(const entry of await opendir(root)){
      if(!entry.isFile()||!z.uuid().safeParse(entry.name.slice(0,-5)).success||!entry.name.endsWith(".json"))throw new Error();
      await readMarker(join(root,entry.name));
    }
  }catch{throw new DeliverySendGateError("unavailable");}
  const active=new Map<string,{fingerprint:string;work:Promise<SendResult>}>();
  const recent=new Map<string,{fingerprint:string;result:SendResult}>();
  async function reserveAndDispatch(id:string,fingerprint:string,dispatch:()=>Promise<SendResult>):Promise<SendResult>{
    const path=join(root,`${id}.json`),createdAt=new Date(checkRetention()).toISOString();
    let handle;
    try{handle=await open(path,"wx",0o600);}
    catch(error){
      if((error as NodeJS.ErrnoException).code!=="EEXIST")throw new DeliverySendGateError("unavailable");
      let marker;
      try{
        marker=await readMarker(path);
      }catch{throw new DeliverySendGateError("unavailable");}
      if(marker.fingerprint!==fingerprint)throw new DeliverySendGateError("conflict");
      return {state:"uncertain",errorCategory:"send_reservation_exists"};
    }
    try{await handle.writeFile(JSON.stringify({schemaVersion:2,fingerprint,createdAt}),"utf8");await handle.sync();}
    catch{throw new DeliverySendGateError("unavailable");}
    finally{await handle.close().catch(()=>undefined);}
    nextExpiry=Math.min(nextExpiry,Date.parse(createdAt)+retentionMs);checkRetention();
    let result:SendResult;
    try{result=sendResultSchema.parse(await dispatch());}
    catch{result={state:"uncertain",errorCategory:"transport_throw"};}
    if(result.state==="failed"&&result.errorCategory==="not_connected"){
      // Only the transport's proven pre-send failure can release this exact marker.
      try{await unlink(path);}catch{return {state:"uncertain",errorCategory:"send_guard_unavailable"};}
      return result;
    }
    if(recent.size>=1000)recent.delete(recent.keys().next().value!);
    recent.set(id,{fingerprint,result:Object.freeze(result)});
    return result;
  }
  return Object.freeze({
    async send(deliveryId:string,fingerprint:string,dispatch:()=>Promise<SendResult>):Promise<SendResult>{
      if(!z.uuid().safeParse(deliveryId).success||!/^[a-f0-9]{64}$/.test(fingerprint))throw new DeliverySendGateError("invalid");
      checkRetention();
      const pending=active.get(deliveryId),cached=recent.get(deliveryId);
      if(pending||cached){
        if((pending??cached)!.fingerprint!==fingerprint)throw new DeliverySendGateError("conflict");
        return pending?pending.work:cached!.result;
      }
      if(active.size!==0)throw new DeliverySendGateError("unavailable");
      const work=reserveAndDispatch(deliveryId,fingerprint,dispatch);active.set(deliveryId,{fingerprint,work});
      try{return await work;}finally{active.delete(deliveryId);}
    },
  });
}
