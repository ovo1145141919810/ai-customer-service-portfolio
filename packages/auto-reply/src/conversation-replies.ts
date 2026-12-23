import { z } from "zod";

// The model chooses the response by meaning. These customer-facing phrases contain no business claims.
export const conversationReplies = {
  chat_invite: {zh:"可以呀，你想了解什么？直接跟我说就好。",en:"Of course. What would you like to ask?",ms:"Boleh, apa yang anda nak tanya?"},
  chat_clarify: {zh:"可以再说具体一点吗？我想先确认我理解对了。",en:"Could you tell me a bit more? I want to make sure I’ve understood.",ms:"Boleh terangkan sedikit lagi? Saya nak pastikan saya faham betul."},
  chat_wait: {zh:"没问题，等你准备好了再发给我，我们接着聊。",en:"No rush. Send it over when you’re ready and we’ll pick up from there.",ms:"Tak perlu tergesa-gesa. Hantar saja bila dah sedia, nanti kita sambung."},
  chat_thanks: {zh:"不客气！有其他问题随时问我。",en:"You’re welcome! If anything else comes up, just ask.",ms:"Sama-sama! Kalau ada soalan lain, tanya saja."},
  chat_goodbye: {zh:"好的，下次有需要再来找我。",en:"Take care. I’m here if you need anything later.",ms:"Baiklah, hubungi kami lagi bila perlu."},
  chat_redirect: {zh:"我在这里帮你处理 Sandbox 的咨询。你想了解我们的服务，还是有产品问题想问？",en:"I’m here to help with Sandbox enquiries. Would you like to ask about our services or a product?",ms:"Saya di sini untuk bantu dengan pertanyaan tentang Sandbox. Nak tanya tentang perkhidmatan kami atau sesuatu produk?"},
  chat_language: {zh:"可以，我们接下来用中文聊。你想先问什么？",en:"Sure, we can continue in English. What would you like to ask?",ms:"Boleh, kita sambung dalam Bahasa Melayu. Apa yang anda nak tanya?"},
  chat_product_name: {zh:"好，找到产品名称后发给我就行。你也可以告诉我你想查哪方面的资料。",en:"Sounds good. Send me the product name when you have it, along with anything specific you’d like me to look up.",ms:"Baik, hantar nama produk bila dah jumpa. Beritahu juga perkara yang anda nak saya semak."},
} as const;

export const conversationIntentSchema = z.enum(Object.keys(conversationReplies) as (keyof typeof conversationReplies)[]);
export type ConversationIntent = z.infer<typeof conversationIntentSchema>;
