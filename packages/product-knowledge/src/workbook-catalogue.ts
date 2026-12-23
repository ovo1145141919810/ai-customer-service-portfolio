import {z} from 'zod';
import {demoCatalogue, languagePacks, sampleVector} from './sample-catalogue.js';
import {catalogueDocumentSchema,catalogueDocumentHash,parseCatalogueEvidence,makeCatalogueEvidence,type CatalogueAnchor,type CatalogueDocument} from './workbook-catalogue-contracts.js';
import type {EvidenceValidation} from './contracts.js';
import {normalizePublicProductName} from './product-profile-resolver.js';
import {createControlledCatalogueReply,type ControlledCatalogueReplyInput} from './controlled-catalogue-reply.js';
import {compareCatalogueProductType,type KnownCatalogueProductType} from './catalogue-product-type.js';
const manifestSchema=z.object({schemaVersion:z.literal(1),sourceFile:z.string(),sourceSha256:z.string().regex(/^[a-f0-9]{64}$/u),
 model:z.literal('sandbox-embedding'),dimensions:z.number().int().min(2).max(4096),documents:z.array(z.object({document:catalogueDocumentSchema,
  documentHash:z.string().regex(/^[a-f0-9]{64}$/u),vector:z.array(z.number().finite()).min(2).max(4096)}).strict()).min(1).max(3000)}).strict();
export type CatalogueCandidates={readonly candidates:readonly CatalogueDocument[];readonly activeProduct?:CatalogueDocument;readonly retrievalUnavailable?:true};
export type WorkbookCatalogue=NonNullable<ReturnType<typeof loadWorkbookCatalogue>>;


type Options = {now?:()=>Date; fetch?: typeof fetch};

// This export substitutes a synthetic manifest and deterministic local feature
// vectors for the live workbook, its publication pointer and the embedding API.
export function loadWorkbookCatalogue(_cwd:string, _options:Options={}) {
 try {
  const manifest=manifestSchema.parse(demoCatalogue);
  if (new Set(manifest.documents.map(item=>item.document.row)).size!==manifest.documents.length||
    manifest.documents.some(item=>item.documentHash!==catalogueDocumentHash(item.document)||
    item.vector.length!==manifest.dimensions||!item.vector.some(v=>v!==0))) throw Error('catalogue_source_changed');
  const byRow=new Map(manifest.documents.map(item=>[item.document.row,item]));
  const controlledReply=createControlledCatalogueReply(manifest,languagePacks);
  if (!controlledReply) return undefined;
  return {
   sourceSha256:manifest.sourceSha256,
   renderReply:(input:ControlledCatalogueReplyInput)=>controlledReply?.(input),
   getDocument:(row:number)=>byRow.get(row)?.document,
   resolveReference:(reference:string)=>{
    const name=normalizePublicProductName(reference);
    if(name.length<2||name.length>300||!/[\p{L}]{2}/u.test(name))return [];
    const same=manifest.documents.filter(item=>normalizePublicProductName(item.document.publicName)===name);
    return (same.length?same:manifest.documents.filter(item=>normalizePublicProductName(item.document.publicName).includes(name))).map(item=>item.document);
   },
   async retrieve(message:string,anchor?:CatalogueAnchor,recentTurns:readonly string[]=[],requestedType?:KnownCatalogueProductType):Promise<CatalogueCandidates>{
    const documents=requestedType?manifest.documents.filter(item=>compareCatalogueProductType(item.document,requestedType).status==='match'):manifest.documents;
    if(!documents.length)return {candidates:[]};
    const activeProduct=anchor?.sourceSha256===manifest.sourceSha256?documents.find(item=>item.document.row===anchor.row)?.document:undefined;
    const exact=documents.filter(item=>normalizePublicProductName(message).includes(normalizePublicProductName(item.document.publicName)));
    const contextual=exact.length?[]:recentTurns.slice(-12).filter(line=>line.startsWith('Customer: ')).reverse()
      .map(line=>documents.filter(item=>normalizePublicProductName(line.slice(10,4106)).includes(normalizePublicProductName(item.document.publicName))))
      .find(rows=>rows.length)??[];
    let ranked=exact;
    if(!ranked.length){
     try{
        const query=sampleVector(message),qNorm=Math.hypot(...query);
     if(!qNorm)throw Error('catalogue_embedding_invalid');
     const score=(vector:readonly number[])=>vector.reduce((sum,value,index)=>sum+value*query[index]!,0)/(qNorm*Math.hypot(...vector));
     ranked=[...documents].sort((a,b)=>score(b.vector)-score(a.vector)||a.document.row-b.document.row).slice(0,8);
     }catch(error){
      if(activeProduct||contextual.length)return {candidates:[...new Map([...(activeProduct?[activeProduct]:[]),...contextual.map(item=>item.document)].map(doc=>[doc.row,doc])).values()],
        ...(activeProduct?{activeProduct}:{}),retrievalUnavailable:true};
      throw error;
     }
    }
    const candidates=[...new Map([...contextual.map(item=>item.document),...(activeProduct?[activeProduct]:[]),...ranked.map(item=>item.document)].map(doc=>[doc.row,doc])).values()].slice(0,9);
    return {candidates,...(activeProduct?{activeProduct}:{})};
   },
   evidence(input:Omit<Parameters<typeof makeCatalogueEvidence>[0],'sourceSha256'|'document'>&{row:number}){
    const document=byRow.get(input.row)?.document;if(!document)throw Error('catalogue_selection_unavailable');
    const {row:_row,...rest}=input;return makeCatalogueEvidence({...rest,document,sourceSha256:manifest.sourceSha256});
   },
  };
 }catch{return undefined;}
}
export function validateWorkbookCatalogueEvidence(value:unknown,cwd=process.cwd(),now=new Date()):EvidenceValidation{
 try{
  const proof=parseCatalogueEvidence(value),source=loadWorkbookCatalogue(cwd),document=source?.getDocument(proof.document.row);
  if(!document||source?.sourceSha256!==proof.sourceSha256||catalogueDocumentHash(document)!==proof.documentHash||
   Date.parse(proof.checkedAt)>now.getTime()+5000||now.getTime()-Date.parse(proof.checkedAt)>120000)throw Error('catalogue_source_changed');
  return {status:'valid',validatedAt:now.toISOString(),factFingerprint:proof.textHash};
 }catch{return {status:'stale',validatedAt:now.toISOString(),reason:'facts_changed'};}
}
