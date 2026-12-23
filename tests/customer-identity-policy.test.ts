import { beforeAll, describe, expect, it } from "vitest";
import {getExampleNumber} from "libphonenumber-js/max";
import examples from "libphonenumber-js/mobile/examples";
import type { PhoneResolution, VerifiedCustomerHit } from "../packages/customer-identity/src/contracts.js";

// Missing modules are an assertion about the new interface, not a collection error.
let phone: typeof import("../packages/customer-identity/src/phone.js");
let match: typeof import("../packages/customer-identity/src/match.js");
beforeAll(async () => {
  phone = await import("../packages/customer-identity/src/phone.js").catch(() => ({})) as typeof phone;
  match = await import("../packages/customer-identity/src/match.js").catch(() => ({})) as typeof match;
});
const at = "2026-10-14T00:00:00.000Z";
const pn: PhoneResolution = { state: "available", e164: "+12025550101", origin: "whatsapp_pn", observedAt: at };
const hit = (change: Partial<VerifiedCustomerHit> = {}): VerifiedCustomerHit => ({
  debtorKey: "9007199254740993", accNo: "FAKE-001", field: "Phone1", strength: "explicit",
  isActive: "T", isCashSale: false, modifiedAt: at, ...change,
});
function classify(hits: VerifiedCustomerHit[], change = {}) {
  expect(match.classifyCustomerMatch).toBeTypeOf("function");
  return match.classifyCustomerMatch({phone: pn, hits, complete: true, failure: null, bindingConflict: false, queriedAt: at, ...change});
}
describe("customer identity policy", () => {
  it("lid_is_not_a_phone", () => {
    expect(phone.normalizeWhatsAppPn).toBeTypeOf("function");
    expect(phone.normalizeWhatsAppPn("12025550109@lid", at, "whatsapp_pn")).toEqual({state:"pending",reason:"invalid"});
  });
  it("my_national_format_is_region_assumed", () => {
    expect(phone.normalizeErpPhone).toBeTypeOf("function");
    const example = getExampleNumber("MY", examples)!;
    expect(phone.normalizeErpPhone(example.formatNational())).toEqual({kind:"valid",e164:example.number,strength:"region_assumed"});
  });
  it("explicit_international_retains_country", () => {
    expect(phone.normalizeErpPhone).toBeTypeOf("function");
    const example = getExampleNumber("SG", examples)!;
    expect(phone.normalizeErpPhone(example.formatInternational())).toEqual({kind:"valid",e164:example.number,strength:"explicit"});
    expect(phone.normalizeErpPhone("00" + example.number.slice(1))).toEqual({kind:"valid",e164:example.number,strength:"explicit"});
    expect(phone.normalizeWhatsAppPn("12025550101:4@s.whatsapp.net", at, "whatsapp_mapping")).toEqual({...pn,origin:"whatsapp_mapping"});
  });
  it("rejects_extension_and_multi_number", () => {
    expect(phone.normalizeErpPhone).toBeTypeOf("function");
    for(const raw of ["+12025550101 ext 3", "12025550114/12025550116", "+12025550101, +12025550115"]){
      expect(phone.normalizeErpPhone(raw)).toEqual({kind:"unusable",reason:"complex"});
    }
    expect(phone.normalizeErpPhone("please call 12025550114").kind).toBe("unusable");
    expect(phone.normalizeErpPhone("123").kind).toBe("unusable");
    expect(phone.normalizeErpPhone(null)).toEqual({kind:"unusable",reason:"missing"});
  });
  it("same_debtor_is_deduplicated", () => {
    const result=classify([hit(),hit({field:"Mobile"})]);
    expect(result.status).toBe("registered_match");
    expect(result.reason).toBeNull();
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]?.debtorKey).toBe("9007199254740993");
  });
  it("different_debtors_are_conflict", () => {
    expect(classify([hit(),hit({debtorKey:"2",accNo:"FAKE-002"})])).toMatchObject({status:"conflict",reason:"shared_number"});
    expect(classify([hit()], {bindingConflict:true})).toMatchObject({status:"conflict",reason:"binding_conflict"});
  });
  it("regional_or_self_claim_requires_confirmation", () => {
    expect(classify([hit({strength:"region_assumed"})])).toMatchObject({status:"confirmation_required",reason:"region_assumed"});
    expect(classify([hit()],{phone:{...pn,origin:"customer_claim"}})).toMatchObject({status:"confirmation_required",reason:"untrusted_phone_source"});
    expect(classify([hit({strength:"region_assumed"}),hit()]).status).toBe("registered_match");
  });
  it("zero_complete_is_unmatched", () => {
    expect(classify([])).toMatchObject({status:"unmatched",reason:null,candidates:[],queriedAt:at});
  });
  it("zero_hits_from_self_claim_still_needs_phone_confirmation",()=>{expect(classify([],{phone:{...pn,origin:"customer_claim"}})).toMatchObject({status:"confirmation_required",reason:"untrusted_phone_source",candidates:[]});});
  it("failed_or_truncated_is_unavailable", () => {
    expect(classify([],{failure:"query_timeout"})).toMatchObject({status:"lookup_unavailable",reason:"query_timeout"});
    expect(classify([hit()],{complete:false})).toMatchObject({status:"lookup_unavailable",reason:"result_truncated"});
    expect(classify([],{phone:{state:"pending",reason:"missing"}})).toMatchObject({status:"phone_pending",reason:"phone_missing",queriedAt:null});
    expect(classify([],{phone:{state:"pending",reason:"conflicting_evidence"}})).toMatchObject({status:"conflict",reason:"identity_conflict"});
  });
  it("cash_sale_is_not_verified_identity", () => {
    expect(classify([hit({isCashSale:true})])).toMatchObject({status:"confirmation_required",reason:"cash_sale_account"});
  });
});
