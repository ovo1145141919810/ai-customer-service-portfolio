import { ReviewApiError } from "./review-api.js";
import {z} from "zod";
import { parseInboxDetail, parseInboxListQuery, parseInboxMessagePage, parseInboxMessageQuery, parseInboxPage,
  type InboxDetail, type InboxListQuery, type InboxMessagePage, type InboxMessageQuery, type InboxPage,
  resumeAiInputSchema,resumeAiResultSchema,type ResumeAiResult,
} from "../../../../packages/conversation-inbox/src/contracts.js";

type TestPdf = {name:string;sha256:string;pdf:string;image:string};
const readTimeSchema=z.object({source:z.enum(["whatsapp","recorded"]),at:z.iso.datetime({offset:true})}).strict().nullable();
export type ReadTime=z.infer<typeof readTimeSchema>;
const threadIndexSchema = z.object({
  threads: z.array(z.object({
    key: z.string().regex(/^[a-f0-9]{32}$/), current: z.uuid(), closed: z.boolean(),
    history: z.array(z.object({id:z.uuid(),revision:z.string().regex(/^\d+:\d+$/)}).strict()),
  }).strict()),
  suppressed: z.array(z.uuid()),
}).strict().refine(index=>{
  const ids = index.threads.flatMap(thread=>[thread.current,...thread.history.map(row=>row.id)]).concat(index.suppressed);
  return new Set(ids).size===ids.length;
});
export type InboxThreads = z.infer<typeof threadIndexSchema>;
export type ContactThread = InboxThreads["threads"][number];
export interface ConversationInboxApi {
  threads?(signal?: AbortSignal): Promise<InboxThreads>;
  readTime?(id:string,message:string,signal:AbortSignal):Promise<ReadTime>;
  media?(id:string,message:string,signal:AbortSignal):Promise<{type:string;data:string}>;
  finance?(id:string,body:Record<string,string>):Promise<{status:string;code?:string;name?:string;confirmation?:string;version?:string;matched?:boolean}>;
  testAttachment?(id:string,message:string,signal:AbortSignal):Promise<TestPdf>;
  resumeAi?(id:string,version:number,signal?:AbortSignal):Promise<ResumeAiResult>;
  list(query: InboxListQuery, signal?: AbortSignal): Promise<InboxPage>;
  detail(id: string, signal?: AbortSignal): Promise<InboxDetail>;
  messages(id: string, query: InboxMessageQuery, signal?: AbortSignal): Promise<InboxMessagePage>;
}

export function createConversationInboxApi(options: {
  getAccessToken(): string | undefined; handleUnauthorized(): void | Promise<void>; fetcher?: typeof fetch;
}): ConversationInboxApi {
  async function get<T>(path: string, parse: (input: unknown) => T, signal?: AbortSignal, body?:unknown,includeProcessing=false): Promise<T> {
    const token = options.getAccessToken();
    if (!token) throw new ReviewApiError("unauthorized");
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (signal?.aborted) controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(cancel, path.startsWith('/internal/test-pdf/')?50000:path.startsWith('/internal/inbox-media/')?12000:5000);
    try {
      const response = await (options.fetcher ?? fetch)(path, { method: body===undefined?"GET":"POST", headers: { authorization: `Bearer ${token}`, accept: "application/json",...(body===undefined?{}:{"content-type":"application/json"}),...(includeProcessing?{'x-sandbox-processing':'1'}:{}) },
        ...(body===undefined?{}:{body:JSON.stringify(body)}),
        credentials: "same-origin", cache: "no-store", signal: controller.signal });
      if (response.status === 401) { await options.handleUnauthorized(); throw new ReviewApiError("unauthorized"); }
      if (!response.ok) throw new ReviewApiError(response.status === 404 ? "not_found" : response.status === 403 ? "forbidden" : response.status===409?"conflict":"service_unavailable");
      return parse(await response.json());
    } catch (error) {
      if (signal?.aborted || error instanceof ReviewApiError) throw error;
      throw new ReviewApiError("network");
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", cancel); }
  }
  function queryString(query: InboxMessageQuery) {
    const params = new URLSearchParams({ limit: String(query.limit) });
    if (query.before) params.set("before", query.before);
    if (query.after) params.set("after", query.after);
    if (query.ids) params.set("ids", query.ids.join(","));
    return params.toString();
  }
  return {
    threads: signal => get("/internal/inbox-threads",value=>threadIndexSchema.parse(value),signal),
    readTime:(id,message,signal)=>{
      parseInboxMessageQuery({ids:[message],limit:100},id);
      return get("/internal/inbox-read-time/"+id+"/"+message,value=>readTimeSchema.parse(value),signal);
    },
    media:(id,message,signal)=>{
      parseInboxMessageQuery({ids:[message],limit:100},id);
      return get("/internal/inbox-media/"+id+"/"+message,value=>value as {type:string;data:string},signal);
    },
    finance:(id,body)=>{
      parseInboxMessageQuery({},id);
      return get("/internal/test-pdf/bind/"+id,value=>value as {status:string},undefined,body);
    },
    testAttachment:(id,message,signal)=>{
      parseInboxMessageQuery({ids:[message],limit:100},id);
      return get("/internal/test-pdf/"+id+"/"+message, value=>value as TestPdf,signal);
    },
    resumeAi:(id,version,signal)=>{
      parseInboxMessageQuery({},id);
      return get(`/internal/n5/conversations/${id}/resume-ai`,value=>resumeAiResultSchema.parse(value),signal,resumeAiInputSchema.parse({expectedConversationVersion:version}));
    },
    list: (query, signal) => get(`/internal/n5/conversations?${queryString(parseInboxListQuery(query))}`, parseInboxPage, signal),
    detail: (id, signal) => { parseInboxMessageQuery({}, id); return get(`/internal/n5/conversations/${id}`, parseInboxDetail, signal); },
    messages: async (id, query, signal) => {
      const result=await get(`/internal/n5/conversations/${id}/messages?${queryString(parseInboxMessageQuery(query, id))}`, parseInboxMessagePage, signal,undefined,true);
      if(!query.ids)return result;
      const items=result.items.slice();
      for(const [index,item] of items.entries()){
        if(item.processing?.state!=="waiting"||!item.bodyText||!/(?:pdf|发票|發票|对账单|對賬單|采购|採購|invoice|invois|purchase order|pesanan belian|\bpo\b|statement|penyata|^[a-z][a-z0-9]+(?:-\d+){2,}$)/i.test(item.bodyText))continue;
        const state=await get("/internal/test-pdf/state/"+id+"/"+item.id,value=>(value as {state?:string}).state,signal).catch(()=>undefined);
        if(state==="sent")items[index]={...item,processing:null};
        else if(state==="pdf_unbound"||state==="pdf_denied"||state==="pdf_clarified"||state==="pdf_retry"||state==="pdf_revoked"||state==="pdf_uncertain")
          items[index]={...item,processing:{...item.processing,state,reason:null}};
        else if(state==="check")items[index]={...item,processing:{...item.processing,state:"technical_followup",reason:"processing_failed"}};
      }
      return {...result,items};
    },
  };
}
