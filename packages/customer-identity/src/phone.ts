import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import type { PhoneOrigin, PhoneParse, PhoneResolution } from "./contracts.js";

export function normalizeErpPhone(raw: string|null): PhoneParse {
  if (!raw?.trim()) return {kind:"unusable",reason:"missing"};
  const text=raw.trim();
  if (text.length>100 || /[,;/#]|(?:ext|extension|[xX])|\+.*\+/i.test(text)) return {kind:"unusable",reason:"complex"};
  if (!/^[+\d\s().-]+$/.test(text)) return {kind:"unusable",reason:"invalid"};
  const explicit=text.startsWith("+") || text.startsWith("00");
  const normalized=text.startsWith("00") ? `+${text.slice(2)}` : text;
  const parsed=parsePhoneNumberFromString(normalized,{defaultCountry:"MY",extract:false});
  if (!parsed?.isValid() || parsed.ext) return {kind:"unusable",reason:"invalid"};
  return {kind:"valid",e164:parsed.number,strength:explicit?"explicit":"region_assumed"};
}

export function normalizeWhatsAppPn(jid:string, observedAt:string, origin:Extract<PhoneOrigin,"whatsapp_pn"|"whatsapp_payload"|"whatsapp_mapping">):PhoneResolution {
  const digits=/^(\d{7,15})(?::\d+)?@s\.whatsapp\.net$/.exec(jid)?.[1];
  if (!digits) return {state:"pending",reason:jid?"invalid":"missing"};
  const parsed=normalizeErpPhone(`+${digits}`);
  return parsed.kind==="valid" ? {state:"available",e164:parsed.e164,origin,observedAt} : {state:"pending",reason:"invalid"};
}
