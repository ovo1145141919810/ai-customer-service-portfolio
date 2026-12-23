import {createHash} from "node:crypto";
import {z} from "zod";
import type {EvidenceValidation,ReplyLanguage} from "../../product-knowledge/src/contracts.js";
import {
  companyBusinessFacts, companyBusinessSourceStamp, companyProjectChecks, companyProjectPatterns,
  companyProjectTopics, companySupplementalFacts, companySupplementalSourceStamp, matchPublicBusinessQuestion, projectClauseSeparator,
  projectSpecificationPatterns,projectSpecificationSourceStamp,projectSpecificationTopicDetails,
  projectVerificationQuestions,projectVerificationSourceStamp,projectVerificationTopics,
  renderCompanyProjectReply,renderProjectSpecification,renderProjectVerification,
} from "./company-business-facts.js";
import {companyCategoryData as data} from "./company-category-data.js";

const sha=(value:string)=>createHash("sha256").update(value).digest("hex");
const families={skincare:{zh:"护肤",en:"skin care",ms:"penjagaan kulit"},makeup:{zh:"彩妆",en:"make-up",ms:"solekan"},
  personal:{zh:"个人护理",en:"personal care",ms:"penjagaan diri"},fragrance:{zh:"香氛",en:"fragrance",ms:"wangian"},
  spa:{zh:"水疗",en:"spa",ms:"spa"},hair:{zh:"头发护理",en:"hair care",ms:"penjagaan rambut"}} as const;
const locales=["zh","en","ms"] as const;
export const normalizeCompanyCategoryQuestion=(value:string)=>value.normalize("NFKC").toLowerCase().replace(/[?!.,，。！？:：;；\t\n\r\f\v]/gu," ").replace(/ +/gu," ").replace(/^ +| +$/gu,"");
const phrases:{body:string;locale:ReplyLanguage;topic:string}[]=[];
for(const locale of locales){
  const general={zh:["你们有哪些产品类别","你们有哪些产品类型","公司有哪些产品类别"],
    en:["what product categories do you offer","what types of products do you offer"],ms:["apakah kategori produk anda","apa kategori produk anda"]}[locale];
  for(const body of general)phrases.push({body,locale,topic:"all"});
  for(const [family,names] of Object.entries(families)){
    const name=names[locale],body={zh:`你们有哪些${name}类产品`,en:`what ${name} categories do you offer`,ms:`apakah kategori ${name} anda`}[locale];
    phrases.push({body,locale,topic:`family:${family}`});
  }
  for(const entry of data.entries){
    const name=entry.name[locale];
    for(const body of ({zh:[`什么是${name}`,`请介绍${name}这类产品`],en:[`what is ${name}`,`tell me about the ${name} category`],ms:[`apa itu ${name}`,`terangkan kategori ${name}`]}[locale]))
      phrases.push({body,locale,topic:entry.id});
  }
}
const groups=new Map<string,typeof phrases>();
for(const phrase of phrases){const key=normalizeCompanyCategoryQuestion(phrase.body);groups.set(key,[...(groups.get(key)??[]),phrase]);}
const allowedPhrases=[...groups].filter(([,items])=>new Set(items.map(item=>`${item.locale}:${item.topic}`)).size===1)
  .map(([body,items])=>({body,locale:items[0]!.locale,topic:items[0]!.topic}));
const matches=new Map(allowedPhrases.map(({body,locale,topic})=>[body,{locale,topic}]));
const businessPhrases=companyBusinessFacts.flatMap(({questions,topic})=>locales.flatMap(locale=>
  questions[locale].map(body=>({body:normalizeCompanyCategoryQuestion(body),locale,topic}))));
const businessMatches=new Map(businessPhrases.map(({body,locale,topic})=>[body,{locale,topic}]));
const supplementalMatches=new Map(companySupplementalFacts.flatMap(({questions,topic})=>locales.flatMap(locale=>
  questions[locale].map(body=>[normalizeCompanyCategoryQuestion(body),{locale,topic}] as const))));
const projectSplit=new RegExp(projectClauseSeparator,"u");
const projectPatterns=locales.map(locale=>({
  locale,
  cleanser:new RegExp(companyProjectPatterns[locale].cleanser,"u"),
  service:new RegExp(companyProjectPatterns[locale].service,"u"),
  checks:companyProjectChecks.map(check=>[check,new RegExp(companyProjectPatterns[locale][check],"u")] as const),
  verification:new RegExp(projectVerificationQuestions[locale],"u"),
  specification:new RegExp(projectSpecificationPatterns[locale],"u"),
}));

export function companyContextQuestionMatches(message:string,topic?:string,locale?:ReplyLanguage):boolean{
  if([...message].length>300)return false;
  const key=normalizeCompanyCategoryQuestion(message);
  const spec=topic===undefined?null:projectSpecificationTopicDetails(topic);
  const verification=topic===undefined||projectVerificationTopics.includes(topic);
  const project=topic===undefined||companyProjectTopics.includes(topic);
  return projectPatterns.some(p=>{
    if(locale!==undefined&&p.locale!==locale)return false;
    if(verification&&p.verification.test(key)||project&&p.checks.some(([,pattern])=>pattern.test(key)))return true;
    const capacity=p.specification.exec(key)?.[1];
    return capacity!==undefined&&(topic===undefined||spec?.capacity===capacity);
  });
}

function matchCompanyProjectQuestion(message:string) {
  const clauses=message.normalize("NFKC").toLowerCase().split(projectSplit).map(normalizeCompanyCategoryQuestion).filter(Boolean);
  if(clauses.length<2)return null;
  for(const {locale,cleanser,service,checks} of projectPatterns){
    let subject:"cleanser"|"project"|undefined;
    const needed=new Set<string>();
    let recognized=0;
    for(const clause of clauses){
      const match=businessMatches.get(clause);
      if(cleanser.test(clause))subject="cleanser";
      else if(service.test(clause)||(match?.topic==="company:services"&&match.locale===locale))subject??="project";
      else {
        const check=checks.find(([,pattern])=>pattern.test(clause))?.[0];
        if(!check)break;
        if(check!=="lead")needed.add("moq");
        if(check!=="moq")needed.add("lead");
      }
      recognized++;
    }
    if(subject&&needed.size&&recognized===clauses.length)
      return {locale,topic:`company:${subject}-${["moq","lead"].filter(check=>needed.has(check)).join("-")}`};
  }
  return null;
}
const drySkinQuestions = {
  zh: /^(?:我)?(?:最近)?(?:脸(?:部|上)?|皮肤|肌肤)(?:有点|比较|很|特别|太)?干(?:燥)? *(?:请问 *)?(?:你们)?(?:有什么推荐(?:的)?|(?:能|可以)?推荐(?:什么|一下)?(?:保湿)?产品|推荐什么|有什么保湿产品)(?:嘛|吗|呢|吧)?$/u,
  en: /^(?:(?:my face|my skin) is (?:very |really |quite )?dry (?:what do you recommend|can you recommend (?:a moisturizer|something))|what (?:do you|would you) recommend for dry (?:skin|facial skin))$/u,
  ms: /^(?:(?:muka|kulit) saya (?:sangat |agak )?kering (?:ada cadangan|boleh cadangkan pelembap)|apa(?:kah)? cadangan (?:anda )?untuk kulit kering)$/u,
};
export function companyCategoryQuestionPhrases(){return allowedPhrases.map(item=>({...item}));}
export function companyBusinessQuestionPhrases(){return businessPhrases.map(item=>({...item}));}
export function matchCompanyCategoryQuestion(message:string):{locale:ReplyLanguage;topic:string}|null{
  if(typeof message!=="string"||[...message].length>300)return null;
  const question=normalizeCompanyCategoryQuestion(message),match=matches.get(question)??businessMatches.get(question)??supplementalMatches.get(question);
  if(match)return {...match};
  const serviceLocale=matchPublicBusinessQuestion(question,"company_services");
  if(serviceLocale)return {locale:serviceLocale,topic:"company:services"};
  const locale=locales.find(candidate=>drySkinQuestions[candidate].test(question));
  return locale?{locale,topic:"skincare-moisturizer"}:matchCompanyProjectQuestion(message);
}
const scope={zh:"这些是官网目录中的产品类别；具体产品的配方、适用情况和供货需另行核对。",en:"These are categories listed in our website catalogue. Formulation, suitability and availability must be checked for the selected product.",
  ms:"Ini ialah kategori dalam katalog laman web kami. Formulasi, kesesuaian dan ketersediaan perlu disemak bagi produk yang dipilih."};
const serviceSourceFooter="\n\nhttps://example.org/services";
const isServiceReply=(topic:string)=>topic==="company:services"||companyProjectTopics.includes(topic)||projectVerificationTopics.includes(topic);
export function renderCompanyCategoryReply(topic:string,locale:ReplyLanguage):string{
  const company=[...companyBusinessFacts,...companySupplementalFacts].find(item=>item.topic===topic);
  if(company)return isServiceReply(topic)?company.reply[locale]:`${company.reply[locale]}\n\n${company.url}`;
  const project=renderCompanyProjectReply(topic,locale)??renderProjectVerification(topic,locale);
  if(project)return project.slice(0,-serviceSourceFooter.length);
  const specification=renderProjectSpecification(topic,locale);
  if(specification)return specification;
  const selected=data.entries.find(entry=>entry.id===topic);
  if(selected)return `${selected.name[locale]}\n${selected.description[locale]}\n\n${scope[locale]}\n${selected.sourceUrl}`;
  if(topic==="all"){
    const names=Object.values(families).map(item=>item[locale]);
    return ({zh:`官网目录目前列有：${names.join("、")}。\n您想先了解哪一类？`,en:`Our website catalogue lists ${names.join(", ")}.\nWhich category would you like to explore?`,
      ms:`Katalog laman web kami menyenaraikan ${names.join(", ")}.\nKategori manakah yang ingin anda ketahui?`}[locale])+`\n\n${scope[locale]}\nhttps://example.org/services`;
  }
  const family=topic.startsWith("family:")?topic.slice(7):"";
  const entries=data.entries.filter(entry=>entry.category===family);
  if(!entries.length)throw Error("unknown_company_category");
  const names=families[family as keyof typeof families],remaining=entries.length-8;
  const title={zh:`官网目录中的${names.zh}类别包括：`,en:`The ${names.en} categories in our website catalogue include:`,ms:`Kategori ${names.ms} dalam katalog laman web kami termasuk:`}[locale];
  const more=remaining>0?({zh:`\n另有${remaining}类。您可以告诉我想了解的类别名称。`,en:`\nThere are ${remaining} more categories. Tell me the category name you would like to explore.`,ms:`\nTerdapat ${remaining} kategori lagi. Beritahu nama kategori yang ingin anda ketahui.`}[locale]):"";
  return `${title}\n${entries.slice(0,8).map(entry=>`- ${entry.name[locale]}`).join("\n")}${more}\n\n${scope[locale]}\n${entries[0]!.sourceUrl}`;
}
export function companyCategoryReplyVariants(){return ["all",...Object.keys(families).map(id=>`family:${id}`),...data.entries.map(entry=>entry.id)]
  .flatMap(topic=>locales.map(locale=>({topic,locale,text:renderCompanyCategoryReply(topic,locale)})));}
const schema=z.object({schemaVersion:z.literal(7),replyKind:z.literal("clarification"),locale:z.enum(locales),conversationVersion:z.number().int().positive(),
  requestId:z.uuid(),intent:z.literal("category_overview"),topic:z.string().min(1).max(120),sourceVersion:z.string().max(100),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt:z.iso.datetime(),textHash:z.string().regex(/^[a-f0-9]{64}$/),queriedAt:z.null()}).strict();
export type CompanyCategoryEvidence=z.infer<typeof schema>;
export function makeCompanyCategoryEvidence(input:Pick<CompanyCategoryEvidence,"locale"|"topic"|"conversationVersion"|"requestId">):CompanyCategoryEvidence{
  const {sourceVersion,sourceHash,expiresAt}=companyCategorySourceForTopic(input.topic);
  return parseCompanyCategoryEvidence({...input,schemaVersion:7,replyKind:"clarification",intent:"category_overview",sourceVersion,
    sourceHash,expiresAt,textHash:sha(renderCompanyCategoryReply(input.topic,input.locale)),queriedAt:null});
}
export function parseCompanyCategoryEvidence(value:unknown):CompanyCategoryEvidence{
  const parsed=schema.parse(value);
  const source=companyCategorySourceForTopic(parsed.topic);
  if(parsed.sourceVersion!==source.sourceVersion||parsed.sourceHash!==source.sourceHash||parsed.expiresAt!==source.expiresAt)
    throw Error("invalid_category_source");
  const text=renderCompanyCategoryReply(parsed.topic,parsed.locale);
  if(parsed.textHash!==sha(text)&&(!isServiceReply(parsed.topic)||parsed.textHash!==sha(text+serviceSourceFooter)))
    throw Error("invalid_category_text_hash");
  return parsed;
}
export function validateCompanyCategoryEvidence(value:unknown,now=new Date()):EvidenceValidation{
  try{
    const parsed=parseCompanyCategoryEvidence(value);
    if(!isCompanyCategorySourceCurrent(parsed.topic,now.getTime()))
      return {status:"unavailable",validatedAt:now.toISOString(),reason:"source_unavailable"};
    return {status:"valid",validatedAt:now.toISOString(),factFingerprint:parsed.textHash};
  }catch{return {status:"stale",validatedAt:new Date().toISOString(),reason:"facts_changed"};}
}
export const companyCategorySourceStamp=Object.freeze({sourceVersion:data.sourceVersion,sourceHash:data.sourceHash,verifiedAt:data.verifiedAt,expiresAt:data.expiresAt});

function companyCategorySourceForTopic(topic:string){
  if(projectSpecificationTopicDetails(topic))return projectSpecificationSourceStamp;
  if(projectVerificationTopics.includes(topic))return projectVerificationSourceStamp;
  if(companySupplementalFacts.some(item=>item.topic===topic)||companyProjectTopics.includes(topic))return companySupplementalSourceStamp;
  return companyBusinessFacts.some(item=>item.topic===topic)?companyBusinessSourceStamp:companyCategorySourceStamp;
}

export function isCompanyCategorySourceCurrent(topic:string,at:number):boolean{
  const stamp=companyCategorySourceForTopic(topic);
  return at>=Date.parse(stamp.verifiedAt)&&at<Date.parse(stamp.expiresAt);
}
