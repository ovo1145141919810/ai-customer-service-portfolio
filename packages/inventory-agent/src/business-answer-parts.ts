import {parseCatalogueEvidence,catalogueIntent,type CatalogueIntent,type CatalogueDocument,type CatalogueEvidence} from "../../product-knowledge/src/workbook-catalogue-contracts.js";
import {parseConsultationEvidence,type ConsultationEvidence} from "../../product-knowledge/src/mixed-source-contracts.js";
import {normalizePublicProductName} from "../../product-knowledge/src/product-profile-resolver.js";
import {z} from "zod";

export const businessHumanQuestionSchema=z.enum(['quotation','moq','lead_time','technical_feasibility','order_change','complaint','human_contact','product_information','other_business']);
export const projectSchema=z.object({productType:z.string().max(160).nullable(),purpose:z.string().max(240).nullable(),audience:z.string().max(160).nullable(),
  capacity:z.string().max(160).nullable(),packaging:z.string().max(160).nullable(),quantity:z.string().max(160).nullable(),market:z.string().max(160).nullable(),
  formulaPreference:z.string().max(240).nullable()}).partial().strict();
export const projectCommercialKind=z.enum(['quotation','moq','lead_time','technical_feasibility']);
export const projectHandoffSchema=z.object({mode:z.enum(['new','continue','replace']),requirements:projectSchema,
  partIds:z.array(z.string().regex(/^p[1-8]$/)).max(8).refine(ids=>new Set(ids).size===ids.length)}).strict()
  .refine(h=>h.partIds.length>0||Object.keys(h.requirements).length>0,'empty_project_operation')
  .refine(h=>h.mode==='continue'||Object.values(h.requirements).some(value=>!!value),'project_subject_required');
const taskOwner=z.union([z.literal('current'),z.uuid()]);
export const taskRoutesSchema=z.array(z.object({id:z.string().regex(/^p[1-8]$/),owner:taskOwner,offset:z.number().int().min(0).max(4095),
 viewHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 object:z.object({kind:z.enum(['product','order']),name:z.string().trim().min(1).max(160),owner:taskOwner,offset:z.number().int().min(0).max(4095).optional()}).strict().optional()}).strict()).min(1).max(8)
 .refine(routes=>new Set(routes.map(r=>r.id)).size===routes.length,'duplicate_task_route');
const businessAnswerPartFields=z.object({id:z.string().regex(/^p[1-8]$/),question:z.string().trim().min(1).max(350),
  source:z.enum(['conversation','company','workbook','AutoCount','SOURCESET','staff']),
  status:z.enum(['answered','clarify','needs_human','temporarily_unavailable']),productName:z.string().trim().min(1).max(300).optional(),
  catalogueRow:z.number().int().min(7).max(100000).optional(),catalogueIntent:catalogueIntent.optional(),lookupProductIndex:z.number().int().min(0).max(2).optional(),
  lookupIntent:z.enum(['ingredients','benefits','needs','usage','precautions','faq','recommendation','inventory']).optional(),
  humanCategory:businessHumanQuestionSchema.optional()}).strict();
function validateAnswerPart(part:Omit<z.infer<typeof businessAnswerPartFields>,'status'>&{status:string},ctx:z.RefinementCtx){
    const lookup=part.source==='AutoCount'||part.source==='SOURCESET',pending=part.status==='needs_human'||part.status==='temporarily_unavailable';
    if(part.source==='workbook'&&(!part.catalogueRow||!part.productName)||lookup&&(part.lookupProductIndex===undefined||!part.productName)||
      part.source!=='workbook'&&(part.catalogueRow!==undefined||part.catalogueIntent!==undefined)||!lookup&&(part.lookupProductIndex!==undefined||part.lookupIntent!==undefined)||
      part.lookupIntent!==undefined&&(part.source==='AutoCount'?part.lookupIntent!=='inventory':part.source==='SOURCESET'?part.lookupIntent==='inventory':true)||
      pending&&!part.humanCategory||!pending&&part.humanCategory!==undefined||part.source==='staff'&&!pending||part.status==='lookup_pending'&&!lookup)
      ctx.addIssue({code:'custom',message:'answer_part_source_or_status_invalid'});
}
export const businessAnswerPartSchema=businessAnswerPartFields.superRefine(validateAnswerPart);
// Only planning may await a query. Final evidence continues to require a resolved status.
const plannedAnswerPartSchema=z.preprocess(value=>{
 if(value&&typeof value==='object'&&'exactProductName' in value&&typeof value.exactProductName==='string'&&value.exactProductName.trim()&&
   (!('productName' in value)||value.productName===undefined||value.productName===value.exactProductName)){
  const {exactProductName,...part}=value;value={...part,productName:exactProductName};
 }
 if(value&&typeof value==='object'&&'source' in value&&(value.source==='AutoCount'||value.source==='SOURCESET')&&
   'status' in value&&value.status==='temporarily_unavailable'&&(!('humanCategory' in value)||value.humanCategory===undefined))
  return {...value,status:'lookup_pending'};
 return value;
},businessAnswerPartFields.extend({status:z.enum(['answered','clarify','needs_human','temporarily_unavailable','lookup_pending'])}).superRefine(validateAnswerPart));
export const businessAnswerPartsPlanSchema=z.array(plannedAnswerPartSchema).min(1).max(8)
 .refine(parts=>new Set(parts.map(part=>part.id)).size===parts.length,'duplicate_answer_part');
type PlannedBusinessAnswerPart=z.infer<typeof plannedAnswerPartSchema>;
export const businessAnswerPartsSchema=z.array(businessAnswerPartSchema).min(1).max(8)
  .refine(parts=>new Set(parts.map(part=>part.id)).size===parts.length,'duplicate_answer_part');
export type BusinessAnswerPart=z.infer<typeof businessAnswerPartSchema>;
const fingerprint=z.string().regex(/^[a-f0-9]{64}$/);
const lookupId=z.string().regex(/^q[1-8]$/);
export const businessSourceLookupSchema=z.object({text:z.string().min(1).max(4096),evidence:z.unknown().transform(parseConsultationEvidence)}).strict();
const partBinding=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('catalogue'),documentHash:fingerprint}).strict(),
  z.object({kind:z.literal('inventory'),productCode:z.string().min(1).max(200),stockFingerprint:fingerprint,lookupId:lookupId.optional()}).strict(),
  z.object({kind:z.literal('knowledge'),productId:z.uuid(),profileVersion:z.number().int().positive(),lookupId:lookupId.optional()}).strict(),
  z.object({kind:z.literal('company'),sourceHash:fingerprint}).strict(),
  z.object({kind:z.literal('conversation')}).strict(),
  z.object({kind:z.literal('staff'),category:businessHumanQuestionSchema}).strict(),
]);
export const businessAnswerPartsEvidenceSchema=z.object({schemaVersion:z.literal(1),parts:z.array(businessAnswerPartSchema.safeExtend({binding:partBinding})).min(1).max(8),
  projectHandoff:projectHandoffSchema.optional(),
  taskRoutes:taskRoutesSchema.optional(),
  catalogues:z.array(z.unknown().transform(parseCatalogueEvidence)).max(8).optional(),
  lookups:z.array(businessSourceLookupSchema.extend({id:lookupId})).max(8).optional()}).strict()
  .refine(value=>new Set(value.parts.map(part=>part.id)).size===value.parts.length&&
    new Set(value.lookups?.map(row=>row.id)).size===(value.lookups?.length??0)&&
    new Set(value.catalogues?.map(row=>row.document.row)).size===(value.catalogues?.length??0),'duplicate_answer_part_source')
  .refine(value=>!value.projectHandoff||value.projectHandoff.partIds.every(id=>value.parts.some(p=>
    p.id===id&&(p.source==='company'&&p.status==='answered'&&p.binding.kind==='company'||
    p.source==='staff'&&p.status==='needs_human'&&p.binding.kind==='staff'&&p.humanCategory===p.binding.category&&projectCommercialKind.safeParse(p.humanCategory).success))),'project_handoff_part_invalid')
  .refine(value=>!value.taskRoutes||value.taskRoutes.every(r=>value.parts.some(p=>p.id===r.id&&p.source==='staff'&&p.status==='needs_human'&&
   (!r.object||!value.projectHandoff?.partIds.includes(r.id)&&(r.object.kind==='order'||p.humanCategory!=='order_change')))),'invalid_task_route');
export type BusinessAnswerPartsEvidence=z.infer<typeof businessAnswerPartsEvidenceSchema>;

export function validateBusinessAnswerPartBindings(parts:BusinessAnswerPartsEvidence,proofs:{companyHash:string;humanQuestions:readonly string[];
  catalogue?:CatalogueEvidence|undefined;lookup?:{evidence:ConsultationEvidence}|undefined}):void{
  const catalogues=[...(proofs.catalogue?[proofs.catalogue]:[]),...(parts.catalogues??[])];
  if(new Set(catalogues.map(row=>row.document.row)).size!==catalogues.length)throw Error('answer_part_source_ambiguous');
  if(catalogues.some(row=>!parts.parts.some(part=>part.source==='workbook'&&part.catalogueRow===row.document.row))||
    parts.lookups?.some(row=>!parts.parts.some(part=>(part.binding.kind==='inventory'||part.binding.kind==='knowledge')&&part.binding.lookupId===row.id))||
    proofs.lookup&&!parts.parts.some(part=>(part.binding.kind==='inventory'||part.binding.kind==='knowledge')&&!part.binding.lookupId))
    throw Error('answer_part_source_unused');
  const sameName=(a:string|undefined,b:string)=>!!a&&normalizePublicProductName(a)===normalizePublicProductName(b);
  if(proofs.humanQuestions.some(category=>!parts.parts.some(part=>part.humanCategory===category&&
    (part.status==='needs_human'||part.status==='temporarily_unavailable'))))throw Error('answer_part_handoff_missing');
  for(const part of parts.parts){
    const binding=part.binding,pending=part.status==='needs_human'||part.status==='temporarily_unavailable';
    const catalogue=catalogues.find(row=>row.document.row===part.catalogueRow);
    if(pending&&(!part.humanCategory||!proofs.humanQuestions.includes(part.humanCategory)))throw Error('answer_part_handoff_missing');
    if(part.source==='workbook'&&(!catalogue||!sameName(part.productName,catalogue.document.publicName)))
      throw Error('answer_part_product_changed');
    if(part.catalogueIntent&&!catalogue?.requested.includes(part.catalogueIntent))throw Error('answer_part_source_changed');
    if(binding.kind==='staff'){
      if(!pending||binding.category!==part.humanCategory)throw Error('answer_part_handoff_changed');continue;
    }
    if(binding.kind==='conversation'){
      if(pending||part.source!=='conversation'&&!(part.source==='company'&&part.status==='clarify'))throw Error('answer_part_source_changed');continue;
    }
    if(binding.kind==='company'){
      if(part.source!=='company'||binding.sourceHash!==proofs.companyHash)throw Error('answer_part_source_changed');continue;
    }
    if(binding.kind==='catalogue'){
      if(part.source!=='workbook'||binding.documentHash!==catalogue?.documentHash)throw Error('answer_part_source_changed');continue;
    }
    const evidence=(binding.lookupId?parts.lookups?.find(row=>row.id===binding.lookupId):proofs.lookup)?.evidence;
    const inventory=evidence?.schemaVersion===3?evidence:evidence?.schemaVersion===8?evidence.inventory:undefined;
    const knowledge=evidence?.schemaVersion===2?evidence:evidence?.schemaVersion===8?evidence.knowledge:undefined;
    const route=evidence?.request;
    if(binding.lookupId&&(route?.action!=='product_consultation'||route.products.length!==1||route.products[0]!.intents.length!==1))throw Error('answer_part_query_not_atomic');
    const request=route?.action==='product_consultation'?route.products[binding.lookupId?0:part.lookupProductIndex!]:undefined;
    if(!request)throw Error('answer_part_lookup_missing');
    if(part.lookupIntent&&!request.intents.includes(part.lookupIntent))throw Error('answer_part_source_changed');
    if(binding.kind==='inventory'){
      const result=inventory?.results.find(result=>result.kind==='resolved'&&result.product.productCode===binding.productCode);
      if(part.source!=='AutoCount'||!request.intents.includes('inventory')||result?.kind!=='resolved'||
        request.keyword!==null&&normalizePublicProductName(request.keyword)!==normalizePublicProductName(result.keyword)||
        result.stockFingerprint!==binding.stockFingerprint||!sameName(part.productName,result.product.productName))throw Error('answer_part_product_changed');
      continue;
    }
    const product=knowledge?.products.find(product=>product.productId===binding.productId&&product.profileVersion===binding.profileVersion);
    const named=evidence?.schemaVersion===8?evidence.knowledgeNames.find(row=>row.productId===binding.productId):undefined;
    if(part.source!=='SOURCESET'||!request.intents.some(intent=>intent!=='inventory')||!product||named&&!sameName(part.productName,named.publicName))
      throw Error('answer_part_product_changed');
  }
}

export function answerPartsMatchPlan(plan:{action:string;answerParts?:PlannedBusinessAnswerPart[]|undefined;humanQuestions:readonly string[];sourceTopics:readonly string[];
  catalogueSelection?:{row:number;requested:readonly CatalogueIntent[]}|undefined;lookupRoute?:{products:readonly {intents:readonly string[]}[]}|undefined}):boolean{
  if(!plan.answerParts)return true;
  if(plan.catalogueSelection&&!plan.answerParts.some(part=>part.source==='workbook'&&part.catalogueRow===plan.catalogueSelection!.row))return false;
  if(plan.lookupRoute&&!plan.lookupRoute.products.every((product,index)=>product.intents.every(intent=>plan.answerParts!.some(part=>
    part.lookupProductIndex===index&&part.source===(intent==='inventory'?'AutoCount':'SOURCESET')&&
    (part.lookupIntent===intent||part.lookupIntent===undefined&&product.intents.filter(i=>(i==='inventory')===(intent==='inventory')).length===1)))))return false;
  return plan.answerParts.every(part=>{
    if(part.humanCategory&&!plan.humanQuestions.includes(part.humanCategory))return false;
    if(part.source==='company'&&part.status==='answered'&&!plan.sourceTopics.length)return false;
    if(part.source==='workbook'&&(!plan.catalogueSelection||part.catalogueRow!==plan.catalogueSelection.row&&!part.catalogueIntent||
      part.catalogueRow===plan.catalogueSelection.row&&part.catalogueIntent&&!plan.catalogueSelection.requested.includes(part.catalogueIntent)))return false;
    if(part.source==='AutoCount'||part.source==='SOURCESET'){
      const product=plan.lookupRoute?.products[part.lookupProductIndex!];
      if(plan.action!=='lookup'||!product||!product.intents.some(intent=>part.lookupIntent?intent===part.lookupIntent:part.source==='AutoCount'?intent==='inventory':intent!=='inventory'))return false;
    }
    return true;
  });
}

export function catalogueSelectionsForPlan(plan:{catalogueSelection?:{row:number;requested:readonly CatalogueIntent[]}|undefined;
  answerParts?:readonly PlannedBusinessAnswerPart[]|undefined}){
  const selections=new Map<number,Set<CatalogueIntent>>();
  if(plan.catalogueSelection)selections.set(plan.catalogueSelection.row,new Set(plan.catalogueSelection.requested));
  for(const part of plan.answerParts??[])if(part.source==='workbook'&&part.catalogueRow&&part.catalogueIntent){
    const requested=selections.get(part.catalogueRow)??new Set<CatalogueIntent>();requested.add(part.catalogueIntent);selections.set(part.catalogueRow,requested);
  }
  return [...selections].map(([row,requested])=>({row,requested:[...requested]}));
}

const productIdentity=(document:CatalogueDocument)=>({row:document.row,publicName:document.publicName,specification:document.specification});

// Candidate facts help selection. Only separately bound approved facts may justify a reply.
export function businessReviewScope<T extends {catalogueCandidates:readonly CatalogueDocument[];catalogueActiveProduct:CatalogueDocument|null}>(payload:T){
  return {...payload,catalogueCandidates:payload.catalogueCandidates.map(productIdentity),
    catalogueActiveProduct:payload.catalogueActiveProduct?productIdentity(payload.catalogueActiveProduct):null};
}
