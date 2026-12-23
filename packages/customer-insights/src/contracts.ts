import { z } from "zod";
import { channelAccountIdSchema, phoneResolutionSchema } from "../../channel-contracts/src/whatsapp-contracts.js";
import { customerIdentitySummarySchema } from "../../customer-identity/src/public-schemas.js";

const id = z.uuid();
const time = z.iso.datetime({ offset: true });
const key = z.string().min(1).max(256);
const version = z.number().int().min(1).max(2_147_483_647);
const revision = z.number().int().min(0).max(2_147_483_647);
const debtor = z.string().regex(/^[1-9]\d{0,18}$/);
const decimal = z.string().max(40).regex(/^-?(?:0|[1-9]\d*)(?:\.\d*[1-9])?$/).refine(v => v !== "-0");
const shortText = z.string().min(1).max(1024);
export const insightLocaleSchema = z.enum(["zh", "en", "ms"]);
export const insightRangeDaysSchema = z.union([z.literal(30), z.literal(90), z.literal(365)]);
export const insightStateSchema = z.enum(["queued", "running", "ready", "incomplete", "needs_confirmation", "unavailable", "superseded"]);
const errorCategory = z.enum(["invalid_request", "forbidden", "not_found", "unavailable", "timeout", "superseded", "source_policy_unverified"]);
export class InsightError extends Error {
  constructor(readonly category: z.infer<typeof errorCategory>) { super(category); this.name = "InsightError"; }
}
export const insightUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative(), completionTokens: z.number().int().min(0).max(2048), totalTokens: z.number().int().nonnegative(),
}).strict().refine(v => v.totalTokens === v.promptTokens + v.completionTokens);
export const purchaseWindowSchema = z.object({ rangeDays: insightRangeDaysSchema, from: time, to: time }).strict()
  .refine(v => Date.parse(v.from) < Date.parse(v.to));
export const insightAttemptOutcomeSchema = z.object({ status: z.enum(["completed", "failed", "uncertain"]),
  usage: insightUsageSchema.nullable(), errorCategory: key.nullable() }).strict();
export const insightVersionsSchema = z.object({ historyRevision: z.string().regex(/^[1-9]\d{0,19}:\d{1,20}$/),
  identityVersion: version, lookupRevision: revision, bindingFingerprint: key, assignmentFingerprint: key,
  conversationVersion: version, mode: z.enum(["ai_assist", "human_only"]), policyVersion: z.literal("customer-insights-v1"),
}).strict();
export const insightRequestSchema = z.object({ conversationId: id, locale: insightLocaleSchema, rangeDays: insightRangeDaysSchema,
  expectedHistoryRevision: insightVersionsSchema.shape.historyRevision }).strict();
export const conversationConfirmInputSchema = z.object({ conversationId: id, expectedIdentityVersion: version,
  expectedLookupRevision: revision, debtorKey: debtor }).strict();
export const messageEvidenceSchema = z.object({ messageId: id, direction: z.enum(["inbound", "outbound"]),
  origin: z.enum(["live", "history", "append", "phone", "application", "legacy"]), bodyText: z.string().min(1).max(4096),
  occurredAt: time, retainedUntil: time }).strict().refine(v => Date.parse(v.occurredAt) < Date.parse(v.retainedUntil));
export const insightContextSchema = z.object({ conversationId: id, contactId: id, accountId: channelAccountIdSchema,
  versions: insightVersionsSchema, phone: phoneResolutionSchema, identity: customerIdentitySummarySchema.nullable(),
  activeBinding: z.object({ sourceCustomerId: key, verifiedBy: id, revokedAt: time.nullable() }).strict().nullable(),
  publicProductNames: z.array(z.string().min(1).max(300)).max(8).refine(names => new Set(names).size === names.length).optional(),
  messages: z.array(messageEvidenceSchema).max(100),
}).strict();
export const insightJobSchema = z.object({ jobId: key, leaseToken: key, conversationId: id, locale: insightLocaleSchema,
  rangeDays: insightRangeDaysSchema, versions: insightVersionsSchema, leaseUntil: time }).strict();
const accessReason = z.enum(["phone_missing", "identity_conflict", "binding_conflict", "stale_match", "lookup_unavailable", "result_truncated",
  "unmatched", "untrusted_phone_source", "region_assumed", "cash_sale_account", "shared_number", "revoked_binding"]);
export const purchaseAccessSchema = z.union([
  z.object({ kind: z.enum(["automatic", "manual"]), debtorKey: debtor, inactive: z.boolean() }).strict(),
  z.object({ kind: z.enum(["recheck", "needs_confirmation", "unavailable"]), reason: accessReason }).strict(),
]);
export const purchaseLineSchema = z.object({ docType: z.enum(["IV", "CS", "CN"]), docKey: debtor, dtlKey: debtor, debtorKey: debtor,
  itemCode: key, uom: z.string().min(1).max(64), publicName: z.string().min(1).max(256).nullable(), qty: decimal.nullable(),
  freeQty: decimal.nullable(), occurredAt: time, canonicalSaleKey: key.nullable(),
  kind: z.enum(["sale", "quantity_return", "amount_only_adjustment"]),
}).strict();
export const purchaseStatisticSchema = z.object({ itemCode: key, uom: z.string().min(1).max(64),
  publicName: z.string().min(1).max(256).nullable(), saleQty: decimal, returnedQty: decimal, netQty: decimal, freeQty: decimal,
  purchaseCount: z.number().int().nonnegative(), lastPurchaseAt: time.nullable(),
}).strict();
export const purchaseResultSchema = z.object({ status: z.enum(["ready", "incomplete", "source_policy_unverified", "unavailable"]),
  from: time, to: time, queriedAt: time, complete: z.boolean(), stats: z.array(purchaseStatisticSchema).max(2000), sourceFingerprint: key,
  reason: z.enum(["source_policy_unverified", "unavailable", "timeout", "truncated", "invalid_quantity", "source_changed", "ambiguous_transfer"]).nullable(),
}).strict().refine(v => Date.parse(v.from) < Date.parse(v.to) && (v.status === "ready" ? v.complete && v.reason === null : !v.complete));
export const summaryFactSchema = z.object({ kind: z.enum(["customer_statement", "erp_fact"]), text: shortText,
  evidenceIds: z.array(key).min(1).max(8), quote: z.string().min(1).max(1024).nullable() }).strict();
export const summaryInferenceSchema = z.object({ text: shortText, evidenceIds: z.array(key).min(1).max(8), confirmationRequired: z.literal(true) }).strict();
export const organizedInsightSchema = z.object({ locale: insightLocaleSchema, facts: z.array(summaryFactSchema).max(20),
  inferences: z.array(summaryInferenceSchema).max(10), missingInformation: z.array(shortText).max(10), recommendedNextStep: shortText,
  status: z.enum(["ready", "unavailable"]), errorCategory: key.nullable(), usage: insightUsageSchema.nullable(),
}).strict().refine(v => v.status !== "ready" || v.errorCategory === null);
export const insightPacketSchema = z.object({ schemaVersion: z.literal(1), locale: insightLocaleSchema,
  messages: z.array(z.object({ ref: key, text: z.string().min(1).max(4096), direction: z.enum(["inbound", "outbound"]), occurredAt: time }).strict()).max(40),
  purchases: z.array(purchaseStatisticSchema.omit({ itemCode: true }).extend({ ref: key, productRef: key }).strict()).max(8),
  coverage: z.object({ complete: z.boolean(), from: time.nullable(), to: time.nullable(), excludedCount: z.number().int().nonnegative() }).strict(),
}).strict();
export const insightEvidenceRefSchema = z.object({ ref: key, kind: z.enum(["message", "purchase"]), messageId: id.nullable(),
  statKey: key.nullable(), expiresAt: time }).strict().refine(v => v.kind === "message"
  ? v.messageId !== null && v.statKey === null : v.messageId === null && v.statKey !== null);
export const insightViewSchema = z.object({ conversationId: id, locale: insightLocaleSchema, state: insightStateSchema,
  historyRevision: insightVersionsSchema.shape.historyRevision, generatedAt: time.nullable(), expiresAt: time.nullable(), purchaseStale: z.boolean(),
  purchase: purchaseResultSchema.nullable(), summary: organizedInsightSchema.nullable(),
  association: z.enum(["automatic_unverified", "staff_confirmed", "unresolved"]), reason: key.nullable(),
  evidenceRefs: z.array(insightEvidenceRefSchema).max(48),
}).strict().refine(v => v.summary === null || v.summary.locale === v.locale);
const documentRules = z.object({ IV: z.array(key).min(1).max(10), CS: z.array(key).min(1).max(10), CN: z.array(key).min(1).max(10) }).strict();
export const creditNoteRulesSchema = z.object({ quantityReturnValues: z.array(key).min(1).max(10),
  valueOnlyAdjustmentValues: z.array(key).min(1).max(10) }).strict().refine(rules =>
  new Set([...rules.quantityReturnValues, ...rules.valueOnlyAdjustmentValues]).size ===
    rules.quantityReturnValues.length + rules.valueOnlyAdjustmentValues.length);
export const verifiedPurchasePolicySchema = z.object({ version: key, database: z.literal("SAMPLE_SANDBOXMSB"),
  schemaFingerprint: z.string().regex(/^[a-f0-9]{64}$/), reviewedEvidenceHash: z.string().regex(/^[a-f0-9]{64}$/),
  cancelledValues: z.object({ included: documentRules, excluded: documentRules }).strict(),
  // null is an explicit reviewed CS no-DocStatus rule, never a default or a missing key.
  effectiveStatuses: documentRules.extend({ CS: documentRules.shape.CS.nullable() }),
  creditNoteRules: creditNoteRulesSchema,
  nullFreeQty: z.enum(["invalid", "no_gift"]), emptyItemCode: z.enum(["invalid", "non_quantity"]),
  returnQuantitySign: z.enum(["positive", "negative"]), transferRule: z.literal("final-sale-only"),
  consistency: z.enum(["snapshot", "bounded-serializable"]),
}).strict();

export type InsightLocale = z.infer<typeof insightLocaleSchema>;
export type InsightRangeDays = z.infer<typeof insightRangeDaysSchema>;
export type InsightState = z.infer<typeof insightStateSchema>;
export type PurchaseWindow = z.infer<typeof purchaseWindowSchema>;
export type InsightAttemptOutcome = z.infer<typeof insightAttemptOutcomeSchema>;
export type InsightVersions = z.infer<typeof insightVersionsSchema>;
export type InsightRequest = z.infer<typeof insightRequestSchema>;
export type ConversationConfirmInput = z.infer<typeof conversationConfirmInputSchema>;
export type MessageEvidence = z.infer<typeof messageEvidenceSchema>;
export type InsightContext = z.infer<typeof insightContextSchema>;
export type InsightJob = z.infer<typeof insightJobSchema>;
export type PurchaseAccess = z.infer<typeof purchaseAccessSchema>;
export type PurchaseLine = z.infer<typeof purchaseLineSchema>;
export type PurchaseStatistic = z.infer<typeof purchaseStatisticSchema>;
export type PurchaseResult = z.infer<typeof purchaseResultSchema>;
export type SummaryFact = z.infer<typeof summaryFactSchema>;
export type SummaryInference = z.infer<typeof summaryInferenceSchema>;
export type OrganizedInsight = z.infer<typeof organizedInsightSchema>;
export type InsightPacket = z.infer<typeof insightPacketSchema>;
export type InsightEvidenceRef = z.infer<typeof insightEvidenceRefSchema>;
export type InsightView = z.infer<typeof insightViewSchema>;
export type VerifiedPurchasePolicy = z.infer<typeof verifiedPurchasePolicySchema>;
export type PreparedInsightEvidence = { packet: InsightPacket; privateMap: ReadonlyMap<string, MessageEvidence | PurchaseStatistic>; semanticKey: string; expiresAt: string };

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new InsightError("invalid_request");
  return result.data;
}
export const parseInsightLocale = (v: unknown) => parse(insightLocaleSchema, v);
export const parseInsightRangeDays = (v: unknown) => parse(insightRangeDaysSchema, v);
export const parseInsightState = (v: unknown) => parse(insightStateSchema, v);
export const parsePurchaseWindow = (v: unknown) => parse(purchaseWindowSchema, v);
export const parseInsightAttemptOutcome = (v: unknown) => parse(insightAttemptOutcomeSchema, v);
export const parseInsightVersions = (v: unknown) => parse(insightVersionsSchema, v);
export const parseInsightRequest = (v: unknown) => parse(insightRequestSchema, v);
export const parseConversationConfirmInput = (v: unknown) => parse(conversationConfirmInputSchema, v);
export const parseMessageEvidence = (v: unknown) => parse(messageEvidenceSchema, v);
export const parseInsightContext = (v: unknown) => parse(insightContextSchema, v);
export const parseInsightJob = (v: unknown) => parse(insightJobSchema, v);
export const parsePurchaseAccess = (v: unknown) => parse(purchaseAccessSchema, v);
export const parsePurchaseLine = (v: unknown) => parse(purchaseLineSchema, v);
export const parsePurchaseStatistic = (v: unknown) => parse(purchaseStatisticSchema, v);
export const parsePurchaseResult = (v: unknown) => parse(purchaseResultSchema, v);
export const parseSummaryFact = (v: unknown) => parse(summaryFactSchema, v);
export const parseSummaryInference = (v: unknown) => parse(summaryInferenceSchema, v);
export const parseOrganizedInsight = (v: unknown) => parse(organizedInsightSchema, v);
export const parseInsightPacket = (v: unknown) => parse(insightPacketSchema, v);
export const parseInsightEvidenceRef = (v: unknown) => parse(insightEvidenceRefSchema, v);
export const parseInsightView = (v: unknown) => parse(insightViewSchema, v);
export const parseVerifiedPurchasePolicy = (v: unknown) => parse(verifiedPurchasePolicySchema, v);
