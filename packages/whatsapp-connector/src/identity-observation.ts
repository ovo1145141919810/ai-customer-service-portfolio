import {createHash} from "node:crypto";
import type {NormalizedInboundEventV1,NormalizedInboundEventV2} from "../../channel-contracts/src/whatsapp-contracts.js";
import type {IdentityAliases,PhoneResolution} from "../../customer-identity/src/contracts.js";
import {normalizeWhatsAppPn} from "../../customer-identity/src/phone.js";

const object=(value:unknown):Record<string,unknown>|undefined=>typeof value==="object"&&value!==null?value as Record<string,unknown>:undefined;
export function sdkIdentityPairs(payload:unknown,kind:"mapping"|"contacts"):Array<{lid:string;pn:string}>{
  const pairs:Array<{lid:string;pn:string}>=[];
  for(const value of kind==="contacts"?(Array.isArray(payload)?payload:[]):[payload]){
    const item=object(value);
    const lid=item?.lid??item?.id;
    const pn=kind==="mapping"?item?.pn:item?.phoneNumber??item?.id;
    if(typeof lid==="string"&&/^\d+@lid$/.test(lid)&&typeof pn==="string"&&/^\d+(?::\d+)?@s\.whatsapp\.net$/.test(pn)) pairs.push({lid,pn});
  }
  return pairs;
}
export function combinePhoneEvidence(phones:readonly PhoneResolution[]):PhoneResolution {
  if(phones.some(p=>p.state==="pending"&&p.reason==="conflicting_evidence")) return {state:"pending",reason:"conflicting_evidence"};
  const valid=phones.filter((p):p is Extract<PhoneResolution,{state:"available"}>=>p.state==="available");
  if(new Set(valid.map(p=>p.e164)).size>1) return {state:"pending",reason:"conflicting_evidence"};
  return valid[0]??{state:"pending",reason:phones.some(p=>p.state==="pending"&&p.reason==="invalid")?"invalid":"missing"};
}
export async function enrichInboundIdentity(event:NormalizedInboundEventV1,rawKey:unknown,accountId:string,observedAt:string,
  lookup:((lid:string)=>Promise<string|null>)|undefined,previous:PhoneResolution|undefined):Promise<NormalizedInboundEventV2>{
  const key=object(rawKey);
  const lid=event.chatJid.endsWith("@lid")?event.chatJid:typeof key?.remoteJidAlt==="string"&&/^\d+@lid$/.test(key.remoteJidAlt)?key.remoteJidAlt:null;
  const evidence:PhoneResolution[]=[];
  if(event.chatJid.endsWith("@s.whatsapp.net")) evidence.push(normalizeWhatsAppPn(event.chatJid,observedAt,"whatsapp_pn"));
  for(const value of [key?.senderPn,key?.remoteJidAlt]) if(typeof value==="string"&&value.endsWith("@s.whatsapp.net")) evidence.push(normalizeWhatsAppPn(value,observedAt,"whatsapp_payload"));
  if(previous) evidence.push(previous);
  if(lid && lookup){
    let timer:ReturnType<typeof setTimeout>|undefined;
    try{const pn=await Promise.race([lookup(lid).catch(()=>null),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),1000);})]);
      if(pn) evidence.push(normalizeWhatsAppPn(pn,observedAt,"whatsapp_mapping"));
    }finally{clearTimeout(timer);}
  }
  const phone=combinePhoneEvidence(evidence);
  // Namespace the durable event by public account ID; never expose an alias in its ID.
  const hash=createHash("sha256").update(`${accountId}\0${event.channelMessageId}`).digest("hex");
  const requestId=`${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`;
  const identity:IdentityAliases={phone,lid};
  return {...event,schemaVersion:2,requestId,channelAccountId:accountId,identity,
    senderJid:phone.state==="available"?`${phone.e164.slice(1)}@s.whatsapp.net`:event.senderJid};
}
