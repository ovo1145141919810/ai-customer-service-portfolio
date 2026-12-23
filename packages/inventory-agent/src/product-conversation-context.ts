import type { ReplyLanguage } from "./customer-inventory-contracts.js";
import { detectProductContextReference } from "./product-knowledge-intent.js";

export interface CustomerConversationContext {
  readonly recentCustomerVisibleReplies: readonly string[];
}

export const MAX_CUSTOMER_PRODUCT_CANDIDATES = 8;

export const PRODUCT_CANDIDATE_REPLY_PREFIXES = {
  zh: {
    candidates: "找到多个可能的产品，请确认具体产品：",
    recommendation: "根据名称关键词找到以下候选产品，是否适合仍需客服结合你的需求确认：",
  },
  en: {
    candidates: "Multiple possible products were found. Please confirm the specific product:",
    recommendation: "The following candidate products matched the name keywords. Customer service still needs to confirm suitability for your needs:",
  },
  ms: {
    candidates: "Beberapa produk yang mungkin sepadan ditemui. Sila sahkan produk tertentu:",
    recommendation: "Produk calon berikut sepadan dengan kata kunci nama. Khidmat pelanggan masih perlu mengesahkan kesesuaiannya dengan keperluan anda:",
  },
} as const;

export function publicProductNames(values: readonly string[]): readonly string[] {
  const names: string[] = [];
  for (const value of values) {
    if (/^(?:bulk|box|label|bottle|jar|carton)\s*-/iu.test(value)) continue;
    const publicName = value
      .replace(/\s*\([A-Z]{1,6}\d{3}-\d{2}-\d{2}\)/gu, "")
      .replace(/\s*\(\d{8,14}\)\s*$/gu, "")
      .replace(/\s{2,}/gu, " ")
      .trim();
    if (publicName.length === 0 || names.includes(publicName)) continue;
    names.push(publicName);
    if (names.length === MAX_CUSTOMER_PRODUCT_CANDIDATES) break;
  }
  return Object.freeze(names);
}

const LEGACY_INVENTORY_CANDIDATE_PREFIXES = [
  "找到多个可能的产品，请确认具体产品名称、型号或规格。",
  "Multiple possible products were found. Please confirm the product name, model, or specification.",
  "Beberapa produk yang mungkin sepadan telah ditemui. Sila sahkan nama produk, model atau spesifikasi.",
] as const;

const CANDIDATE_PREFIXES = [
  ...Object.values(PRODUCT_CANDIDATE_REPLY_PREFIXES)
    .flatMap((text) => [text.candidates, text.recommendation]),
  ...LEGACY_INVENTORY_CANDIDATE_PREFIXES,
];

function candidateProductsFromReply(reply: string): readonly string[] | undefined {
  const prefix = CANDIDATE_PREFIXES.find((value) => reply.startsWith(`${value}\n`));
  if (prefix === undefined) return undefined;
  const names = reply
    .slice(prefix.length + 1)
    .split(/\r?\n/u)
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim());
  const publicNames = publicProductNames(names);
  return publicNames.length === 0 ? undefined : publicNames;
}

function selectedProductFromReply(reply: string): string | undefined {
  const prefixes = [
    /^“([^”\r\n]{2,300})”/u,
    /^The current total inventory recorded in the system for “([^”\r\n]{2,300})” is /u,
    /^Jumlah stok keseluruhan yang direkodkan dalam sistem bagi “([^”\r\n]{2,300})” ialah /u,
    /^([^\r\n]{2,300}) 目前有 \d+(?:\.\d+)? [^\r\n]{1,50}。(?=\r?\n|$)/u,
    /^We have \d+(?:\.\d+)? [^\r\n]{1,50}? of ([^\r\n]{2,300}) in stock\.(?=\r?\n|$)/u,
    /^Stok ([^\r\n]{2,300}) sekarang ialah \d+(?:\.\d+)? [^\r\n]{1,50}\.(?=\r?\n|$)/u,
    /^The public ingredient names identifiable in the current technical record for “([^”\r\n]{2,300})” include:/u,
    /^Nama ramuan awam yang dapat dikenal pasti dalam rekod teknikal semasa bagi “([^”\r\n]{2,300})” termasuk:/u,
  ];
  const name = prefixes.map((pattern) => reply.match(pattern)?.[1]).find((value) => value !== undefined);
  return name === undefined ? undefined : publicProductNames([name])[0];
}

export function resolveProductConversationContext(
  message: string,
  context: CustomerConversationContext | undefined,
): { readonly status: "resolved"; readonly productName: string } |
  { readonly status: "unresolved" } |
  undefined {
  const reference = detectProductContextReference(message);
  if (reference === undefined) return undefined;
  for (const reply of context?.recentCustomerVisibleReplies ?? []) {
    const candidates = candidateProductsFromReply(reply);
    if (reference.kind === "ordinal" && candidates !== undefined) {
      const productName = candidates[reference.index];
      return productName === undefined
        ? { status: "unresolved" }
        : { status: "resolved", productName };
    }
    if (reference.kind === "demonstrative") {
      const selected = selectedProductFromReply(reply);
      if (selected !== undefined) return { status: "resolved", productName: selected };
      if (candidates !== undefined) {
        return candidates.length === 1
          ? { status: "resolved", productName: candidates[0]! }
          : { status: "unresolved" };
      }
    }
  }
  return { status: "unresolved" };
}

export function productContextClarification(language: ReplyLanguage): string {
  if (language === "zh") {
    return "我无法确定你指的是哪一个产品，请回复完整产品名称，或重新发送上一轮候选中的序号。";
  }
  if (language === "ms") {
    return "Saya tidak dapat memastikan produk yang anda maksudkan. Sila balas dengan nama produk penuh atau nombor daripada senarai calon sebelumnya.";
  }
  return "I cannot determine which product you mean. Please reply with the full product name or a number from the previous candidate list.";
}
