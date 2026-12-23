import type { ReplyLanguage } from "./customer-inventory-contracts.js";
import {
  MAX_CUSTOMER_PRODUCT_CANDIDATES,
  PRODUCT_CANDIDATE_REPLY_PREFIXES,
} from "./product-conversation-context.js";

export type CustomerInventoryItemOutcome =
  | { readonly kind: "resolved"; readonly productName: string; readonly total: string; readonly uom: string }
  | { readonly kind: "not_found"; readonly keyword: string }
  | { readonly kind: "stock_record_not_found"; readonly keyword: string }
  | { readonly kind: "stock_unconfirmed"; readonly productName: string }
  | { readonly kind: "ambiguous"; readonly productNames: readonly string[] }
  | { readonly kind: "too_many_matches"; readonly keyword: string }
  | { readonly kind: "human_required" };

export interface CustomerRenderedReply {
  readonly status: "reply_ready" | "clarification_required" | "human_required";
  readonly customerText: string;
}

const TEXT = {
  zh: {
    resolved: (name: string, total: string, uom: string) => `“${name}”目前系统记录的总库存为 ${total} ${uom}。`,
    notFound: (keyword: string) => `暂时未找到与“${keyword}”匹配的产品，请补充产品名称、型号或规格。`,
    stockRecordNotFound: (keyword: string) => `暂未查到“${keyword}”对应的库存记录，暂时无法确认当前库存数量；这不代表库存为零。`,
    stockUnconfirmed: (name: string) => `“${name}”的产品资料已找到，但暂未确认对应的库存记录。这不表示产品不存在或库存为零；需要客服进一步核实库存。`,
    ambiguous: PRODUCT_CANDIDATE_REPLY_PREFIXES.zh.candidates,
    tooManyMatches: (keyword: string) => `与“${keyword}”匹配的产品过多，请提供更具体的产品名称、型号或规格。`,
    tooManyProducts: "每次最多可以查询 5 个产品，请分批发送需要查询的产品。",
    humanRequired: "该产品的库存数据目前需要客服进一步核实。",
    unsupported: "这个问题暂时无法依据已确认的产品资料回答，需要客服进一步核实。你可以提供产品名称，查询库存、成分或相关产品。",
    checkedAt: (time: string) => `查询时间：${time}（马来西亚时间）`,
  },
  en: {
    resolved: (name: string, total: string, uom: string) => `The current total inventory recorded in the system for “${name}” is ${total} ${uom}.`,
    notFound: (keyword: string) => `No matching product was found for “${keyword}”. Please provide a more specific product name, model, or specification.`,
    stockRecordNotFound: (keyword: string) => `No matching stock record was found for “${keyword}”, so I cannot confirm its current quantity. This does not mean it has zero stock.`,
    stockUnconfirmed: (name: string) => `“${name}” has product information, but its stock record has not yet been confirmed. This does not mean the product does not exist or has zero stock; customer service needs to verify its stock.`,
    ambiguous: PRODUCT_CANDIDATE_REPLY_PREFIXES.en.candidates,
    tooManyMatches: (keyword: string) => `Too many products matched “${keyword}”. Please provide a more specific product name, model, or specification.`,
    tooManyProducts: "Up to 5 products can be checked in one message. Please split the products into smaller groups.",
    humanRequired: "The inventory information for this product requires further verification by customer service.",
    unsupported: "I cannot answer this question from verified product information yet; customer service needs to check it. You can share a product name to ask about stock, ingredients, or related products.",
    checkedAt: (time: string) => `Checked at: ${time} (Malaysia time)`,
  },
  ms: {
    resolved: (name: string, total: string, uom: string) => `Jumlah stok keseluruhan yang direkodkan dalam sistem bagi “${name}” ialah ${total} ${uom}.`,
    notFound: (keyword: string) => `Tiada produk sepadan ditemui untuk “${keyword}”. Sila berikan nama produk, model atau spesifikasi yang lebih khusus.`,
    stockRecordNotFound: (keyword: string) => `Rekod stok sepadan untuk “${keyword}” tidak ditemui, jadi kuantiti semasa belum dapat disahkan. Ini tidak bermakna stoknya sifar.`,
    stockUnconfirmed: (name: string) => `Maklumat produk “${name}” ditemui, tetapi rekod stoknya belum disahkan. Ini tidak bermakna produk tidak wujud atau stoknya sifar; khidmat pelanggan perlu mengesahkan stoknya.`,
    ambiguous: PRODUCT_CANDIDATE_REPLY_PREFIXES.ms.candidates,
    tooManyMatches: (keyword: string) => `Terlalu banyak produk sepadan dengan “${keyword}”. Sila berikan nama produk, model atau spesifikasi yang lebih khusus.`,
    tooManyProducts: "Sehingga 5 produk boleh disemak dalam satu mesej. Sila bahagikan produk kepada beberapa kumpulan kecil.",
    humanRequired: "Maklumat stok bagi produk ini memerlukan pengesahan lanjut oleh khidmat pelanggan.",
    unsupported: "Soalan ini belum dapat dijawab berdasarkan maklumat produk yang disahkan; khidmat pelanggan perlu menyemaknya. Anda boleh berikan nama produk untuk bertanya tentang stok, ramuan atau produk berkaitan.",
    checkedAt: (time: string) => `Masa semakan: ${time} (waktu Malaysia)`,
  },
} as const;

const internalText = /\b(?:item\s*code|warehouse|database|schema|sql|select|source)\b|@s\.whatsapp\.net/i;
const canonicalNonnegativeDecimal = /^(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/;

function unsafe(): never {
  throw new Error("unsafe_display_text");
}

function safeDisplayText(value: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.trim() !== value ||
    /\p{C}/u.test(value) ||
    internalText.test(value)
  ) {
    unsafe();
  }
  return value;
}

function safeTotal(value: string): string {
  if (!canonicalNonnegativeDecimal.test(value)) unsafe();
  return value;
}

export function formatMalaysiaQueryTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) unsafe();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  if (!values.year || !values.month || !values.day || !values.hour || !values.minute) unsafe();
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`;
}

export function renderConversationalStock(locale: ReplyLanguage, name: string, total: string, unit: string, queriedAt: string): string {
  const product = safeDisplayText(name);
  const amount = safeTotal(total);
  const uom = safeDisplayText(unit);
  const bottles = /^(?:btls?|bottles?)$/i.test(uom);
  const label = bottles ? {zh: "瓶", en: amount === "1" ? "bottle" : "bottles", ms: "botol"}[locale] : uom;
  const quantity = `${amount} ${label}`;
  const line = {
    zh: `${product} 目前有 ${quantity}。`,
    en: `We have ${quantity} of ${product} in stock.`,
    ms: `Stok ${product} sekarang ialah ${quantity}.`,
  }[locale];
  return `${line}\n\n${TEXT[locale].checkedAt(formatMalaysiaQueryTime(queriedAt))}`;
}

function renderItem(
  language: ReplyLanguage,
  item: CustomerInventoryItemOutcome,
): { readonly text: string; readonly status: CustomerRenderedReply["status"] } {
  const text = TEXT[language];
  switch (item.kind) {
    case "resolved":
      return {
        text: text.resolved(
          safeDisplayText(item.productName),
          safeTotal(item.total),
          safeDisplayText(item.uom),
        ),
        status: "reply_ready",
      };
    case "not_found":
      return { text: text.notFound(safeDisplayText(item.keyword)), status: "reply_ready" };
    case "stock_record_not_found":
      return { text: text.stockRecordNotFound(safeDisplayText(item.keyword)), status: "reply_ready" };
    case "stock_unconfirmed":
      return { text: text.stockUnconfirmed(safeDisplayText(item.productName)), status: "human_required" };
    case "ambiguous": {
      if (
        item.productNames.length < 1 ||
        item.productNames.length > MAX_CUSTOMER_PRODUCT_CANDIDATES
      ) unsafe();
      const names = item.productNames.map((name) => `- ${safeDisplayText(name)}`);
      return { text: [text.ambiguous, ...names].join("\n"), status: "clarification_required" };
    }
    case "too_many_matches":
      return {
        text: text.tooManyMatches(safeDisplayText(item.keyword)),
        status: "clarification_required",
      };
    case "human_required":
      return { text: text.humanRequired, status: "human_required" };
  }
}

function combinedStatus(
  statuses: readonly CustomerRenderedReply["status"][],
): CustomerRenderedReply["status"] {
  if (statuses.includes("human_required")) return "human_required";
  if (statuses.includes("clarification_required")) return "clarification_required";
  return "reply_ready";
}

function checkedOutput(output: CustomerRenderedReply): CustomerRenderedReply {
  if (output.customerText.length > 4_096) unsafe();
  return Object.freeze(output);
}

export function renderCustomerInventoryReply(input: {
  readonly replyLanguage: ReplyLanguage;
  readonly items?: readonly CustomerInventoryItemOutcome[];
  readonly routeOutcome?: "too_many_products" | "unsupported";
  readonly queriedAt?: string;
}): CustomerRenderedReply {
  const text = TEXT[input.replyLanguage];
  if (!text) unsafe();

  if (input.routeOutcome) {
    if (input.items !== undefined || input.queriedAt !== undefined) unsafe();
    return checkedOutput(input.routeOutcome === "too_many_products"
      ? { status: "clarification_required", customerText: text.tooManyProducts }
      : { status: "human_required", customerText: text.unsupported });
  }

  if (!input.items || input.items.length < 1 || input.items.length > 5) unsafe();
  const rendered = input.items.map((item) => renderItem(input.replyLanguage, item));
  const sections = rendered.length === 1
    ? [rendered[0]!.text]
    : rendered.map((item, index) => `${index + 1}. ${item.text}`);
  if (input.queriedAt !== undefined) {
    sections.push(text.checkedAt(formatMalaysiaQueryTime(input.queriedAt)));
  }
  return checkedOutput({
    status: combinedStatus(rendered.map((item) => item.status)),
    customerText: sections.join("\n\n"),
  });
}
