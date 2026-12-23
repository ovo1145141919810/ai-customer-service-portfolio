import {z} from "zod";
import {currentInboundProcessing,processingLeaseSchema,installInboundLeaseRenewal,observeInboundProcessingStage} from "../../messaging/src/inbound-processing-contracts.js";
import {identityObservationSchema,normalizedInboundEventV2Schema,oneToOneJidSchema,phoneResolutionSchema,type NormalizedInboundEventV2} from "../../channel-contracts/src/whatsapp-contracts.js";
import type {ConfirmBindingInput,ConversationConfirmInput,CustomerIdentitySummary,CustomerMatch,IdentityObservation,MatchLease,ReservedIdentity} from "./contracts.js";
import {identityVersionSchema as version,identityLookupRevisionSchema as revision,customerMatchSchema as matchSchema,
  confirmBindingInputSchema,confirmConversationBindingInputSchema,customerIdentitySummarySchema} from "./public-schemas.js";
export {confirmBindingInputSchema,confirmConversationBindingInputSchema,customerIdentitySummarySchema} from "./public-schemas.js";
export interface CustomerIdentityStore {
  reserveInbound(event:NormalizedInboundEventV2,authorizationJid:string):Promise<ReservedIdentity>;
  observe(observation:IdentityObservation):Promise<{contactId:string|null;identityVersion:number|null}>;
  beginMatch(contactId:string,identityVersion:number):Promise<MatchLease|null>;
  saveMatch(lease:MatchLease,result:CustomerMatch):Promise<"saved"|"superseded">;
  readForReview(actorId:string,draftId:string):Promise<CustomerIdentitySummary|null>;
  confirmBinding(actorId:string,input:ConfirmBindingInput):Promise<"confirmed"|"stale"|"binding_conflict">;
  confirmForConversation?(actorId:string,input:ConversationConfirmInput):Promise<"confirmed"|"stale"|"binding_conflict">;
}
export class CustomerIdentityStoreError extends Error {
  constructor(readonly category:"invalid_response"|"store_unavailable"|"forbidden"|"not_found"){super(`Customer identity store failed: ${category}`);}
}
const reservation=z.object({status:z.enum(["reserved","duplicate","in_progress"]),contact_id:z.uuid().nullable(),identity_version:version.nullable(),processing_lease:processingLeaseSchema.nullable().optional()}).strict();
const observation=z.object({contact_id:z.uuid().nullable(),identity_version:version.nullable()}).strict();
const leaseSchema=z.object({contact_id:z.uuid(),identity_version:version,lookup_revision:revision,phone:phoneResolutionSchema,active_binding_source_id:z.string().max(128).nullable()}).strict();
function parse<T>(schema:z.ZodType<T>,data:unknown):T{const result=schema.safeParse(data);if(!result.success)throw new CustomerIdentityStoreError("invalid_response");return result.data;}
function single<T>(schema:z.ZodType<T>,data:unknown):T{return parse(z.array(schema).length(1),data)[0]!;}

export function createCustomerIdentityStore(callRpc:(name:string,args:Record<string,unknown>,signal:AbortSignal)=>Promise<{data:unknown;error:unknown}>,options:{captureAccountId?:string}={}):CustomerIdentityStore{
  async function rpc(name:string,args:Record<string,unknown>):Promise<unknown>{
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    try{
      const result=await Promise.race([callRpc(name,args,controller.signal),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new CustomerIdentityStoreError("store_unavailable"));},5000);})]);
      if(result.error){const code=(result.error as {code?:unknown}).code;throw new CustomerIdentityStoreError(code==="42501"?"forbidden":code==="P0002"?"not_found":"store_unavailable");}
      if(name.startsWith("ri_"))observeInboundProcessingStage(name,"returned");
      return result.data;
    }catch(error){if(name.startsWith("ri_"))observeInboundProcessingStage(name,"unavailable","STORE_UNAVAILABLE");if(error instanceof CustomerIdentityStoreError)throw error;throw new CustomerIdentityStoreError("store_unavailable");}
    finally{clearTimeout(timer);}
  }
  return {
    async reserveInbound(event,jid){
      const valid=parse(normalizedInboundEventV2Schema,event);parse(oneToOneJidSchema,jid);const context=currentInboundProcessing();
      const row=single(reservation,await rpc(context?"ri_reserve_inbound_event":"ci_reserve_inbound_event",{p_input:{...valid,authorizationJid:jid,
        ...(options.captureAccountId===valid.channelAccountId?{captureRequired:true}:{})},...(context?{p_context:context}:{})}));
      if(row.status==="reserved"&&(!row.contact_id||!row.identity_version||context&&!row.processing_lease))throw new CustomerIdentityStoreError("invalid_response");
      if(context&&row.processing_lease){
        context.lease=row.processing_lease;
        installInboundLeaseRenewal(async()=>{
          const data=await rpc("ri_renew_inbound_lease",{p_context:context});
          if(typeof data!=="boolean")throw new CustomerIdentityStoreError("invalid_response");return data;
        });
      }
      return {status:row.status,contactId:row.contact_id,identityVersion:row.identity_version,...(row.processing_lease?{processingLease:row.processing_lease}:{})};
    },
    async observe(input){const row=single(observation,await rpc("ci_observe_identity",{p_input:parse(identityObservationSchema,input)}));return {contactId:row.contact_id,identityVersion:row.identity_version};},
    async beginMatch(id,v){parse(z.uuid(),id);parse(version,v);const data=await rpc("ci_begin_match",{p_contact_id:id,p_identity_version:v});if(Array.isArray(data)&&data.length===0)return null;const row=single(leaseSchema,data);return {contactId:row.contact_id,identityVersion:row.identity_version,lookupRevision:row.lookup_revision,phone:row.phone,activeBindingSourceId:row.active_binding_source_id};},
    async saveMatch(lease,result){const input={contactId:parse(z.uuid(),lease.contactId),expectedIdentityVersion:parse(version,lease.identityVersion),expectedLookupRevision:parse(revision,lease.lookupRevision),result:parse(matchSchema,result)};return single(z.object({status:z.enum(["saved","superseded"])}).strict(),await rpc("ci_save_match",{p_input:input})).status;},
    async readForReview(actor,id){parse(z.uuid(),actor);parse(z.uuid(),id);const data=await rpc("ci_read_review_identity",{p_actor_id:actor,p_draft_id:id});return data===null?null:parse(customerIdentitySummarySchema,data);},
    async confirmBinding(actor,input){parse(z.uuid(),actor);const valid=parse(confirmBindingInputSchema,input);return single(z.object({status:z.enum(["confirmed","stale","binding_conflict"])}).strict(),await rpc("ci_confirm_binding",{p_input:{...valid,actorId:actor}})).status;},
    async confirmForConversation(actor,input){parse(z.uuid(),actor);const valid=parse(confirmConversationBindingInputSchema,input);return single(z.object({status:z.enum(["confirmed","stale","binding_conflict"])}).strict(),await rpc("ci_confirm_conversation_binding",{p_actor_id:actor,p_input:valid})).status;},
  };
}
