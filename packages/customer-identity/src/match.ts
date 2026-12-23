import type { CustomerMatch, LookupFailure, PhoneResolution, VerifiedCustomerHit } from "./contracts.js";

export function classifyCustomerMatch(input:{phone:PhoneResolution;hits:readonly VerifiedCustomerHit[];complete:boolean;failure:LookupFailure|null;bindingConflict:boolean;queriedAt:string}):CustomerMatch {
  const {phone,queriedAt}=input;
  if (phone.state==="pending") return phone.reason==="conflicting_evidence"
    ? {status:"conflict",reason:"identity_conflict",candidates:[],queriedAt:null}
    : {status:"phone_pending",reason:phone.reason==="missing"?"phone_missing":"phone_invalid",candidates:[],queriedAt:null};
  const byDebtor=new Map<string,VerifiedCustomerHit>();
  for (const hit of input.hits) {
    const old=byDebtor.get(hit.debtorKey);
    if (!old || (old.strength==="region_assumed" && hit.strength==="explicit")) byDebtor.set(hit.debtorKey,hit);
  }
  const candidates=[...byDebtor.values()];
  if (input.failure || !input.complete) return {status:"lookup_unavailable",reason:input.failure??"result_truncated",candidates:[],queriedAt};
  if (input.bindingConflict) return {status:"conflict",reason:"binding_conflict",candidates,queriedAt};
  if (candidates.length>1) return {status:"conflict",reason:"shared_number",candidates,queriedAt};
  if (phone.origin==="customer_claim"||phone.origin==="legacy_unattributed") return {status:"confirmation_required",reason:"untrusted_phone_source",candidates,queriedAt};
  if (!candidates.length) return {status:"unmatched",reason:null,candidates,queriedAt};
  const candidate=candidates[0]!;
  const reason=candidate.isCashSale ? "cash_sale_account" : candidate.strength==="region_assumed" ? "region_assumed" : null;
  return {status:reason?"confirmation_required":"registered_match",reason,candidates,queriedAt};
}
