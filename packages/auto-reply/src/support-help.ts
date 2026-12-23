import {createHash} from "node:crypto";
import {z} from "zod";
import type {EvidenceValidation,ReplyLanguage} from "../../product-knowledge/src/contracts.js";
import {normalizeCompanyCategoryQuestion} from "./company-category-replies.js";
import {matchPublicBusinessQuestion} from "./company-business-facts.js";
import {conversationIntentSchema,conversationReplies} from "./conversation-replies.js";

export const SUPPORT_HELP_PHRASES={
  zh:{greetings:["你好","您好","嗨","哈喽"],capabilities:["你能帮我什么","你能做什么","你可以帮我做什么","你可以帮我查询什么","你现在可以帮我查询什么","你能回答什么问题",
    "你现在可以自动回复了是嘛","你现在可以自动回复了吗","你可以自动回复吗"]},
  en:{greetings:["hello","hi","hey"],capabilities:["what can you do","what can you help me with","how can you help me","what can i ask you",
    "what kinds of product questions can your team help me with","could you briefly tell me what this customer service can help with today","can you reply automatically"]},
  ms:{greetings:["hai","helo","assalamualaikum"],capabilities:["apa yang boleh anda bantu","apa yang boleh awak bantu","anda boleh bantu apa","boleh bantu apa",
    "boleh balas secara automatik"]},
} as const;
const availabilityQuestions = {
  zh: /^(?:(?:你好|您好|嗨|哈喽) )?(?:请问 ?)?(?:你|您)(?:现在)?(?:可以|能|会)自动回[复覆](?:了)?(?:是吗|是嘛|是不是|对吗|吗|嘛|么|呢)?$/u,
  en: /^(?:(?:hi|hello|hey) )?(?:can|could) you (?:now )?(?:reply|respond) automatically(?: now)?$/u,
  ms: /^(?:(?:hai|helo|assalamualaikum) )?(?:(?:anda|awak) )?boleh (?:balas|membalas) (?:secara )?automatik(?: sekarang)?(?: (?:ke|kah|tak))?$/u,
} as const;
const text={
  zh:"你好！你可以向我咨询产品库存和公开产品资料，包括主要成分，以及已确认的用途、用法和注意事项。请告诉我产品名称，或你想了解的需求；需要核实的资料会由客服跟进。",
  en:"Hello! You can ask me about product stock and public product details, including key ingredients, confirmed uses, directions and precautions. Tell me the product name or what you need. Our team can follow up on details that need verification.",
  ms:"Hai! Anda boleh bertanya tentang stok dan maklumat produk yang boleh dikongsi, termasuk ramuan utama serta kegunaan, cara penggunaan dan langkah berjaga-jaga yang telah disahkan. Beritahu saya nama produk atau keperluan anda. Maklumat yang perlu disahkan akan dirujuk kepada staf kami.",
};
const general = {
  zh: "可以，我能帮你查 Sandbox 的公开产品资料和库存。你想了解哪款产品，或想查什么资料？",
  en: "I can help with Sandbox product information and availability. Which product or detail would you like me to look up?",
  ms: "Saya boleh bantu semak maklumat produk dan stok Sandbox. Produk atau maklumat apa yang anda ingin tahu?",
};
const handoff = {
  zh: "收到，这个问题需要进一步核实。我已把问题留给客服同事，确认后会跟进。",
  en: "Thanks for checking with us. I’ve left your question with our customer service team so they can verify the details and follow up.",
  ms: "Terima kasih kerana bertanya. Saya sudah serahkan soalan anda kepada pasukan khidmat pelanggan untuk semakan dan tindakan susulan.",
};
const runtimeUnavailable = {
  zh: "这边处理消息时遇到了临时问题，暂时没能完成回复。我已通知同事跟进。",
  en: "I’m having a temporary processing issue and couldn’t finish your reply. I’ve flagged it for our team to follow up.",
  ms: "Pemprosesan mesej terganggu buat sementara waktu, jadi saya belum dapat melengkapkan jawapan. Saya sudah maklumkan pasukan kami untuk tindakan susulan.",
};
const media = {
  zh: "收到你发来的内容了。可以用文字告诉我想查哪款产品，或想了解哪项资料吗？",
  en: "I received what you sent. Could you tell me in a message which product or detail you’d like me to check?",
  ms: "Saya sudah terima apa yang anda hantar. Boleh beritahu saya melalui mesej produk atau maklumat yang ingin disemak?",
};
export const PRODUCT_POPULARITY_QUESTIONS = {
  zh: ["你们最热门的产品是什么","你们最畅销的产品是什么","有什么畅销产品","你们有哪些热卖产品"],
  en: ["what are your best-selling products","what are your best selling products","what is your most popular product","what are your most popular products"],
  ms: ["apakah produk paling laris anda","apa produk paling laris anda","produk mana paling laris"],
} as const;
const popularityHandoff = {
  zh: "我这里没有已核实的畅销排名，已请客服同事帮你确认。你想先了解保湿、防晒，还是其他类型的产品？",
  en: "I don’t have a verified bestseller ranking, so I’ve asked our team to check. Are you looking for moisturizers, sunscreen, or something else?",
  ms: "Saya belum ada kedudukan jualan yang disahkan dan sudah minta pasukan kami menyemaknya. Adakah anda mencari pelembap, pelindung matahari atau produk lain?",
};
const moqHandoff = {
  zh: "这款产品的起订量需要按你的项目确认。我已把问题留给同事，请他们核实后跟你联系。",
  en: "I’ve left your question with our team so they can confirm the minimum order for your project.",
  ms: "Saya dah serahkan soalan ini kepada pasukan kami untuk semak kuantiti pesanan minimum bagi projek anda.",
};
export function matchProductPopularityQuestion(message:string):ReplyLanguage|null {
  if([...message].length>300)return null;
  const question=normalizeCompanyCategoryQuestion(message);
  for(const locale of ["zh","en","ms"] as const) {
    if(PRODUCT_POPULARITY_QUESTIONS[locale].some(phrase=>phrase===question))return locale;
  }
  return matchPublicBusinessQuestion(question,"popularity")??null;
}
export const supportHelpText=(locale:ReplyLanguage,intent?:string):string=>
  intent==="general" ? general[locale] : intent==="handoff" ? handoff[locale] : intent==="runtime_unavailable" ? runtimeUnavailable[locale] : intent==="media" ? media[locale] :
    intent==="popularity_handoff" ? popularityHandoff[locale] : intent==="moq_handoff" ? moqHandoff[locale] :
      intent && Object.hasOwn(conversationReplies,intent) ? conversationReplies[intent as keyof typeof conversationReplies][locale] : text[locale];

export function classifySupportAcknowledgement(message: string): { locale: ReplyLanguage; general: boolean } {
  const input = message.normalize("NFKC").trim().toLowerCase().replace(/[?!.,，。！？]+/gu, " ").trim();
  const locale = /\p{Script=Han}/u.test(input) ? "zh" : /\b(boleh|awak|anda|tolong|semak|apakah|maklumat|saya|berapa|terima|ramuan|stok)\b/u.test(input) ? "ms" : "en";
  const patterns = {
    zh: /^(?:(?:你好|您好)\s*)?(?:请问\s*)?(?:您|你)们?(?:现在)?(?:能|可以|会)(?:帮忙|帮我)?(?:查|查询|查找)(?:哪些|什么)?(?:公开(?:的)?)?(?:产品)?(?:资料|信息|资讯)(?:了)?(?:对嘛|对吗|是吗|是嘛|吗|嘛|呢|吧)?$/u,
    en: /^(?:(?:hi|hello|hey)\s+)?(?:(?:what|which)(?: (?:sort|kind|type)s? of)? (?:public |product )?(?:information|details|materials) (?:can|could|do) you (?:help me )?(?:look up|find|check|provide)(?: for me)?|(?:can|could) you (?:help me )?(?:look up|find|check|provide) (?:public |product )?(?:information|details|materials)(?: for me)?)$/u,
    ms: /^(?:(?:hai|hello|helo)\s+)?(?:(?:anda|awak) )?(?:boleh )?(?:tolong )?(?:bantu )?(?:semak|cari) (?:maklumat|info)(?: produk)? apa$/u,
  };
  return { locale, general: patterns[locale].test(input.replace(/\s+/gu, " ")) };
}
export function matchSupportHelp(message:string):{locale:ReplyLanguage;kind:"greeting"|"capabilities"}|null {
  if(typeof message!=="string"||[...message].length>300)return null;
  const key=message.normalize("NFKC").toLowerCase().replace(/[?!.,，。！？:：;；]/gu," ").replace(/\s+/gu," ").trim();
  for(const locale of ["zh","en","ms"] as const){
    const phrases=SUPPORT_HELP_PHRASES[locale];
    if(phrases.greetings.some(value=>value===key))return {locale,kind:"greeting"};
    if(availabilityQuestions[locale].test(key))return {locale,kind:"capabilities"};
    if(phrases.capabilities.some(value=>value===key)||phrases.greetings.some(greeting=>
      phrases.capabilities.some(question=>key===`${greeting} ${question}`)))return {locale,kind:"capabilities"};
  }
  return null;
}
const schema=z.object({schemaVersion:z.literal(5),replyKind:z.literal("clarification"),locale:z.enum(["zh","en","ms"]),
  conversationVersion:z.number().int().positive(),requestId:z.uuid(),intent:z.union([z.enum(["greeting","capabilities","general","handoff","runtime_unavailable","media","popularity_handoff","moq_handoff"]),conversationIntentSchema]),
  templateVersion:z.literal("support-help-v1"),textHash:z.string().regex(/^[a-f0-9]{64}$/),queriedAt:z.null()}).strict();
export type SupportHelpEvidence=z.infer<typeof schema>;
export function parseSupportHelpEvidence(value:unknown):SupportHelpEvidence {
  const parsed=schema.parse(value);
  if(parsed.textHash!==createHash("sha256").update(supportHelpText(parsed.locale,parsed.intent)).digest("hex"))throw new Error("invalid_support_template_hash");
  return parsed;
}
export function validateSupportHelpEvidence(value:unknown,now=new Date()):EvidenceValidation {
  try{return {status:"valid",validatedAt:now.toISOString(),factFingerprint:parseSupportHelpEvidence(value).textHash};}
  catch{return {status:"stale",validatedAt:now.toISOString(),reason:"facts_changed"};}
}
