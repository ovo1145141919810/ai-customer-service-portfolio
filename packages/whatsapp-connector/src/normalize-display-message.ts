import { createHash } from "node:crypto";
import { normalizeWhatsAppPn } from "../../customer-identity/src/phone.js";
import { combinePhoneEvidence, sdkIdentityPairs } from "./identity-observation.js";
import type { DisplayBatch, DisplayMessage } from "../../conversation-inbox/src/contracts.js";
const object=(value:unknown):Record<string,unknown>|undefined=>typeof value==="object"&&value!==null?value as Record<string,unknown>:undefined;
const privateJid=(value:unknown):value is string=>typeof value==="string"&&/^\d+@(s\.whatsapp\.net|lid)$/.test(value);
function stamp(value:unknown):string|null {
  try {
    const raw=object(value);const number=typeof raw?.toNumber==="function"?raw.toNumber.call(value):Number(value);
    if(value===null||value===undefined||!Number.isFinite(number)||number<=0)return null;
    return new Date(number*1000).toISOString();
  } catch {return null;}
}
export function displayEventId(account:string,id:string) {
  const hash=createHash("sha256").update(`${account}\0${id}`).digest("hex");
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-5${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`;
}
export type DisplayRejectionReason = "normalization_reject_missing_chat"|"normalization_reject_group"|"normalization_reject_broadcast"|
  "normalization_reject_device_chat"|"normalization_reject_other_chat"|"normalization_reject_self_chat"|"normalization_reject_self_alternate"|
  "normalization_reject_id"|"normalization_reject_timestamp"|"normalization_reject_content"|"normalization_reject_direction"|"normalization_reject_duplicate";
export function normalizeDisplayMessages(payload:unknown,source:"live"|"history"|"append",options:{accountId:string;ownJids:readonly string[];now:Date;observeRejection?:(reason:DisplayRejectionReason)=>void}):
 {messages:readonly DisplayMessage[];chats:DisplayBatch["chats"];skipped:number} {
  const data=object(payload),messages:DisplayMessage[]=[],chats:Array<DisplayBatch["chats"][number]>=[];
  const own=new Set(options.ownJids.map(jid=>jid.replace(/:\d+(?=@)/,""))),seen=new Set<string>();let skipped=0;
  const mappings=(Array.isArray(data?.lidPnMappings)?data.lidPnMappings:[]).flatMap(value=>sdkIdentityPairs(value,"mapping"))
    .filter(pair=>!own.has(pair.lid)&&!own.has(pair.pn));
  for(const input of Array.isArray(data?.messages)?data.messages:[]) {
    const row=object(input),key=object(row?.key),content=object(row?.message),chat=key?.remoteJid,id=key?.id;
    const at=stamp(row?.messageTimestamp);
    if(!privateJid(chat)||own.has(chat)||(typeof key?.remoteJidAlt==="string"&&own.has(key.remoteJidAlt))||
      typeof id!=="string"||id.length<6||id.length>256||!at||!content||typeof key?.fromMe!=="boolean"||seen.has(id)) {
      skipped++;
      if(options.observeRejection) {
        const reason:DisplayRejectionReason=!privateJid(chat)?typeof chat!=="string"?"normalization_reject_missing_chat":
          chat.endsWith("@g.us")?"normalization_reject_group":chat.endsWith("@broadcast")?"normalization_reject_broadcast":
          chat.includes(":")?"normalization_reject_device_chat":"normalization_reject_other_chat":
          own.has(chat)?"normalization_reject_self_chat":typeof key?.remoteJidAlt==="string"&&own.has(key.remoteJidAlt)?"normalization_reject_self_alternate":
          typeof id!=="string"||id.length<6||id.length>256?"normalization_reject_id":!at?"normalization_reject_timestamp":
          !content?"normalization_reject_content":typeof key?.fromMe!=="boolean"?"normalization_reject_direction":"normalization_reject_duplicate";
        try{options.observeRejection(reason);}catch{ /* Diagnostics must not change message acceptance. */ }
      }
      continue;
    }
    let kind:DisplayMessage["kind"]="unsupported",bodyText:string|null=null;
    if(!content.viewOnceMessage&&!content.viewOnceMessageV2&&!content.viewOnceMessageV2Extension&&!content.ephemeralMessage&&!content.protocolMessage&&!content.editedMessage) {
      const extended=object(content.extendedTextMessage);
      const text=typeof content.conversation==="string"?content.conversation:extended?.text;
      if(typeof text==="string"&&text.length>0&&text.length<=4096){kind="text";bodyText=text;}
      else for(const media of ["image","audio","video","document"] as const) {
        const value=object(content[`${media}Message`]);if(!value)continue;kind=media;
        if(typeof value.caption==="string"&&value.caption.length>0&&value.caption.length<=4096)bodyText=value.caption;
        break;
      }
    }
    const phones=[];
    if(chat.endsWith("@s.whatsapp.net"))phones.push(normalizeWhatsAppPn(chat,at,"whatsapp_pn"));
    for(const value of [key?.remoteJidAlt,...(key?.fromMe?[]:[key?.senderPn])])
      if(typeof value==="string"&&value.endsWith("@s.whatsapp.net")&&!own.has(value))phones.push(normalizeWhatsAppPn(value,at,"whatsapp_payload"));
    const lid=chat.endsWith("@lid")?chat:typeof key?.remoteJidAlt==="string"&&key.remoteJidAlt.endsWith("@lid")?key.remoteJidAlt:null;
    for(const pair of mappings)if(pair.lid===lid)phones.push(normalizeWhatsAppPn(pair.pn,at,"whatsapp_mapping"));
    const identity={lid,phone:combinePhoneEvidence(phones)};
    if(kind==="unsupported")skipped++;
    seen.add(id);messages.push({eventId:displayEventId(options.accountId,id),channelMessageId:id,chatJid:chat,
      direction:key.fromMe?"outbound":"inbound",source:key.fromMe?"phone":source,kind,bodyText,occurredAt:at,identity});
  }
  const seenChats=new Set<string>();
  for(const input of Array.isArray(data?.chats)?data.chats:[]) {
    const row=object(input),chat=row?.id,at=stamp(row?.conversationTimestamp??row?.lastMessageRecvTimestamp);
    if(!privateJid(chat)||own.has(chat)||seenChats.has(chat)||!at){skipped++;continue;}
    seenChats.add(chat);chats.push({chatJid:chat,displayName:typeof row?.name==="string"&&row.name.trim()?row.name.slice(0,128):null,
      lastMessageAt:at,identity:chat.endsWith("@lid")?{lid:chat,phone:combinePhoneEvidence(mappings.filter(pair=>pair.lid===chat).map(pair=>normalizeWhatsAppPn(pair.pn,at,"whatsapp_mapping")))}:
        {lid:null,phone:normalizeWhatsAppPn(chat,at,"whatsapp_pn")}});
  }
  return {messages,chats,skipped};
}
