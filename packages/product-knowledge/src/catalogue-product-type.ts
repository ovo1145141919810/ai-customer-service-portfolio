import type {CatalogueDocument} from './workbook-catalogue-contracts.js';

export const catalogueProductTypes=['moisturiser','cream_mask','cleanser','toner','serum','sunscreen'] as const;
export type KnownCatalogueProductType=typeof catalogueProductTypes[number];
export type CatalogueProductType=KnownCatalogueProductType|'unknown';
type Source=Pick<CatalogueDocument,'publicName'|'facts'>;
export interface CatalogueProductTypeEvidence {
  readonly field:'publicName'|'benefits'|'usage';
  readonly text:string;
  readonly matchedType:KnownCatalogueProductType;
}
export interface CatalogueProductTypeClassification {
  readonly type:CatalogueProductType;
  readonly evidence:readonly CatalogueProductTypeEvidence[];
}

// Literal product formats in approved public text; benefit words alone never establish a format.
const formats:Readonly<Record<KnownCatalogueProductType,RegExp>>={
  moisturiser:/\bmoisturi[sz]er\b|\bmoisturi[sz]ing\s+(?:(?:face|facial)\s+)?cream\b(?!\s+mask\b)|保湿(?:面霜|霜|乳液)/iu,
  cream_mask:/\bcream\s+mask\b|乳霜面膜/iu,
  cleanser:/\bcleanser\b|\bcleansing\s+(?:milk|gel|foam)\b|洁面|洗面奶/iu,
  toner:/\btoner\b|爽肤水/iu,
  serum:/\bserum\b|精华(?:液|露|素)/iu,
  sunscreen:/\bsun\s*screen\b|防晒(?:霜|乳|液)/iu,
};
const indirect=/\b(?:not|like|after|before|contains?|containing)\b|不是|并非|类似|如同|含有|蕴含|之后|之前|搭配/iu;

export function classifyCatalogueProductType(document:Source):CatalogueProductTypeClassification {
  const evidence:CatalogueProductTypeEvidence[]=[];let contradicted=false;
  function read(field:CatalogueProductTypeEvidence['field'],text:string|undefined){
    if(!text)return;
    let declaration=text.normalize('NFKC').trim();
    if(field==='usage'){
      const useAs=/^(?:use\s+(?:(?:this|the)\s+product\s+)?as\s+(?:an?\s+)?|(?:本品|本产品)?可?作为)(.+)/iu.exec(declaration);
      if(!useAs)return;
      declaration=useAs[1]!.split(/\b(?:before|after|then)\b|[。.;；，,]/iu)[0]!;
    }else if(field==='benefits')declaration=declaration.split(/[。.;；，,]/u)[0]!;
    if(/^(?:(?:this(?:\s+product)?|it)\s+is\s+)?(?:not\b|不是|并非)/iu.test(declaration)&&
      catalogueProductTypes.some(type=>formats[type].test(declaration)))contradicted=true;
    if(indirect.test(declaration))return;
    for(const type of catalogueProductTypes)if(formats[type].test(declaration))evidence.push({field,text,matchedType:type});
  }
  read('publicName',document.publicName);read('benefits',document.facts.benefits);read('usage',document.facts.usage);
  const types=new Set(evidence.map(item=>item.matchedType));
  return {type:!contradicted&&types.size===1?evidence[0]!.matchedType:'unknown',evidence};
}

export function compareCatalogueProductType(document:Source,requestedType:CatalogueProductType):CatalogueProductTypeClassification&{
  readonly status:'match'|'mismatch'|'unknown';
}{
  const result=classifyCatalogueProductType(document);
  return {...result,status:requestedType==='unknown'||result.type==='unknown'?'unknown':result.type===requestedType?'match':'mismatch'};
}
