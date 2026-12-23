import {sanitizePublicRequestText} from "../../product-knowledge/src/public-text-safety.js";
import type {ReplyLanguage} from "./customer-inventory-contracts.js";

const productDeclaration = /^(?:我(?:已经|刚刚)?找到了?(?:这个|这款)?产品了?|(?:产品)?(?:名称|品名)|(?:i (?:found|located) (?:the product|it)|(?:this|it) is|the product(?: name)? is)|(?:saya (?:dah|sudah) jumpa (?:produk|nama produk)|nama produk(?:nya)?(?: ialah| adalah)?))\s*[，,:：]?\s*(?:是\s*|it(?: is|['’]s)\s+|ia(?:lah)?\s+)?(.+)$/iu;
const completeProductName = /^\p{Script=Latin}[\p{Script=Latin}\d \t\-+*/%.()'’]{1,280}\b\d+(?:\.\d+)?\s*(?:ml|gm|kg|g|l)$/iu;

export function declaredStockProduct(message: string): string | undefined {
  const matched = productDeclaration.exec(message.normalize("NFKC").trim());
  const name = matched?.[1]?.trim().replace(/[。.]$/u, "").replace(/^["“](.+)["”]$/u,"$1");
  if (!name || !completeProductName.test(name) || /(?:https?:|www\.|\/\/)/iu.test(name) ||
      [...name.matchAll(/\d+(?:\.\d+)?\s*(?:ml|gm|kg|g|l)\b/giu)].length !== 1 ||
      sanitizePublicRequestText(name,[]) !== name) return undefined;
  return name;
}

export function stockFollowupUsesDeclaredProduct(message: string): boolean {
  const text = message.normalize("NFKC").trim().replace(/[。.!！?？]+$/u, "");
  return /^(?:(?:那(?:么)?|所以)\s*[,，]?\s*)?(?:(?:这款|那款|这个|那个|它)\s*)?(?:现在|目前)?\s*(?:还(?:有|剩)|有|剩(?:下)?)\s*(?:几|多少)\s*(?:瓶|支|件|盒|个)(?:呢|吗|呀|啊)?$/u.test(text) ||
    /^(?:and |so )?how many (?:bottles|tubes|units|pieces) (?:are (?:left|(?:still )?in stock)|(?:do )?you (?:still )?have(?: left)?)(?: now)?$/iu.test(text) ||
    /^(?:jadi |kalau begitu )?berapa (?:botol|tiub|unit|biji) (?:yang )?(?:masih (?:ada|tinggal)|ada lagi|tinggal)(?: sekarang)?$/iu.test(text);
}

export function latestDeclaredStockProduct(context: readonly string[]): string | undefined {
  const lastCustomer = context.filter(turn=>turn.startsWith("Customer: ")).at(-1);
  return lastCustomer ? declaredStockProduct(lastCustomer.slice("Customer: ".length)) : undefined;
}

const languageRequests: Readonly<Record<ReplyLanguage, string>> = {
  zh:"中文|普通话|华语|汉语|chinese|mandarin|bahasa cina",
  en:"英文|英语|english|bahasa inggeris",
  ms:"马来文|马来语|bahasa melayu|bahasa malaysia|malay",
};
const explicitLanguageCommand= /^(?:(?:那(?:么)?\s*)?(?:我们|咱们|你|您)?\s*(?:接下来|之后|以后|现在|从现在起)?\s*(?:请|可以|能不能|可以请)?\s*(?:改|继续|先)?\s*(?:用|使用)\s*|(?:please\s+)?(?:reply|respond|answer|continue|chat|speak|write)\s+(?:to me\s+)?in\s+|(?:please\s+)?(?:switch|let['’]s switch)\s+to\s+|(?:sila\s+)?(?:balas|jawab|teruskan|bercakap)\s+dalam\s+)/iu;

export function explicitStockConversationLanguage(message: string, context: readonly string[]): ReplyLanguage | undefined {
  const turns=[message,...context.filter(turn=>turn.startsWith("Customer: ")).reverse().map(turn=>turn.slice("Customer: ".length))];
  for (const value of turns) {
    const text=value.normalize("NFKC").trim();
    const command=explicitLanguageCommand.exec(text);
    if (!command) continue;
    const language=text.slice(command[0].length);
    const match=(Object.keys(languageRequests) as ReplyLanguage[]).find(locale=>
      new RegExp(`^(?:${languageRequests[locale]})(?=[\\p{Z}\\p{P}]|聊|回答|回复|说|交流|沟通|$)`,"iu").test(language));
    if (match) return match;
  }
  return undefined;
}
