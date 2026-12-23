import type {ReplyLanguage} from "./contracts.js";
import {parseSalesInquiry,type SalesInquiry} from "./sales-inquiry.js";

const TEXT={
  zh:{thanks:"收到",quantity:(n:string)=>`您正在考虑采购约${n}件产品`,time:(n:number,u:string)=>`期望${n}${u}内交付`,
    destination:(s:string)=>`收货地为${s}`,budget:"预算暂不设限",spec:(s:string)=>`按您提到的${s}规格筛选`,
    catalog:"产品目录中有这些型号可进一步了解：",pack:"您希望每件采用什么包装规格？",choose:"您想先了解哪一款？",
    one:"您想先了解这款产品的哪方面信息？",commercial:"具体供货数量、交期和配送安排，需要按最终选定的型号进一步确认。"},
  en:{thanks:"Thanks",quantity:(n:string)=>`you’re considering about ${n} units`,time:(n:number,u:string)=>`your requested timeframe is ${n} ${u}`,
    destination:(s:string)=>`the delivery destination is ${s}`,budget:"you have not set a budget limit",spec:(s:string)=>`I’ve narrowed the catalog to the ${s} size you mentioned`,
    catalog:"Here are some models in the product catalog to explore:",pack:"What pack size would you like for each unit?",choose:"Which model would you like to explore first?",
    one:"What would you like to know about this model first?",commercial:"Supply quantity, lead time and delivery arrangements need confirmation for the model you select."},
  ms:{thanks:"Terima kasih",quantity:(n:string)=>`anda sedang mempertimbangkan kira-kira ${n} unit`,time:(n:number,u:string)=>`tempoh yang anda harapkan ialah ${n} ${u}`,
    destination:(s:string)=>`destinasi penghantaran ialah ${s}`,budget:"anda belum menetapkan had bajet",spec:(s:string)=>`pilihan katalog ditapis mengikut saiz ${s} yang anda nyatakan`,
    catalog:"Berikut beberapa model dalam katalog produk untuk diteliti:",pack:"Apakah saiz pembungkusan yang anda inginkan bagi setiap unit?",choose:"Model manakah yang anda ingin ketahui dahulu?",
    one:"Apakah maklumat tentang model ini yang anda ingin ketahui dahulu?",commercial:"Kuantiti bekalan, tempoh siap dan penghantaran perlu disahkan mengikut model yang dipilih."},
} as const;

export function renderInquiryAcknowledgement(inquiry:SalesInquiry,locale:ReplyLanguage):string {
  const text=TEXT[locale],parts:string[]=[];
  if(inquiry.quantity)parts.push(text.quantity(new Intl.NumberFormat("en").format(inquiry.quantity)));
  if(inquiry.deadline){const units={zh:{days:"天",weeks:"周",months:"个月"},en:{days:"days",weeks:"weeks",months:"months"},ms:{days:"hari",weeks:"minggu",months:"bulan"}};
    parts.push(text.time(inquiry.deadline.value,units[locale][inquiry.deadline.unit]));}
  if(inquiry.destination){const country={zh:{Singapore:"新加坡",Malaysia:"马来西亚"},en:{Singapore:"Singapore",Malaysia:"Malaysia"},ms:{Singapore:"Singapura",Malaysia:"Malaysia"}};
    parts.push(text.destination(country[locale][inquiry.destination]));}
  if(inquiry.budgetUnrestricted)parts.push(text.budget);
  if(inquiry.specification)parts.push(text.spec(inquiry.specification));
  return parts.length?`${text.thanks}${locale==="zh"?"，":", "}${parts.join(locale==="zh"?"，":"; ")}${locale==="zh"?"。":"."}`:"";
}

export function selectSalesCandidates<T extends {readonly profile:{readonly publicName:string}}>(products:readonly T[],shortlist:boolean):T[] {
  if(!shortlist)return products.slice(0,8);
  const families=new Set<string>(),selected:T[]=[];
  for(const product of products){
    const family=product.profile.publicName.normalize("NFKC").toLowerCase().replace(/\d+(?:\.\d+)?\s*(?:ml|kg|gm|g|l)\b/giu,"").replace(/[\s-]+/gu," ").trim();
    if(!families.has(family)){families.add(family);selected.push(product);if(selected.length===2)break;}
  }
  return selected;
}

export function renderSalesCandidates(input:{readonly locale:ReplyLanguage;readonly names:readonly string[];readonly message:string;
 readonly broad:boolean;readonly specification?:string;readonly includeAcknowledgement?:boolean}):string {
  const text=TEXT[input.locale],current=parseSalesInquiry(input.message);
  return [input.includeAcknowledgement===false?"":renderInquiryAcknowledgement(current,input.locale),text.catalog,
    ...input.names.map((name,index)=>`${index+1}. ${name}`),renderSalesFollowup({...input,count:input.names.length})].filter(Boolean).join("\n\n");
}

export function renderSalesFollowup(input:{readonly locale:ReplyLanguage;readonly message:string;readonly count:number;
 readonly broad:boolean;readonly specification?:string}):string {
  const text=TEXT[input.locale],current=parseSalesInquiry(input.message);
  const commercial=current.quantity!==undefined||current.deadline!==undefined||current.destination!==undefined||current.budgetUnrestricted!==undefined;
  const question=input.broad&&commercial&&!input.specification?text.pack:input.count===1?text.one:text.choose;
  return [commercial?text.commercial:"",question].filter(Boolean).join("\n\n");
}
