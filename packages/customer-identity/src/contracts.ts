export type PhoneOrigin = "whatsapp_pn" | "whatsapp_payload" | "whatsapp_mapping" | "customer_claim" | "legacy_unattributed";
export type PhoneParse = {kind:"valid"; e164:string; strength:"explicit"|"region_assumed"}
  | {kind:"unusable"; reason:"missing"|"invalid"|"complex"|"ambiguous_region"};
export type PhoneResolution = {state:"available"; e164:string; origin:PhoneOrigin; observedAt:string}
  | {state:"pending"; reason:"missing"|"invalid"|"conflicting_evidence"};
export type VerifiedCustomerHit = {
  debtorKey:string; accNo:string; field:"Phone1"|"Phone2"|"Mobile"|"MobilePhone"|"DirectPhone";
  strength:"explicit"|"region_assumed"; isActive:"T"|"F"; isCashSale:boolean; modifiedAt:string;
};
export type LookupFailure = "query_timeout"|"permission_denied"|"source_unavailable"|"malformed_source_result";
export type MatchReason = LookupFailure | "region_assumed"|"untrusted_phone_source"|"cash_sale_account"|"shared_number"
  | "identity_conflict"|"binding_conflict"|"phone_missing"|"phone_invalid"|"result_truncated";
export type CustomerMatch = {
  status:"registered_match"|"confirmation_required"|"unmatched"|"conflict"|"phone_pending"|"lookup_unavailable";
  reason:MatchReason|null; candidates:readonly VerifiedCustomerHit[]; queriedAt:string|null;
};
export type IdentityAliases = {phone:PhoneResolution; lid:string|null};
export type IdentityObservation = {schemaVersion:1; eventId:string; channelAccountId:string; aliases:IdentityAliases};
export type ReservedIdentity = {status:"reserved"|"duplicate"|"in_progress";contactId:string|null;identityVersion:number|null;processingLease?:import("../../messaging/src/inbound-processing-contracts.js").ProcessingLease};
export type MatchLease = {contactId:string;identityVersion:number;lookupRevision:number;phone:PhoneResolution;activeBindingSourceId:string|null};
export type ConfirmBindingInput = {draftId:string;expectedIdentityVersion:number;expectedLookupRevision:number;debtorKey:string};
export type { ConversationConfirmInput } from "../../customer-insights/src/contracts.js";
export type CustomerIdentitySummary = {
  status:CustomerMatch["status"];reason:MatchReason|null;identityVersion:number;lookupRevision:number;
  phoneOrigin:PhoneOrigin|null;maskedPhone:string|null;phoneE164:string|null;queriedAt:string|null;
  candidates:readonly Omit<VerifiedCustomerHit,"field">[];bindingStatus:"unverified"|"verified"|"revoked";canConfirm:boolean;
};
