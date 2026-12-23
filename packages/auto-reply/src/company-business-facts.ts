import { createHash } from "node:crypto";

// Synthetic example facts. Nothing in this module represents a real supplier.
export const companyBusinessFacts = [
  {
    "topic": "company:overview",
    "url": "https://example.org/overview",
    "reply": {
      "zh": "示例工作室提供虚构的护肤品目录。",
      "en": "Example Studio maintains a fictional skin care catalogue.",
      "ms": "Example Studio menyediakan katalog penjagaan kulit rekaan."
    },
    "questions": {
      "zh": [
        "介绍一下示例工作室"
      ],
      "en": [
        "what does example studio do"
      ],
      "ms": [
        "apakah example studio"
      ]
    }
  },
  {
    "topic": "company:services",
    "url": "https://example.org/services",
    "reply": {
      "zh": "我们提供产品目录咨询。",
      "en": "We answer questions about our sample catalogue.",
      "ms": "Kami menjawab soalan tentang katalog contoh."
    },
    "questions": {
      "zh": [
        "你们提供什么服务"
      ],
      "en": [
        "what services do you offer"
      ],
      "ms": [
        "apa perkhidmatan anda"
      ]
    }
  }
] as const;
const servicesPage = "https://example.org/services";
const aboutPage = "https://example.org/about";
export const companyBusinessSourceStamp = Object.freeze({
  sourceVersion: "sample-company-services-v1",
  sourceHash: createHash("sha256").update(JSON.stringify({ servicesPage, aboutPage, facts: companyBusinessFacts }), "utf8").digest("hex"),
  verifiedAt: "2024-01-01T00:00:00.000Z",
  expiresAt: "2099-01-01T00:00:00.000Z",
});
export const companyProcessSource = Object.freeze({
  page: "https://example.org/process",
  verifiedAt: companyBusinessSourceStamp.verifiedAt,
});
export const companyProcessFact = {
  "topic": "company:process",
  "url": "https://example.org/process",
  "reply": {
    "zh": "请选择一个类别，然后核对产品资料。",
    "en": "Pick a category and check the product reference.",
    "ms": "Pilih kategori dan semak rujukan produk."
  }
} as const;
export const companyDialogueFacts = [...companyBusinessFacts,companyProcessFact] as const;
export const companyDialogueTopics = ["company:overview","company:services","company:process"] as const;
export const companyDialogueSourceStamp = Object.freeze({
  sourceVersion: "sample-company-process-v1",
  sourceHash: createHash("sha256").update(JSON.stringify({
    previousSource: companyBusinessSourceStamp,
    processSource: companyProcessSource,
    facts: companyDialogueFacts,
  }), "utf8").digest("hex"),
  verifiedAt: companyProcessSource.verifiedAt,
  expiresAt: companyBusinessSourceStamp.expiresAt,
});
export function companyDialogueSourceStampFor(value:{sourceVersion:string;sourceHash:string;expiresAt:string}) {
  return [companyBusinessSourceStamp,companyDialogueSourceStamp,companyCompleteSourceStamp]
    .find(stamp=>stamp.sourceVersion===value.sourceVersion&&stamp.sourceHash===value.sourceHash&&stamp.expiresAt===value.expiresAt);
}
const companySubjectZh = "(?:你们?(?: *公司| *这边)?|贵公司|sandbox(?: *公司| *这边)?|公司)";
const companyScopeZh = "(?:业务|服务|工作|项目)";
const companySubjectEn = "(?:you|your company|sandbox|your team)";
const companyScopeEn = "(?:services?|business(?: activities)?|projects?|work)";
const popularityZh = "(?:最近|目前|现在)?(?:比较|最)?(?:畅销|热卖|好卖|卖得好|卖得最好|销量最好)";

// Match the meaning-bearing parts of a complete question, including ordinary conversational introductions.
export const publicBusinessQuestionPatterns = {
  company_services: {
    zh: [
      "^(?:(?:你好|您好|哈喽) *)?(?:(?:请问|问一下|想问下|麻烦) *)?",
      "(?:(?:我)?(?:现在)?(?:想|需要|希望)(?:先)?(?:了解(?:一下)?|知道|问(?:一下|下)?|(?:你|您)(?:来)?(?:回答我|告诉我)) *)?",
      `(?:${companySubjectZh} *(?:(?:主要|平时|目前|现在) *)?(?:(?:能|可以|会|都能|都可以) *)?`,
      `(?:做|提供|开展|承接|有) *(?:什么|哪些|哪几种|哪几类)(?: *(?:类型的?|类|样的?))? *${companyScopeZh}`,
      `|${companySubjectZh}(?: *的)? *(?:主要)?(?:业务|服务)(?:范围|内容)? *(?:是什么|是哪些|有哪些|都有些什么))`,
      "(?:呀|啊|呢|吗|嘛)?$",
    ].join(""),
    en: [
      "^(?:(?:hi|hello|hey) )?(?:(?:please|(?:can|could|would) you (?:please )?(?:tell me|explain)|i(?: would|['’]d) like to (?:know|understand)|i want to know) )?",
      `(?:what(?: kind(?:s)? of| types? of)? ${companyScopeEn} (?:(?:do|does|can|could) ${companySubjectEn} (?:offer|provide|handle|do)|${companySubjectEn} (?:offers?|provides?|handles?|do|does))`,
      `|what(?: kind(?:s)? of| types? of)? (?:work|business) (?:can|do|does) ${companySubjectEn} do)(?: please)?$`,
    ].join(""),
    ms: [
      "^(?:(?:hai|helo|assalamualaikum) )?(?:(?:boleh(?:kah)? (?:anda )?(?:terangkan|beritahu(?: saya)?)|saya (?:nak|mahu|ingin) (?:tahu|tanya|faham)) )?",
      "(?:(?:apa(?:kah)? )?(?:jenis )?(?:perkhidmatan|servis) (?:apa )?yang (?:sandbox|syarikat anda|anda) (?:tawarkan|sediakan)",
      "|(?:sandbox|syarikat anda|anda) (?:buat|tawarkan|sediakan) (?:kerja|perkhidmatan|servis|bisnes) apa)(?: ya| ye)?$",
    ].join(""),
  },
  popularity: {
    zh: [
      "^(?:(?:你好|您好|哈喽) *)?(?:根据你(?:所)?(?:了解|知道)的 *)?(?:(?:请问|麻烦|请) *)?",
      "(?:(?:你们|你|您)?(?:能不能|可不可以|能|可以) *)?(?:(?:帮我|给我|推荐给我) *)?",
      `(?:推荐|介绍|选|挑)(?:一下)? *(?:一|两|二|三|几)?(?:款|种|个)? *(?:(?:你们|公司|sandbox)(?:的)? *)?${popularityZh}(?:的)? *产品(?:呀|啊|呢|吗|嘛)?$`,
    ].join(""),
    en: [
      "^(?:(?:hi|hello|hey) )?(?:(?:can|could|would) you(?: please)? )?(?:please )?",
      "(?:recommend|suggest) (?:me )?(?:one of )?(?:a |an |some |the |your )?",
      "(?:best[ -]selling|top[ -]selling|most popular|popular) products?(?: for me| please)?$",
    ].join(""),
    ms: [
      "^(?:(?:hai|helo) )?(?:(?:boleh(?:kah)?|tolong) )?(?:anda |awak )?",
      "(?:cadangkan|syorkan|rekomen|saran(?:kan)?) (?:saya )?(?:satu |beberapa )?",
      "produk(?: anda)? (?:yang )?(?:(?:paling|sangat) )?laris(?: anda| ya| tak)?$",
    ].join(""),
  },
} as const;

const publicBusinessQuestions = Object.entries(publicBusinessQuestionPatterns).flatMap(([intent, patterns]) =>
  (["zh","en","ms"] as const).map(locale=>({intent,locale,pattern:new RegExp(patterns[locale],"u")})));

export function matchPublicBusinessQuestion(question:string,intent:keyof typeof publicBusinessQuestionPatterns){
  return publicBusinessQuestions.find(entry=>entry.intent===intent&&entry.pattern.test(question))?.locale;
}

export const companySupplementalFacts = [
  {
    "topic": "company:values",
    "url": "https://example.org/services",
    "reply": {
      "zh": "我们重视清晰、可核实的答复。",
      "en": "We aim to give clear, verifiable answers.",
      "ms": "Kami mengutamakan jawapan yang jelas dan boleh disahkan."
    },
    "questions": {
      "zh": [
        "你们的理念是什么"
      ],
      "en": [
        "what are your values"
      ],
      "ms": [
        "apakah nilai anda"
      ]
    }
  },
  {
    "topic": "company:product-scale",
    "url": "https://example.org/services",
    "reply": {
      "zh": "演示只包含少量虚构产品。",
      "en": "This example includes a small selection of fictional products.",
      "ms": "Contoh ini mengandungi beberapa produk rekaan sahaja."
    },
    "questions": {
      "zh": [
        "有多少产品"
      ],
      "en": [
        "how many products are there"
      ],
      "ms": [
        "berapa banyak produk"
      ]
    }
  }
] as const;
// Only split on question boundaries and connectors that introduce a commercial question.
export const projectClauseSeparator = String.raw`[!?。.;\r\n]+| +(?:and|also|dan|serta) +(?=(?:what(?: is|['’]s)|how long|berapa)(?: |$))|[,，] *(?=(?:起订量|最低起订量|交期|交货期|生产周期))`;
export const companyProjectPatterns = {
  zh: {
    cleanser: "^(?:(?:我想|想)(?:做|开发)(?:自己的|自有)(?:洁面|洗面奶)品牌 +(?:请问 *)?(?:你们|sandbox)? *(?:能|可以|能不能|可不可以)(?:帮忙|帮我|协助)?研发(?:和|及|与)(?:做|设计)?包装|(?:你们|sandbox)? *(?:能|可以|能不能|可不可以)(?:帮忙|帮我|协助)?(?:研发|做)(?:洁面|洗面奶)) *(?:吗|嘛|呢)?$",
    service: "^(?:我想(?:做|开发)(?:自己的|自有)(?:护肤|化妆品)?品牌 +)?(?:请问 *)?(?:你们|sandbox)? *(?:能|可以|能不能|可不可以)(?:帮忙|帮我|协助)?(?:研发(?:和|及|与)(?:做|设计)?包装|(?:做|设计)包装|做自己的(?:护肤|化妆品)?品牌) *(?:吗|嘛|呢)?$",
    moq: "^(?:请问 *)?(?:最低)?起订量 *(?:是|要|有)?多少(?:瓶|件|个)?(?:呢|啊|呀|吗)?$",
    lead: "^(?:请问 *)?(?:交期|交货期|生产周期) *(?:是|要|有|大约)?(?:多久|多长|多少天|多少|多长时间)(?:呢|啊|呀|吗)?$",
    "moq-lead": "^(?:请问 *)?(?:(?:最低)?起订量 *(?:和|及|与|还有|以及) *(?:交期|交货期|生产周期)|(?:交期|交货期|生产周期) *(?:和|及|与|还有|以及) *(?:最低)?起订量) *(?:分别)?(?:是|要|有)?(?:多少|多久)(?:呢|啊|呀|吗)?$",
  },
  en: {
    cleanser: "^(?:(?:i want to|i['’]d like to) (?:start|make|develop|launch) (?:my own|a) (?:facial )?cleanser brand (?:can|could) (?:you|sandbox) (?:help(?: me)? (?:with )?)(?:r&d|development|formulation) and packaging|(?:can|could) (?:you|sandbox) (?:help(?: me)? )?develop(?: and package)? (?:my own|my|a) (?:facial )?cleanser)(?: please)?$",
    service: "^(?:can|could|do) (?:you|sandbox) (?:help(?: me)? (?:with )?|offer )?(?:r&d and packaging|(?:development|formulation) and packaging|develop and package (?:my|a) product)(?: please)?$",
    moq: "^(?:(?:what(?: is|['’]s)|how much is) )?(?:the |your )?(?:moq|minimum order(?: quantity)?)(?: please)?$",
    lead: "^(?:(?:what(?: is|['’]s)|how long is) )?(?:the |your )?(?:lead time|production time|turnaround time)(?: please)?$",
    "moq-lead": "^(?:what (?:are|is) |what['’]s )?(?:the |your )?(?:moq|minimum order(?: quantity)?) (?:and|&) (?:the |your )?(?:lead time|production time|turnaround time)(?: please)?$",
  },
  ms: {
    cleanser: "^(?:saya nak buat jenama pencuci muka sendiri boleh(?:kah)? (?:anda )?(?:bantu )?buat r&d dan pembungkusan|boleh(?:kah)? (?:anda )?(?:bantu )?bangunkan(?: dan bungkus)? pencuci muka)$",
    service: "^(?:boleh(?:kah)? (?:anda )?(?:bantu )?)(?:buat r&d dan pembungkusan|bangunkan produk dan buat pembungkusan)$",
    moq: "^(?:berapa(?:kah)? )?(?:moq|tempahan minimum|minimum tempahan|kuantiti pesanan minimum)(?: untuk projek ini)?$",
    lead: "^(?:(?:berapa lama|berapa(?:kah)?|apa(?:kah)?) )?(?:tempoh pengeluaran|tempoh siap|tempoh penghantaran)(?: untuk projek ini)?$",
    "moq-lead": "^(?:berapa(?:kah)? |apa(?:kah)? )?(?:moq|tempahan minimum|minimum tempahan|kuantiti pesanan minimum) (?:dan|serta) (?:tempoh pengeluaran|tempoh siap|tempoh penghantaran)(?: untuk projek ini)?$",
  },
} as const;

export const companyProjectSubjects = ["project","cleanser"] as const;
export const companyProjectChecks = ["moq","lead","moq-lead"] as const;
export const companyProjectTopics = companyProjectSubjects.flatMap(subject => companyProjectChecks.map(check => `company:${subject}-${check}`));

const projectWording = {
  zh: {
    product: "产品", cleanser: "洁面产品", moq: "起订量", lead: "交期", "moq-lead": "起订量和交期",
    service: (product:string) => `可以呀，我们可以帮你研发自有品牌的${product}，也能协助找包材、设计包装和标签。`,
    handoff: (details:string) => `${details}要看项目规格和包装，我已请项目同事帮你核实。`,
    followUp: "你已经有想做的容量或包装样式了吗？",
  },
  en: {
    product: "product", cleanser: "facial cleanser", moq: "minimum order quantity", lead: "lead time", "moq-lead": "minimum order quantity and lead time",
    service: (product:string) => `Yes, we can help develop a ${product} for your own brand, source packaging, and design the packaging and labels.`,
    handoff: (details:string) => `I’ve asked our project team to confirm the ${details} based on your specifications and packaging.`,
    followUp: "Do you already have a pack size or style in mind?",
  },
  ms: {
    product: "produk", cleanser: "pencuci muka", moq: "kuantiti pesanan minimum", lead: "tempoh pengeluaran", "moq-lead": "kuantiti pesanan minimum dan tempoh pengeluaran",
    service: (product:string) => `Boleh, kami boleh bantu bangunkan ${product} untuk jenama anda, cari bahan pembungkusan dan reka bentuk pembungkusan serta label.`,
    handoff: (details:string) => `Saya dah minta pasukan projek semak ${details} berdasarkan spesifikasi dan pembungkusan yang anda perlukan.`,
    followUp: "Dah ada saiz atau jenis pembungkusan yang anda nak?",
  },
} as const;

export function renderCompanyProjectReply(topic:string, locale:keyof typeof projectWording):string|undefined {
  const subject=companyProjectSubjects.find(value=>topic.startsWith(`company:${value}-`));
  const check=companyProjectChecks.find(value=>topic===`company:${subject}-${value}`);
  if(!subject||!check)return undefined;
  const wording=projectWording[locale];
  return wording.service(subject==="cleanser"?wording.cleanser:wording.product)+
    (locale==="zh"?"":" ")+wording.handoff(wording[check])+"\n\n"+wording.followUp+"\n\nhttps://example.org/services";
}

export const companySupplementalSourceStamp = Object.freeze({
  sourceVersion: "sample-company-project-v1",
  sourceHash: createHash("sha256").update(JSON.stringify({
    servicesPage, aboutPage,
    homePage: "https://example.org/homePage",
    skincarePage: "https://example.org/skincarePage",
    facts: companySupplementalFacts,
    projectSource: ["https://example.org/services", "https://example.org/services"],
    projectClauseSeparator, companyProjectPatterns,
    replies: companyProjectTopics.map(topic=>(["zh","en","ms"] as const).map(locale=>renderCompanyProjectReply(topic,locale))),
  }), "utf8").digest("hex"),
  verifiedAt: companyBusinessSourceStamp.verifiedAt,
  expiresAt: companyBusinessSourceStamp.expiresAt,
});

// The aggregate is a new approval identity; old source hashes retain their original topic scope.
export const companyReplyFacts = [...companyDialogueFacts,...companySupplementalFacts] as const;
export const companyReplyTopics = [...companyDialogueTopics,'company:values','company:product-scale'] as const;
export type CompanyReplyTopic = typeof companyReplyTopics[number];
export const companyCompleteSourceStamp = Object.freeze({
  sourceVersion:'sample-company-complete-v1',
  sourceHash:createHash('sha256').update(JSON.stringify({sources:[companyDialogueSourceStamp,companySupplementalSourceStamp],facts:companyReplyFacts}),'utf8').digest('hex'),
  verifiedAt:companyDialogueSourceStamp.verifiedAt,
  expiresAt:companyDialogueSourceStamp.expiresAt,
});
export function selectCompanyDialogueSource(topics:readonly CompanyReplyTopic[]){
  if(new Set(topics).size!==topics.length||topics.some(topic=>!companyReplyTopics.includes(topic)))throw Error('company_topics_invalid');
  return topics.some(topic=>topic==='company:values'||topic==='company:product-scale')?companyCompleteSourceStamp:companyDialogueSourceStamp;
}
export function companySourceAllowsTopics(version:string,topics:readonly CompanyReplyTopic[]){
  const facts=companyFactsForSource(version);
  return !!facts&&topics.length<=facts.length&&topics.every(topic=>facts.some(fact=>fact.topic===topic))&&
    (facts!==companyReplyFacts||topics.some(topic=>topic==='company:values'||topic==='company:product-scale'));
}
export function companyFactsForSource(version:string){
  if(version===companyBusinessSourceStamp.sourceVersion)return companyBusinessFacts;
  if(version===companyDialogueSourceStamp.sourceVersion)return companyDialogueFacts;
  if(version===companyCompleteSourceStamp.sourceVersion)return companyReplyFacts;
  return undefined;
}

export const projectVerificationQuestions = {
  zh: "^(?:请问 *)?(?:为什么|为啥|怎么)(?:还要|还得|要|需要|得|还需要)(?:进一步|再|另外)?(?:确认|核实|合适)(?:呢|啊|呀|吗)?$",
  en: "^(?:why (?:do you|does it|would you) (?:need|have) to (?:check|verify|confirm)(?: (?:this|that|it|again|the details))?|why (?:does this|does that|does it) need (?:to be (?:checked|verified|confirmed)|further (?:checking|verification|confirmation)))$",
  ms: "^(?:kenapa|mengapa) (?:perlu|kena) (?:disemak|semak|disahkan|sahkan|semak dulu|disemak lagi)(?: (?:lagi|dulu|butiran ini))?$",
} as const;

const projectVerificationWording = {
  zh:{
    moq:"起订量要按你选的容量、包材和项目规格确认。",
    lead:"交期要看项目是否需要研发打样、包材准备和生产安排。",
    followUp:"你有想做的容量或包装样式的话，可以先告诉我，方便同事按你的项目核实。",
  },
  en:{
    moq:"The minimum order depends on your pack size, packaging and product specifications.",
    lead:"To confirm a lead time, our team needs to check any development and sampling, packaging preparation and the production schedule.",
    followUp:"If you have a pack size or packaging style in mind, you can share it so our team can check for your project.",
  },
  ms:{
    moq:"Kuantiti minimum bergantung pada saiz, bahan pembungkusan dan spesifikasi produk yang anda pilih.",
    lead:"Untuk sahkan tempoh siap, pasukan kami perlu semak kerja pembangunan dan sampel, penyediaan pembungkusan dan jadual pengeluaran.",
    followUp:"Kalau dah ada saiz atau gaya pembungkusan yang anda mahukan, boleh beritahu kami supaya pasukan semak ikut projek anda.",
  },
} as const;

export const projectVerificationTopics = companyProjectChecks.map(check=>`company:verify-${check}`);
export function renderProjectVerification(topic:string,locale:keyof typeof projectVerificationWording):string|undefined{
  const check=companyProjectChecks.find(value=>topic===`company:verify-${value}`);
  if(!check)return undefined;
  const copy=projectVerificationWording[locale];
  const facts=[...(check!=="lead"?[copy.moq]:[]),...(check!=="moq"?[copy.lead]:[])];
  return facts.join(locale==="zh"?"":" ")+"\n\n"+copy.followUp+"\n\nhttps://example.org/services";
}

export const projectVerificationSourceStamp = Object.freeze({
  sourceVersion:"sample-company-project-explanation-v1",
  sourceHash:createHash("sha256").update(JSON.stringify({
    source:companySupplementalSourceStamp.sourceHash,
    questions:projectVerificationQuestions,
    wording:projectVerificationWording,
  }),"utf8").digest("hex"),
  verifiedAt:companySupplementalSourceStamp.verifiedAt,
  expiresAt:companySupplementalSourceStamp.expiresAt,
});

export const projectSpecificationPatterns = {
  zh:"^(?:(?:我想做|想做|我想要|想要|要做|做) *)?([1-9][0-9]{0,3}) *ml *(?:的|装)? *(?:(?:用|配) *)?(?:按压泵瓶|按压式泵瓶|按压瓶|泵瓶)(?:吧|可以吗)?$",
  en:"^(?:(?:i want|i would like|i['’]d like) )?([1-9][0-9]{0,3}) *ml (?:with|use|using|in) (?:a )?(?:pump bottle|pump dispenser bottle)(?: please)?$",
  ms:"^(?:(?:saya nak|saya mahu|saya ingin) )?([1-9][0-9]{0,3}) *ml (?:guna|pakai|dengan) botol pam(?: ya)?$",
} as const;

export const projectSpecificationWording = {
  zh:{
    cleanser:"洁面项目",project:"自有品牌项目",
    acknowledgement:"好的，已把 {{capacity}}ml 和按压泵瓶补到你的{{project}}里。起订量和交期我会请同事按这个规格核实。",
    task:"{{project}}的规格已记录为 {{capacity}}ml，包装为按压泵瓶。起订量和交期需要同事按这个规格核实。",
  },
  en:{
    cleanser:"cleanser project",project:"private label project",
    acknowledgement:"Got it. I’ve added {{capacity}}ml and a pump bottle to your {{project}}. Our team will check the minimum order quantity and lead time for those specifications.",
    task:"Your {{project}} specifications are {{capacity}}ml and a pump bottle. Our team needs to confirm the minimum order quantity and lead time for those specifications.",
  },
  ms:{
    cleanser:"projek pencuci muka",project:"projek jenama sendiri",
    acknowledgement:"Baik, saya dah catat {{capacity}}ml dan botol pam untuk {{project}} anda. Pasukan kami akan semak kuantiti pesanan minimum dan tempoh siap berdasarkan spesifikasi ini.",
    task:"Spesifikasi {{project}} anda ialah {{capacity}}ml dan botol pam. Pasukan kami perlu semak kuantiti pesanan minimum dan tempoh siap untuk spesifikasi ini.",
  },
} as const;

export const projectSpecificationTopicPattern="^company:spec:(cleanser|project):([1-9][0-9]{0,3})$";
const specificationTopic=new RegExp(projectSpecificationTopicPattern,"u");
export function projectSpecificationTopicDetails(topic:string){
  const match=specificationTopic.exec(topic);
  return match?{project:match[1] as "cleanser"|"project",capacity:match[2]!}:null;
}

export function renderProjectSpecification(topic:string,locale:keyof typeof projectSpecificationWording):string|undefined{
  const specification=projectSpecificationTopicDetails(topic);
  if(!specification)return undefined;
  const copy=projectSpecificationWording[locale];
  return copy.acknowledgement.replace("{{capacity}}",specification.capacity).replace("{{project}}",copy[specification.project]);
}

export const projectSpecificationSourceStamp = Object.freeze({
  sourceVersion:"verified-project-specification-demo-v1",
  sourceHash:createHash("sha256").update(JSON.stringify({
    customerText:projectSpecificationPatterns,topic:projectSpecificationTopicPattern,copy:projectSpecificationWording,
  }),"utf8").digest("hex"),
  verifiedAt:"2024-01-01T00:00:00.000Z",
  // Customer-supplied specification acknowledgements have a separate approval.
  expiresAt:"2099-01-01T00:00:00.000Z",
});
