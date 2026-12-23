import {createHash} from "node:crypto";
import {z} from "zod";
import type {EvidenceValidation,ReplyLanguage} from "../../product-knowledge/src/contracts.js";

export const OWN_HISTORY_PATTERNS={
  zh:"^(?:请|麻烦|帮我|请帮我)?(?:查询|查一下|查查|查|看看|核对|确认)?(?:一下)?(?:我|我的)(?:之前|以前|曾经|历史|过往)?(?:有)?(?:买过|购买过|下过单|购买记录|历史购买记录|历史订单|订单记录)(?:东西|产品|商品)?(?:吗|嘛|没有|么)?$",
  en:"^(?:(?:can|could) you (?:please )?(?:check|look up) my (?:purchase|order) history|have i (?:bought|purchased|ordered) (?:anything|something) (?:from you |here )?before)$",
  ms:"^(?:boleh(?:kah)? (?:anda )?(?:tolong )?(?:semak|periksa) sejarah pembelian saya|pernahkah saya membeli di sini)$",
} as const;
export function matchOwnPurchaseHistory(message:string):{locale:ReplyLanguage;intent:"own_purchase_history"}|null {
  if(typeof message!=="string"||[...message].length>300||/\d/u.test(message))return null;
  const key=message.normalize("NFKC").toLowerCase().replace(/[?!.,，。！？:：;；]/gu," ").replace(/\s+/gu," ").trim();
  for(const locale of ["zh","en","ms"] as const){
    if(new RegExp(OWN_HISTORY_PATTERNS[locale],"u").test(locale==="zh"?key.replaceAll(" ",""):key))return {locale,intent:"own_purchase_history"};
  }
  return null;
}
const text={
  zh:"目前没有查到与您这个 WhatsApp 号码关联的历史购买记录。",
  en:"I couldn't find any historical purchase records associated with this WhatsApp number.",
  ms:"Tiada rekod pembelian terdahulu yang ditemui berkaitan dengan nombor WhatsApp ini.",
};
export const purchaseHistoryStatusText=(locale:ReplyLanguage):string=>text[locale];
export const purchaseHistoryVerificationText=(locale:ReplyLanguage):string=>({
  zh:"目前还无法确认与您这个 WhatsApp 号码关联的历史购买记录，需要客服进一步核实。",
  en:"The historical purchase records associated with this WhatsApp number need further verification by our team.",
  ms:"Rekod pembelian terdahulu yang berkaitan dengan nombor WhatsApp ini perlu disemak lanjut oleh staf kami.",
})[locale];
const schema=z.object({schemaVersion:z.literal(6),replyKind:z.literal("clarification"),locale:z.enum(["zh","en","ms"]),
  conversationVersion:z.number().int().positive(),requestId:z.uuid(),intent:z.literal("own_purchase_history"),
  templateVersion:z.literal("unmatched-history-v1"),identityVersion:z.number().int().positive(),lookupRevision:z.number().int().positive(),
  textHash:z.string().regex(/^[a-f0-9]{64}$/),queriedAt:z.iso.datetime({offset:true})}).strict();
export type PurchaseHistoryStatusEvidence=z.infer<typeof schema>;
export function parsePurchaseHistoryStatusEvidence(value:unknown):PurchaseHistoryStatusEvidence {
  const parsed=schema.parse(value);
  if(parsed.textHash!==createHash("sha256").update(purchaseHistoryStatusText(parsed.locale)).digest("hex"))throw new Error("invalid_history_template_hash");
  return parsed;
}
export function validatePurchaseHistoryStatusEvidence(value:unknown,now=new Date()):EvidenceValidation {
  try{
    const parsed=parsePurchaseHistoryStatusEvidence(value),age=now.getTime()-Date.parse(parsed.queriedAt);
    if(age< -5000||age>120_000)throw new Error("stale_history_lookup");
    return {status:"valid",validatedAt:now.toISOString(),factFingerprint:parsed.textHash};
  }catch{return {status:"stale",validatedAt:now.toISOString(),reason:"facts_changed"};}
}
