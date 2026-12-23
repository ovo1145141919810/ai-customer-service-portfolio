import {businessHumanQuestionSchema} from './business-answer-parts.js';
import type {BusinessRequestFrame,RequestQuestion} from './business-request-frame.js';
import type {BusinessDialoguePlan} from '../../auto-reply/src/business-dialogue.js';
import type {CompanyReplyTopic} from '../../auto-reply/src/company-business-facts.js';
import {catalogueDocumentSchema,catalogueDocumentHash,type CatalogueDocument,type CatalogueIntent} from '../../product-knowledge/src/workbook-catalogue-contracts.js';
import {compareCatalogueProductType} from '../../product-knowledge/src/catalogue-product-type.js';
import {normalizePublicProductName} from '../../product-knowledge/src/product-profile-resolver.js';
import type {ConsultationRoute,KnowledgeIntent} from '../../product-knowledge/src/contracts.js';
import type {BusinessPartQuery} from './business-answer-part-results.js';

// These identities come from the application resolver, never from the model's request frame.
export type ResolvedBusinessProduct={readonly questionId:string}&(
 {readonly kind:'catalogue';readonly document:CatalogueDocument;readonly recommendationFields?:readonly (keyof CatalogueDocument['facts'])[]}|
 {readonly kind:'controlled';readonly keyword:string}|
 {readonly kind:'clarify'}|{readonly kind:'recommendation_gap'}|{readonly kind:'unavailable'});
type HumanCategory=ReturnType<typeof businessHumanQuestionSchema.parse>;
type BasePart={id:string;question:string;kind:RequestQuestion['kind']};
export type BusinessSourcePart=BasePart&(
 {source:'conversation';clarification?:'product_identity'|'customer_need'|'project_identity'}|
 {source:'company';topic:CompanyReplyTopic}|
 {source:'staff';category:HumanCategory}|
 {source:'workbook';document:CatalogueDocument;documentHash:string;intent:CatalogueIntent;
  field:keyof CatalogueDocument['facts'];availability:'field_available'|'field_missing'|'detail_unconfirmed';ingredientsScope?:RequestQuestion['ingredientsScope']}|
 {source:'AutoCount'|'SOURCESET';productName:string;lookupProductIndex:number;lookupIntent:KnowledgeIntent;ingredientsScope?:RequestQuestion['ingredientsScope']}|
 {source:'unavailable';reason:'product_lookup_unavailable'});
export interface BusinessSourcePlan {
 readonly parts:BusinessSourcePart[];
 readonly catalogueSelections:{row:number;requested:CatalogueIntent[]}[];
 readonly pendingCategories:HumanCategory[];
 readonly lookupRoute?:ConsultationRoute;
}
// A coarse successful lookup does not establish each specifically requested detail.
export function controlledBusinessDetailSlots(plan:BusinessSourcePlan,queries:readonly BusinessPartQuery[]){
 return plan.parts.flatMap(part=>{
  if(part.source!=='SOURCESET'||part.kind!=='application_amount'&&part.kind!=='application_frequency'&&
   !(part.kind==='ingredients'&&part.ingredientsScope&&part.ingredientsScope!=='public_info'))return [];
  const query=queries.find(query=>query.productIndex===part.lookupProductIndex&&query.intent===part.lookupIntent);
  const evidence=query&&'evidence' in query?query.evidence:undefined;
  const knowledge=evidence?.schemaVersion===2?evidence:evidence?.schemaVersion===8?evidence.knowledge:undefined;
  const product=knowledge?.products.length===1?knowledge.products[0]:undefined;
  if(!product||evidence!.missing.length)return [];
  const fieldText=product?.facts.filter(fact=>fact.kind===part.lookupIntent).map(fact=>fact.text).join('\n');
  return [{id:part.id,question:part.question,field:part.kind,fieldText,fullInci:part.ingredientsScope==='full_inci'}];
 });
}
const companyTopics={company_overview:'company:overview',company_services:'company:services',
 company_process:'company:process',company_values:'company:values',company_product_scale:'company:product-scale',oem_enquiry:'company:services'} as const;
const workbookIntents={recommendation:'recommendation',benefits:'benefits',ingredients:'ingredients',usage:'usage',
 application_amount:'usage',application_frequency:'usage',suitability:'suitability'} as const;
const questionLabels={
 zh:{recommendation:'产品推荐',benefits:'功效',ingredients:'成分',usage:'用法',application_amount:'每次用量',application_frequency:'使用频率',suitability:'适用情况',precautions:'注意事项',inventory:'库存'},
 en:{recommendation:'Recommendation',benefits:'Benefits',ingredients:'Ingredients',usage:'Directions',application_amount:'Application amount',application_frequency:'Application frequency',suitability:'Suitability',precautions:'Precautions',inventory:'Stock'},
 ms:{recommendation:'Cadangan produk',benefits:'Manfaat',ingredients:'Ramuan',usage:'Cara penggunaan',application_amount:'Sukatan setiap penggunaan',application_frequency:'Kekerapan penggunaan',suitability:'Kesesuaian',precautions:'Langkah berjaga-jaga',inventory:'Stok'},
};

export function renderCommercialPendingReply(plan:BusinessSourcePlan,locale:'zh'|'en'|'ms',project?:BusinessDialoguePlan['project']){
 const labels={zh:{quotation:'报价',moq:'起订量',lead_time:'交期'},
  en:{quotation:'the price quotation',moq:'the minimum order quantity',lead_time:'the delivery schedule'},
  ms:{quotation:'harga',moq:'kuantiti pesanan minimum',lead_time:'jadual penghantaran'}};
 type Category=keyof typeof labels.en;
 const categories=[...new Set(plan.parts.flatMap(part=>part.source==='staff'&&['quotation','moq','lead_time'].includes(part.category)?[part.category as Category]:[]))];
 if(!categories.length)return undefined;
 const list=new Intl.ListFormat(locale,{style:'long',type:'conjunction'}).format(categories.map(category=>labels[locale][category]));
 let text={zh:`${list}目前还不能确认。我会请同事核实后跟进。`,
  en:`I can't confirm ${list} yet. I'll ask our colleague to check and follow up with you.`,
  ms:`${list.charAt(0).toLocaleUpperCase('ms')+list.slice(1)} belum dapat disahkan. Saya akan minta rakan sekerja menyemak dan membuat susulan.`}[locale];
 if(project){
  const subject=project.productType;
  text={zh:`${subject?`关于你提到的「${subject}」项目，`:''}${list}目前还不能确定。我会请同事按产品规格和包装核实后回复你。`,
   en:`${subject?`For your “${subject}” project, I`:'I'} can’t confirm ${list} yet. I’ll ask our team to check the product specifications and packaging and get back to you.`,
   ms:`${subject?`Bagi projek yang anda maksudkan (“${subject}”), `:''}${subject?list:list.charAt(0).toUpperCase()+list.slice(1)} belum dapat disahkan. Saya akan minta pasukan kami menyemak spesifikasi produk dan pembungkusannya dahulu.`}[locale];
  const next=!project.capacity?{zh:'你希望每件产品做多大规格？',en:'What pack size do you have in mind?',ms:'Apakah saiz pek yang anda inginkan?'}:
   !project.packaging?{zh:'你想用什么样的包装？',en:'What type of packaging would you like?',ms:'Apakah jenis pembungkusan yang anda inginkan?'}:undefined;
  if(next)text+=' '+next[locale];
 }
 return {categories,text,policy:{individualTermsConfirmed:false,staffVerificationRequired:true,confirmedOrderEstablished:false,
  explanation:'Individual commercial terms require staff verification against the actual project details. Relevant specifications and quantity may be clarified without assuming an existing order, agreed specifications or confirmed price/delivery commitments.'}};
}

export function renderWorkbookPendingReply(plan:BusinessSourcePlan,answerParts:NonNullable<BusinessDialoguePlan['answerParts']>,locale:'zh'|'en'|'ms'){
 const missing=new Set(answerParts.filter(part=>(part.source==='workbook'||part.source==='SOURCESET')&&part.status==='needs_human').map(part=>part.id));
 const labels={
  zh:{application_amount:'每次用量',application_frequency:'使用频率',full_inci:'完整 INCI 成分表',named_ingredient:'你问的成分信息',concentration:'你问的成分含量',ranking:'你问的成分排序'},
  en:{application_amount:'how much to use each time',application_frequency:'how often to use it',full_inci:'the full INCI list',named_ingredient:'the ingredient information you asked about',concentration:'the ingredient concentrations you asked about',ranking:'the ingredient order you asked about'},
  ms:{application_amount:'sukatan setiap penggunaan',application_frequency:'kekerapan penggunaan',full_inci:'senarai INCI lengkap',named_ingredient:'maklumat ramuan yang anda tanyakan',concentration:'kepekatan ramuan yang anda tanyakan',ranking:'susunan ramuan yang anda tanyakan'},
 };
 const groups=new Map<string,{name:string;labels:string[]}>(),partIds:string[]=[];
 for(const part of plan.parts){
  if(part.source!=='workbook'&&part.source!=='SOURCESET'||!missing.has(part.id))continue;
  const key=part.kind==='ingredients'&&part.ingredientsScope&&part.ingredientsScope!=='public_info'?part.ingredientsScope:part.kind;
  const label=labels[locale][key as keyof typeof labels.en]??questionLabels[locale][part.kind as keyof typeof questionLabels.en]?.toLocaleLowerCase(locale);
  if(!label)throw Error('workbook_followup_kind_invalid');
  const identity=part.source==='workbook'?`${part.document.row}:${part.documentHash}`:`controlled:${normalizePublicProductName(part.productName)}`;
  let group=groups.get(identity);if(!group){group={name:part.source==='workbook'?part.document.publicName:part.productName,labels:[]};groups.set(identity,group);}
  if(!group.labels.includes(label))group.labels.push(label);partIds.push(part.id);
 }
 if(!partIds.length)return undefined;
 const text=[...groups.values()].map(group=>{
  const list=new Intl.ListFormat(locale,{style:'long',type:'conjunction'}).format(group.labels);
  return {zh:`${group.name} 的${list}还需要核实，我会请同事确认后跟进。`,
   en:`For ${group.name}, I'll ask our colleague to confirm ${list}.`,
   ms:`Untuk ${group.name}, saya akan minta rakan sekerja menyemak ${list} dan membuat susulan.`}[locale];
 }).join('\n\n');
 return {partIds,text,policy:{staffVerificationRequired:true,applicationAddsNotice:true,unrequestedFollowupsAllowed:false}};
}

export function buildBusinessSourcePlan(frame:BusinessRequestFrame,resolvedProducts:readonly ResolvedBusinessProduct[]):BusinessSourcePlan{
 const products=new Map<string,ResolvedBusinessProduct>(),rowHashes=new Map<number,string>();
 for(const resolution of resolvedProducts){
  const question=frame.questions.find(part=>part.id===resolution.questionId);
  if(!question||!question.product&&question.kind!=='recommendation'||products.has(resolution.questionId))throw Error('product_resolution_invalid');
  if(resolution.kind==='catalogue'){
   const document=catalogueDocumentSchema.parse(resolution.document),hash=catalogueDocumentHash(document);
   if(rowHashes.has(document.row)&&rowHashes.get(document.row)!==hash)throw Error('catalogue_row_conflict');
   rowHashes.set(document.row,hash);
   if(question.product?.kind==='named'&&!normalizePublicProductName(document.publicName).includes(normalizePublicProductName(question.product.quote.text)))
    throw Error('product_reference_changed');
   products.set(resolution.questionId,{...resolution,document});
  }else{
   if(resolution.kind==='controlled'&&(!resolution.keyword.trim()||resolution.keyword.length>300||
    question.product?.kind==='named'&&normalizePublicProductName(question.product.quote.text)!==normalizePublicProductName(resolution.keyword)))
    throw Error('product_reference_changed');
   products.set(resolution.questionId,resolution);
  }
 }
 const pendingCategories:HumanCategory[]=[],catalogueSelections:BusinessSourcePlan['catalogueSelections']=[];
 const queries:{keyword:string;reference:null;intents:KnowledgeIntent[]}[]=[];
 const parts:BusinessSourcePart[]=[];
 const pending=(category:HumanCategory)=>{if(!pendingCategories.includes(category))pendingCategories.push(category);};
 for(const question of frame.questions){
  const label=questionLabels[frame.locale][question.kind as keyof typeof questionLabels.en];
  const sharedQuote=frame.questions.some(other=>other.id!==question.id&&other.request.utteranceId===question.request.utteranceId&&other.request.text===question.request.text);
  const text=sharedQuote&&label?`${label}: ${question.request.text.slice(0,348-label.length)}`:question.request.text;
  const base:BasePart={id:question.id,question:text,kind:question.kind};
  const staff=businessHumanQuestionSchema.safeParse(question.kind);
  if(staff.success){parts.push({...base,source:'staff',category:staff.data});pending(staff.data);continue;}
  if(question.kind==='conversation'){parts.push({...base,source:'conversation'});continue;}
  if(question.kind in companyTopics){parts.push({...base,source:'company',topic:companyTopics[question.kind as keyof typeof companyTopics]});continue;}
  const resolution=products.get(question.id);
  if(!resolution)throw Error('product_resolution_missing');
  if(resolution.kind==='recommendation_gap'){
   if(question.kind!=='recommendation')throw Error('recommendation_gap_scope_invalid');
   parts.push({...base,source:'staff',category:'product_information'});pending('product_information');continue;
  }
  if(resolution.kind==='unavailable'){parts.push({...base,source:'unavailable',reason:'product_lookup_unavailable'});continue;}
  if(resolution.kind==='clarify'){
   parts.push({...base,source:'conversation',clarification:question.kind==='recommendation'?'customer_need':'product_identity'});continue;
  }
  if(question.kind==='recommendation'&&resolution.kind!=='catalogue')throw Error('recommendation_requires_catalogue');
  if(resolution.kind==='catalogue'&&question.kind in workbookIntents){
   const document=resolution.document,intent=workbookIntents[question.kind as keyof typeof workbookIntents];
   if(question.kind==='recommendation'&&question.search?.productType!=='unspecified'&&
    (!question.search||compareCatalogueProductType(document,question.search.productType).status!=='match'))throw Error('recommendation_product_type_unconfirmed');
   const cited=intent==='recommendation'?resolution.recommendationFields:undefined;
   const field=intent==='recommendation'?cited?.[0]??'benefits':intent;
   const requested:CatalogueIntent[]=cited?.length?cited.map(f=>f==='benefits'?'recommendation':f):[intent];
   const detail=question.kind==='application_amount'||question.kind==='application_frequency'||
    question.kind==='ingredients'&&question.ingredientsScope!==undefined&&question.ingredientsScope!=='public_info';
   const availability=!document.facts[field]?'field_missing':detail?'detail_unconfirmed':'field_available';
   parts.push({...base,source:'workbook',document,documentHash:catalogueDocumentHash(document),intent:requested[0]!,field,availability,
    ...(question.ingredientsScope?{ingredientsScope:question.ingredientsScope}:{})});
   if(availability==='field_missing')pending('product_information');
   let selection=catalogueSelections.find(value=>value.row===document.row);
   if(!selection){selection={row:document.row,requested:[]};catalogueSelections.push(selection);}
   for(const bound of requested)if(!selection.requested.includes(bound))selection.requested.push(bound);
   continue;
  }
  const intent=question.kind==='inventory'?'inventory':question.kind==='application_amount'||question.kind==='application_frequency'?'usage':
   question.kind==='suitability'?'needs':question.kind as KnowledgeIntent;
  const keyword=resolution.kind==='catalogue'?resolution.document.publicName:resolution.keyword;
  let index=queries.findIndex(product=>normalizePublicProductName(product.keyword)===normalizePublicProductName(keyword));
  if(index<0){if(queries.length===3)throw Error('too_many_lookup_products');index=queries.length;queries.push({keyword,reference:null,intents:[]});}
  if(!queries[index]!.intents.includes(intent))queries[index]!.intents.push(intent);
  parts.push({...base,source:intent==='inventory'?'AutoCount':'SOURCESET',productName:keyword,lookupProductIndex:index,lookupIntent:intent,
   ...(question.ingredientsScope?{ingredientsScope:question.ingredientsScope}:{})});
 }
 return {parts,catalogueSelections,pendingCategories,...(queries.length?{lookupRoute:{action:'product_consultation' as const,
  products:queries,needs:[],replyLanguage:frame.locale}}:{})};
}
