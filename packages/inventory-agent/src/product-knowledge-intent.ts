import type { CustomerInventoryRoute } from "./customer-inventory-contracts.js";
import type { KnowledgeIntent } from "../../product-knowledge/src/contracts.js";

export type ProductKnowledgeIntent = Exclude<KnowledgeIntent, "inventory">;
export type ProductContextReference =
  | { readonly kind: "ordinal"; readonly index: number }
  | { readonly kind: "demonstrative" };

const INGREDIENT_INTENT = /成分|原料|配方|ingredient|ingredients|composition|bahan|ramuan|kandungan/iu;
const BENEFIT_INTENT = /功效|作用|好处|效果|benefit|benefits|function|kebaikan|faedah|fungsi/iu;
const RECOMMENDATION_INTENT = /推荐|建议.{0,6}产品|recommend|suggest|cadangan|cadang|syor/iu;
const INVENTORY_INTENT = /库存|现货|\bstock\b|\bavailable\b|\bavailability\b|\bstok\b|\btersedia\b/iu;
// A count immediately after the product or at the start of its clause asks about stock.
const CHINESE_BOTTLE_COUNT = /(^|[”"。？！?；;]|\d\s*(?:ml|gm|kg|g))\s*(?:(?:目前|现在)(?:还)?有|还剩|还有)(?:多少|几)瓶库?(?=\s*(?:[。？！?；;，,」]|$))/giu;
const USAGE_INTENT = /用法|怎么用|如何使用|\busage\b|how to use|cara (?:guna|penggunaan)/iu;
const PRECAUTION_INTENT = /注意事项|\bprecautions?\b|langkah berjaga/iu;

const REQUEST_TOPIC = "(?:(?:主要|当前|实时|现有|最新|目前)\\s*|\\b(?:current|live|latest|key|main)\\s+)?(?:库存|现货|成分|原料|配方|功效|作用|好处|效果|用法|注意事项|推荐|how to use|cara (?:guna|penggunaan)|langkah berjaga|\\b(?:ingredients?|composition|benefits?|functions?|usage|precautions?|recommend(?:ations?)?|suggest(?:ions?)?|stock|availability|bahan|ramuan|kandungan|kebaikan|faedah|fungsi|stok|cadang(?:an|kan)?|syor(?:kan)?)\\b)(?:\\s+\\b(?:utama|semasa|terkini)\\b)?";
const REQUEST_TOPIC_LIST = `${REQUEST_TOPIC}(?:\\s*(?:和|或|、|以及|\\b(?:and|or|dan|atau)\\b)\\s*${REQUEST_TOPIC})*`;
const DECLINE_GUARD = "(?<!(?:不是|并非|没有说|没说|不能|不可|不得|不可以)\\s*(?:(?:先|暂时|目前|暂)\\s*)*)";
const DECLINED_QUERY_PREFIX = `(?:${DECLINE_GUARD}(?:不要|不用|不必|无需|不需要|不想|不打算|暂不|先不|(?:没有|没|并未|不)(?:询问|问|想了解|想知道|查(?:询|看)?|看|介绍|了解))\\s*(?:(?:再|查|查询|查看|看|了解|询问|问|提供|介绍|说|说明|知道)\\s*)*(?:的\\s*)?` +
  "|\\b(?:do not|don't|no need to|not asking)\\s+(?:(?:check|show|query|ask|about|want|need|know|see|explain|to|the)\\s+)*" +
  "|\\b(?:jangan|(?:tidak|tak)\\s+(?:mahu|perlu|nak))\\s+(?:(?:semak|tanya|bertanya|tentang|lihat|terangkan)\\s+)*)";
const DECLINED_TARGET_QUERY_PREFIX = new RegExp(`${DECLINED_QUERY_PREFIX}\\s*$`, "iu");
const DECLINED_REQUESTS = [
  // A trailing only/sahaja makes this additive; punctuation inside product names is not a clause break.
  new RegExp(`(?<=^|[,，;；])\\s*(?:not\\s+(?:the\\s+)?|bukan\\s+|不是\\s*)(?!(?:["“][^"”\\r\\n]*["”]|(?<=\\d)\\.(?=\\d)|[^,，;；。.!?？！\\r\\n"“”])*\\b(?:only|sahaja)\\b)${REQUEST_TOPIC_LIST}(?=\\s*(?:[,，;；。.!！]|$|\\b(?:of|for|produk)\\b))`, "giu"),
  new RegExp(`${DECLINED_QUERY_PREFIX}${REQUEST_TOPIC_LIST}`, "giu"),
  new RegExp(`${DECLINE_GUARD}${REQUEST_TOPIC_LIST}\\s*(?:我(?:们)?\\s*)?(?:先|暂时|目前)?(?:不(?:查(?:询|看)?|看|问|介绍|了解)|(?:不用|不必|无需|不需要|不要)\\s*(?:再\\s*)?(?:查(?:询|看)?|看|问|介绍|了解|说|说明))(?:了)?(?=\\s*(?:[，,;；。.!?？！]|$))`, "giu"),
  new RegExp(`${REQUEST_TOPIC_LIST}\\s*(?:稍后|之后|以后|晚点|下次)(?:再)?(?:询问|查询|了解|问|查)`, "giu"),
  new RegExp(`(?:稍后|之后|以后|晚点|下次)(?:再)?(?:问|查询|了解)\\s*${REQUEST_TOPIC_LIST}`, "giu"),
  new RegExp(`\\b(?:ask(?: about)?|tell (?:me|us)(?: about)?|check|learn about|explain|show)\\s+(?:the\\s+)?${REQUEST_TOPIC_LIST}\\s+later\\b`, "giu"),
  new RegExp(`\\b(?:tanya|bertanya|semak|lihat|terangkan)(?: tentang)?\\s+${REQUEST_TOPIC_LIST}\\s+(?:nanti|kemudian)\\b`, "giu"),
];

function activeRequestText(message: string): string {
  const text = message.replace(CHINESE_BOTTLE_COUNT, "$1库存");
  return DECLINED_REQUESTS.reduce((current, pattern) => current.replace(pattern, ""), text);
}

function matchingIntents(message: string): KnowledgeIntent[] {
  const intents: KnowledgeIntent[] = [];
  if (INGREDIENT_INTENT.test(message)) intents.push("ingredients");
  if (BENEFIT_INTENT.test(message)) intents.push("benefits");
  if (USAGE_INTENT.test(message)) intents.push("usage");
  if (PRECAUTION_INTENT.test(message)) intents.push("precautions");
  if (RECOMMENDATION_INTENT.test(message)) intents.push("recommendation");
  if (INVENTORY_INTENT.test(message)) intents.push("inventory");
  return intents;
}

const ORDINAL_WORDS = new Map<string, number>([
  ["first", 0], ["second", 1], ["third", 2], ["fourth", 3], ["fifth", 4],
  ["sixth", 5], ["seventh", 6], ["eighth", 7], ["pertama", 0], ["kedua", 1],
  ["ketiga", 2], ["keempat", 3], ["kelima", 4], ["keenam", 5], ["ketujuh", 6],
  ["kelapan", 7],
]);
const CHINESE_NUMBERS = new Map<string, number>([
  ["一", 0], ["二", 1], ["三", 2], ["四", 3], ["五", 4], ["六", 5],
  ["七", 6], ["八", 7], ["九", 8], ["十", 9],
]);

export function detectProductContextReference(message: string): ProductContextReference | undefined {
  if (/(?:第\s*|\b(?:product|item|option|number|no\.?|produk)\s*)(?:[-+]\d|\d+\.\d)/iu.test(message)) return undefined;
  const chineseOrdinal = message.match(/第\s*([零〇一二两三四五六七八九十百千万亿\d]+)\s*(?:个|款|项|支|瓶)?/u)?.[1];
  if (chineseOrdinal !== undefined) {
    const normalizedNumber = chineseOrdinal.replaceAll("两", "二").replaceAll("〇", "零");
    const hundreds = normalizedNumber.match(/^([一二三四五六七八九])百(?:(?:零([一二三四五六七八九]))|(?:([一二三四五六七八九])十([一二三四五六七八九])?))?$/u);
    const tens = normalizedNumber.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/u);
    const index = hundreds ? (CHINESE_NUMBERS.get(hundreds[1]!)! + 1) * 100 +
      (hundreds[2] ? CHINESE_NUMBERS.get(hundreds[2])! + 1 : 0) +
      (hundreds[3] ? (CHINESE_NUMBERS.get(hundreds[3])! + 1) * 10 : 0) +
      (hundreds[4] ? CHINESE_NUMBERS.get(hundreds[4])! + 1 : 0) - 1
      : tens ? (tens[1] ? CHINESE_NUMBERS.get(tens[1])! + 1 : 1) * 10 +
      (tens[2] ? CHINESE_NUMBERS.get(tens[2])! + 1 : 0) - 1
      : CHINESE_NUMBERS.get(normalizedNumber) ?? Number(normalizedNumber) - 1;
    return Number.isSafeInteger(index) && index >= 0 ? { kind: "ordinal", index } : undefined;
  }

  const normalized = message.normalize("NFKC").toLowerCase();
  const word = normalized.match(
    /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|pertama|kedua|ketiga|keempat|kelima|keenam|ketujuh|kelapan)\b/u,
  )?.[1];
  if (word !== undefined) return { kind: "ordinal", index: ORDINAL_WORDS.get(word)! };
  const numbered = normalized.match(/\b(?:product|item|option|number|no\.?|produk)\s*([1-9]\d{0,2})(?!\d|\.\d)\b/u)?.[1];
  if (numbered !== undefined) return { kind: "ordinal", index: Number(numbered) - 1 };

  if (
    /(?:这个|那个|这款|那款|该产品|上述产品|它的|刚才的)/u.test(message) ||
    /\b(?:this|that)\s+(?:one|product|item)\b|\bits\b/iu.test(message) ||
    /\b(?:produk\s+(?:ini|itu)|yang\s+(?:ini|itu))\b/iu.test(message)
  ) return { kind: "demonstrative" };
  return undefined;
}

export function needsProductConversationContext(message: string): boolean {
  return detectProductContextReference(message) !== undefined &&
    (detectProductKnowledgeIntent(message) !== undefined || hasInventoryIntent(message));
}

export function detectProductKnowledgeIntent(
  message: string,
): ProductKnowledgeIntent | undefined {
  const active = activeRequestText(message);
  if (RECOMMENDATION_INTENT.test(active)) return "recommendation";
  if (BENEFIT_INTENT.test(active)) return "benefits";
  if (INGREDIENT_INTENT.test(active)) return "ingredients";
  if (USAGE_INTENT.test(active)) return "usage";
  if (PRECAUTION_INTENT.test(active)) return "precautions";
  return undefined;
}

export function detectProductKnowledgeIntents(message: string): readonly KnowledgeIntent[] {
  return matchingIntents(activeRequestText(message));
}

interface ProductQuestionToken {
  keyword:string|null; reference:number|null; start:number; end:number;
}

function ordinalQuestionTokens(message:string):ProductQuestionToken[] {
  return [...message.matchAll(/第\s*[零〇一二两三四五六七八九十百千万亿\d]+\s*[个款项支瓶]?|\b(?:product|item|option|number|no\.?|produk)\s*\d+|\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|pertama|kedua|ketiga|keempat|kelima|keenam|ketujuh|kelapan)\b/giu)]
    .flatMap(match=>{
      const reference=detectProductContextReference(match[0]);
      return reference?.kind==="ordinal"?[{keyword:null,reference:reference.index+1,start:match.index,end:match.index+match[0].length}]:[];
    });
}

function scopeProductQuestions(message:string,tokens:readonly ProductQuestionToken[]) {
  const questionText=[...tokens].reverse().reduce((text,token)=>text.slice(0,token.start)+" "+text.slice(token.end),message);
  const globalIntents=detectProductKnowledgeIntents(questionText);
  const targetJoin=/^(?:\s|和|与|及|以及|同时|另外|而且|、|,|，|\b(?:but\s+also|tetapi\s+juga|and|or|dan|atau|plus|serta|also|juga|the|product|item|produk)\b)*$/iu;
  const declinedJoin=/^(?:\s|和|与|及|以及|、|\b(?:and|or|dan|atau|plus|serta|also|juga|the|product|item|produk)\b)*$/iu;
  const clauseBoundary=/[。.;；!?？！\r\n]/u;
  const topicPrefixPattern=`${REQUEST_TOPIC_LIST}\\s*(?:\\b(?:of|for)\\s+(?:the\\s+)?|\\b(?:bagi|untuk)\\s+|\\bproduk\\s*|(?:(?:只|仅|先|请|再|麻烦|帮我)\\s*)*(?:查(?:询|看)?|问|介绍|了解)\\s*)?$`;
  const topicPrefix=new RegExp(topicPrefixPattern,"iu");
  const completeTopicPrefix=new RegExp(`^\\s*(?:(?:请|请问|麻烦|帮我|再|先|只|仅|查(?:一下|询|看)?|问|介绍|说明|了解)\\s*|\\b(?:please|only|not|bukan|then|check|show|explain|tell|me|us|the|semak|sila|tolong|terangkan|tanya|lihat)\\b\\s*)*(?:${DECLINED_QUERY_PREFIX})?${topicPrefixPattern}`,"iu");
  const topicJoin=/(?:和|与|以及|及|同时|另外|而且|,|，|\b(?:and|dan|but|also|plus|tetapi|juga|serta)\b)/giu;
  const topicBoundary=(text:string)=>{
    const joins=[...text.matchAll(topicJoin)].filter(join=>{
      const suffix=text.slice(join.index+join[0].length);
      return !/[,，]/u.test(suffix)&&completeTopicPrefix.test(suffix);
    });
    return joins.find(join=>/[,，]/u.test(join[0]))??joins[0];
  };
  const jointList=tokens.length>1&&tokens.slice(1).every((token,index)=>
    targetJoin.test(message.slice(tokens[index]!.end,token.start)));
  const result=new Map<string,{keyword:string|null;reference:number|null;intents:readonly KnowledgeIntent[]}>();
  let previousDenied=false;
  for(const [index,token] of tokens.entries()){
    const key=token.keyword===null?`reference:${token.reference}`:`name:${token.keyword.normalize("NFKC").toLowerCase()}`;
    const before=message.slice(tokens[index-1]?.end??0,token.start),after=message.slice(token.end,tokens[index+1]?.start??message.length);
    let beforeClause=before.split(clauseBoundary).at(-1)!;
    const beforeBoundary=index>0&&!clauseBoundary.test(before)?topicBoundary(before):undefined;
    if(beforeBoundary)beforeClause=before.slice(beforeBoundary.index+beforeBoundary[0].length);
    else if(index>0&&!clauseBoundary.test(before))beforeClause=beforeClause.split(topicJoin).at(-1)!;
    let afterClause=after.split(clauseBoundary)[0]!;
    const nextPrefix=index<tokens.length-1&&!clauseBoundary.test(after)
      ? topicBoundary(afterClause) : undefined;
    if(nextPrefix)afterClause=afterClause.slice(0,nextPrefix.index);
    const denialOfRejection=/(?:没说|没有说|不是|并非)\s*(?:不要|不选|不看)\s*$|\b(?:didn't|did not)\s+say\s+(?:not|don't)\s+(?:the\s+)?(?:product\s+)?$|\bbukan\s+(?:tak|tidak)\s+(?:mahu|nak|perlu)\s+(?:produk\s+)?$/iu.test(before);
    const declinedQueryPrefix=!denialOfRejection&&DECLINED_TARGET_QUERY_PREFIX.test(beforeClause);
    const followingTopic=matchingIntents(afterClause.split(/[,，]/u)[0]!).length>0;
    const denied:boolean=!denialOfRejection&&!(declinedQueryPrefix&&followingTopic)&&((previousDenied&&declinedJoin.test(before))||/(?:不是|不要|别(?:选|看)?|不(?:选|看|要)|\b(?:not|don't|do not|no need(?: for)?)\s+(?:choose\s+|show\s+|the\s+)?(?:product\s+|item\s+)?|\b(?:bukan|jangan|(?:tidak|tak)\s+(?:mahu|nak|perlu))\s+(?:produk\s+)?)\s*$/iu.test(before)
      || /^\s*(?:先|暂时|目前)?(?:不看|不选|不要|不需要)(?:了)?\s*(?=[，,;；。.!?？！]|$)/u.test(after)||tokens.length>1&&declinedQueryPrefix&&!followingTopic);
    previousDenied=denied;
    if(denied){result.delete(key);continue;}
    const localText=tokens.length===1?questionText:`${topicPrefix.test(beforeClause)||declinedQueryPrefix?beforeClause:""} ${afterClause}`;
    const localIntents=detectProductKnowledgeIntents(localText),mentioned=matchingIntents(localText);
    const intents=localIntents.length?localIntents:mentioned.length?[]:globalIntents.length===1||jointList?globalIntents:[];
    const previous=result.get(key);
    const retained=previous?.intents.filter(intent=>!mentioned.includes(intent)||localIntents.includes(intent))??[];
    const combined=[...new Set([...retained,...intents])];
    if(combined.length)result.set(key,{keyword:token.keyword,reference:token.reference,intents:combined});else result.delete(key);
  }
  return [...result.values()];
}

export function requestedProductOrdinalQuestions(message:string):{reference:number;intents:readonly KnowledgeIntent[]}[] {
  return scopeProductQuestions(message,ordinalQuestionTokens(message)).map(value=>({reference:value.reference!,intents:value.intents}));
}

// Recognize complete, separate questions. Broader or partially matched requests still use the classifier.
const sizedProduct = String.raw`([\p{Script=Latin}][\p{Script=Latin}\d \t\-+*/%.()'’]{0,280}?\d+(?:\.\d+)?[ \t]*(?:gm|ml|kg|g))`;
const standaloneProductQuestions = [
  { intent: "ingredients", pattern: new RegExp(`^(?:what are the (?:main )?ingredients (?:in|of)|(?:apa|apakah) (?:ramuan|bahan)(?: utama)? (?:dalam|bagi)) +${sizedProduct}$`, "iu") },
  { intent: "inventory", pattern: new RegExp(`^how many bottles of +${sizedProduct} +are (?:still )?in stock$`, "iu") },
  { intent: "inventory", pattern: new RegExp(`^stok +${sizedProduct} +ada berapa botol(?: lagi)?$`, "iu") },
] as const;

export function requestedQuotedProductQuestions(message:string,literalKeywords:readonly string[]=[]) {
  const names=[...message.matchAll(/["“]([^"”\r\n]{2,300})["”]/gu)]
    .map(match=>({keyword:match[1]!.trim(),reference:null,start:match.index,end:match.index+match[0].length}));
  if (!names.length && !literalKeywords.length && !/\p{Script=Han}/u.test(message)) {
    const clauses = message.trim().replace(/\?$/u, "").split(/\?[ \t\r\n]*/u);
    const questions = new Map<string, { keyword: string; reference: null; intents: KnowledgeIntent[] }>();
    for (const clause of clauses) {
      const question = standaloneProductQuestions.find(({pattern}) => pattern.test(clause));
      if (!question) break;
      const keyword = question.pattern.exec(clause)![1]!;
      const key = keyword.toLowerCase();
      const existing = questions.get(key);
      if (!existing) questions.set(key, {keyword, reference: null, intents: [question.intent]});
      else if (!existing.intents.includes(question.intent)) existing.intents.push(question.intent);
    }
    const intentCount = [...questions.values()].reduce((count, question) => count + question.intents.length, 0);
    if (clauses.length > 1 && intentCount === clauses.length) return [...questions.values()];
  }
  for(const keyword of [...new Set(literalKeywords)].sort((left,right)=>right.length-left.length)){
    const pattern=new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"giu");
    for(const match of message.matchAll(pattern)){
      if(!names.some(name=>match.index<name.end&&match.index+match[0].length>name.start))
        names.push({keyword:match[0],reference:null,start:match.index,end:match.index+match[0].length});
    }
  }
  // Chinese request text provides boundaries around unquoted Latin product names.
  // Keep the complete supplied name/specification; do not infer catalogue identities.
  if(/\p{Script=Han}/u.test(message)){
    const unquotedNames=[...message.matchAll(/[\p{Script=Latin}][\p{Script=Latin}\d \t\-+*/%.()'’]{0,280}?\d+(?:\.\d+)?[ \t]*(?:gm|ml|kg|g)\b/giu)]
      .filter(match=>!names.some(name=>match.index<name.end&&match.index+match[0].length>name.start));
    if(unquotedNames.length){
      const spans=[...names,...unquotedNames.map(match=>({start:match.index,end:match.index+match[0].length}))].sort((a,b)=>a.start-b.start);
      const remaining=spans.reverse().reduce((text,span)=>text.slice(0,span.start)+" "+text.slice(span.end),message);
      if(/\p{Script=Latin}/u.test(remaining)||/(?:不要|不用|不必|无需|不需要|(?<!分)别)\s*(?:查|查询|查看|介绍|了解|问)|(?:成分|库存|功效).{0,4}(?:先|暂时)?(?:不要|不用|不必)\s*(?:查|查询|介绍|了解|问)/u.test(message))return undefined;
    }
    if(unquotedNames.some(match=>/^(?:and|dan|please|the|ingredients?|stock|bahan|stok|apakah|what|is|are)\b/iu.test(match[0])))return undefined;
    names.push(...unquotedNames.map(match=>({keyword:match[0].trim(),reference:null,start:match.index,end:match.index+match[0].length})));
  }
  const unquoted=message.replace(/["“][^"”\r\n]*["”]/gu,"");
  if(/(?:第\s*|\b(?:product|item|option|number|no\.?|produk)\s*)(?:[-+]\d|\d+\.\d)/iu.test(unquoted))return null;
  for(const match of unquoted.matchAll(/第\s*[零〇一二两三四五六七八九十百千万亿\d]+|\b(?:product|item|option|number|no\.?|produk)\s*\d+/giu)){
    const reference=detectProductContextReference(match[0]);
    if(reference?.kind!=="ordinal"||reference.index>=999)return null;
  }
  const ordinals=ordinalQuestionTokens(message).filter(token=>!names.some(name=>token.start>=name.start&&token.end<=name.end));
  return scopeProductQuestions(message,[...names,...ordinals].sort((left,right)=>left.start-right.start));
}

export function hasInventoryIntent(message: string): boolean {
  return INVENTORY_INTENT.test(activeRequestText(message));
}

export function requestsProductNameCandidates(message: string): boolean {
  const currentRequest = activeRequestText(message)
    .replace(/(?:我)?再?选(?:好|定|择)?(?:第?[一二三四五六七八九十\d]+款)?后?再?(?:了解|询问|问)(?:主要)?(?:成分|功效|作用|用法|库存|注意事项)/gu, "")
    .replace(/\b(?:I|we)(?:'ll| will)\s+(?:ask(?: about)?|learn about)\s+(?:the )?(?:ingredients?|benefits?|usage|precautions?|stock)\s+after\s+(?:choosing|selecting)\b/giu, "")
    .replace(/\b(?:I|we)(?:'ll| will)\s+(?:choose|select)\s+(?:one|a product)\s+to\s+(?:ask(?: about)?|learn about)\s+(?:ingredients?|benefits?|usage|precautions?|stock)\b/giu, "")
    .replace(/\b(?:saya akan )?(?:tanya|bertanya)(?: tentang)?\s+(?:bahan|ramuan|faedah|kegunaan|stok)\s+selepas memilih\b/giu, "");
  const activeRequest = currentRequest.replace(/\bsaya akan (?:pilih|memilih) satu untuk (?:tanya|bertanya)(?: tentang)?\s+(?:bahan|ramuan|faedah|kegunaan|stok)\b/giu, "");
  if ([INGREDIENT_INTENT,BENEFIT_INTENT,USAGE_INTENT,PRECAUTION_INTENT,INVENTORY_INTENT].some(pattern => pattern.test(activeRequest))) return false;
  return /(?:列出|提供).{0,12}(?:(?:产品|成品)名称|(?:名称)?候选)|\b(?:list|show)\b.{0,40}\b(?:product names?|name options?)\b|\bsenaraikan\b.{0,40}\b(?:nama|pilihan) produk\b/iu.test(message);
}

const NAME_CANDIDATE_NEEDS = [
  {need: "moisturizing", words: /保湿|moistur|pelembap/iu},
  {need: "acne", words: /痘|acne|jerawat/iu},
  {need: "brightening", words: /提亮|bright|pencerahan/iu},
] as const;

export function applyProductKnowledgeRoutingPolicy(
  route: Exclude<CustomerInventoryRoute, { action: "product_consultation" }>,
  message: string,
  consultationEnabled?: false,
): Exclude<CustomerInventoryRoute, { action: "product_consultation" }>;
export function applyProductKnowledgeRoutingPolicy(
  route: CustomerInventoryRoute,
  message: string,
  consultationEnabled?: boolean,
): CustomerInventoryRoute;
export function applyProductKnowledgeRoutingPolicy(
  route: CustomerInventoryRoute,
  message: string,
  consultationEnabled = false,
): CustomerInventoryRoute {
  const activeIntents = detectProductKnowledgeIntents(message);
  const excluded = new Set(matchingIntents(message).filter(intent => !activeIntents.includes(intent)));
  if (excluded.size > 0 && route.action === "product_consultation") {
    const products = route.products.map(product => ({...product,
      intents: product.intents.filter(intent => !excluded.has(intent)),
    })).filter(product => product.intents.length > 0);
    const needs = excluded.has("recommendation") ? [] : route.needs;
    if (products.length === 0 && needs.length === 0) return {action: "unsupported", replyLanguage: route.replyLanguage};
    route = {...route, products, needs};
  }
  if (route.action === "inventory_search" && excluded.has("inventory") &&
      detectProductKnowledgeIntent(message) === undefined) return {action: "unsupported", replyLanguage: route.replyLanguage};
  if (route.action === "product_consultation") {
    if (consultationEnabled && requestsProductNameCandidates(message) &&
        (route.products.length === 0 || (route.products.length === 1 &&
          route.products[0]!.keyword === null && route.products[0]!.reference === "current"))) {
      const customerNeeds = NAME_CANDIDATE_NEEDS.filter(item => item.words.test(message));
      if (customerNeeds.length > 1) return {action: "unsupported", replyLanguage: route.replyLanguage};
      if (route.needs.length === 1 && customerNeeds.length === 1 && customerNeeds[0]!.words.test(route.needs[0]!)) {
        return {...route, products: [], needs: [customerNeeds[0]!.need]};
      }
    }
    if (consultationEnabled && route.needs.length > 0 && route.products.length === 1 &&
        route.products[0]!.keyword === null && route.products[0]!.reference === "current" &&
        requestsProductNameCandidates(message)) return {...route, products: []};
    return route;
  }
  if (detectProductKnowledgeIntent(message) === undefined) return route;
  if (consultationEnabled && route.action === "inventory_search") {
    return { action: "product_consultation", products: route.products.map((product) => ({
      keyword: product.keyword, reference: null, intents: detectProductKnowledgeIntents(message),
    })), needs: [], replyLanguage: route.replyLanguage };
  }
  return Object.freeze({
    action: "unsupported" as const,
    replyLanguage: route.replyLanguage,
  });
}
