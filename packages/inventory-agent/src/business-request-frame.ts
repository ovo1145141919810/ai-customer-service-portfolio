import {z} from 'zod';
import {projectSchema} from '../../auto-reply/src/business-dialogue.js';
import {catalogueProductTypes} from '../../product-knowledge/src/catalogue-product-type.js';
import {businessHumanQuestionSchema} from './business-answer-parts.js';

export interface CustomerUtterance {readonly id:string;readonly text:string}
const customerQuote=z.object({utteranceId:z.string().min(1),text:z.string().trim().min(1).max(350)}).strict();
const productReference=z.discriminatedUnion('kind',[
 z.object({kind:z.literal('named'),quote:customerQuote.refine(value=>value.text.length<=300,'product_reference_too_long')}).strict(),
 z.object({kind:z.literal('current')}).strict(),
]);
export const businessRequestKinds=['conversation','company_overview','company_services','company_process','company_values','company_product_scale','oem_enquiry','recommendation',
 'benefits','ingredients','usage','application_amount','application_frequency','suitability','precautions','inventory',...businessHumanQuestionSchema.options] as const;
const productKinds=new Set(['benefits','ingredients','usage','application_amount','application_frequency','suitability','precautions','inventory']);
// A literal shopping criterion must keep its complete Latin word/compound and any explicit exclusion.
export function ownsShoppingCondition(request:string,text:string):boolean{
 if(!text)return false;
 const word=/[\p{Script=Latin}\p{M}\p{N}_'’\p{Pd}]/u;
 for(let at=request.indexOf(text);at>=0;at=request.indexOf(text,at+text.length)){
  const before=request.slice(0,at),after=request.slice(at+text.length);
  if(word.test(text.charAt(0))&&word.test(before.slice(-1))||word.test(text.slice(-1))&&word.test(after.charAt(0)))continue;
  if(/(?:\b(?:without|not|no|avoid|tanpa|tidak|bukan)\s+|不含(?:有)?|[不无非未勿])$/iu.test(before))continue;
  return true;
 }
 return false;
}
const shoppingConditions=z.array(z.object({kind:z.enum(['application_site','need','constraint']),text:z.string().trim().min(1).max(160)}).strict()).max(12);
const question=z.object({id:z.string().regex(/^p[1-8]$/u),kind:z.enum(businessRequestKinds),request:customerQuote,shoppingConditions:shoppingConditions.optional(),
 taskObject:z.object({kind:z.enum(['product','order']),name:z.string().trim().min(1).max(160),quoteId:z.string().min(1)}).strict().optional(),
 product:productReference.optional(),search:z.object({query:z.string().trim().min(1).max(350),productType:z.enum([...catalogueProductTypes,'unspecified'])}).strict().optional(),
 ingredientsScope:z.enum(['public_info','full_inci','named_ingredient','concentration','ranking']).optional(),
}).strict().superRefine((value,ctx)=>{
 if(productKinds.has(value.kind)&&!value.product)ctx.addIssue({code:'custom',path:['product'],message:'product_reference_required'});
 if(!productKinds.has(value.kind)&&value.product)ctx.addIssue({code:'custom',path:['product'],message:'product_reference_not_applicable'});
 if((value.kind==='recommendation')!==!!value.search)ctx.addIssue({code:'custom',path:['search'],message:'recommendation_search_scope_invalid'});
 if(value.shoppingConditions&&(value.kind!=='recommendation'||value.shoppingConditions.some(c=>!ownsShoppingCondition(value.request.text,c.text))))
  ctx.addIssue({code:'custom',path:['shoppingConditions'],message:'recommendation_condition_outside_request'});
 if(value.ingredientsScope&&value.kind!=='ingredients')ctx.addIssue({code:'custom',path:['ingredientsScope'],message:'ingredients_scope_not_applicable'});
});
const requirement=z.object({key:projectSchema.keyof(),value:z.string().min(1).max(240).nullable(),quote:customerQuote}).strict()
 .superRefine((value,ctx)=>{
  if(!projectSchema.safeParse({[value.key]:value.value}).success)ctx.addIssue({code:'custom',path:['value'],message:'project_value_invalid'});
  if(value.value!==null&&!value.quote.text.includes(value.value))ctx.addIssue({code:'custom',path:['value'],message:'project_value_not_in_customer_quote'});
 });
const requestFrame=z.object({schemaVersion:z.literal(1),locale:z.enum(['zh','en','ms']),questions:z.array(question).min(1).max(8),
 requirements:z.array(requirement).max(8).default([]),replaceProject:customerQuote.optional(),projectReference:customerQuote.optional(),
}).strict().superRefine((value,ctx)=>{
 if(new Set(value.questions.map(part=>part.id)).size!==value.questions.length)ctx.addIssue({code:'custom',path:['questions'],message:'duplicate_request_id'});
 if(new Set(value.requirements.map(part=>part.key)).size!==value.requirements.length)ctx.addIssue({code:'custom',path:['requirements'],message:'duplicate_requirement_key'});
});
export type BusinessRequestFrame=z.infer<typeof requestFrame>;
export type CustomerQuote=z.infer<typeof customerQuote>;
export type ProductReference=z.infer<typeof productReference>;
export type RequestQuestion=BusinessRequestFrame['questions'][number];
export const businessRequestFrameJsonSchema=z.toJSONSchema(requestFrame);

const wireProductFieldScope='productName, productQuoteId and currentProduct apply only to '+[...productKinds].join(', ')+
 '. If the cited clause asks for one of those product facts, use the matching kind and retain the product reference. Otherwise keep the actual request kind and omit those fields.';
const wireQuestion=z.object({id:z.string().regex(/^p[1-8]$/u),kind:z.enum(businessRequestKinds),requestQuoteId:z.string().min(1),
 taskObject:question.shape.taskObject,shoppingConditions:shoppingConditions.optional(),
 requestText:z.string().trim().min(1).max(350).optional(),
 productName:z.string().trim().min(1).max(300).optional(),productQuoteId:z.string().min(1).optional(),currentProduct:z.literal(true).optional(),
 searchQuery:z.string().trim().min(1).max(350).optional(),productType:z.enum([...catalogueProductTypes,'unspecified']).optional(),
 ingredientsScope:z.enum(['public_info','full_inci','named_ingredient','concentration','ranking']).optional(),
}).strict().superRefine((value,ctx)=>{
 const inapplicableProduct=!productKinds.has(value.kind)&&(value.productName||value.productQuoteId||value.currentProduct);
 if(inapplicableProduct)ctx.addIssue({code:'custom',path:['kind'],message:'product_reference_not_applicable. '+wireProductFieldScope});
 if(!inapplicableProduct&&!!value.productName!==!!value.productQuoteId||!!value.searchQuery!==!!value.productType)
  ctx.addIssue({code:'custom',message:'wire_reference_scope_invalid'});
}).describe(wireProductFieldScope);
const requestWire=z.object({schemaVersion:z.literal(1),locale:z.enum(['zh','en','ms']),questions:z.array(wireQuestion).min(1).max(8),
 requirements:z.array(z.object({key:projectSchema.keyof(),value:z.string().min(1).max(240).nullable(),quoteId:z.string().min(1),
  quoteText:z.string().trim().min(1).max(350).optional()}).strict()).max(8).default([]),
 replaceProjectQuoteId:z.string().min(1).optional(),replaceProjectText:z.string().trim().min(1).max(350).optional(),
 projectReferenceQuoteId:z.string().min(1).optional(),projectReferenceText:z.string().trim().min(1).max(350).optional(),
}).strict();
export const businessRequestWireJsonSchema=z.toJSONSchema(requestWire);

export function makeBusinessRequestQuotes(customerUtterances:readonly CustomerUtterance[]):CustomerUtterance[]{
 return customerUtterances.flatMap(utterance=>{
  if(utterance.text.length<=350)return [utterance];
  const quotes:CustomerUtterance[]=[];
  for(let start=0;start<utterance.text.length;start+=300)quotes.push({id:`${utterance.id}_part_${start/300}`,text:utterance.text.slice(start,start+300)});
  return quotes;
 });
}
// A registered chunk identifies its owner and offset even if another chunk contains identical words.
export function locateBusinessRequest(request:CustomerQuote,utterances:readonly CustomerUtterance[],within?:{owner:string;offset:number;length:number;lastNamedMention?:true}){
 for(const owner of utterances){
  let offset=0;
  for(const chunk of makeBusinessRequestQuotes([owner])){
   if(chunk.id===request.utteranceId){
    if(within&&within.owner!==owner.id)return;
    const from=within?Math.max(0,within.offset-offset):0;
    const region=within?chunk.text.slice(from,Math.max(0,within.offset+within.length-offset)):chunk.text;
    const last=region.lastIndexOf(request.text);
    return last>=0&&(within?.lastNamedMention||region.indexOf(request.text)===last)?{owner:owner.id,offset:offset+from+last}:undefined;
   }
   offset+=chunk.text.length;
  }
 }
}
// Wire references select a registered quote, optionally narrowed to a verified literal clause.
export function parseBusinessRequestWire(value:unknown,customerUtterances:readonly CustomerUtterance[]):BusinessRequestFrame{
 const wire=requestWire.parse(value),quotes=makeBusinessRequestQuotes(customerUtterances);
 const source=(id:string,text?:string):CustomerQuote=>{
  const found=(text===undefined?quotes:[...customerUtterances,...quotes]).find(quote=>quote.id===id);
  if(!found||text!==undefined&&!found.text.includes(text))throw Error('customer_quote_not_found');
  return {utteranceId:id,text:text??found.text};
 };
 const projectOperation=(id:string|undefined,text:string|undefined)=>{
  const quote=id?source(id):undefined;
  if(text&&!quote?.text.includes(text))throw Error('customer_quote_not_found');
  return quote&&{...quote,text:text??quote.text};
 };
 const replaceProject=projectOperation(wire.replaceProjectQuoteId,wire.replaceProjectText);
 const projectReference=projectOperation(wire.projectReferenceQuoteId,wire.projectReferenceText);
 const frame=parseBusinessRequestFrame({schemaVersion:wire.schemaVersion,locale:wire.locale,
  questions:wire.questions.map(part=>{
   // A literal named reference takes precedence over a redundant current flag.
   const named=part.productName?source(part.productQuoteId!,part.productName):undefined;
   const product=named?{kind:'named' as const,quote:named}:part.currentProduct?{kind:'current' as const}:undefined;
   const request=source(part.requestQuoteId);
   if(part.requestText!==undefined&&!request.text.includes(part.requestText))throw Error('customer_quote_not_found');
   return {id:part.id,kind:part.kind,request:{...request,text:part.requestText??request.text},...(product?{product}:{}),
    ...(part.shoppingConditions?{shoppingConditions:part.shoppingConditions}:{}),
    ...(part.taskObject?{taskObject:part.taskObject}:{}),
    ...(part.searchQuery?{search:{query:part.searchQuery,productType:part.productType}}:{}),
    ...(part.ingredientsScope?{ingredientsScope:part.ingredientsScope}:{})};
  }),
  requirements:wire.requirements.map(part=>{
   if(part.quoteText&&part.value!==null&&!part.quoteText.includes(part.value))throw Error('customer_quote_not_found');
   return {key:part.key,value:part.value,quote:source(part.quoteId,part.quoteText??part.value??undefined)};
  }),
  ...(replaceProject?{replaceProject}:{}),...(projectReference?{projectReference}:{}),
 },[...customerUtterances,...quotes]);
 const stockQuestions=new Set<string>();
 const questions=frame.questions.filter(part=>{
  // The stock route returns the same total for an identical quoted target. Other kinds may share a quote while asking for distinct details.
  if(part.kind!=='inventory'||part.product?.kind!=='named')return true;
  const key=JSON.stringify([part.request.utteranceId,part.request.text,part.product.quote.utteranceId,part.product.quote.text]);
  if(stockQuestions.has(key))return false;
  stockQuestions.add(key);
  return true;
 });
 return {...frame,questions};
}

export function parseBusinessRequestFrame(value:unknown,customerUtterances:readonly CustomerUtterance[]):BusinessRequestFrame{
 return requestFrame.superRefine((frame,ctx)=>{
  const check=(quote:CustomerQuote,path:(string|number)[])=>{
   if(!customerUtterances.some(utterance=>utterance.id===quote.utteranceId&&utterance.text.includes(quote.text)))
    ctx.addIssue({code:'custom',path,message:'customer_quote_not_found'});
  };
  frame.questions.forEach((part,index)=>{
   check(part.request,['questions',index,'request']);
   if(part.taskObject){
    if(!businessHumanQuestionSchema.safeParse(part.kind).success||part.taskObject.kind==='product'&&part.kind==='order_change')
     ctx.addIssue({code:'custom',path:['questions',index,'taskObject'],message:'task_object_not_applicable'});
    check({utteranceId:part.taskObject.quoteId,text:part.taskObject.name},['questions',index,'taskObject']);
   }
   if(part.product?.kind==='named')check(part.product.quote,['questions',index,'product','quote']);
  });
  frame.requirements.forEach((part,index)=>check(part.quote,['requirements',index,'quote']));
  if(frame.replaceProject)check(frame.replaceProject,['replaceProject']);
  if(frame.projectReference)check(frame.projectReference,['projectReference']);
 }).parse(value);
}
