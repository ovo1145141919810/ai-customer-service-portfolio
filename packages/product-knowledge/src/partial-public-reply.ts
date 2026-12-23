import type {EvidenceSnapshot, KnowledgeIntent, PublicFact, ReplyLanguage} from "./contracts.js";

export function factAnswersIntent(fact: PublicFact, intents: readonly KnowledgeIntent[]): boolean {
  return intents.some(intent => fact.kind === (intent === "recommendation" ? "needs" : intent));
}

export const isIngredientBenefitIntent = (intent: KnowledgeIntent): boolean => intent === "ingredients" || intent === "benefits";

export const INGREDIENT_COVERAGE_FACT_ID = "ingredient-coverage";

export function ingredientCoverageFact(scope: "highlighted" | "identified_partial" | "complete_inci" | "unknown", locale: ReplyLanguage): PublicFact | undefined {
  if (scope !== "highlighted" && scope !== "identified_partial") return undefined;
  return {factId: INGREDIENT_COVERAGE_FACT_ID, kind: "ingredients", required: true, text: {
    zh: "这是已核实的部分成分信息，不代表完整 INCI 成分表；未注明的含量不能据此推断。",
    en: "These are verified partial ingredient details, not a complete INCI list; amounts that are not stated cannot be inferred from this information.",
    ms: "Ini ialah maklumat sebahagian ramuan yang telah disahkan, bukan senarai INCI lengkap; kandungan yang tidak dinyatakan tidak boleh disimpulkan daripada maklumat ini.",
  }[locale]};
}

export const NIACINAMIDE_ROLE_REFERENCE = {
  zh: "烟酰胺的原料用途为皮肤调理、提亮；这是原料层级的用途说明，不代表本款成品的功效已经确认。",
  en: "The recorded raw-material uses of niacinamide are skin conditioning and brightening. These are ingredient-level uses, not confirmed benefits of this finished product.",
  ms: "Kegunaan niasinamida yang direkodkan pada peringkat bahan mentah ialah pengkondisian kulit dan pencerahan. Ini bukan pengesahan manfaat produk siap ini.",
} as const;

export const PRODUCT_DETAILS_FOLLOWUP = {
  zh: "如需了解更多产品资料，欢迎联系我们。",
  en: "Please contact us for more product details.",
  ms: "Hubungi kami untuk mengetahui lebih lanjut tentang produk ini.",
} as const;

export function publicFactCustomerText(_locale: ReplyLanguage, fact: Pick<PublicFact, "kind" | "text">): string {
  return fact.text;
}

// Read compatibility only. New replies retain the approved qualification.
export function legacyPublicFactCustomerText(locale: ReplyLanguage, fact: Pick<PublicFact, "kind" | "text">): string {
  if (!isIngredientBenefitIntent(fact.kind) || fact.text !== NIACINAMIDE_ROLE_REFERENCE[locale]) return fact.text;
  return {
    zh: "烟酰胺常用于皮肤调理和提亮。",
    en: "Niacinamide is commonly used for skin conditioning and brightening.",
    ms: "Niasinamida lazim digunakan untuk penjagaan dan pencerahan kulit.",
  }[locale];
}

const LABELS = {
  zh: {ingredients:"成分",benefits:"功效",needs:"适用需求和用途",usage:"用法",precautions:"注意事项",faq:"公开说明",recommendation:"推荐依据",inventory:"库存"},
  en: {ingredients:"ingredients",benefits:"benefits",needs:"suitable needs and purposes",usage:"usage",precautions:"precautions",faq:"public information",recommendation:"recommendation basis",inventory:"stock"},
  ms: {ingredients:"ramuan",benefits:"manfaat",needs:"keperluan dan kegunaan yang sesuai",usage:"cara penggunaan",precautions:"langkah berjaga-jaga",faq:"maklumat awam",recommendation:"asas cadangan",inventory:"stok"},
} as const;

export function publicFactGapText(locale: ReplyLanguage, intents: readonly KnowledgeIntent[], facts: readonly PublicFact[],
  wording: "current" | "legacy" = "current"): string {
  const requested = intents.filter(intent => intent !== "inventory");
  const absent = requested.filter(intent => !facts.some(fact => factAnswersIntent(fact, [intent])));
  const affected = absent.length ? absent : requested;
  const visible = wording === "legacy" ? affected : affected.filter(intent => !isIngredientBenefitIntent(intent));
  if (affected.length > 0 && visible.length === 0) return PRODUCT_DETAILS_FOLLOWUP[locale];
  const topics = visible.map(intent => LABELS[locale][intent]).join(locale === "zh" ? "、" : ", ");
  if (!topics) return {zh:"其余资料仍需核实。",en:"Staff needs to verify the remaining information.",ms:"Staf masih perlu mengesahkan maklumat selebihnya."}[locale];
  return absent.length
    ? {zh:`该产品的${topics}资料尚未确认，仍需核实。`,en:`The product's ${topics} information is not yet confirmed; staff needs to verify it.`,ms:`Maklumat ${topics} produk ini belum disahkan; staf perlu mengesahkan maklumat tersebut.`}[locale]
    : {zh:`其余${topics}资料仍需核实；以上仅为已核实的信息，并非完整资料。`,en:`Further ${topics} information still needs verification; the above is only the verified portion, not complete information.`,ms:`Maklumat ${topics} selebihnya masih perlu disahkan; maklumat di atas hanya bahagian yang disahkan, bukan maklumat lengkap.`}[locale];
}

/** Partial knowledge only; inventory and all other missing reasons retain their existing gates. */
export function isPartialPublicReply(evidence: EvidenceSnapshot): boolean {
  if (evidence.schemaVersion !== 2 || evidence.replyKind !== "knowledge" || evidence.request.action !== "product_consultation" ||
      evidence.missing.length !== 1 || evidence.missing[0] !== "public_fact" || evidence.products.length !== 1 ||
      evidence.request.products.length !== 1 || evidence.request.needs.length !== 0 || evidence.candidates.length !== 0 ||
      evidence.stockFingerprint !== null || evidence.queriedAt !== null) return false;
  const product = evidence.products[0]!, requested = evidence.request.products[0]!.intents;
  return !requested.includes("inventory") && JSON.stringify(product.intents) === JSON.stringify(requested) &&
    product.facts.some(fact => factAnswersIntent(fact, requested)) &&
    product.facts.every(fact => factAnswersIntent(fact, requested) || fact.kind === "precautions" && fact.required) &&
    evidence.selection.length === product.facts.length && product.facts.every((_, index) => evidence.selection.includes(`f${index + 1}`));
}

export function partialPublicReplyTextMatches(evidence: EvidenceSnapshot, text: string): boolean {
  if (!isPartialPublicReply(evidence) || evidence.schemaVersion !== 2) return false;
  const product = evidence.products[0]!;
  const {locale} = evidence;
  return (product.facts.every(fact => text.includes(publicFactCustomerText(locale, fact))) &&
    text.includes(publicFactGapText(locale, product.intents, product.facts))) ||
    (product.facts.every(fact => text.includes(fact.text)) &&
      text.includes(publicFactGapText(locale, product.intents, product.facts, "legacy")));
}

export function storedPartialPublicReplyTextMatches(evidence: EvidenceSnapshot, text: string): boolean {
  if (partialPublicReplyTextMatches(evidence, text)) return true;
  if (!isPartialPublicReply(evidence) || evidence.schemaVersion !== 2) return false;
  const product=evidence.products[0]!;
  return product.facts.every(fact=>text.includes(legacyPublicFactCustomerText(evidence.locale,fact))) &&
    text.includes(publicFactGapText(evidence.locale,product.intents,product.facts));
}
