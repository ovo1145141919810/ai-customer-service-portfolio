export const languages = ["en", "zh", "ms"] as const;
export type Locale = typeof languages[number];
export const caseIds = ["mask", "invoice", "wash", "cream"] as const;
export type CaseId = typeof caseIds[number];
export const commands = ["approve", "handoff", "replay", "refresh", "followup", "expire"] as const;
export type Command = typeof commands[number];

export const cases = {
  mask: {
    name: "Maya Lin", time: "10:24", topic: "Recommendation", color: "lilac",
    en: "Can you recommend a hydrating sheet mask? I’d like to know the main ingredients too.",
    zh: "能推荐一款补水面膜吗？我也想知道它的主要成分。",
    ms: "Boleh cadangkan topeng muka yang melembapkan? Apakah bahan utamanya?",
  },
  invoice: {
    name: "Alex Reed", time: "10:18", topic: "Document request", color: "apricot",
    en: "Could you send me a PDF of my last invoice?",
    zh: "可以把我上一张发票的 PDF 发给我吗？",
    ms: "Boleh hantarkan salinan PDF invois terakhir saya?",
  },
  wash: {
    name: "Nadia Lim", time: "10:08", topic: "Product details", color: "sky",
    en: "Which ingredients are in the face wash?",
    zh: "这款洁面产品里有哪些主要成分？",
    ms: "Apakah bahan utama pencuci muka ini?",
  },
  cream: {
    name: "Eli Moore", time: "09:54", topic: "Missing details", color: "mint",
    en: "How often should I use the hand cream?",
    zh: "这个护手霜应该多久用一次？",
    ms: "Berapa kerap saya perlu menggunakan krim tangan?",
  },
} as const;

export const followup = {
  en: "Thanks! How do I use that one?",
  zh: "谢谢，刚推荐的这一款怎么用？",
  ms: "Terima kasih! Bagaimana cara menggunakannya?",
};

export type Status = "ready" | "blocked" | "expired" | "review" | "delivered" | "assigned";

export interface Snapshot {
  id: CaseId;
  status: Status;
  transcript: {role: "customer" | "desk"; body: string}[];
  draft: string;
  allowed: Command[];
  trace: {title: string; detail: string}[];
  deliveries: number;
  source?: {name: string; row: number; fields: string[]; version: string; context: boolean};
}
