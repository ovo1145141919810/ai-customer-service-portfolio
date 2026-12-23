import {createHash} from "node:crypto";
import {z} from "zod";
import {businessAnswerPartsPlanSchema,businessHumanQuestionSchema,answerPartsMatchPlan,businessAnswerPartsEvidenceSchema,validateBusinessAnswerPartBindings,businessSourceLookupSchema,projectSchema,projectHandoffSchema,taskRoutesSchema} from "../../inventory-agent/src/business-answer-parts.js";
import {companyBusinessFacts,companyFactsForSource,companyDialogueSourceStampFor,companyReplyTopics,companySourceAllowsTopics} from "./company-business-facts.js";
import type {EvidenceValidation} from "../../product-knowledge/src/contracts.js";
import {parseConsultationRequest} from "../../product-knowledge/src/contracts.js";
import {catalogueIntent,parseCatalogueEvidence} from '../../product-knowledge/src/workbook-catalogue-contracts.js';

export {projectSchema};
export const businessDialogueLookupSchema=businessSourceLookupSchema;
export type BusinessDialogueLookup=z.infer<typeof businessDialogueLookupSchema>;
const humanQuestion=businessHumanQuestionSchema;
function validCatalogueScope(project:object,replaceProject:boolean|undefined,humanQuestions:readonly string[],
 parts?:readonly {source:string;status:string;humanCategory?:string|undefined}[]){
 return !Object.keys(project).length&&!replaceProject&&humanQuestions.every(category=>
  ['product_information','human_contact','complaint'].includes(category)||
  ['quotation','moq','lead_time','technical_feasibility','order_change','other_business'].includes(category)&&parts?.some(part=>part.source==='staff'&&part.status==='needs_human'&&part.humanCategory===category));
}
const plannedQuestions=z.union([z.array(humanQuestion).max(9),z.partialRecord(humanQuestion,z.string().max(300))])
  .transform(v=>Array.isArray(v)?v:humanQuestion.array().parse(Object.keys(v)));
const lookupRoute=z.unknown().transform(v=>{
  const route=parseConsultationRequest(v);if(route.action!=='product_consultation')throw Error('invalid_lookup_route');return route;
});
export const businessDialoguePlanSchema=z.preprocess(value=>{
  if(value&&typeof value==='object'&&'catalogueSelection' in value&&value.catalogueSelection&&
    typeof value.catalogueSelection==='object'&&!Array.isArray(value.catalogueSelection)&&Object.keys(value.catalogueSelection).length===0&&
    ('topic' in value&&(value.topic==='general'||value.topic==='oem')||'action' in value&&value.action==='lookup')){
    const {catalogueSelection:_unused,...plan}=value;value=plan;
  }
  if(value&&typeof value==='object'&&'catalogueSelection' in value&&!('topic' in value))value={...value,topic:'catalogue'};
  if(value&&typeof value==='object'&&'project' in value&&value.project&&typeof value.project==='object'&&
     'replaceProject' in value.project&&!('replaceProject' in value)){
    const {replaceProject,...project}=value.project;
    return {...value,project,replaceProject};
  }
  return value;
},z.object({action:z.enum(["reply","lookup"]),locale:z.enum(["zh","en","ms"]),
  text:z.string().max(1800),project:projectSchema,projectHandoff:projectHandoffSchema.optional(),taskRoutes:taskRoutesSchema.optional(),sourceTopics:z.array(z.enum(companyReplyTopics)).max(5).default([]),
  humanQuestions:plannedQuestions.default([]),lookupQuestion:z.string().min(1).max(1200).optional(),lookupRoute:lookupRoute.optional(),replaceProject:z.boolean().optional(),
  answerParts:businessAnswerPartsPlanSchema.optional(),topic:z.enum(['oem','catalogue','general']).optional(),catalogueSelection:z.object({row:z.number().int().min(7).max(100000),
   requested:z.array(catalogueIntent).min(1).max(5).refine(values=>new Set(values).size===values.length)}).strict().optional()}).strict().superRefine((p,c)=>{
    if(p.action==="reply"&&!p.text.trim()||p.action==="lookup"&&(!p.lookupRoute||p.lookupRoute.replyLanguage!==p.locale||!p.lookupQuestion||p.lookupRoute.products.length>0&&p.lookupRoute.needs.length>0)||
       /https?:\/\/|www\.|@s\.whatsapp\.net|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/iu.test(p.text))
      c.addIssue({code:"custom",message:"unsafe_dialogue_reply"});
    if(p.topic==='catalogue'&&!validCatalogueScope(p.project,p.replaceProject,p.humanQuestions,p.answerParts)||
      p.catalogueSelection&&(p.topic!=='catalogue'||p.action!=='reply'&&!(p.action==='lookup'&&p.answerParts?.some(part=>part.source==='workbook'))||!p.text.trim()))c.addIssue({code:'custom',message:'catalogue_oem_scope_mismatch'});
    if(!answerPartsMatchPlan(p))c.addIssue({code:'custom',message:'answer_part_binding_mismatch'});
  }));
export type BusinessDialoguePlan=z.infer<typeof businessDialoguePlanSchema>;
const evidenceSchema=z.object({schemaVersion:z.literal(9),replyKind:z.literal("clarification"),locale:z.enum(["zh","en","ms"]),
  requestId:z.uuid(),conversationVersion:z.number().int().positive(),text:z.string().min(1).max(4096),textHash:z.string().regex(/^[a-f0-9]{64}$/),
  sourceVersion:z.string(),sourceHash:z.string().regex(/^[a-f0-9]{64}$/),
  expiresAt:z.string(),project:projectSchema,
  sourceTopics:z.array(z.enum(companyReplyTopics)).max(5),
  humanQuestions:z.array(humanQuestion).max(9),review:z.literal("approved"),queriedAt:z.null(),
  lookup:businessDialogueLookupSchema.optional(),replaceProject:z.boolean().optional(),topic:z.enum(['oem','catalogue','general']).optional(),
  catalogue:z.unknown().transform(parseCatalogueEvidence).optional(),answerParts:businessAnswerPartsEvidenceSchema.optional()}).strict().superRefine((value,context)=>{
    if(!companyDialogueSourceStampFor(value)||!companySourceAllowsTopics(value.sourceVersion,value.sourceTopics))context.addIssue({code:'custom',message:'invalid_company_source'});
    if(companyFactsForSource(value.sourceVersion)!==companyBusinessFacts&&!value.answerParts)context.addIssue({code:'custom',message:'answer_parts_required'});
  });
export type BusinessDialogueEvidence=z.infer<typeof evidenceSchema>;
export function parseBusinessDialogueEvidence(value:unknown):BusinessDialogueEvidence{
  const p=evidenceSchema.parse(value);
  const handoff=p.answerParts?.projectHandoff;
  if(handoff&&(JSON.stringify(p.project)!==JSON.stringify(p.topic==='oem'?handoff.requirements:{})||
   !!p.replaceProject!==(p.topic==='oem'&&handoff.mode==='replace')||
   p.answerParts!.parts.some(part=>handoff.partIds.includes(part.id)&&part.source==='company')&&!p.sourceTopics.includes('company:services')))
   throw Error('dialogue_project_handoff_changed');
  const queryText=[...(p.lookup?[p.lookup.text]:[]),...(p.answerParts?.lookups?.map(row=>row.text)??[])].join('\n\n');
  const prefix=queryText?queryText+'\n\n':'';
  const onlyLookup=!!queryText&&p.text===queryText;
  if(prefix&&!onlyLookup&&!p.text.startsWith(prefix))throw Error('lookup_text_changed');
  for(const lookup of [...(p.lookup?[p.lookup]:[]),...(p.answerParts?.lookups??[])]){
    if(lookup.evidence.locale!==p.locale||lookup.evidence.conversationVersion!==p.conversationVersion)throw Error('lookup_context_changed');
  }
  // Completed parts carry bindings and resolved lookup results. Check their
  // catalogue scope here rather than reparsing them as a pre-query plan.
  if(p.topic==='catalogue'&&!validCatalogueScope(p.project,p.replaceProject,p.humanQuestions,p.answerParts?.parts))throw Error('catalogue_oem_scope_mismatch');
  if(!onlyLookup)businessDialoguePlanSchema.parse({action:"reply",locale:p.locale,text:p.text.slice(prefix.length),project:p.project,sourceTopics:p.sourceTopics,humanQuestions:p.humanQuestions,...(p.topic&&p.topic!=='catalogue'?{topic:p.topic}:{})});
  if(p.catalogue&&(p.topic!=='catalogue'||p.lookup&&!p.answerParts||p.text.slice(prefix.length)!==p.catalogue.text||p.locale!==p.catalogue.locale||p.conversationVersion!==p.catalogue.conversationVersion))throw Error('catalogue_dialogue_changed');
  for(const catalogue of p.answerParts?.catalogues??[]){
    if(catalogue.text!==p.text.slice(prefix.length)||catalogue.locale!==p.locale||catalogue.conversationVersion!==p.conversationVersion)throw Error('catalogue_dialogue_changed');
  }
  if(p.answerParts)validateBusinessAnswerPartBindings(p.answerParts,{companyHash:p.sourceHash,humanQuestions:p.humanQuestions,catalogue:p.catalogue,lookup:p.lookup});
  if(createHash("sha256").update(p.text).digest("hex")!==p.textHash)throw Error("dialogue_text_changed");
  return p;
}
export function validateBusinessDialogueEvidence(value:unknown,now=new Date()):EvidenceValidation{
  try{const p=parseBusinessDialogueEvidence(value),source=companyDialogueSourceStampFor(p)!;if(now.getTime()<Date.parse(source.verifiedAt)||now.getTime()>=Date.parse(p.expiresAt))throw Error("source_expired");
    return {status:"valid",validatedAt:now.toISOString(),factFingerprint:p.textHash};}
  catch{return {status:"stale",validatedAt:now.toISOString(),reason:"facts_changed"};}
}
