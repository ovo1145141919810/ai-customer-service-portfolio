import type { ReplyLanguage } from "../../product-knowledge/src/contracts.js";

const text: Readonly<Record<ReplyLanguage, string>> = {
  zh: "这项产品资料还需要核实，已交由客服跟进。",
  en: "Staff need to verify this product information and will follow up.",
  ms: "Maklumat produk ini perlu disahkan oleh staf kami sebelum kami dapat menjawabnya.",
};
export const unverifiedFactNoticeText = (locale: ReplyLanguage): string => text[locale];
export const isUnverifiedFactNoticeText = (value: string): boolean => Object.values(text).includes(value);
