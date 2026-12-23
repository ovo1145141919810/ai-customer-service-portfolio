import {ReviewAuthError,type ReviewAuthenticator} from "../../review-auth/src/supabase-review-auth.js";
import {CustomerIdentityStoreError,confirmBindingInputSchema,confirmConversationBindingInputSchema,type CustomerIdentityStore} from "./store.js";
import type {ConfirmBindingInput,ConversationConfirmInput,CustomerIdentitySummary} from "./contracts.js";
export interface CustomerIdentityService {
  read(accessToken:string,draftId:string):Promise<CustomerIdentitySummary|null>;
  confirm(accessToken:string,input:ConfirmBindingInput):Promise<"confirmed"|"stale"|"binding_conflict">;
  confirmForConversation?(accessToken:string,input:ConversationConfirmInput):Promise<"confirmed"|"stale"|"binding_conflict">;
}
export class CustomerIdentityServiceError extends Error {
  constructor(readonly category:"unauthorized"|"forbidden"|"not_found"|"invalid_request"|"unavailable"){super(category);}
}
function mapped(error:unknown):CustomerIdentityServiceError{
  const category=(error as {category?:unknown})?.category;
  if(error instanceof ReviewAuthError||error instanceof CustomerIdentityStoreError||category==="forbidden"){
    if(category==="unauthorized"||category==="forbidden"||category==="not_found")return new CustomerIdentityServiceError(category);
  }
  return new CustomerIdentityServiceError("unavailable");
}
export function createCustomerIdentityService(options:{authenticator:ReviewAuthenticator;store:CustomerIdentityStore;isReady:()=>boolean}):CustomerIdentityService{
  return {
    async read(token,id){try{const actor=await options.authenticator.authenticate(token);if(!options.isReady())return null;return await options.store.readForReview(actor.id,id);}catch(error){throw mapped(error);}},
    async confirm(token,input){const parsed=confirmBindingInputSchema.safeParse(input);if(!parsed.success)throw new CustomerIdentityServiceError("invalid_request");try{const actor=await options.authenticator.authenticate(token);if(!options.isReady())throw new CustomerIdentityServiceError("unavailable");return await options.store.confirmBinding(actor.id,parsed.data);}catch(error){throw mapped(error);}},
    async confirmForConversation(token,input){const parsed=confirmConversationBindingInputSchema.safeParse(input);if(!parsed.success)throw new CustomerIdentityServiceError("invalid_request");try{const actor=await options.authenticator.authenticate(token);if(!options.isReady()||!options.store.confirmForConversation)throw new CustomerIdentityServiceError("unavailable");return await options.store.confirmForConversation(actor.id,parsed.data);}catch(error){throw mapped(error);}},
  };
}
