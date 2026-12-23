import { z } from "zod";
import { channelAccountIdSchema } from "../../channel-contracts/src/whatsapp-contracts.js";
import { salesStageSchema } from "../../sales-workspace/src/contracts.js";

const uuid = z.uuid();
const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);
const isoTimestamp = z.iso.datetime({ offset: true });
const positiveVersion = z.number().int().min(1).max(2_147_483_647);
const nonEmptyText = (max: number) =>
  z.string().trim().min(1).max(max).refine((v) => !v.includes("\0"), { message: "null_byte_disallowed" });

export const MARKETING_UNSUBSCRIBE_KEYWORD_PATTERN = /(?:\b(?:STOP|UNSUBSCRIBE|BERHENTI|HENTI\s+LANGGANAN)\b|退订|取消订阅)/iu;

export const marketingUnsubscribeHintSchema = z
  .string()
  .trim()
  .min(8)
  .max(300)
  .refine((v) => !v.includes("\0") && !/[\p{Cc}]/u.test(v), { message: "invalid_unsubscribe_hint_chars" })
  .refine((v) => MARKETING_UNSUBSCRIBE_KEYWORD_PATTERN.test(v), { message: "unsubscribe_keyword_required" });

export const MARKETING_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MARKETING_EXPIRY_WINDOW_MS = 30 * 60 * 1000;
export const MARKETING_MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

export const marketingRoleSchema = z.enum(["agent", "manager", "admin"]);
export type MarketingRole = z.infer<typeof marketingRoleSchema>;

export const marketingLocaleSchema = z.enum(["en", "zh", "ms"]);
export type MarketingLocale = z.infer<typeof marketingLocaleSchema>;
export type MarketingSalesStage = z.infer<typeof salesStageSchema>;

export const marketingAssetMimeSchema = z.enum(["image/jpeg", "image/png"]);
export type MarketingAssetMime = z.infer<typeof marketingAssetMimeSchema>;

export const marketingSubscriptionStatusSchema = z.enum(["subscribed", "unsubscribed", "unknown"]);
export type MarketingSubscriptionStatus = z.infer<typeof marketingSubscriptionStatusSchema>;

export const marketingCampaignStatusSchema = z.enum([
  "draft",
  "pending_review",
  "approved",
  "rejected",
  "scheduled",
  "running",
  "paused",
  "completed",
  "cancelled",
  "expired",
]);
export type MarketingCampaignStatus = z.infer<typeof marketingCampaignStatusSchema>;

export const marketingDeliveryStateSchema = z.enum([
  "queued",
  "sending",
  "accepted",
  "delivered",
  "read",
  "failed",
  "skipped",
  "uncertain",
  "cancelled",
  "expired",
]);
export type MarketingDeliveryState = z.infer<typeof marketingDeliveryStateSchema>;

export const marketingSkipReasonSchema = z.enum([
  "not_subscribed",
  "unsubscribed",
  "identity_unverified",
  "identity_conflict",
  "no_delivery_jid",
  "unauthorized_agent_scope",
  "conversation_closed",
  "duplicate_recipient",
  "already_reached_or_uncertain",
  "expired_window",
  "emergency_stopped",
]);
export type MarketingSkipReason = z.infer<typeof marketingSkipReasonSchema>;

export const marketingHttpsUrlSchema = z
  .string()
  .trim()
  .min(10)
  .max(512)
  .refine((value) => {
    if (/\s|\p{C}/u.test(value)) return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }, { message: "invalid_https_url" });

/**
 * Malaysia local date-time string without zone ambiguity: `YYYY-MM-DDTHH:mm` (MYT, UTC+8).
 */
export const marketingMytDateTimeSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "invalid_myt_datetime")
  .refine((value) => parseMalaysiaDateTimeToUtcIso(value) !== null, "invalid_myt_calendar_date");

export function parseMalaysiaDateTimeToUtcIso(mytInput: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(mytInput.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const utcCheck = new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0));
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    return null;
  }
  const utcMs = utcCheck.getTime() - MARKETING_MYT_OFFSET_MS;
  return new Date(utcMs).toISOString();
}

export function formatUtcIsoToMalaysiaTime(utcIso: string): string {
  const parsedMs = Date.parse(utcIso);
  if (!Number.isFinite(parsedMs)) return "";
  const myt = new Date(parsedMs + MARKETING_MYT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${myt.getUTCFullYear()}-${pad(myt.getUTCMonth() + 1)}-${pad(myt.getUTCDate())} ${pad(myt.getUTCHours())}:${pad(myt.getUTCMinutes())} MYT`;
}

export function formatUtcIsoToMalaysiaInput(utcIso: string): string {
  const parsedMs = Date.parse(utcIso);
  if (!Number.isFinite(parsedMs)) return "";
  const myt = new Date(parsedMs + MARKETING_MYT_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${myt.getUTCFullYear()}-${pad(myt.getUTCMonth() + 1)}-${pad(myt.getUTCDate())}T${pad(myt.getUTCHours())}:${pad(myt.getUTCMinutes())}`;
}

export function renderMarketingCaption(input: {
  readonly bodyText: string;
  readonly ctaUrl: string;
  readonly unsubscribeHint: string;
}): string {
  const body = input.bodyText.trim();
  const url = input.ctaUrl.trim();
  const hint = input.unsubscribeHint.trim();
  return `${body}\n\n${url}\n\n${hint}`;
}

export const marketingCapabilitiesSchema = z.object({
  enabled: z.boolean(),
  sendEnabled: z.boolean(),
  emergencyStopped: z.boolean(),
  writesEnabled: z.boolean(),
  actorId: uuid,
  role: marketingRoleSchema,
  canApprove: z.boolean(),
  canSchedule: z.boolean(),
  canEmergencyStop: z.boolean(),
}).strict();
export type MarketingCapabilities = z.infer<typeof marketingCapabilitiesSchema>;

export const marketingControlsSchema = z.object({
  sendEnabled: z.boolean(),
  emergencyStopped: z.boolean(),
  reason: z.string().max(256).nullable(),
  updatedBy: z.object({ id: uuid, displayName: nonEmptyText(128) }).strict().nullable(),
  updatedAt: isoTimestamp.nullable(),
}).strict();
export type MarketingControls = z.infer<typeof marketingControlsSchema>;

export const marketingControlsStopInputSchema = z.object({
  reason: nonEmptyText(256),
}).strict();

export const marketingOverviewSchema = z.object({
  totalCampaigns: z.number().int().nonnegative(),
  draftCount: z.number().int().nonnegative(),
  pendingReviewCount: z.number().int().nonnegative(),
  scheduledCount: z.number().int().nonnegative(),
  runningCount: z.number().int().nonnegative(),
  pausedCount: z.number().int().nonnegative(),
  subscribedContactsCount: z.number().int().nonnegative(),
  unsubscribedContactsCount: z.number().int().nonnegative(),
  totalGroupsCount: z.number().int().nonnegative(),
  deliveriesQueuedCount: z.number().int().nonnegative(),
  deliveriesAcceptedOrBetterCount: z.number().int().nonnegative(),
  deliveriesFailedOrUncertainCount: z.number().int().nonnegative(),
}).strict();
export type MarketingOverview = z.infer<typeof marketingOverviewSchema>;

export const marketingOwnersQuerySchema = z.object({
  q: z.string().trim().max(80).regex(/^\P{C}*$/u).default(""),
  limit: z.number().int().min(1).max(100).default(50),
}).strict();
export type MarketingOwnersQuery = z.infer<typeof marketingOwnersQuerySchema>;

export const marketingOwnerItemSchema = z.object({
  id: uuid,
  displayName: nonEmptyText(128),
}).strict();
export type MarketingOwnerItem = z.infer<typeof marketingOwnerItemSchema>;

export const marketingOwnerListSchema = z.object({
  items: z.array(marketingOwnerItemSchema).max(100),
  truncated: z.boolean(),
}).strict();
export type MarketingOwnerList = z.infer<typeof marketingOwnerListSchema>;

export const marketingEligibleQuerySchema = z.object({
  salesStage: salesStageSchema.optional(),
  ownerId: uuid.optional(),
  q: z.string().trim().max(80).regex(/^\P{C}*$/u).default(""),
  limit: z.number().int().min(1).max(200).default(100),
}).strict();
export type MarketingEligibleQuery = z.infer<typeof marketingEligibleQuerySchema>;

export const marketingEligibleConversationSchema = z.object({
  conversationId: uuid,
  contactId: uuid,
  channelAccountId: channelAccountIdSchema.nullable(),
  displayName: nonEmptyText(128),
  ownerId: uuid.nullable(),
  ownerName: nonEmptyText(128).nullable(),
  salesStage: salesStageSchema,
  subscriptionStatus: marketingSubscriptionStatusSchema,
  identityStatus: z.enum(["verified", "unverified", "conflict", "no_jid"]),
  maskedPhone: z.string().max(32).nullable(),
  lastMessageAt: isoTimestamp.nullable(),
}).strict();
export type MarketingEligibleConversation = z.infer<typeof marketingEligibleConversationSchema>;

export const marketingEligiblePageSchema = z.object({
  items: z.array(marketingEligibleConversationSchema).max(200),
  truncated: z.boolean(),
}).strict();
export type MarketingEligiblePage = z.infer<typeof marketingEligiblePageSchema>;

export const marketingGroupSchema = z.object({
  id: uuid,
  name: nonEmptyText(120),
  description: z.string().trim().max(400).nullable(),
  memberCount: z.number().int().nonnegative(),
  eligibleCount: z.number().int().nonnegative(),
  createdBy: z.object({ id: uuid, displayName: nonEmptyText(128) }).strict(),
  updatedAt: isoTimestamp,
}).strict();
export type MarketingGroup = z.infer<typeof marketingGroupSchema>;

export const marketingGroupListSchema = z.object({
  items: z.array(marketingGroupSchema).max(200),
}).strict();

export const marketingGroupMemberSchema = z.object({
  conversationId: uuid,
  contactId: uuid,
  displayName: nonEmptyText(128),
  ownerId: uuid.nullable(),
  ownerName: nonEmptyText(128).nullable(),
  salesStage: salesStageSchema,
  subscriptionStatus: marketingSubscriptionStatusSchema,
  identityStatus: z.enum(["verified", "unverified", "conflict", "no_jid"]),
  addedAt: isoTimestamp,
}).strict();
export type MarketingGroupMember = z.infer<typeof marketingGroupMemberSchema>;

export const marketingGroupDetailSchema = marketingGroupSchema.extend({
  members: z.array(marketingGroupMemberSchema).max(500),
}).strict();
export type MarketingGroupDetail = z.infer<typeof marketingGroupDetailSchema>;

export const marketingCreateGroupInputSchema = z.object({
  name: nonEmptyText(120),
  description: z.string().trim().max(400).optional(),
  conversationIds: z.array(uuid).max(200).optional(),
}).strict();

export const marketingRenameGroupInputSchema = z.object({
  name: nonEmptyText(120),
  description: z.string().trim().max(400).nullable().optional(),
}).strict();
export type MarketingRenameGroupInput = z.infer<typeof marketingRenameGroupInputSchema>;

export const marketingDeleteGroupResultSchema = z.object({
  deletedGroupId: uuid,
}).strict();
export type MarketingDeleteGroupResult = z.infer<typeof marketingDeleteGroupResultSchema>;

export const marketingModifyGroupMembersInputSchema = z.object({
  conversationIds: z.array(uuid).min(1).max(200).refine((ids) => new Set(ids).size === ids.length, "duplicate_ids"),
}).strict();

export const marketingSubscriptionItemSchema = z.object({
  contactId: uuid,
  conversationId: uuid.nullable(),
  displayName: nonEmptyText(128),
  ownerId: uuid.nullable(),
  ownerName: nonEmptyText(128).nullable(),
  status: marketingSubscriptionStatusSchema,
  optInAt: isoTimestamp.nullable(),
  optInEvidence: z.string().max(400).nullable(),
  unsubscribedAt: isoTimestamp.nullable(),
  unsubscribeSource: z.enum(["inbound_keyword", "staff_manual"]).nullable(),
  updatedAt: isoTimestamp,
}).strict();
export type MarketingSubscriptionItem = z.infer<typeof marketingSubscriptionItemSchema>;

export const marketingSubscriptionListSchema = z.object({
  items: z.array(marketingSubscriptionItemSchema).max(200),
}).strict();

export const marketingSubscriptionQuerySchema = z.object({
  status: marketingSubscriptionStatusSchema.optional(),
  q: z.string().trim().max(80).regex(/^\P{C}*$/u).default(""),
  limit: z.number().int().min(1).max(200).default(100),
}).strict();

export const marketingOptInInputSchema = z.object({
  contactId: uuid,
  optInAt: isoTimestamp,
  optInEvidence: nonEmptyText(400),
}).strict();

export const marketingUnsubscribeInputSchema = z.object({
  contactId: uuid,
  reason: z.string().trim().max(256).optional(),
}).strict();

export const marketingAssetSchema = z.object({
  assetId: uuid,
  mimeType: marketingAssetMimeSchema,
  byteSize: z.number().int().positive().max(MARKETING_MAX_IMAGE_BYTES),
  sha256: sha256Hex,
  createdAt: isoTimestamp,
}).strict();
export type MarketingAsset = z.infer<typeof marketingAssetSchema>;

export const marketingUploadAssetInputSchema = z.object({
  mimeType: marketingAssetMimeSchema,
  base64Data: z.string().min(8).max(Math.ceil((MARKETING_MAX_IMAGE_BYTES * 4) / 3) + 16),
}).strict();

export const marketingRecipientPreviewItemSchema = z.object({
  contactId: uuid,
  conversationId: uuid,
  displayName: nonEmptyText(128),
  channelAccountId: channelAccountIdSchema.nullable(),
  maskedRecipient: z.string().min(1).max(64).nullable(),
  salesStage: salesStageSchema,
  ownerId: uuid.nullable(),
  ownerName: nonEmptyText(128).nullable(),
  subscriptionStatus: marketingSubscriptionStatusSchema,
  eligible: z.boolean(),
  skipReason: marketingSkipReasonSchema.nullable(),
}).strict();
export type MarketingRecipientPreviewItem = z.infer<typeof marketingRecipientPreviewItemSchema>;

export const marketingDedupeSummarySchema = z.object({
  rawSelectedCount: z.number().int().nonnegative(),
  deduplicatedCount: z.number().int().nonnegative(),
  eligibleCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  skipBreakdown: z.record(z.string(), z.number().int().nonnegative()),
}).strict();
export type MarketingDedupeSummary = z.infer<typeof marketingDedupeSummarySchema>;

export const marketingPreviewSnapshotSchema = z.object({
  campaignId: uuid,
  campaignVersion: positiveVersion,
  previewHash: sha256Hex,
  assetId: uuid,
  imageSha256: sha256Hex,
  imageUrl: z.string().min(1).max(256),
  renderedCaption: z.string().min(1).max(4096),
  contentSha256: sha256Hex,
  scheduledAtMyt: marketingMytDateTimeSchema.nullable(),
  scheduledAtUtc: isoTimestamp.nullable(),
  expiresAtUtc: isoTimestamp.nullable(),
  groupIds: z.array(uuid).max(50),
  dedupeSummary: marketingDedupeSummarySchema,
  recipients: z.array(marketingRecipientPreviewItemSchema).max(500),
}).strict();
export type MarketingPreviewSnapshot = z.infer<typeof marketingPreviewSnapshotSchema>;

export const marketingCampaignSummarySchema = z.object({
  id: uuid,
  title: nonEmptyText(120),
  version: positiveVersion,
  status: marketingCampaignStatusSchema,
  assetId: uuid,
  imageSha256: sha256Hex,
  bodyText: nonEmptyText(2000),
  ctaUrl: marketingHttpsUrlSchema,
  unsubscribeHint: marketingUnsubscribeHintSchema,
  renderedCaption: z.string().min(1).max(4096),
  contentSha256: sha256Hex,
  groupIds: z.array(uuid).max(50),
  scheduledAtMyt: marketingMytDateTimeSchema.nullable(),
  scheduledAtUtc: isoTimestamp.nullable(),
  expiresAtUtc: isoTimestamp.nullable(),
  previewHash: sha256Hex.nullable(),
  createdBy: z.object({ id: uuid, displayName: nonEmptyText(128) }).strict(),
  reviewedBy: z.object({ id: uuid, displayName: nonEmptyText(128) }).strict().nullable(),
  reviewedAt: isoTimestamp.nullable(),
  reviewComment: z.string().max(400).nullable(),
  copiedFromCampaignId: uuid.nullable(),
  deliveryStats: z.object({
    total: z.number().int().nonnegative(),
    queued: z.number().int().nonnegative(),
    sending: z.number().int().nonnegative(),
    accepted: z.number().int().nonnegative(),
    delivered: z.number().int().nonnegative(),
    read: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    uncertain: z.number().int().nonnegative(),
    cancelled: z.number().int().nonnegative(),
    expired: z.number().int().nonnegative(),
  }).strict(),
  updatedAt: isoTimestamp,
}).strict();
export type MarketingCampaignSummary = z.infer<typeof marketingCampaignSummarySchema>;

export const marketingCampaignListSchema = z.object({
  items: z.array(marketingCampaignSummarySchema).max(200),
}).strict();

export const marketingCampaignDetailSchema = marketingCampaignSummarySchema.extend({
  previewSnapshot: marketingPreviewSnapshotSchema.nullable(),
}).strict();
export type MarketingCampaignDetail = z.infer<typeof marketingCampaignDetailSchema>;

export const marketingCreateCampaignInputSchema = z.object({
  title: nonEmptyText(120),
  assetId: uuid,
  bodyText: nonEmptyText(2000),
  ctaUrl: marketingHttpsUrlSchema,
  unsubscribeHint: marketingUnsubscribeHintSchema,
  groupIds: z.array(uuid).min(1).max(50).refine((ids) => new Set(ids).size === ids.length, "duplicate_group_ids"),
  scheduledAtMyt: marketingMytDateTimeSchema.nullable().optional(),
}).strict();
export type MarketingCreateCampaignInput = z.infer<typeof marketingCreateCampaignInputSchema>;

export const marketingUpdateCampaignInputSchema = marketingCreateCampaignInputSchema.extend({
  expectedVersion: positiveVersion,
}).strict();
export type MarketingUpdateCampaignInput = z.infer<typeof marketingUpdateCampaignInputSchema>;

export const marketingSubmitCampaignInputSchema = z.object({
  expectedVersion: positiveVersion,
  previewHash: sha256Hex,
}).strict();

export const marketingApproveCampaignInputSchema = z.object({
  expectedVersion: positiveVersion,
  previewHash: sha256Hex,
  scheduledAtMyt: marketingMytDateTimeSchema,
  comment: z.string().trim().max(400).optional(),
}).strict();

export const marketingRejectCampaignInputSchema = z.object({
  expectedVersion: positiveVersion,
  comment: nonEmptyText(400),
}).strict();

export const marketingCampaignLifecycleInputSchema = z.object({
  expectedVersion: positiveVersion,
  reason: z.string().trim().max(256).optional(),
}).strict();

export const marketingDeliveryRecordSchema = z.object({
  deliveryId: uuid,
  campaignId: uuid,
  campaignVersion: positiveVersion,
  contactId: uuid,
  conversationId: uuid,
  displayName: nonEmptyText(128),
  maskedRecipient: z.string().min(1).max(64).nullable(),
  state: marketingDeliveryStateSchema,
  reason: z.string().max(128).nullable(),
  providerMessageId: z.string().max(256).nullable(),
  scheduledAtUtc: isoTimestamp.nullable(),
  expiresAtUtc: isoTimestamp.nullable(),
  sentAt: isoTimestamp.nullable(),
  deliveredAt: isoTimestamp.nullable(),
  readAt: isoTimestamp.nullable(),
  updatedAt: isoTimestamp,
}).strict();
export type MarketingDeliveryRecord = z.infer<typeof marketingDeliveryRecordSchema>;

export const marketingDeliveryQuerySchema = z.object({
  state: marketingDeliveryStateSchema.optional(),
  q: z.string().trim().max(80).regex(/^\P{C}*$/u).default(""),
  limit: z.number().int().min(1).max(200).default(100),
}).strict();

export const marketingDeliveryPageSchema = z.object({
  items: z.array(marketingDeliveryRecordSchema).max(200),
  truncated: z.boolean(),
}).strict();
export type MarketingDeliveryPage = z.infer<typeof marketingDeliveryPageSchema>;

export type MarketingErrorCategory =
  | "invalid_request"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "unavailable"
  | "invalid_response"
  | "disabled";

export class MarketingError extends Error {
  constructor(readonly category: MarketingErrorCategory, readonly detail?: string) {
    super(detail ? `marketing_${category}:${detail}` : `marketing_${category}`);
    this.name = "MarketingError";
  }
}

export function parseMarketing<T>(schema: z.ZodType<T>, value: unknown, response = false): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new MarketingError(response ? "invalid_response" : "invalid_request");
  }
  return result.data;
}

export const parseMarketingId = (value: unknown): string => parseMarketing(uuid, value);
export const parseMarketingCapabilities = (value: unknown): MarketingCapabilities =>
  parseMarketing(marketingCapabilitiesSchema, value, true);
export const parseMarketingControls = (value: unknown): MarketingControls =>
  parseMarketing(marketingControlsSchema, value, true);
export const parseMarketingOverview = (value: unknown): MarketingOverview =>
  parseMarketing(marketingOverviewSchema, value, true);
export const parseMarketingOwnerList = (value: unknown): MarketingOwnerList =>
  parseMarketing(marketingOwnerListSchema, value, true);
export const parseMarketingDeleteGroupResult = (value: unknown): MarketingDeleteGroupResult =>
  parseMarketing(marketingDeleteGroupResultSchema, value, true);
export const parseMarketingEligiblePage = (value: unknown): MarketingEligiblePage =>
  parseMarketing(marketingEligiblePageSchema, value, true);
export const parseMarketingGroupList = (value: unknown) =>
  parseMarketing(marketingGroupListSchema, value, true);
export const parseMarketingGroupDetail = (value: unknown): MarketingGroupDetail =>
  parseMarketing(marketingGroupDetailSchema, value, true);
export const parseMarketingSubscriptionList = (value: unknown) =>
  parseMarketing(marketingSubscriptionListSchema, value, true);
export const parseMarketingAsset = (value: unknown): MarketingAsset =>
  parseMarketing(marketingAssetSchema, value, true);
export const parseMarketingCampaignList = (value: unknown) =>
  parseMarketing(marketingCampaignListSchema, value, true);
export const parseMarketingCampaignDetail = (value: unknown): MarketingCampaignDetail =>
  parseMarketing(marketingCampaignDetailSchema, value, true);
export const parseMarketingPreviewSnapshot = (value: unknown): MarketingPreviewSnapshot =>
  parseMarketing(marketingPreviewSnapshotSchema, value, true);
export const parseMarketingDeliveryPage = (value: unknown): MarketingDeliveryPage =>
  parseMarketing(marketingDeliveryPageSchema, value, true);
