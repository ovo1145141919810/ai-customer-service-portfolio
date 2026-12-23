import {z} from 'zod';
import {catalogueDocumentHash,catalogueDocumentSchema,catalogueIntent,type CatalogueDocument,type CatalogueIntent} from './workbook-catalogue-contracts.js';
import { demoCatalogue, languagePacks } from './sample-catalogue.js';

const hash=z.string().regex(/^[a-f0-9]{64}$/u);
const field=z.enum(['benefits','ingredients','usage','suitability']);
type Field=z.infer<typeof field>;
type Locale='zh'|'en'|'ms';
type Translation={field:Field;source:string;ms?:string;en?:string};
const translatedText=z.string().trim().min(1).max(2000).refine(text=>!/[\p{Script=Han}\u0000-\u001f]|https?:\/\/|www\./u.test(text));
const manifestSchema=z.object({schemaVersion:z.literal(1),sourceSha256:hash,
 documents:z.array(z.object({document:catalogueDocumentSchema,documentHash:hash})).min(1).max(3000)});
const pendingSchema=z.object({question:z.string().trim().min(1).max(350),status:z.string(),productName:z.string().optional(),
 catalogueRow:z.number().int().optional(),catalogueIntent:catalogueIntent.optional()});
const inputSchema=z.object({locale:z.enum(['zh','en','ms']),selections:z.array(z.object({document:catalogueDocumentSchema,
 requested:z.array(catalogueIntent).min(1).max(5).refine(values=>new Set(values).size===values.length)})).min(1).max(8),
 pendingParts:z.array(pendingSchema).max(8).optional()});
export interface ControlledCatalogueReplyInput {
 readonly locale:Locale;
 readonly selections:readonly {readonly document:CatalogueDocument;readonly requested:readonly CatalogueIntent[]}[];
 readonly pendingParts?:readonly {readonly question:string;readonly status:string;readonly productName?:string;
  readonly catalogueRow?:number;readonly catalogueIntent?:CatalogueIntent}[];
}
export type ControlledCatalogueReply=(input:ControlledCatalogueReplyInput)=>{text:string;translations:Translation[]}|undefined;
const copy={
 zh:{recommendation:'可以先看看',labels:{benefits:'功效',ingredients:'重点成分',usage:'用法',suitability:'适用范围'},
  missing:'现有目录资料未列明。',usageMissing:'现有资料未列明具体用法、每次用量或每天使用次数。',ingredients:'以上为目录列出的重点成分，并非完整成分表。',pending:{
   benefits:'你问到的功效细节，我会请产品同事核实。',ingredients:'你问到的成分细节，我会请产品同事核实。',
   usage:'你问到的具体用法，我会请产品同事核实。',suitability:'你问到的适用情况，我会请产品同事核实。'}},
 en:{recommendation:'You could consider',labels:{benefits:'Benefits',ingredients:'Highlighted ingredients',usage:'Directions',suitability:'Suitability'},
  missing:'Not listed in the available catalogue information.',usageMissing:'Directions, amount and daily frequency are not specified in the available information.',ingredients:'These are highlighted ingredients from the catalogue, not a complete ingredient list.',
  pending:{benefits:'I will ask the product team to check the benefit details you asked about.',
   ingredients:'I will ask the product team to check the ingredient details you asked about.',
   usage:'I will ask the product team to check the directions you asked about.',
   suitability:'I will ask the product team to check the suitability details you asked about.'}},
 ms:{recommendation:'Boleh pertimbangkan',labels:{benefits:'Manfaat',ingredients:'Bahan yang diketengahkan',usage:'Cara penggunaan',suitability:'Kesesuaian'},
  missing:'Belum dinyatakan dalam maklumat katalog yang ada.',usageMissing:'Maklumat yang ada belum menyatakan cara penggunaan, sukatan atau kekerapan harian.',ingredients:'Ini ialah bahan yang diketengahkan dalam katalog, bukan senarai ramuan penuh.',
  pending:{benefits:'Saya akan minta pasukan produk menyemak butiran manfaat yang anda tanyakan.',
   ingredients:'Saya akan minta pasukan produk menyemak butiran ramuan yang anda tanyakan.',
   usage:'Saya akan minta pasukan produk menyemak cara penggunaan yang anda tanyakan.',
   suitability:'Saya akan minta pasukan produk menyemak kesesuaian produk yang anda tanyakan.'}},
};
const binding=(key:string,text:string)=>JSON.stringify([key,text]);

export function createControlledCatalogueReply(source:unknown,packs:{ms?:unknown;en?:unknown}={}):ControlledCatalogueReply|undefined{
 try{
  const manifest=manifestSchema.parse(source),documents=new Map(manifest.documents.map(item=>[item.document.row,item]));
  if(documents.size!==manifest.documents.length||manifest.documents.some(item=>item.documentHash!==catalogueDocumentHash(item.document)))return undefined;
  const translations=new Map<'ms'|'en',Map<string,Translation>>();
  for(const locale of ['ms','en'] as const){
   if(packs[locale]===undefined)continue;
   const translation=z.object({field,source:z.string().min(1).max(1200),[locale]:translatedText}).strict();
   const pack=z.object({schemaVersion:z.literal(1),sourceSha256:hash,documents:z.record(z.string(),hash),
    translations:z.array(translation).min(1).max(12000)}).strict().parse(packs[locale]);
   if(pack.sourceSha256!==manifest.sourceSha256||Object.keys(pack.documents).length!==documents.size)return undefined;
   const bound=new Map(pack.translations.map(item=>[binding(item.field as string,item.source as string),item as Translation]));
   if(bound.size!==pack.translations.length)return undefined;
   const needed=new Set<string>();
   for(const item of manifest.documents){
    if(pack.documents[item.document.row]!==item.documentHash)return undefined;
    for(const [key,text] of Object.entries(item.document.facts)){
     if(text===undefined)continue;
     const id=binding(key,text);needed.add(id);if(!bound.has(id))return undefined;
    }
   }
   if(needed.size!==bound.size)return undefined;
   translations.set(locale,bound);
  }
  return input=>{
   try{
    const value=inputSchema.parse(input),selected=new Map(value.selections.map(item=>[item.document.row,item]));
    if(selected.size!==value.selections.length||value.locale!=='zh'&&!translations.has(value.locale))return undefined;
    const language=copy[value.locale],parts:string[]=[],used:Translation[]=[];
    for(const selection of value.selections){
     const stored=documents.get(selection.document.row);
     if(!stored||stored.documentHash!==catalogueDocumentHash(selection.document))return undefined;
     const document=stored.document,lines=[selection.requested.includes('recommendation')?
      `${language.recommendation} ${document.publicName}`:document.publicName];
     const requested=[...new Set(selection.requested.map(intent=>intent==='recommendation'?'benefits':intent))];
     for(const key of requested){
      const sourceText=document.facts[key];let text=sourceText;
      if(sourceText&&value.locale!=='zh'){
       const translated=translations.get(value.locale)!.get(binding(key,sourceText));
       text=translated?.[value.locale];if(!text)return undefined;
       used.push({...translated!});
      }
      lines.push(`${language.labels[key]}: ${text??(key==='usage'?language.usageMissing:language.missing)}`);
      if(key==='ingredients'&&sourceText)lines.push(language.ingredients);
     }
     parts.push(lines.join('\n'));
    }
    const pending=(value.pendingParts??[]).filter(part=>part.status==='needs_human'||part.status==='temporarily_unavailable');
    if(pending.length){
     const questions:string[]=[],seen=new Set<string>();
     for(const part of pending){
      const selection=part.catalogueRow?selected.get(part.catalogueRow):undefined;
      if(!selection||!part.catalogueIntent||!selection.requested.includes(part.catalogueIntent))return undefined;
      const key=part.catalogueIntent==='recommendation'?'benefits':part.catalogueIntent,id=binding(String(selection.document.row),key);
      if(seen.has(id))continue;seen.add(id);
      questions.push(`- ${selection.document.publicName}: ${language.pending[key]}`);
     }
     parts.push(questions.join('\n'));
    }
    return {text:parts.join('\n\n'),translations:used};
   }catch{return undefined;}
  };
 }catch{return undefined;}
}

export function loadControlledCatalogueReply(_cwd:string):ControlledCatalogueReply|undefined{
  return createControlledCatalogueReply(demoCatalogue,languagePacks);
}
