import { z } from "zod";
import type {AuthoritativeInventoryLookupResult} from "../../inventory-agent/src/authoritative-inventory-lookup.js";

import type {
  CustomerInventoryPreviewResponse,
} from "../../inventory-agent/src/customer-inventory-preview.js";
import type {
  CustomerInventoryPreviewErrorCategory,
} from "../../inventory-agent/src/minimax-inventory-router.js";
import type {
  ReplyLanguage,
} from "../../inventory-agent/src/customer-inventory-contracts.js";

export type { ReplyLanguage } from "../../inventory-agent/src/customer-inventory-contracts.js";

export type KnowledgeIntent =
  | "ingredients"
  | "benefits"
  | "needs"
  | "usage"
  | "precautions"
  | "faq"
  | "recommendation"
  | "inventory";

export type ReplyKind = "inventory" | "knowledge" | "mixed" | "clarification";

export type MissingKind =
  | "product_selection"
  | "public_fact"
  | "approved_translation"
  | "inventory_mapping"
  | "source_unavailable";

export interface PublicFact {
  readonly factId: string;
  readonly kind: Exclude<KnowledgeIntent, "recommendation" | "inventory">;
  readonly text: string;
  readonly required: boolean;
}

export interface ProductAlias {
  readonly locale: ReplyLanguage;
  readonly text: string;
}

export interface ConfirmedSourceLink {
  readonly sourceId: string;
  readonly confirmedBy: string;
  readonly confirmedAt: string;
  readonly source: "sourceset" | "autocount";
  readonly uom: string | null;
}

export interface ProductProfile {
  readonly id: string;
  readonly publicName: string;
  readonly specification: string;
  readonly category: string;
  readonly aliases: readonly ProductAlias[];
  readonly state: "draft" | "active" | "disabled";
  readonly profileVersion: number;
  readonly sourceset: ConfirmedSourceLink | null;
  readonly autocount: ConfirmedSourceLink | null;
}

export interface PublicArticle {
  readonly articleId: string;
  readonly productId: string;
  readonly locale: ReplyLanguage;
  readonly version: number;
  readonly facts: readonly PublicFact[];
  readonly needTags: readonly {
    readonly tag: string;
    readonly factIds: readonly string[];
  }[];
}

export interface PublishedProduct {
  readonly profile: ProductProfile;
  readonly article: PublicArticle;
}

export type ResolvedPublicProduct =
  | { readonly profile: ProductProfile; readonly article: PublicArticle | null; readonly live?: never }
  | { readonly profile: ProductProfile; readonly article: null; readonly live: Omit<LivePublicProduct, "profile"> };

export interface LiveSourceStamp {
  readonly kind: "sourceset";
  readonly sourceId: string;
  readonly versionHash: string;
  readonly policyHash: string;
  readonly queriedAt: string;
}

export interface LivePublicProduct {
  readonly profile: ProductProfile;
  readonly facts: readonly PublicFact[];
  readonly needTags: PublicArticle["needTags"];
  readonly source: LiveSourceStamp;
  readonly missing: readonly MissingKind[];
}

export interface PublicProductSource {
  search(input: { keyword: string; locale: ReplyLanguage; limit: 9; specification?:string }): Promise<{
    products: readonly LivePublicProduct[]; hasMore: boolean;
  }>;
  read(input: { productId: string; locale: ReplyLanguage; intents: readonly KnowledgeIntent[] }): Promise<LivePublicProduct | null>;
  recommend(input: { needs: readonly string[]; locale: ReplyLanguage; limit: 3 }): Promise<readonly LivePublicProduct[]>;
  close(): Promise<void>;
}

export interface ConsultationRoute {
  readonly action: "product_consultation";
  readonly products: readonly {
    readonly keyword: string | null;
    readonly reference: "current" | number | null;
    readonly intents: readonly KnowledgeIntent[];
  }[];
  readonly needs: readonly string[];
  readonly replyLanguage: ReplyLanguage;
}

export type ConsultationRequest =
  | ConsultationRoute
  | {
      readonly action: "too_many_products" | "unsupported";
      readonly replyLanguage: ReplyLanguage;
    };

export interface SentProductAnchor {
  readonly conversationId: string;
  readonly messageId: string;
  readonly sentAt: string;
  readonly candidates: readonly {
    readonly productId: string;
    readonly profileVersion: number;
    readonly articleId: string | null;
    readonly articleVersion: number | null;
    readonly publicName: string;
  }[];
  readonly selectedProductId: string | null;
}

export interface ResolveProductInput {
  readonly conversationId: string;
  readonly keyword: string | null;
  readonly reference: "current" | number | null;
  readonly locale: ReplyLanguage;
  readonly now: string;
  readonly anchors: readonly SentProductAnchor[];
  readonly allowUnqualifiedSize?: true;
}

export type ProductResolution =
  | { readonly status: "selected"; readonly product: ResolvedPublicProduct }
  | {
      readonly status: "candidates";
      readonly products: readonly ResolvedPublicProduct[];
      readonly hasMore: boolean;
    }
  | { readonly status: "clarify"; readonly missing: MissingKind };

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface ModelAttempt {
  readonly phase: "route" | "organize";
  readonly promptVersion:
    | "n4b-inventory-route-v4"
    | "pk-consult-route-v1"
    | "pk-public-organize-v1"
    | "pk-consult-route-v2"
    | "pk-public-organize-v2";
  readonly status: "completed" | "failed";
  readonly usage: TokenUsage | null;
  readonly latencyMs: number;
  readonly errorCategory: CustomerInventoryPreviewErrorCategory | null;
}

export interface ModelAttemptObserver {
  start(input: Pick<ModelAttempt, "phase" | "promptVersion">): Promise<"reserved" | "already_finished">;
  finish(attempt: ModelAttempt): Promise<void>;
}

export interface EvidenceSnapshotV1 {
  readonly schemaVersion: 1;
  readonly replyKind: ReplyKind;
  readonly locale: ReplyLanguage;
  readonly conversationVersion: number;
  readonly request: ConsultationRequest;
  readonly products: readonly {
    readonly productId: string;
    readonly profileVersion: number;
    readonly articleId: string | null;
    readonly articleVersion: number | null;
    readonly intents: readonly KnowledgeIntent[];
    readonly factIds: readonly string[];
    readonly factHash: string;
  }[];
  readonly selection: readonly string[];
  readonly candidates: SentProductAnchor["candidates"];
  readonly stockFingerprint: string | null;
  readonly missing: readonly MissingKind[];
  readonly queriedAt: string | null;
}

export interface EvidenceSnapshotV2 extends Omit<EvidenceSnapshotV1, "schemaVersion" | "products" | "candidates"> {
  readonly schemaVersion: 2;
  readonly products: readonly {
    readonly productId: string;
    readonly profileVersion: number;
    readonly source: LiveSourceStamp;
    readonly intents: readonly KnowledgeIntent[];
    readonly facts: readonly PublicFact[];
    readonly factHash: string;
  }[];
  readonly candidates: readonly Pick<SentProductAnchor["candidates"][number], "productId" | "profileVersion" | "publicName">[];
}
export interface EvidenceSnapshotV3 {
  readonly schemaVersion: 3;
  readonly replyKind: "inventory" | "clarification";
  readonly locale: ReplyLanguage;
  readonly conversationVersion: number;
  readonly request: ConsultationRoute;
  readonly results: readonly (AuthoritativeInventoryLookupResult | {
    readonly source: "autocount"; readonly kind: "clarify";
    readonly keyword: string; readonly observedAt: string;
  })[];
  readonly missing: readonly ("product_selection" | "source_unavailable")[];
  readonly queriedAt: string | null;
}
export type EvidenceSnapshot = EvidenceSnapshotV1 | EvidenceSnapshotV2;

export interface PublicReplyPacket {
  readonly locale: ReplyLanguage;
  readonly customerMessage: string;
  readonly context: readonly string[];
  readonly products: readonly {
    readonly ref: string;
    readonly publicName: string;
    readonly specification: string;
    readonly missing?: readonly MissingKind[] | undefined;
    readonly intents?: readonly KnowledgeIntent[] | undefined;
  }[];
  readonly facts: readonly {
    readonly ref: string;
    readonly productRef: string;
    readonly kind: PublicFact["kind"];
    readonly text: string;
    readonly required: boolean;
  }[];
  readonly stocks: readonly {
    readonly ref: string;
    readonly productRef: string;
    readonly customerText: string;
  }[];
  readonly missing: readonly MissingKind[];
}

export interface ReplyPlan {
  readonly locale: ReplyLanguage;
  readonly openingStyle: "none" | "acknowledge";
  readonly closingStyle: "none" | "invite_followup";
  readonly blocks: readonly (
    | { readonly kind: "fact" | "stock"; readonly ref: string }
    | { readonly kind: "missing"; readonly type: MissingKind }
    | {
        readonly kind: "question";
        readonly type: "choose_product" | "brand_or_specification" | "customer_need";
      }
  )[];
  readonly evidence: readonly string[];
  readonly missingInformation: readonly MissingKind[];
  readonly recommendedNextStep:
    | "none"
    | "choose_product"
    | "clarify_need"
    | "human_check";
  readonly claimsRequiringConfirmation: readonly MissingKind[];
}

export interface ConsultationExecution {
  readonly response: CustomerInventoryPreviewResponse;
  readonly factFingerprint: string;
  readonly evidence: EvidenceSnapshot;
  readonly modelAttempts: readonly ModelAttempt[];
  readonly publicProducts?: readonly {readonly productId:string;readonly publicName:string}[];
}

export type EvidenceValidation =
  | {
      readonly status: "valid";
      readonly validatedAt: string;
      readonly factFingerprint: string;
    }
  | {
      readonly status: "stale" | "unavailable";
      readonly validatedAt: string;
      readonly reason: string;
    };

export interface ArticleSourceMetadata {
  readonly source: "company_public" | "sourceset";
  readonly reference: string;
  readonly version: string;
  readonly checkedBy: string;
  readonly checkedAt: string;
}

export interface StaffArticle {
  readonly canEditDraft?: boolean | undefined;
  readonly id: string;
  readonly locale: ReplyLanguage;
  readonly status: "draft" | "approved" | "retired";
  readonly audience: "internal" | "customer_public";
  readonly version: number;
  readonly title: string;
  readonly facts: readonly PublicFact[];
  readonly needTags: PublicArticle["needTags"];
  readonly sourceMetadata: readonly ArticleSourceMetadata[];
}

export interface StaffProductBrief {
  readonly profile: ProductProfile;
  readonly articles: readonly StaffArticle[];
  readonly workbook?: StaffWorkbookReference | undefined;
  readonly permissions: {
    readonly canCreateDraft: boolean;
    readonly canEditDraft: boolean;
    readonly canManageProfile: boolean;
    readonly canPublish: boolean;
  };
}

export interface StaffWorkbookReference {
  readonly category: string;
  readonly benefits: readonly string[];
  readonly usage: readonly string[];
  readonly ingredients: readonly string[];
  readonly ingredientRoles: readonly string[];
  readonly gaps: readonly string[];
  readonly rows: readonly number[];
  readonly suitability?: readonly string[];
  readonly precautions?: readonly string[];
  readonly formulaBased?: boolean;
  readonly sourceLinks?: readonly { title: string; url: string }[];
}

export interface ProductPage {
  readonly canManageProfiles?: boolean | undefined;
  readonly items: readonly StaffProductBrief[];
  readonly nextOffset: number | null;
}

export interface SaveArticleInput {
  readonly productId: string;
  readonly articleId: string | null;
  readonly locale: ReplyLanguage;
  readonly expectedProfileVersion: number;
  readonly expectedArticleVersion: number | null;
  readonly title: string;
  readonly facts: readonly PublicFact[];
  readonly needTags: PublicArticle["needTags"];
  readonly sourceMetadata: readonly ArticleSourceMetadata[];
}

export interface SaveProfileInput {
  readonly profileId: string | null;
  readonly expectedProfileVersion: number | null;
  readonly publicName: string;
  readonly specification: string;
  readonly category: string;
  readonly aliases: readonly ProductAlias[];
  readonly sourceset: Pick<ConfirmedSourceLink, "sourceId" | "uom"> | null;
  readonly autocount: Pick<ConfirmedSourceLink, "sourceId" | "uom"> | null;
}

export interface KnowledgeEvidencePreview {
  readonly replyKind: ReplyKind;
  readonly publicFacts: readonly PublicFact[];
  readonly products?: readonly { readonly publicName: string; readonly source: "sourceset"; readonly queriedAt: string }[] | undefined;
  readonly missing: readonly MissingKind[];
  readonly templateFallback: boolean;
  readonly queriedAt: string | null;
  readonly validatedAt: string | null;
}

const UNSAFE_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cf}\p{Zl}\p{Zp}]/u;
const FACT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const PACKET_REF = /^[fps][1-9][0-9]*$/;
const HASH = /^[a-f0-9]{64}$/;

const replyLanguageSchema = z.enum(["zh", "en", "ms"]);
const knowledgeIntentSchema = z.enum([
  "ingredients",
  "benefits",
  "needs",
  "usage",
  "precautions",
  "faq",
  "recommendation",
  "inventory",
]);
const publicFactKindSchema = z.enum([
  "ingredients",
  "benefits",
  "needs",
  "usage",
  "precautions",
  "faq",
]);
const missingKindSchema = z.enum([
  "product_selection",
  "public_fact",
  "approved_translation",
  "inventory_mapping",
  "source_unavailable",
]);
const replyKindSchema = z.enum(["inventory", "knowledge", "mixed", "clarification"]);
const uuidSchema = z.uuid();
const versionSchema = z.number().int().positive();
const timestampSchema = z.iso.datetime({ offset: true });
const hashSchema = z.string().regex(HASH);

function codePointLength(value: string): number {
  return Array.from(value).length;
}

function boundedText(maximum: number, minimum = 1) {
  return z.string().refine((value) =>
    value === value.trim() &&
    codePointLength(value) >= minimum &&
    codePointLength(value) <= maximum &&
    !UNSAFE_TEXT.test(value),
  );
}

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function isPlainData(value: unknown, ancestors = new WeakSet<object>()): boolean {
  if (value === null || typeof value !== "object") return true;
  if (ancestors.has(value)) return false;
  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) return false;
      if (Object.getOwnPropertySymbols(value).length > 0) return false;
      const descriptors = Object.getOwnPropertyDescriptors(value);
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = descriptors[String(index)];
        if (!descriptor || descriptor.enumerable !== true || descriptor.get ||
            descriptor.set || !isPlainData(descriptor.value, ancestors)) {
          return false;
        }
      }
      return Object.keys(descriptors).every((key) =>
        key === "length" || /^(0|[1-9][0-9]*)$/.test(key),
      );
    }

    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    if (Object.getOwnPropertySymbols(value).length > 0) return false;
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
      if (descriptor.enumerable !== true || descriptor.get || descriptor.set ||
          !isPlainData(descriptor.value, ancestors)) {
        return false;
      }
    }
    return true;
  } finally {
    ancestors.delete(value);
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function invalidContract(): Error {
  return new Error("invalid_product_knowledge_contract");
}

function parseClosed<T>(schema: z.ZodType<T>, value: unknown): T {
  if (!isPlainData(value)) throw invalidContract();
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalidContract();
  return deepFreeze(parsed.data);
}

const factIdSchema = boundedText(100).regex(FACT_ID);
const packetRefSchema = boundedText(16).regex(PACKET_REF);
const selectionRefSchema = boundedText(16).regex(/^[fs][1-9][0-9]*$/);

const publicFactSchema = z.object({
  factId: factIdSchema,
  kind: publicFactKindSchema,
  text: boundedText(600),
  required: z.boolean(),
}).strict();

const needTagSchema = z.object({
  tag: boundedText(300),
  factIds: z.array(factIdSchema).min(1).max(20)
    .refine(unique),
}).strict();

const publicArticleSchema = z.object({
  articleId: uuidSchema,
  productId: uuidSchema,
  locale: replyLanguageSchema,
  version: versionSchema,
  facts: z.array(publicFactSchema).min(1).max(20),
  needTags: z.array(needTagSchema).max(20),
}).strict().superRefine((article, context) => {
  const factIds = article.facts.map((fact) => fact.factId);
  if (!unique(factIds)) {
    context.addIssue({ code: "custom", message: "duplicate_fact_id" });
  }
  const known = new Set(factIds);
  if (article.needTags.some((entry) =>
    entry.factIds.some((factId) => !known.has(factId)))) {
    context.addIssue({ code: "custom", message: "unknown_need_tag_fact" });
  }
  if (!unique(article.needTags.map((entry) => entry.tag))) {
    context.addIssue({ code: "custom", message: "duplicate_need_tag" });
  }
  if (codePointLength(JSON.stringify(article)) > 20_000) {
    context.addIssue({ code: "custom", message: "article_payload_too_large" });
  }
});

const productAliasSchema = z.object({
  locale: replyLanguageSchema,
  text: boundedText(300),
}).strict();

const confirmedSourceLinkSchema = z.object({
  sourceId: boundedText(200),
  confirmedBy: uuidSchema,
  confirmedAt: timestampSchema,
  source: z.enum(["sourceset", "autocount"]),
  uom: boundedText(50).nullable(),
}).strict();

const productProfileSchema = z.object({
  id: uuidSchema,
  publicName: boundedText(300),
  specification: boundedText(300),
  category: boundedText(200),
  aliases: z.array(productAliasSchema).max(20)
    .refine((aliases) => unique(aliases.map((alias) => `${alias.locale}\u0000${alias.text}`))),
  state: z.enum(["draft", "active", "disabled"]),
  profileVersion: versionSchema,
  sourceset: confirmedSourceLinkSchema.nullable(),
  autocount: confirmedSourceLinkSchema.nullable(),
}).strict().superRefine((profile, context) => {
  if (profile.sourceset !== null && profile.sourceset.source !== "sourceset") {
    context.addIssue({ code: "custom", message: "invalid_sourceset_source" });
  }
  if (profile.autocount !== null && profile.autocount.source !== "autocount") {
    context.addIssue({ code: "custom", message: "invalid_autocount_source" });
  }
});

const articleSourceMetadataSchema = z.object({
  source: z.enum(["company_public", "sourceset"]),
  reference: boundedText(300),
  version: boundedText(100),
  checkedBy: uuidSchema,
  checkedAt: timestampSchema,
}).strict();

function validateArticlePayload(
  article: {
    readonly facts: readonly PublicFact[];
    readonly needTags: readonly { readonly tag: string; readonly factIds: readonly string[] }[];
  },
  context: z.RefinementCtx,
): void {
  const factIds = article.facts.map((fact) => fact.factId);
  if (!unique(factIds)) {
    context.addIssue({ code: "custom", message: "duplicate_fact_id" });
  }
  const known = new Set(factIds);
  if (article.needTags.some((entry) =>
    entry.factIds.some((factId) => !known.has(factId)))) {
    context.addIssue({ code: "custom", message: "unknown_need_tag_fact" });
  }
  if (!unique(article.needTags.map((entry) => entry.tag))) {
    context.addIssue({ code: "custom", message: "duplicate_need_tag" });
  }
  if (codePointLength(JSON.stringify({ facts: article.facts, needTags: article.needTags })) > 20_000) {
    context.addIssue({ code: "custom", message: "article_payload_too_large" });
  }
}

const staffArticleSchema = z.object({
  canEditDraft: z.boolean().optional(),
  id: uuidSchema,
  locale: replyLanguageSchema,
  status: z.enum(["draft", "approved", "retired"]),
  audience: z.enum(["internal", "customer_public"]),
  version: versionSchema,
  title: boundedText(300),
  facts: z.array(publicFactSchema).max(20),
  needTags: z.array(needTagSchema).max(20),
  sourceMetadata: z.array(articleSourceMetadataSchema).max(20),
}).strict().superRefine(validateArticlePayload);

const permissionsSchema = z.object({
  canCreateDraft: z.boolean(),
  canEditDraft: z.boolean(),
  canManageProfile: z.boolean(),
  canPublish: z.boolean(),
}).strict();

const staffProductBriefSchema = z.object({
  profile: productProfileSchema,
  articles: z.array(staffArticleSchema).max(200),
  permissions: permissionsSchema,
  workbook: z.object({
    category: z.string().max(600),
    benefits: z.array(boundedText(1800)).max(12),
    usage: z.array(boundedText(1800)).max(12),
    ingredients: z.array(boundedText(600)).max(12),
    ingredientRoles: z.array(boundedText(1800)).max(12),
    gaps: z.array(boundedText(1800)).max(12),
    rows: z.array(z.number().int().positive()).min(1).max(12),
  }).strict().optional(),
}).strict();

const productPageSchema = z.object({
  canManageProfiles: z.boolean().optional(),
  items: z.array(staffProductBriefSchema).max(50),
  nextOffset: z.number().int().positive().nullable(),
}).strict();

const sourceInputSchema = z.object({
  sourceId: boundedText(200),
  uom: boundedText(50).nullable(),
}).strict();

const saveProfileInputSchema = z.object({
  profileId: uuidSchema.nullable(),
  expectedProfileVersion: versionSchema.nullable(),
  publicName: boundedText(300),
  specification: boundedText(300),
  category: boundedText(200),
  aliases: z.array(productAliasSchema).max(20)
    .refine((aliases) => unique(aliases.map((alias) => `${alias.locale}\u0000${alias.text}`))),
  sourceset: sourceInputSchema.nullable(),
  autocount: sourceInputSchema.nullable(),
}).strict().refine((input) =>
  (input.profileId === null) === (input.expectedProfileVersion === null),
);

const saveArticleInputSchema = z.object({
  productId: uuidSchema,
  articleId: uuidSchema.nullable(),
  locale: replyLanguageSchema,
  expectedProfileVersion: versionSchema,
  expectedArticleVersion: versionSchema.nullable(),
  title: boundedText(300),
  facts: z.array(publicFactSchema).max(20),
  needTags: z.array(needTagSchema).max(20),
  sourceMetadata: z.array(articleSourceMetadataSchema).max(20),
}).strict().superRefine((input, context) => {
  if ((input.articleId === null) !== (input.expectedArticleVersion === null)) {
    context.addIssue({ code: "custom", message: "invalid_article_version_pair" });
  }
  validateArticlePayload(input, context);
});

const routeProductSchema = z.object({
  keyword: boundedText(300).nullable(),
  reference: z.union([
    z.literal("current"),
    z.number().int().min(1).max(999),
    z.null(),
  ]),
  intents: z.array(knowledgeIntentSchema).min(1).max(8).refine(unique),
}).strict().refine((product) =>
  product.keyword !== null || product.reference !== null,
);

const consultationRouteSchema = z.object({
  action: z.literal("product_consultation"),
  products: z.array(routeProductSchema).max(5),
  needs: z.array(boundedText(300)).max(5).refine(unique),
  replyLanguage: replyLanguageSchema,
}).strict().refine((route) =>
  route.products.length > 0 || route.needs.length > 0,
);

const consultationRequestSchema = z.discriminatedUnion("action", [
  consultationRouteSchema,
  z.object({
    action: z.literal("too_many_products"),
    replyLanguage: replyLanguageSchema,
  }).strict(),
  z.object({
    action: z.literal("unsupported"),
    replyLanguage: replyLanguageSchema,
  }).strict(),
]);

const evidenceProductSchema = z.object({
  productId: uuidSchema,
  profileVersion: versionSchema,
  articleId: uuidSchema.nullable(),
  articleVersion: versionSchema.nullable(),
  intents: z.array(knowledgeIntentSchema).min(1).max(8).refine(unique),
  factIds: z.array(factIdSchema).max(20).refine(unique),
  factHash: hashSchema,
}).strict().refine((value) =>
  (value.articleId === null) === (value.articleVersion === null),
);

const candidateSchema = z.object({
  productId: uuidSchema,
  profileVersion: versionSchema,
  articleId: uuidSchema.nullable(),
  articleVersion: versionSchema.nullable(),
  publicName: boundedText(300),
}).strict().refine((value) =>
  (value.articleId === null) === (value.articleVersion === null),
);

const sentProductAnchorSchema = z.object({
  conversationId: uuidSchema,
  messageId: uuidSchema,
  sentAt: timestampSchema,
  candidates: z.array(candidateSchema).max(8),
  selectedProductId: uuidSchema.nullable(),
}).strict().superRefine((anchor, context) => {
  const productIds = anchor.candidates.map((candidate) => candidate.productId);
  if (!unique(productIds)) {
    context.addIssue({ code: "custom", message: "duplicate_anchor_candidate" });
  }
  if (anchor.selectedProductId !== null && productIds.length > 0 && !productIds.includes(anchor.selectedProductId)) {
    context.addIssue({ code: "custom", message: "unknown_anchor_selection" });
  }
});

const evidenceSnapshotV1Schema = z.object({
  schemaVersion: z.literal(1),
  replyKind: replyKindSchema,
  locale: replyLanguageSchema,
  conversationVersion: versionSchema,
  request: consultationRequestSchema,
  products: z.array(evidenceProductSchema).max(5),
  selection: z.array(selectionRefSchema).max(29).refine(unique),
  candidates: z.array(candidateSchema).max(8),
  stockFingerprint: hashSchema.nullable(),
  missing: z.array(missingKindSchema).max(5).refine(unique),
  queriedAt: timestampSchema.nullable(),
}).strict();
const evidenceSnapshotV2Schema = z.object({
  ...evidenceSnapshotV1Schema.shape,
  schemaVersion: z.literal(2),
  products: z.array(z.object({productId: uuidSchema, profileVersion: versionSchema,
    source: z.object({kind: z.literal("sourceset"), sourceId: boundedText(200), versionHash: hashSchema,
      policyHash: hashSchema, queriedAt: timestampSchema}).strict(),
    intents: z.array(knowledgeIntentSchema).min(1).max(8).refine(unique),
    facts: z.array(publicFactSchema).max(20).refine(facts => unique(facts.map(f => f.factId))),
    factHash: hashSchema,
  }).strict()).max(5),
  candidates: z.array(z.object({productId: uuidSchema, profileVersion: versionSchema, publicName: boundedText(300)}).strict()).max(8),
}).strict();
const evidenceSnapshotLegacySchema = z.discriminatedUnion("schemaVersion", [evidenceSnapshotV1Schema, evidenceSnapshotV2Schema]).superRefine((snapshot, context) => {
  if (snapshot.request.replyLanguage !== snapshot.locale) {
    context.addIssue({ code: "custom", message: "request_locale_mismatch" });
  }
  if (!unique(snapshot.products.map((product) => product.productId))) {
    context.addIssue({ code: "custom", message: "duplicate_evidence_product" });
  }
  if (!unique(snapshot.candidates.map((candidate) => candidate.productId))) {
    context.addIssue({ code: "custom", message: "duplicate_candidate" });
  }
  const factCount = snapshot.schemaVersion === 1 ? snapshot.products.reduce((n, p) => n + p.factIds.length, 0)
    : snapshot.products.reduce((n, p) => n + p.facts.length, 0);
  if (factCount > 24) {
    context.addIssue({ code: "custom", message: "too_many_fact_refs" });
  }
  const selectedFacts = snapshot.selection.filter((ref) => ref.startsWith("f"));
  const selectedStocks = snapshot.selection.filter((ref) => ref.startsWith("s"));
  if (selectedFacts.length > 24 || selectedStocks.length > 5) {
    context.addIssue({ code: "custom", message: "invalid_selection_limits" });
  }

  const evidenceIntents = snapshot.products.flatMap((product) => product.intents);
  const hasInventory = evidenceIntents.includes("inventory");
  const hasKnowledge = evidenceIntents.some((intent) => intent !== "inventory");
  const requestIntents = snapshot.request.action === "product_consultation"
    ? snapshot.request.products.flatMap((product) => product.intents)
    : [];
  const requestHasInventory = requestIntents.includes("inventory");
  const requestHasKnowledge =
    requestIntents.some((intent) => intent !== "inventory") ||
    (snapshot.request.action === "product_consultation" &&
      snapshot.request.needs.length > 0);
  const stockTimesMatch =
    (snapshot.stockFingerprint === null) === (snapshot.queriedAt === null);

  if (!stockTimesMatch || (snapshot.stockFingerprint !== null && !hasInventory)) {
    context.addIssue({ code: "custom", message: "invalid_stock_evidence" });
  }
  if (snapshot.replyKind === "inventory" &&
      (!hasInventory || hasKnowledge || !requestHasInventory || requestHasKnowledge)) {
    context.addIssue({ code: "custom", message: "invalid_inventory_reply_kind" });
  }
  if (snapshot.replyKind === "knowledge" &&
      (hasInventory || !hasKnowledge || requestHasInventory || !requestHasKnowledge)) {
    context.addIssue({ code: "custom", message: "invalid_knowledge_reply_kind" });
  }
  if (snapshot.replyKind === "mixed" &&
      ((!hasInventory || !hasKnowledge) && !snapshot.missing.some((kind) =>
        kind === "product_selection" || kind === "source_unavailable") ||
       (!hasInventory && !hasKnowledge) || !requestHasInventory || !requestHasKnowledge)) {
    context.addIssue({ code: "custom", message: "invalid_mixed_reply_kind" });
  }
  if (snapshot.replyKind === "clarification" &&
      (snapshot.products.length > 0 || snapshot.selection.length > 0 ||
       snapshot.stockFingerprint !== null || snapshot.queriedAt !== null)) {
    context.addIssue({ code: "custom", message: "invalid_clarification_reply_kind" });
  }
  if (snapshot.schemaVersion === 2 && codePointLength(JSON.stringify(snapshot)) > 20_000) {
    context.addIssue({code: "custom", message: "evidence_payload_too_large"});
  }
});

const inventoryEvidenceProductSchema = z.object({productCode: boundedText(128), productName: boundedText(300),
  unit: boundedText(50), active: z.literal(true)}).strict();
const inventoryEvidenceBase = {source: z.literal("autocount"), keyword: z.string().max(300), observedAt: timestampSchema};
const inventoryEvidenceResultSchema = z.discriminatedUnion("kind", [
  z.object({...inventoryEvidenceBase, kind: z.literal("resolved"), product: inventoryEvidenceProductSchema,
    total: z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/), queriedAt: timestampSchema,
    stockFingerprint: hashSchema}).strict(),
  z.object({...inventoryEvidenceBase, kind: z.literal("candidates"),
    candidates: z.array(inventoryEvidenceProductSchema).max(8), hasMore: z.boolean()}).strict(),
  z.object({...inventoryEvidenceBase, kind: z.literal("not_found")}).strict(),
  z.object({...inventoryEvidenceBase, kind: z.literal("unavailable"), reason: z.enum([
    "source_unavailable", "invalid_identity", "invalid_stock", "stale_stock", "unsafe_public_text",
  ])}).strict(),
  z.object({...inventoryEvidenceBase, kind: z.literal("clarify")}).strict(),
]);
const evidenceSnapshotV3Schema = z.object({
  schemaVersion: z.literal(3), replyKind: z.enum(["inventory", "clarification"]),
  locale: replyLanguageSchema, conversationVersion: versionSchema,
  request: consultationRouteSchema, results: z.array(inventoryEvidenceResultSchema).min(1).max(5),
  missing: z.array(z.enum(["product_selection", "source_unavailable"])).max(2).refine(unique),
  queriedAt: timestampSchema.nullable(),
}).strict().superRefine((snapshot, context) => {
  if (snapshot.request.replyLanguage !== snapshot.locale || snapshot.request.products.length !== snapshot.results.length ||
      snapshot.request.needs.length !== 0 || snapshot.request.products.some(product =>
        product.intents.length !== 1 || product.intents[0] !== "inventory")) {
    context.addIssue({code: "custom", message: "invalid_inventory_request"});
  }
  const missing = snapshot.results.some(result => result.kind === "unavailable") ? "source_unavailable" :
    snapshot.results.some(result => result.kind === "candidates" || result.kind === "clarify") ? "product_selection" : null;
  if (snapshot.replyKind !== (missing === null ? "inventory" : "clarification") ||
      JSON.stringify(snapshot.missing) !== JSON.stringify(missing === null ? [] : [missing])) {
    context.addIssue({code: "custom", message: "invalid_inventory_status"});
  }
  const times = snapshot.results.filter(result => result.kind === "resolved").map(result => result.queriedAt);
  const latest = times.length === 0 ? null : times.reduce((a, b) => Date.parse(a) > Date.parse(b) ? a : b);
  if (snapshot.queriedAt !== latest || codePointLength(JSON.stringify(snapshot)) > 20_000) {
    context.addIssue({code: "custom", message: "invalid_inventory_evidence"});
  }
});
const evidenceSnapshotSchema = evidenceSnapshotLegacySchema;

const packetProductSchema = z.object({
  ref: packetRefSchema.regex(/^p[1-9][0-9]*$/),
  publicName: boundedText(300),
  specification: boundedText(300),
  missing: z.array(missingKindSchema).max(5).refine(unique).optional(),
  intents: z.array(knowledgeIntentSchema).min(1).max(8).refine(unique).optional(),
}).strict();

const packetFactSchema = z.object({
  ref: packetRefSchema.regex(/^f[1-9][0-9]*$/),
  productRef: packetRefSchema.regex(/^p[1-9][0-9]*$/),
  kind: publicFactKindSchema,
  text: boundedText(600),
  required: z.boolean(),
}).strict();

const packetStockSchema = z.object({
  ref: packetRefSchema.regex(/^s[1-9][0-9]*$/),
  productRef: packetRefSchema.regex(/^p[1-9][0-9]*$/),
  customerText: boundedText(4_096),
}).strict();

const publicReplyPacketSchema = z.object({
  locale: replyLanguageSchema,
  customerMessage: boundedText(500),
  context: z.array(boundedText(3_000)).max(6),
  products: z.array(packetProductSchema).max(5),
  facts: z.array(packetFactSchema).max(24),
  stocks: z.array(packetStockSchema).max(5),
  missing: z.array(missingKindSchema).max(5).refine(unique),
}).strict().superRefine((packet, context) => {
  if (packet.products.some((product) => product.missing?.some((kind) => !packet.missing.includes(kind)))) {
    context.addIssue({ code: "custom", message: "unknown_product_missing_kind" });
  }
  const productRefs = packet.products.map((product) => product.ref);
  const factRefs = packet.facts.map((fact) => fact.ref);
  const stockRefs = packet.stocks.map((stock) => stock.ref);
  if (!unique(productRefs) || !unique(factRefs) || !unique(stockRefs)) {
    context.addIssue({ code: "custom", message: "duplicate_packet_ref" });
  }
  const products = new Set(productRefs);
  if (packet.facts.some((fact) => !products.has(fact.productRef)) ||
      packet.stocks.some((stock) => !products.has(stock.productRef))) {
    context.addIssue({ code: "custom", message: "unknown_packet_product_ref" });
  }
  const contextLength = packet.context.reduce(
    (total, value) => total + codePointLength(value),
    0,
  );
  if (contextLength > 3_000) {
    context.addIssue({ code: "custom", message: "context_too_large" });
  }
  const requestLength =
    codePointLength(packet.customerMessage) +
    contextLength +
    packet.products.reduce(
      (total, product) =>
        total +
        codePointLength(product.publicName) +
        codePointLength(product.specification),
      0,
    ) +
    packet.facts.reduce((total, fact) => total + codePointLength(fact.text), 0) +
    packet.stocks.reduce(
      (total, stock) => total + codePointLength(stock.customerText),
      0,
    );
  if (requestLength > 12_000) {
    context.addIssue({ code: "custom", message: "model_payload_too_large" });
  }
});

const replyBlockSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("fact"),
    ref: packetRefSchema.regex(/^f[1-9][0-9]*$/),
  }).strict(),
  z.object({
    kind: z.literal("stock"),
    ref: packetRefSchema.regex(/^s[1-9][0-9]*$/),
  }).strict(),
  z.object({
    kind: z.literal("missing"),
    type: missingKindSchema,
  }).strict(),
  z.object({
    kind: z.literal("question"),
    type: z.enum(["choose_product", "brand_or_specification", "customer_need"]),
  }).strict(),
]);

const replyPlanSchema = z.object({
  locale: replyLanguageSchema,
  openingStyle: z.enum(["none", "acknowledge"]),
  closingStyle: z.enum(["none", "invite_followup"]),
  blocks: z.array(replyBlockSchema).max(35),
  evidence: z.array(packetRefSchema).max(29).refine(unique),
  missingInformation: z.array(missingKindSchema).max(5).refine(unique),
  recommendedNextStep: z.enum([
    "none",
    "choose_product",
    "clarify_need",
    "human_check",
  ]),
  claimsRequiringConfirmation: z.array(missingKindSchema).max(5).refine(unique),
}).strict().superRefine((plan, context) => {
  if (plan.blocks.filter((block) => block.kind === "question").length > 1) {
    context.addIssue({ code: "custom", message: "too_many_questions" });
  }
  const contentBlocks = plan.blocks
    .filter((block) => block.kind === "fact" || block.kind === "stock")
    .map((block) => `${block.kind}:${block.ref}`);
  if (!unique(contentBlocks)) {
    context.addIssue({ code: "custom", message: "duplicate_content_block" });
  }
  const missingBlocks = plan.blocks
    .filter((block) => block.kind === "missing")
    .map((block) => block.type);
  if (!unique(missingBlocks)) {
    context.addIssue({ code: "custom", message: "duplicate_missing_block" });
  }
});

function validateReplyPlan(plan: ReplyPlan, packet: PublicReplyPacket): void {
  if (plan.locale !== packet.locale) throw invalidContract();
  const factRefs = new Set(packet.facts.map((fact) => fact.ref));
  const stockRefs = new Set(packet.stocks.map((stock) => stock.ref));
  const evidenceRefs = new Set([...factRefs, ...stockRefs]);
  const missing = new Set(packet.missing);

  for (const block of plan.blocks) {
    if (block.kind === "fact" && !factRefs.has(block.ref)) throw invalidContract();
    if (block.kind === "stock" && !stockRefs.has(block.ref)) throw invalidContract();
    if (block.kind === "missing" && !missing.has(block.type)) throw invalidContract();
    if ((block.kind === "fact" || block.kind === "stock") &&
        !plan.evidence.includes(block.ref)) {
      throw invalidContract();
    }
  }
  if (plan.evidence.some((ref) => !evidenceRefs.has(ref)) ||
      plan.missingInformation.some((kind) => !missing.has(kind)) ||
      plan.claimsRequiringConfirmation.some((kind) => !missing.has(kind))) {
    throw invalidContract();
  }
}

export function parsePublicArticle(value: unknown): PublicArticle {
  return parseClosed(publicArticleSchema, value);
}

export function parseProductProfile(value: unknown): ProductProfile {
  return parseClosed(productProfileSchema, value);
}

export function parseStaffArticle(value: unknown): StaffArticle {
  return parseClosed(staffArticleSchema, value);
}

export function parseStaffProductBrief(value: unknown): StaffProductBrief {
  return parseClosed(staffProductBriefSchema, value);
}

export function parseProductPage(value: unknown): ProductPage {
  return parseClosed(productPageSchema, value);
}

export function parseKnowledgeEvidencePreview(value: unknown): KnowledgeEvidencePreview {
  return parseClosed(z.object({
    replyKind: replyKindSchema,
    publicFacts: z.array(publicFactSchema).max(24),
    products: z.array(z.strictObject({publicName:boundedText(300),source:z.literal("sourceset"),queriedAt:timestampSchema})).max(8).optional(),
    missing: z.array(missingKindSchema).max(5).refine(unique),
    templateFallback: z.boolean(),
    queriedAt: timestampSchema.nullable(),
    validatedAt: timestampSchema.nullable(),
  }).strict(), value);
}

export function parseSaveProfileInput(value: unknown): SaveProfileInput {
  return parseClosed(saveProfileInputSchema, value);
}

export function parseSaveArticleInput(value: unknown): SaveArticleInput {
  return parseClosed(saveArticleInputSchema, value);
}

export function parseEvidenceSnapshot(value: unknown): EvidenceSnapshot {
  return parseClosed(evidenceSnapshotSchema, value) as EvidenceSnapshot;
}

export function parseInventoryEvidenceSnapshot(value: unknown): EvidenceSnapshotV3 {
  return parseClosed(evidenceSnapshotV3Schema, value) as EvidenceSnapshotV3;
}

export function parseModelAttempt(value: unknown): ModelAttempt {
  return parseClosed(z.object({
    phase: z.enum(["route", "organize"]),
    promptVersion: z.enum(["n4b-inventory-route-v4", "pk-consult-route-v1", "pk-public-organize-v1", "pk-consult-route-v2", "pk-public-organize-v2"]),
    status: z.enum(["completed", "failed"]),
    usage: z.object({ promptTokens: z.number().int().nonnegative(), completionTokens: z.number().int().nonnegative(), totalTokens: z.number().int().nonnegative() }).strict().nullable(),
    latencyMs: z.number().int().nonnegative(),
    errorCategory: z.enum(["provider_authentication", "provider_rate_limited", "provider_unavailable", "provider_timeout", "provider_invalid_response", "provider_error"]).nullable(),
  }).strict().refine((attempt) =>
    (attempt.phase === "organize") === (["pk-public-organize-v1", "pk-public-organize-v2"].includes(attempt.promptVersion)) &&
    (attempt.status === "failed") === (attempt.errorCategory !== null) &&
    (attempt.status !== "completed" || attempt.usage !== null)), value);
}

export function parseConsultationRequest(value: unknown): ConsultationRequest {
  return parseClosed(consultationRequestSchema, value);
}

export function parseSentProductAnchor(value: unknown): SentProductAnchor {
  return parseClosed(sentProductAnchorSchema, value);
}

export function parseSentProductAnchors(value: unknown): readonly SentProductAnchor[] {
  return parseClosed(z.array(sentProductAnchorSchema).max(6), value);
}

export function parseReplyPlan(
  value: unknown,
  packet: PublicReplyPacket,
): ReplyPlan {
  const parsedPacket = parseClosed(publicReplyPacketSchema, packet);
  const parsedPlan = parseClosed(replyPlanSchema, value);
  validateReplyPlan(parsedPlan, parsedPacket);
  return parsedPlan;
}
