import {createHash} from 'node:crypto';
import {z} from 'zod';
const hash=z.string().regex(/^[a-f0-9]{64}$/u);
export const catalogueIntent=z.enum(['recommendation','benefits','ingredients','usage','suitability']);
const field=z.enum(['benefits','ingredients','usage','suitability']);
const fact=z.string().trim().min(1).max(1200).refine(text=>!/[\u0000-\u001f]|https?:\/\/|@s\.whatsapp\.net/u.test(text));
export const catalogueDocumentSchema=z.object({row:z.number().int().min(7).max(100000),publicName:z.string().trim().min(1).max(300),
 specification:z.string().max(120),facts:z.object({benefits:fact.optional(),ingredients:fact.optional(),usage:fact.optional(),suitability:fact.optional()}).strict(),
 cells:z.object({benefits:z.string().regex(/^产品参考!F\d+$/u).optional(),ingredients:z.string().regex(/^产品参考!I\d+$/u).optional(),
  usage:z.string().regex(/^产品参考!K\d+$/u).optional(),suitability:z.string().regex(/^产品参考!K\d+$/u).optional()}).strict(),
 references:z.array(z.string().regex(/^S\d+$/u)).min(1).max(20)}).strict().superRefine((doc,ctx)=>{
 if(!Object.keys(doc.facts).length||Object.keys(doc.facts).some(key=>!doc.cells[key as keyof typeof doc.cells]?.endsWith(String(doc.row)))||
  Object.keys(doc.cells).some(key=>!doc.facts[key as keyof typeof doc.facts]))ctx.addIssue({code:'custom',message:'invalid_catalogue_source_cells'});
});
export type CatalogueDocument=z.infer<typeof catalogueDocumentSchema>;
export type CatalogueIntent=z.infer<typeof catalogueIntent>;
export interface CatalogueAnchor {readonly row:number;readonly sourceSha256:string}
function canonical(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b,'en')).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
 return JSON.stringify(value);
}
export const catalogueDocumentHash=(document:unknown)=>createHash('sha256').update(canonical(catalogueDocumentSchema.parse(document))).digest('hex');
export function catalogueMissing(document:CatalogueDocument,requested:readonly CatalogueIntent[]){
 return [...new Set(requested.map(intent=>intent==='recommendation'?'benefits':intent).filter(key=>!document.facts[key]))];
}
const schema=z.object({schemaVersion:z.literal(10),replyKind:z.literal('knowledge'),locale:z.enum(['zh','en','ms']),
 conversationVersion:z.number().int().positive(),sourceSha256:hash,documentHash:hash,document:catalogueDocumentSchema,
 requested:z.array(catalogueIntent).min(1).max(5).refine(values=>new Set(values).size===values.length),missing:z.array(field).max(4),
 text:z.string().trim().min(1).max(4096),textHash:hash,review:z.literal('approved'),checkedAt:z.iso.datetime({offset:true})}).strict();
export type CatalogueEvidence=z.infer<typeof schema>;
export function parseCatalogueEvidence(value:unknown):CatalogueEvidence{
 const parsed=schema.parse(value);
 if(parsed.documentHash!==catalogueDocumentHash(parsed.document)||parsed.textHash!==createHash('sha256').update(parsed.text).digest('hex')||
  JSON.stringify(parsed.missing)!==JSON.stringify(catalogueMissing(parsed.document,parsed.requested))||/https?:\/\/|www\.|@s\.whatsapp\.net/iu.test(parsed.text))throw Error('catalogue_evidence_changed');
 return parsed;
}
export function makeCatalogueEvidence(input:{document:CatalogueDocument;sourceSha256:string;requested:CatalogueIntent[];locale:'zh'|'en'|'ms';
 conversationVersion:number;text:string;checkedAt:string}):CatalogueEvidence{
 return parseCatalogueEvidence({...input,text:input.text.trim(),schemaVersion:10,replyKind:'knowledge',review:'approved',
  documentHash:catalogueDocumentHash(input.document),missing:catalogueMissing(input.document,input.requested),
  textHash:createHash('sha256').update(input.text.trim()).digest('hex')});
}
