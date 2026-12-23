export const PRIVATE_WORDS = /\b(?:item\s*code|sourceset|autocount|warehouse|database|schema|sql|password|secret)\b/iu;
export const PRIVATE_IDENTIFIERS = /\b[\w.:+-]+@(?:s\.whatsapp\.net|lid|g\.us)\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b(?:sk-|eyJ)[\w.-]+/iu;
export const PRIVATE_CREDENTIALS = /\b(?:password|pwd|token|api[_ -]?key|authorization|connection[_ -]?string|user\s*id|server|database|(?:source|part|raw|product)[_ -]?id|supplier|factory|formula[_ -]?ratio)\s*[:=]|(?:供应商|材料提供商|工厂|制作步骤|工艺|客户名单|订单明细|配方比例|成分占比)\s*[:：=]|\bBearer\s+\S+/iu;
export const TYPED_PRIVATE_ID = /\b(?:source|part|raw|product)[_ -]?id\s*[:=]\s*\S+/iu;
export const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
const contactEmail = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const contactPhone = /(?<![\p{Script=Latin}\p{N}_-])(?:\+[1-9](?:[(). \t-]*\d){7,14}|60[-. \t]?1\d[-. \t]?\d{3,4}[-. \t]?\d{4}|(?:0[1-9]\d?|\(0[1-9]\d?\))[-. \t]?\d{3,4}[-. \t]?\d{3,4})(?![\p{Script=Latin}\p{N}_-])/gu;
const labelledPhone = /((?:\b(?:phone(?: number)?|tel(?:ephone)?|mobile|whatsapp|nombor telefon)\b|手机(?:号)?|电话(?:号码)?|電話(?:號碼)?)[ \t:：=]*)\+?\d(?:[(). \t-]*\d){7,14}(?![\p{L}\p{N}_-])/giu;

export function sanitizePublicRequestText(value: string, internalCodes: readonly string[]): string {
  let safe = value.replace(new RegExp(CONTROL_CHARACTERS.source, "gu"), " ");
  safe = safe.split(/\r?\n/u).filter((line) => !PRIVATE_CREDENTIALS.test(line)).join("\n");
  for (const code of internalCodes) {
    if (code.length === 0 || /^\d+$/u.test(code)) continue;
    safe = safe.replaceAll(new RegExp(code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"), "the referenced product");
  }
  safe = safe.replace(new RegExp(PRIVATE_IDENTIFIERS.source, "giu"), "private detail")
    .replace(contactEmail, "private detail")
    .replace(contactPhone, "private detail")
    .replace(labelledPhone, "$1private detail")
    .replace(new RegExp(PRIVATE_WORDS.source, "giu"), "private detail").trim();
  return safe;
}
