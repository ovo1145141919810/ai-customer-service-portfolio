import { z } from "zod";
import {mkdir,readdir,readFile,unlink,writeFile} from "node:fs/promises";
import {join,resolve} from "node:path";
import {whatsappCustomerKey} from "../../agent/src/whatsapp-plugin-context.js";
import type { SupabaseReviewClients } from "../../review-store/src/supabase-clients.js";

const localeSchema = z.enum(["zh", "en", "ms"]);
const patterns = {
  zh: [/核对|核实|确认/u, /跟进|再回复|再告诉/u, /产品名称|完整产品名|具体规格|产品型号/u],
  en: [/\b(verify|check|confirm)\b/iu, /\b(follow up|get back|let you know)\b/iu, /\b(product name|product size|exact product|specific model)\b/iu],
  ms: [/\b(semak|sahkan)\b/iu, /\b(maklumkan|susulan|hubungi semula)\b/iu, /\b(nama produk|saiz produk|butiran produk)\b/iu],
} as const;

export function extractSandboxStyle(locale: string, body: string) {
  const parsed = localeSchema.safeParse(locale);
  if (!parsed.success) return undefined;
  const [verification, followUp, productDetail] = patterns[parsed.data];
  const style = verification.test(body) && followUp.test(body) ? "verify_then_follow_up"
    : productDetail.test(body) ? "ask_for_product_details" : undefined;
  return style ? {locale:parsed.data,style} : undefined;
}

export function createSandboxStyleLearner(client: SupabaseReviewClients["serviceClient"], env: NodeJS.ProcessEnv,
  options:{request?:typeof fetch;spoolDirectory?:string}={}) {
  const token=env.SANDBOX_ASTRBOT_DRAFT_TOKEN;
  if (!token) return undefined;
  const directory=options.spoolDirectory??resolve("runtime/sandbox/plugin-learning-deliveries");
  const active=new Set<string>();
  async function retryInbound(requestId:string){
    const {data,error}=await client.from("inbound_events")
      .select("authorization_jid,channel_account_id,conversation_id,message_id")
      .eq("request_id",requestId).eq("status","processed").eq("channel_account_id",env.WHATSAPP_CONVERSATION_ACCOUNT_ID)
      .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    const accountId=env.WHATSAPP_CONVERSATION_ACCOUNT_ID;
    if(error||!accountId||!data||data.channel_account_id!==accountId||!/^\d+@(s\.whatsapp\.net|lid)$/u.test(data.authorization_jid))
      throw Error("unverified_inbound_retry");
    const message=await client.from("messages").select("body_text,occurred_at").eq("id",data.message_id)
      .eq("channel_account_id",accountId).eq("conversation_id",data.conversation_id).eq("direction","inbound")
      .eq("sender_kind","customer").eq("message_type","text").abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    if(message.error||!message.data)throw Error("missing_inbound_retry");
    const response=await (options.request??fetch)("http://127.0.0.1:8085/internal/v1/customer-context",{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
      headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},
      body:JSON.stringify({schemaVersion:1,role:"user",accountId,eventId:requestId,customerKey:whatsappCustomerKey(accountId,data.authorization_jid),
        text:message.data.body_text,occurredAt:new Date(message.data.occurred_at).toISOString()}),
    });
    if(!response.ok)throw Error("inbound_learning_unavailable");
  }
  async function submit(deliveryId:string){
    const {data,error}=await client.from("outbound_deliveries").select(
      "id,state,source,sent:messages!outbound_deliveries_message_id_fkey!inner(id,conversation_id,channel_account_id,direction,body_text,occurred_at),"+
      "draft:drafts!outbound_deliveries_draft_id_fkey!inner(conversation_id,source_message_id,content,reply_language,draft_kind,decision_source,reviewed_by,reviewed_at,manual_account_id)")
      .eq("id",deliveryId).in("state",["delivered","read"]).abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    const row=z.object({id:z.literal(deliveryId),state:z.enum(["delivered","read"]),source:z.enum(["human_approved","automatic"]),
      sent:z.object({id:z.string().uuid(),conversation_id:z.string().uuid(),channel_account_id:z.string().min(1),direction:z.literal("outbound"),
        body_text:z.string().min(1),occurred_at:z.string()}),
      draft:z.object({conversation_id:z.string().uuid(),source_message_id:z.string().uuid(),content:z.string(),reply_language:localeSchema,
        draft_kind:z.string(),decision_source:z.enum(["human","automatic"]),reviewed_by:z.string().nullable(),
        reviewed_at:z.string().nullable(),manual_account_id:z.string().nullable()})}).parse(data);
    const {sent,draft}=row,accountId=sent.channel_account_id,humanApproved=row.source==="human_approved";
    if(error||sent.conversation_id!==draft.conversation_id||sent.body_text!==draft.content||
       (env.WHATSAPP_CONVERSATION_ACCOUNT_ID&&env.WHATSAPP_CONVERSATION_ACCOUNT_ID!==accountId)||
       (draft.draft_kind==="manual"&&draft.manual_account_id!==accountId)||
       (humanApproved?draft.decision_source!=="human"||!draft.reviewed_by||!draft.reviewed_at:draft.decision_source!=="automatic"))
      throw Error("invalid_delivery_evidence");
    const hidden=await client.rpc("customer_profile_hidden_replies",{p_conversation_id:sent.conversation_id,p_message_ids:[sent.id]})
      .abortSignal(AbortSignal.timeout(2000));
    if(hidden.error||!Array.isArray(hidden.data))throw Error("profile_disclosure_check_unavailable");
    if(hidden.data.length)return;
    const conversation=await client.from("conversations").select("id,channel_account_id,contact:contacts!inner(whatsapp_jid)")
      .eq("id",sent.conversation_id).eq("channel_account_id",accountId).abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    const {contact}=z.object({id:z.literal(sent.conversation_id),channel_account_id:z.literal(accountId),
      contact:z.object({whatsapp_jid:z.string()})}).parse(conversation.data);
    if(conversation.error)throw Error("missing_delivery_conversation");
    let jid=contact.whatsapp_jid;
    if(jid.startsWith("ci:")){
      const inbound=await client.from("inbound_events").select("id,status,authorization_jid,conversation_id,channel_account_id")
        .eq("message_id",draft.source_message_id).eq("conversation_id",sent.conversation_id)
        .eq("channel_account_id",accountId).abortSignal(AbortSignal.timeout(3000)).maybeSingle();
      if(inbound.error||inbound.data?.conversation_id!==sent.conversation_id||inbound.data.channel_account_id!==accountId)
        throw Error("missing_source_authorization");
      if(inbound.data.status!=="processed"){
        // A staff takeover rejects automation. Only a verified manual delivery may use that inbound identity.
        if(!humanApproved||draft.draft_kind!=="manual"||inbound.data.status!=="rejected"||!inbound.data.id)
          throw Error("missing_source_authorization");
        const terminal=await client.from("audit_events").select("details")
          .eq("entity_type","inbound_event").eq("entity_id",inbound.data.id).eq("action","reliable_inbound_terminal")
          .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
        if(terminal.error||terminal.data?.details?.state!=="human_only")throw Error("missing_source_authorization");
      }
      jid=inbound.data.authorization_jid;
    }
    if(!/^\d+@(s\.whatsapp\.net|lid)$/u.test(jid))throw Error("invalid_delivery_identity");
    const response=await (options.request??fetch)("http://127.0.0.1:8085/internal/v1/delivery-learning",{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(5000),
      headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},
      body:JSON.stringify({schemaVersion:1,role:"assistant",eventId:deliveryId,accountId,customerKey:whatsappCustomerKey(accountId,jid),
        text:sent.body_text,occurredAt:sent.occurred_at,humanApproved,locale:draft.reply_language}),
    });
    if(!response.ok)throw Error("delivery_learning_unavailable");
  }
  const learn=async(deliveryId:string,retry=false)=>{
    const inbound=retry&&deliveryId.startsWith("in-");
    z.string().uuid().parse(inbound?deliveryId.slice(3):deliveryId);
    if(active.has(deliveryId))return;
    active.add(deliveryId);
    const path=join(directory,deliveryId+".json");
    try{
      await mkdir(directory,{recursive:true});
      if(!retry)await writeFile(path,"0",{flag:"wx"}).catch(error=>{if(error.code!=="EEXIST")throw error;});
      const attempts=Number(await readFile(path,"utf8"));
      if(retry&&attempts>=3)return;
      try{if(inbound)await retryInbound(deliveryId.slice(3));else await submit(deliveryId);}
      catch(error){await writeFile(path,String(attempts+1));throw error;}
      await unlink(path);
    }finally{active.delete(deliveryId);}
  };
  const recover=async()=>{
    const files=await readdir(directory).catch(()=>[]);
    for(const file of files)if(file.endsWith(".json"))await learn(file.slice(0,-5),true).catch(()=>undefined);
  };
  const timer=setInterval(()=>void recover(),20_000).unref();
  return Object.assign(learn,{close:()=>clearInterval(timer),recover});
}
