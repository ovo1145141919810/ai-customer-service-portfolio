export interface SalesInquiry {
  readonly need?: "sunscreen" | "moisturizing" | "acne" | "brightening";
  readonly quantity?: number;
  readonly deadline?: {readonly value:number; readonly unit:"days"|"weeks"|"months"};
  readonly destination?: "Singapore" | "Malaysia";
  readonly budgetUnrestricted?: boolean;
  readonly specification?: string;
}

export function specificationFromNeeds(needs:readonly string[]):string|undefined {
  const values=needs.filter(need=>need.startsWith("specification:")&&isSalesSpecification(need.slice(14))).map(need=>need.slice(14));
  return new Set(values).size===1?values[0]:undefined;
}

export function isSalesSpecification(value:string):boolean {
  return /^(?:[1-9]\d{0,4}(?:\.\d{1,2})?|0\.\d{1,2})(?:ml|kg|g|l)$/u.test(value)&&Number.parseFloat(value)>0;
}

export function matchesSalesSpecification(name:string,specification:string):boolean {
  if(!isSalesSpecification(specification))return false;
  const normalized=name.normalize("NFKC").toLowerCase().replace(/\s/gu,"").replace(/(\d)gm\b/gu,"$1g");
  return new RegExp(`(?<![\\d.])${specification.replace(".","\\.")}(?![a-z])`,"u").test(normalized);
}

const NUMBER = "(?:[1-9]\\d{0,6}(?:,\\d{3})*|[一二两三四五六七八九十])";
const NUMBERS:Readonly<Record<string,number>>={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
const PRIVATE_LINE=/password|api[_ -]?key|Bearer\s|(?:supplier|factory|供应商|工厂|成分占比|配方比例)\s*[:：=]/iu;
const NEEDS=[
  ["sunscreen",/防晒|\bsunscreens?\b|\bsunblock\b|pelindung matahari/iu],
  ["moisturizing",/保湿|moisturi[sz]|pelembap/iu],
  ["acne",/痘|\bacne\b|jerawat/iu],
  ["brightening",/提亮|\bbrightening\b|pencerahan/iu],
] as const;
const number=(text:string)=>NUMBERS[text]??Number(text.replaceAll(",",""));
const clean=(text:string)=>text.slice(0,3000).split(/\r?\n/u).filter(line=>!PRIVATE_LINE.test(line)).join(" ").normalize("NFKC");
const quantities=(text:string)=>[...text.matchAll(new RegExp(`(?<![\\d.,])(${NUMBER})\\s*(万|千)?\\s*(units?|pcs?|pieces?|件|支|瓶|个(?!月|星期|小时|钟头)|buah|botol|tiub)(?![A-Za-z])`,"giu"))];
const quantityPrefix=(text:string,index:number)=>text.slice(0,index).split(/[，,。.;；!?？！\r\n]|\b(?:but|instead|tetapi|tapi)\b|但是|不过/iu).at(-1)!.slice(-60);
const quantityRejected=(prefix:string)=>/(?:不(?:要|需要|打算|想|计划)|别)\s*(?:再|采购|订购|购买|买|要)*\s*$|\b(?:do not|don't|not)\s+(?:(?:need|want|plan)(?:\s+to)?\s+)?(?:order\s*)?$|\b(?:tak|tidak|jangan)\s*(?:mahu|nak|perlu|perlukan|beli|pesan)?\s*$/iu.test(prefix);
const destinations=(text:string)=>[...text.matchAll(/新加坡|Singapore|Singapura|马来西亚|Malaysia/giu)].flatMap(match=>{
  const prefix=quantityPrefix(text,match.index!).replace(/(?:(?:新加坡|Singapore|Singapura|马来西亚|Malaysia)\s*(?:和|或|、|\b(?:or|and|atau|dan)\b)\s*)+$/iu,"");
  const rejection=prefix.match(/(?:不(?:去|要|是|用|需要|发(?:货|往)?)|别)\s*(?:再|发货|发往|配送|寄到|去|送到|运往|到|往)*\s*$|\b(?:do not|don't|not)\s+(?:(?:want|need)\s+to\s+)?(?:(?:ship|deliver|send)\s+)?(?:to\s+)?$|\b(?:jangan|tak|tidak|bukan)\s*(?:(?:perlu|mahu|nak)\s+)?(?:hantar\s+)?(?:ke\s+)?$/iu);
  if(rejection&&/(?:没说|没有说|并未说|没要求|不是|\b(?:did not say|didn't say|not saying|tidak kata|bukan))\s*$/iu.test(prefix.slice(0,rejection.index)))return [];
  return [{text:match[0],value:(/新加坡|Singapore|Singapura/iu.test(match[0])?"Singapore":"Malaysia") as NonNullable<SalesInquiry["destination"]>,rejected:rejection!==null}];
});

export function parseSalesInquiry(message:string):SalesInquiry {
  const text=clean(message), result:{-readonly [K in keyof SalesInquiry]:SalesInquiry[K]}={};
  const needs=NEEDS.filter(([,pattern])=>pattern.test(text));
  if(needs.length===1)result.need=needs[0]![0];
  for(const match of quantities(text)){
    const before=text.slice(Math.max(0,match.index!-35),match.index);
    const cue=/需要|考虑|预计|打算|计划|想买|采购|改为|改成|换成|\b(?:need|consider|plan|order|change|make it|mahu|nak|perlukan|bercadang|tukar)\b/iu.test(before);
    const short=text.replace(match[0],"").replace(/大概|约|around|about|please|sahaja|[\p{P}\p{Z}]/giu,"").length===0;
    const negative=quantityRejected(quantityPrefix(text,match.index!));
    const value=number(match[1]!)*(match[2]==="万"?10000:match[2]==="千"?1000:1);
    if((cue||short)&&!negative&&Number.isSafeInteger(value)&&value>0&&value<=10_000_000)result.quantity=value;
  }
  for(const match of text.matchAll(new RegExp(`(${NUMBER})\\s*(?:个)?\\s*(months?|weeks?|days?|bulan|minggu|hari|月|周|天)`,"giu"))){
    const nearby=text.slice(Math.max(0,match.index!-25),match.index!+match[0].length+2);
    if(/工期|交期|希望|计划|期限|时间|还是|内|within|\bin\b|dalam|deadline|lead time/iu.test(nearby)){
      const value=number(match[1]!);
      if(value>0&&value<=365)result.deadline={value,unit:/month|bulan|月/iu.test(match[2]!)?"months":/week|minggu|周/iu.test(match[2]!)?"weeks":"days"};
    }
  }
  const capacity=[...text.matchAll(/(?<![\d.])(\d{1,5}(?:\.\d{1,2})?)\s*(ml|kg|gm|g|l)(?![A-Za-z])/giu)]
    .filter(match=>{
      const before=text.slice(Math.max(0,match.index!-30),match.index);
      return !/(?:不要|不用|不是|不选|不考虑|\bnot|\bavoid|\bexcluding|\bbukan|\bjangan|\btidak mahu|\btak mahu|\bkecuali)\s*$/iu.test(before)&&
        !/\d\s*(?:(?:ml|kg|gm|g|l)\s*)?(?:[-–~至]|\bto\b|\bhingga\b|\bsampai\b)\s*$/iu.test(before);
    });
  const sizes=[...new Set(capacity.map(match=>`${Number(match[1])}${match[2]!.toLowerCase().replace("gm","g")}`))];
  if(sizes.length===1&&Number.parseFloat(sizes[0]!)>0)result.specification=sizes[0]!;
  if(/预算|budget|bajet/iu.test(text))result.budgetUnrestricted=/预算(?:暂)?(?:不设(?:上限|限)?|不限)|不(?:用|需)(?:再|暂时)?考虑预算|no budget limit|any budget|unlimited budget|tanpa had bajet|bajet tanpa had/iu.test(text);
  const shipping=/发货|发往|配送|寄到|收货|改到|\b(?:ship|shipping|deliver|delivery|hantar|penghantaran|tukar)\b/iu.test(text);
  for(const destination of destinations(text)){
    if(destination.rejected){
      if(result.destination===destination.value)delete result.destination;
    }else if(shipping||text.trim()===destination.text)result.destination=destination.value;
  }
  return result;
}

export function readSalesInquiry(message:string,context:readonly string[]=[]):SalesInquiry {
  let result:SalesInquiry={};
  for(const text of [...context.filter(value=>value.startsWith("Customer: ")).slice(-6).map(value=>value.slice(10)),message]){
    const next=parseSalesInquiry(text);
    if(next.need&&result.need&&next.need!==result.need)result={};
    if(next.specification===undefined&&/\d\s*(?:ml|kg|gm|g|l)(?![A-Za-z])/iu.test(text)){
      const {specification:previous,...remaining}=result;
      result=remaining;
    }
    if(next.quantity===undefined&&quantities(clean(text)).some(match=>quantityRejected(quantityPrefix(clean(text),match.index!)))){
      const {quantity:previous,...remaining}=result;
      result=remaining;
    }
    if(destinations(clean(text)).some(destination=>destination.rejected&&destination.value===result.destination)){
      const {destination:previous,...remaining}=result;
      result=remaining;
    }
    result={...result,...next};
  }
  return result;
}
