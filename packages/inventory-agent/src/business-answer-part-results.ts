import {businessDialoguePlanSchema,parseBusinessDialogueEvidence,type BusinessDialoguePlan} from '../../auto-reply/src/business-dialogue.js';
import {createHash} from 'node:crypto';
import {selectCompanyDialogueSource} from '../../auto-reply/src/company-business-facts.js';
import type {CatalogueEvidence} from '../../product-knowledge/src/workbook-catalogue-contracts.js';
import type {ConsultationEvidence} from '../../product-knowledge/src/mixed-source-contracts.js';
import {businessAnswerPartsEvidenceSchema,validateBusinessAnswerPartBindings,type BusinessAnswerPartsEvidence} from './business-answer-parts.js';
import {validateReplyReview,type ReplyReview} from './business-reply-review.js';
import type {CustomerUtterance} from './business-request-frame.js';
import {normalizePublicProductName} from '../../product-knowledge/src/product-profile-resolver.js';

export type BusinessPartQuery={id:string;productIndex:number;intent:string;text:string;evidence:ConsultationEvidence;
 publicProducts?:readonly {readonly productId:string;readonly publicName:string}[]}|{id:string;productIndex:number;intent:string;unavailable:true};
// Bind model decisions to the independently obtained records. The model never supplies a fingerprint or source ID.
export function bindBusinessAnswerParts(plan:BusinessDialoguePlan,catalogue:CatalogueEvidence|undefined,queries:readonly BusinessPartQuery[],additionalCatalogues:readonly CatalogueEvidence[]=[]){
 if(!plan.answerParts)throw Error('answer_parts_required');
 const companySource=selectCompanyDialogueSource(plan.sourceTopics);
 const failed=new Set<string>();
 const parts=plan.answerParts.map(part=>{
  if(part.source==='staff'||part.source==='SOURCESET'&&part.status==='needs_human'||(part.status==='needs_human'||part.status==='temporarily_unavailable')&&
    (part.source==='conversation'||part.source==='company'))return {...part,binding:{kind:'staff' as const,category:part.humanCategory!}};
  if(part.source==='conversation'||part.status==='clarify'&&part.source==='company')return {...part,binding:{kind:'conversation' as const}};
  if(part.source==='company')return {...part,binding:{kind:'company' as const,sourceHash:companySource.sourceHash}};
  if(part.source==='workbook'){
   const document=[...(catalogue?[catalogue]:[]),...additionalCatalogues].find(proof=>proof.document.row===part.catalogueRow);
   if(!document)throw Error('answer_part_catalogue_missing');
   return {...part,binding:{kind:'catalogue' as const,documentHash:document.documentHash}};
  }
  const query=queries.find(q=>q.productIndex===part.lookupProductIndex&&(part.lookupIntent?q.intent===part.lookupIntent:part.source==='AutoCount'?q.intent==='inventory':q.intent!=='inventory'));
  const evidence=query&&'evidence' in query?query.evidence:undefined;
  const inventory=evidence?.schemaVersion===3?evidence:evidence?.schemaVersion===8?evidence.inventory:undefined;
  const knowledge=evidence?.schemaVersion===2?evidence:evidence?.schemaVersion===8?evidence.knowledge:undefined;
  const stock=inventory?.results.length===1?inventory.results[0]:undefined;
  const product=knowledge?.products.length===1?knowledge.products[0]:undefined;
  const {humanCategory:_provisionalCategory,...answered}=part;
  if(query&&evidence&&evidence.missing.length===0&&part.source==='AutoCount'&&stock?.kind==='resolved'){
   const route=inventory!.request,requested=route.action==='product_consultation'&&route.products.length===1?route.products[0]!.keyword:undefined;
   if(requested===undefined||normalizePublicProductName(part.productName??'')!==normalizePublicProductName(requested??stock.product.productName))throw Error('answer_part_product_changed');
   return {...answered,productName:stock.product.productName,status:'answered' as const,
    binding:{kind:'inventory' as const,productCode:stock.product.productCode,stockFingerprint:stock.stockFingerprint,lookupId:query.id}};
  }
  if(query&&'evidence' in query&&evidence&&evidence.missing.length===0&&part.source==='SOURCESET'&&product){
   const names=evidence.schemaVersion===8?evidence.knowledgeNames:query.publicProducts;
   if(names&&(names.length!==1||names[0]?.productId!==product.productId))throw Error('answer_part_product_changed');
   return {...answered,...(names?{productName:names[0]!.publicName}:{}),status:'answered' as const,
    binding:{kind:'knowledge' as const,productId:product.productId,profileVersion:product.profileVersion,lookupId:query.id}};
  }
  failed.add(part.id);
  return {...part,status:'temporarily_unavailable' as const,humanCategory:'product_information' as const,
   binding:{kind:'staff' as const,category:'product_information' as const}};
 });
 const boundQueries=queries.filter((q):q is Extract<BusinessPartQuery,{evidence:ConsultationEvidence}>=>'evidence' in q&&parts.some(p=>'lookupId' in p.binding&&p.binding.lookupId===q.id));
 const bundle:BusinessAnswerPartsEvidence=businessAnswerPartsEvidenceSchema.parse({schemaVersion:1,parts,
  ...(plan.projectHandoff?{projectHandoff:plan.projectHandoff}:{}),
  ...(plan.taskRoutes?{taskRoutes:plan.taskRoutes}:{}),
  ...(additionalCatalogues.length?{catalogues:additionalCatalogues}:{}),
  ...(boundQueries.length?{lookups:boundQueries.map(({id,text,evidence})=>({id,text,evidence}))}:{})});
 const resolvedCategories=plan.answerParts.filter(p=>p.humanCategory&&!bundle.parts.some(final=>final.humanCategory===p.humanCategory)).map(p=>p.humanCategory!);
 const humanQuestions=[...new Set([...plan.humanQuestions.filter(category=>!resolvedCategories.includes(category)),...bundle.parts.flatMap(p=>p.humanCategory?[p.humanCategory]:[])])];
 validateBusinessAnswerPartBindings(bundle,{companyHash:companySource.sourceHash,humanQuestions,catalogue});
 return {bundle,failed:[...failed],humanQuestions};
}

export interface PreparedBusinessDialogue {
 readonly requestId:string;
 readonly conversationVersion:number;
 readonly plan:BusinessDialoguePlan;
 readonly answerParts:BusinessAnswerPartsEvidence;
 readonly catalogue?:CatalogueEvidence;
 readonly exactFinalText:string;
 readonly reviewedTextHash:string;
}
function preparedText(plan:BusinessDialoguePlan,parts:BusinessAnswerPartsEvidence){
 return [...(parts.lookups?.map(query=>query.text)??[]),plan.text].filter(Boolean).join('\n\n');
}
export function verifyPreparedBusinessDialogue(prepared:PreparedBusinessDialogue,expected:{requestId:string;conversationVersion:number}):PreparedBusinessDialogue{
 if(prepared.requestId!==expected.requestId||prepared.conversationVersion!==expected.conversationVersion)throw Error('dialogue_prepared_context_changed');
 const plan=businessDialoguePlanSchema.parse(prepared.plan),parts=businessAnswerPartsEvidenceSchema.parse(prepared.answerParts);
 if(JSON.stringify(plan.answerParts)!==JSON.stringify(parts.parts.map(({binding:_binding,...part})=>part)))throw Error('dialogue_prepared_parts_changed');
 if(JSON.stringify(plan.projectHandoff)!==JSON.stringify(parts.projectHandoff))throw Error('dialogue_project_handoff_changed');
 if(JSON.stringify(plan.taskRoutes)!==JSON.stringify(parts.taskRoutes))throw Error('dialogue_task_routes_changed');
 const text=preparedText(plan,parts);
 const companySource=selectCompanyDialogueSource(plan.sourceTopics);
 if(text!==prepared.exactFinalText||createHash('sha256').update(text).digest('hex')!==prepared.reviewedTextHash)throw Error('dialogue_prepared_text_changed');
 parseBusinessDialogueEvidence({schemaVersion:9,replyKind:'clarification',locale:plan.locale,requestId:expected.requestId,
  conversationVersion:expected.conversationVersion,text,textHash:prepared.reviewedTextHash,sourceVersion:companySource.sourceVersion,
  sourceHash:companySource.sourceHash,expiresAt:companySource.expiresAt,project:plan.project,sourceTopics:plan.sourceTopics,
  humanQuestions:plan.humanQuestions,review:'approved',queriedAt:null,...(plan.topic?{topic:plan.topic}:{}),...(plan.replaceProject?{replaceProject:true}:{}),
  ...(prepared.catalogue?{catalogue:prepared.catalogue}:{}),answerParts:parts});
 return prepared;
}

export async function prepareReviewedBusinessDialogue(input:{plan:BusinessDialoguePlan;queries:readonly BusinessPartQuery[];
 requestId:string;conversationVersion:number;checkedAt:string;customerUtterances:readonly CustomerUtterance[];signal?:AbortSignal;
 catalogueProofs?:(plan:BusinessDialoguePlan)=>readonly CatalogueEvidence[];
 review:(input:{reply:string;plan:BusinessDialoguePlan;answerParts:BusinessAnswerPartsEvidence;catalogue?:CatalogueEvidence})=>Promise<ReplyReview>;
}):Promise<PreparedBusinessDialogue>{
 input.signal?.throwIfAborted();
 const proofsFor=(plan:BusinessDialoguePlan)=>{
  const proofs=input.catalogueProofs?.(plan)??[];
  if(new Set(proofs.map(proof=>proof.document.row)).size!==proofs.length)throw Error('answer_part_source_ambiguous');
  return {primary:proofs.find(proof=>proof.document.row===plan.catalogueSelection?.row),
   additional:proofs.filter(proof=>proof.document.row!==plan.catalogueSelection?.row)};
 };
 let plan=businessDialoguePlanSchema.parse(input.plan),proofs=proofsFor(plan);
 const bound=bindBusinessAnswerParts(plan,proofs.primary,input.queries,proofs.additional);
 const labels={zh:{inventory:'库存',ingredients:'成分',usage:'用法',other:'产品资料'},en:{inventory:'stock',ingredients:'ingredients',usage:'directions',other:'product information'},
  ms:{inventory:'stok',ingredients:'ramuan',usage:'cara penggunaan',other:'maklumat produk'}}[plan.locale];
 const gaps=bound.bundle.parts.filter(part=>bound.failed.includes(part.id)).map(part=>
  `${part.productName??''} (${part.lookupIntent==='inventory'?labels.inventory:part.lookupIntent==='ingredients'?labels.ingredients:part.lookupIntent==='usage'?labels.usage:labels.other})`).join('; ');
 const notice={zh:`${gaps}：这部分资料暂时未能核实，我已请同事继续确认。`,
  en:`I couldn't verify this yet: ${gaps}. I've asked our colleague to check.`,
  ms:`Maklumat ini belum dapat saya sahkan: ${gaps}. Saya sudah minta rakan sekerja menyemaknya.`}[plan.locale];
 plan=businessDialoguePlanSchema.parse({...plan,humanQuestions:bound.humanQuestions,
  answerParts:bound.bundle.parts.map(({binding:_binding,...part})=>part),
  ...(bound.failed.length?{text:[plan.text,notice].filter(Boolean).join('\n\n')}:{})});
 // Build every source's final suffix proof before the actual full-text review.
 proofs=proofsFor(plan);
 const answerParts={...bound.bundle,...(proofs.additional.length?{catalogues:proofs.additional}:{})};
 const exactFinalText=preparedText(plan,answerParts);
 input.signal?.throwIfAborted();
 const verdict=validateReplyReview(await input.review({reply:exactFinalText,plan,answerParts,...(proofs.primary?{catalogue:proofs.primary}:{})}),exactFinalText,input.customerUtterances);
 input.signal?.throwIfAborted();
 if(!verdict.approved)throw Error('dialogue_review_rejected');
 return verifyPreparedBusinessDialogue({requestId:input.requestId,conversationVersion:input.conversationVersion,plan,answerParts,
  ...(proofs.primary?{catalogue:proofs.primary}:{}),exactFinalText,reviewedTextHash:createHash('sha256').update(exactFinalText).digest('hex')},input);
}
