import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {parse} from "dotenv";
import {loadCustomerIdentityConfig,loadPrivateInboundScope} from "../../config/src/runtime-config.js";
import {loadAutoCountSqlConfig} from "../../config/src/autocount-sql-config.js";
import {identityObservationSchema,livePrivateInboundScopeSchema,resolveLivePrivateAuthorization,type LivePrivateInboundScope,type NormalizedInboundEventV2} from "../../channel-contracts/src/whatsapp-contracts.js";
import {createAutoCountCustomerIdentitySource,CustomerIdentityLookupError,type CustomerIdentitySource} from "./autocount-source.js";
import {CustomerIdentityStoreError,type CustomerIdentityStore} from "./store.js";
import {classifyCustomerMatch} from "./match.js";
import type {IdentityObservation,ReservedIdentity} from "./contracts.js";

export interface CustomerIdentityRuntime {
  readonly status:"disabled"|"unready"|"ready";
  initialize():Promise<void>;
  reserveInbound(event:NormalizedInboundEventV2,authorizationJid:string):Promise<ReservedIdentity>;
  matchReserved(reservation:ReservedIdentity):Promise<void>;
  matchForDraft?(reservation:ReservedIdentity):Promise<boolean>;
  refreshMatch?(contactId:string,expectedIdentityVersion:number):Promise<void>;
  observe(observation:IdentityObservation):Promise<void>;
  close():Promise<void>;
}
export function prepareCustomerIdentityRuntime(options:{env:NodeJS.ProcessEnv;cwd:string;store:CustomerIdentityStore;readyProbe:()=>Promise<boolean>;sourceFactory?:()=>Promise<CustomerIdentitySource>;now:()=>Date;livePrivate?:LivePrivateInboundScope}):CustomerIdentityRuntime {
  let config:ReturnType<typeof loadCustomerIdentityConfig>|null;
  let livePrivate:LivePrivateInboundScope|undefined;
  try{
    config=loadCustomerIdentityConfig(options.env);
    const allPrivate=loadPrivateInboundScope(options.env)==="all_private";
    if(allPrivate){
      const scope=livePrivateInboundScopeSchema.parse(options.livePrivate);
      if(!config.enabled||scope.accountId!==config.accountId)throw new Error();
      livePrivate=scope;
    }else if(options.livePrivate)throw new Error();
  }catch{config=null;}
  let status:CustomerIdentityRuntime["status"]=config?.enabled===false?"disabled":"unready",closed=false;
  let startup:Promise<void>|null=null,source:CustomerIdentitySource|null=null,sourceStart:Promise<CustomerIdentitySource>|null=null;
  const allowed=new Set((options.env.WHATSAPP_TEST_ALLOWED_JIDS??"").split(",").map(x=>x.trim()).filter(Boolean));
  const observedLids=new Map<string,string>();
  const queued=new Map<string,number>(),inflight=new Map<string,{version:number;work:Promise<void>}>();
  const waiters=new Map<string,Array<(savedVersion:number|null)=>void>>();
  async function initialize(){
    if(closed||!config?.enabled||status==="ready")return;
    startup??=Promise.resolve().then(async()=>{try{status=await options.readyProbe()&&!closed?"ready":"unready";}catch{status="unready";}}).finally(()=>{startup=null;});
    return startup;
  }
  function getSource():Promise<CustomerIdentitySource>{
    if(source) return Promise.resolve(source);
    sourceStart??=Promise.resolve().then(async()=>{
      const created=await (options.sourceFactory?options.sourceFactory():
        readFile(resolve(options.cwd,"autocount.env"),"utf8").then(text=>createAutoCountCustomerIdentitySource({config:loadAutoCountSqlConfig({...options.env,...parse(text)}),now:options.now})));
      try{await created.initialize();if(closed)throw new CustomerIdentityLookupError("source_unavailable");source=created;return created;}
      catch(error){await created.close().catch(()=>undefined);throw error;}
    }).finally(()=>{sourceStart=null;});
    return sourceStart;
  }
  async function runMatch(contactId:string,identityVersion:number){
    const lease=await options.store.beginMatch(contactId,identityVersion);
    if(!lease||closed)return false;
    let hits:Awaited<ReturnType<CustomerIdentitySource["findByPhone"]>>={hits:[],complete:true};
    let failure:CustomerIdentityLookupError["category"]|null=null;
    if(lease.phone.state==="available")try{hits=await (await getSource()).findByPhone(lease.phone);}catch(error){failure=error instanceof CustomerIdentityLookupError?error.category:"source_unavailable";}
    const keys=new Set(hits.hits.map(hit=>`debtor:${hit.debtorKey}`));
    const bindingConflict=lease.activeBindingSourceId!==null&&!keys.has(lease.activeBindingSourceId);
    const result=classifyCustomerMatch({phone:lease.phone,hits:hits.hits,complete:hits.complete,failure,bindingConflict,queriedAt:options.now().toISOString()});
    if(closed)return false;
    const saved = await options.store.saveMatch(lease, result);
    return saved === "saved" && result.status === "registered_match";
  }
  function completeWaiters(id:string,savedVersion:number|null){
    if(queued.has(id))return;
    for(const finish of waiters.get(id)??[])finish(savedVersion);
    waiters.delete(id);
  }
  function pump(){
    if(closed)return;
    while(inflight.size<2){
      const next=[...queued].find(([id])=>!inflight.has(id));if(!next)return;
      const [id,v]=next;queued.delete(id);
      const work=runMatch(id,v).catch(()=>false).then(saved=>{
        inflight.delete(id);
        completeWaiters(id,saved && !closed ? v : null);
        pump();
      });
      inflight.set(id,{version:v,work});
    }
  }
  function matchReserved(r:ReservedIdentity):Promise<boolean>{
    if(closed||status!=="ready"||r.status!=="reserved"||r.contactId===null||r.identityVersion===null)return Promise.resolve(false);
    const id=r.contactId,v=r.identityVersion;
    return new Promise(resolve=>{waiters.set(id,[...(waiters.get(id)??[]),savedVersion=>resolve(savedVersion===v)]);
      if(!inflight.has(id)||inflight.get(id)!.version<v)queued.set(id,Math.max(queued.get(id)??0,v));pump();});
  }
  return {
    get status(){return status;},initialize,
    async matchReserved(reservation){await matchReserved(reservation);},
    matchForDraft:matchReserved,
    async refreshMatch(contactId,expectedIdentityVersion){await matchReserved({status:"reserved",contactId,identityVersion:expectedIdentityVersion});},
    async reserveInbound(event,jid){
      if(!config?.enabled||status!=="ready"||event.channelAccountId!==config.accountId||
        (livePrivate?resolveLivePrivateAuthorization(event,livePrivate,options.now())!==jid:!allowed.has(jid)))throw new CustomerIdentityStoreError("forbidden");
      const phone=event.identity.phone;
      if(!livePrivate&&phone.state==="available"&&!allowed.has(`${phone.e164.slice(1)}@s.whatsapp.net`)&&!(event.identity.lid&&allowed.has(event.identity.lid)))throw new CustomerIdentityStoreError("forbidden");
      const result=await options.store.reserveInbound(event,jid);
      if(event.identity.lid && result.contactId && (observedLids.size<10000||observedLids.has(event.identity.lid))) observedLids.set(event.identity.lid,jid);
      return result;
    },
    async observe(input){
      const parsed=identityObservationSchema.safeParse(input);
      if(!parsed.success)throw new CustomerIdentityStoreError("invalid_response");
      const observation=parsed.data,phone=observation.aliases.phone,lid=observation.aliases.lid;
      const prior=lid?observedLids.get(lid):undefined;
      const authorized=livePrivate?prior!==undefined&&(phone.state!=="available"||["whatsapp_pn","whatsapp_payload","whatsapp_mapping"].includes(phone.origin)):
        lid&&allowed.has(lid)||phone.state==="available"&&allowed.has(`${phone.e164.slice(1)}@s.whatsapp.net`)||phone.state==="pending"&&prior&&allowed.has(prior);
      if(!config?.enabled||observation.channelAccountId!==config.accountId||!authorized)throw new CustomerIdentityStoreError("forbidden");
      await initialize();if(status!=="ready")throw new CustomerIdentityStoreError("store_unavailable");
      const result=await options.store.observe(observation);
      void matchReserved({status:"reserved",...result});
    },
    async close(){closed=true;queued.clear();await source?.close().catch(()=>undefined);await sourceStart?.catch(()=>undefined);await Promise.allSettled([...inflight.values()].map(job=>job.work));for(const list of waiters.values())for(const finish of list)finish(null);waiters.clear();observedLids.clear();status=config?.enabled===false?"disabled":"unready";},
  };
}
