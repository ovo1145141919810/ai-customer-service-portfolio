import { randomUUID } from "node:crypto";
import type { ReviewActor, ReviewAuthenticator } from "../../review-auth/src/supabase-review-auth.js";
import type { MarketingAssetStorage } from "./asset-store.js";
import { computeCaptionDigest } from "./crypto.js";
import {
  MARKETING_EXPIRY_WINDOW_MS,
  MarketingError,
  marketingApproveCampaignInputSchema,
  marketingCampaignLifecycleInputSchema,
  marketingControlsStopInputSchema,
  marketingCreateCampaignInputSchema,
  marketingCreateGroupInputSchema,
  marketingDeliveryQuerySchema,
  marketingEligibleQuerySchema,
  marketingModifyGroupMembersInputSchema,
  marketingOptInInputSchema,
  marketingOwnersQuerySchema,
  marketingRejectCampaignInputSchema,
  marketingRenameGroupInputSchema,
  marketingSubmitCampaignInputSchema,
  marketingSubscriptionQuerySchema,
  marketingUnsubscribeInputSchema,
  marketingUpdateCampaignInputSchema,
  marketingUploadAssetInputSchema,
  parseMalaysiaDateTimeToUtcIso,
  parseMarketing,
  parseMarketingAsset,
  parseMarketingCampaignDetail,
  parseMarketingCampaignList,
  parseMarketingCapabilities,
  parseMarketingControls,
  parseMarketingDeleteGroupResult,
  parseMarketingDeliveryPage,
  parseMarketingEligiblePage,
  parseMarketingGroupDetail,
  parseMarketingGroupList,
  parseMarketingId,
  parseMarketingOverview,
  parseMarketingOwnerList,
  parseMarketingPreviewSnapshot,
  parseMarketingSubscriptionList,
  renderMarketingCaption,
  type MarketingAsset,
  type MarketingAssetMime,
  type MarketingCampaignDetail,
  type MarketingCapabilities,
  type MarketingControls,
  type MarketingCreateCampaignInput,
  type MarketingDedupeSummary,
  type MarketingDeleteGroupResult,
  type MarketingDeliveryPage,
  type MarketingEligiblePage,
  type MarketingGroupDetail,
  type MarketingOverview,
  type MarketingOwnerList,
  type MarketingPreviewSnapshot,
  type MarketingRecipientPreviewItem,
  type MarketingRenameGroupInput,
  type MarketingUpdateCampaignInput,
} from "./contracts.js";

export interface MarketingAssetRecord {
  readonly assetId: string;
  readonly storageKey: string;
  readonly mimeType: MarketingAssetMime;
  readonly byteSize: number;
  readonly sha256: string;
  readonly createdAt: string;
}

export interface MarketingStore {
  controls(actor: ReviewActor, signal?: AbortSignal): Promise<unknown>;
  setEmergencyStop(actor: ReviewActor, stopped: boolean, reason: string | null, signal?: AbortSignal): Promise<unknown>;
  overview(actor: ReviewActor, signal?: AbortSignal): Promise<unknown>;
  listOwners?(actor: ReviewActor, query: ReturnType<typeof marketingOwnersQuerySchema.parse>, signal?: AbortSignal): Promise<unknown>;
  eligibleConversations(actor: ReviewActor, query: ReturnType<typeof marketingEligibleQuerySchema.parse>, signal?: AbortSignal): Promise<unknown>;
  listGroups(actor: ReviewActor, signal?: AbortSignal): Promise<unknown>;
  getGroup(actor: ReviewActor, groupId: string, signal?: AbortSignal): Promise<unknown>;
  createGroup(actor: ReviewActor, input: ReturnType<typeof marketingCreateGroupInputSchema.parse>, signal?: AbortSignal): Promise<unknown>;
  renameGroup?(actor: ReviewActor, groupId: string, input: MarketingRenameGroupInput, signal?: AbortSignal): Promise<unknown>;
  deleteGroup?(actor: ReviewActor, groupId: string, signal?: AbortSignal): Promise<unknown>;
  addGroupMembers(actor: ReviewActor, groupId: string, conversationIds: readonly string[], signal?: AbortSignal): Promise<unknown>;
  removeGroupMembers(actor: ReviewActor, groupId: string, conversationIds: readonly string[], signal?: AbortSignal): Promise<unknown>;
  listSubscriptions(actor: ReviewActor, query: ReturnType<typeof marketingSubscriptionQuerySchema.parse>, signal?: AbortSignal): Promise<unknown>;
  recordOptIn(actor: ReviewActor, input: ReturnType<typeof marketingOptInInputSchema.parse>, signal?: AbortSignal): Promise<unknown>;
  recordUnsubscribe(actor: ReviewActor, input: ReturnType<typeof marketingUnsubscribeInputSchema.parse>, signal?: AbortSignal): Promise<unknown>;
  registerAsset(actor: ReviewActor, asset: { assetId: string; storageKey: string; mimeType: MarketingAssetMime; byteSize: number; sha256: string }, signal?: AbortSignal): Promise<unknown>;
  readAssetMeta(actor: ReviewActor, assetId: string, signal?: AbortSignal): Promise<MarketingAssetRecord>;
  listCampaigns(actor: ReviewActor, signal?: AbortSignal): Promise<unknown>;
  getCampaign(actor: ReviewActor, campaignId: string, signal?: AbortSignal): Promise<unknown>;
  createCampaign(actor: ReviewActor, input: MarketingCreateCampaignInput & { renderedCaption: string; contentSha256: string; scheduledAtUtc: string | null; expiresAtUtc: string | null }, signal?: AbortSignal): Promise<unknown>;
  updateCampaign(actor: ReviewActor, campaignId: string, input: MarketingUpdateCampaignInput & { renderedCaption: string; contentSha256: string; scheduledAtUtc: string | null; expiresAtUtc: string | null }, signal?: AbortSignal): Promise<unknown>;
  copyCampaign(actor: ReviewActor, campaignId: string, signal?: AbortSignal): Promise<unknown>;
  previewCampaign(actor: ReviewActor, campaignId: string, signal?: AbortSignal): Promise<unknown>;
  submitCampaign(actor: ReviewActor, campaignId: string, input: { expectedVersion: number; previewHash: string }, signal?: AbortSignal): Promise<unknown>;
  approveCampaign(actor: ReviewActor, campaignId: string, input: { expectedVersion: number; previewHash: string; scheduledAtMyt: string; scheduledAtUtc: string; expiresAtUtc: string; comment?: string }, signal?: AbortSignal): Promise<unknown>;
  rejectCampaign(actor: ReviewActor, campaignId: string, input: { expectedVersion: number; comment: string }, signal?: AbortSignal): Promise<unknown>;
  pauseCampaign(actor: ReviewActor, campaignId: string, input: { expectedVersion: number; reason?: string | undefined }, signal?: AbortSignal): Promise<unknown>;
  resumeCampaign(actor: ReviewActor, campaignId: string, input: { expectedVersion: number; reason?: string | undefined }, signal?: AbortSignal): Promise<unknown>;
  cancelCampaign(actor: ReviewActor, campaignId: string, input: { expectedVersion: number; reason?: string | undefined }, signal?: AbortSignal): Promise<unknown>;
  listDeliveries(actor: ReviewActor, campaignId: string, query: ReturnType<typeof marketingDeliveryQuerySchema.parse>, signal?: AbortSignal): Promise<unknown>;
}

export function buildMarketingDedupeSummary(
  rawCount: number,
  recipients: readonly MarketingRecipientPreviewItem[],
): MarketingDedupeSummary {
  const seenContacts = new Set<string>();
  const skipBreakdown: Record<string, number> = {};
  let eligibleCount = 0;
  let skippedCount = 0;
  for (const item of recipients) {
    if (seenContacts.has(item.contactId)) {
      throw new MarketingError("invalid_response", "duplicate_contact_in_preview");
    }
    seenContacts.add(item.contactId);
    if (item.eligible) {
      eligibleCount += 1;
    } else {
      skippedCount += 1;
      const reason = item.skipReason ?? "not_subscribed";
      skipBreakdown[reason] = (skipBreakdown[reason] ?? 0) + 1;
    }
  }
  return {
    rawSelectedCount: Math.max(rawCount, recipients.length),
    deduplicatedCount: recipients.length,
    eligibleCount,
    skippedCount,
    skipBreakdown,
  };
}

export function createMarketingService(options: {
  readonly authenticator: ReviewAuthenticator;
  readonly store: MarketingStore;
  readonly assets: MarketingAssetStorage;
  readonly enabled: boolean;
  readonly sendEnabled: boolean;
  readonly writesEnabled: boolean;
  readonly isExternalStopped?: () => Promise<boolean>;
  readonly now?: () => Date;
}) {
  const now = options.now ?? (() => new Date());

  const requireEnabled = () => {
    if (!options.enabled) throw new MarketingError("disabled");
  };
  const requireWrites = () => {
    requireEnabled();
    if (!options.writesEnabled) throw new MarketingError("forbidden", "read_only");
  };
  const requireManagerOrAdmin = (actor: ReviewActor) => {
    if (actor.role !== "manager" && actor.role !== "admin") {
      throw new MarketingError("forbidden", "manager_or_admin_required");
    }
  };

  function validateScheduleWindow(scheduledAtMyt: string): { scheduledAtUtc: string; expiresAtUtc: string } {
    const scheduledAtUtc = parseMalaysiaDateTimeToUtcIso(scheduledAtMyt);
    if (!scheduledAtUtc) {
      throw new MarketingError("invalid_request", "invalid_myt_schedule");
    }
    const scheduledMs = Date.parse(scheduledAtUtc);
    if (scheduledMs <= now().getTime()) {
      throw new MarketingError("invalid_request", "schedule_must_be_future");
    }
    return {
      scheduledAtUtc,
      expiresAtUtc: new Date(scheduledMs + MARKETING_EXPIRY_WINDOW_MS).toISOString(),
    };
  }

  async function readControls(actor: ReviewActor, signal?: AbortSignal): Promise<MarketingControls> {
    const raw = parseMarketingControls(await options.store.controls(actor, signal));
    const externalStop = options.isExternalStopped ? await options.isExternalStopped().catch(() => true) : false;
    return {
      ...raw,
      sendEnabled: options.sendEnabled && raw.sendEnabled,
      emergencyStopped: raw.emergencyStopped || externalStop,
    };
  }

  return Object.freeze({
    async capabilities(token: string, signal?: AbortSignal): Promise<MarketingCapabilities> {
      const actor = await options.authenticator.authenticate(token);
      if (!options.enabled) {
        return parseMarketingCapabilities({
          enabled: false,
          sendEnabled: false,
          emergencyStopped: true,
          writesEnabled: false,
          actorId: actor.id,
          role: actor.role,
          canApprove: false,
          canSchedule: false,
          canEmergencyStop: false,
        });
      }
      const controls = await readControls(actor, signal);
      const isManager = actor.role === "manager" || actor.role === "admin";
      return parseMarketingCapabilities({
        enabled: true,
        sendEnabled: controls.sendEnabled,
        emergencyStopped: controls.emergencyStopped,
        writesEnabled: options.writesEnabled,
        actorId: actor.id,
        role: actor.role,
        canApprove: options.writesEnabled && isManager,
        canSchedule: options.writesEnabled && isManager,
        canEmergencyStop: options.writesEnabled && isManager,
      });
    },

    async controls(token: string, signal?: AbortSignal): Promise<MarketingControls> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      return readControls(actor, signal);
    },

    async stopAll(token: string, input: unknown, signal?: AbortSignal): Promise<MarketingControls> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      requireManagerOrAdmin(actor);
      const parsed = parseMarketing(marketingControlsStopInputSchema, input);
      const saved = parseMarketingControls(await options.store.setEmergencyStop(actor, true, parsed.reason, signal));
      return { ...saved, sendEnabled: options.sendEnabled && saved.sendEnabled };
    },

    async resumeAll(token: string, signal?: AbortSignal): Promise<MarketingControls> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      requireManagerOrAdmin(actor);
      const saved = parseMarketingControls(await options.store.setEmergencyStop(actor, false, null, signal));
      const externalStop = options.isExternalStopped ? await options.isExternalStopped().catch(() => true) : false;
      return {
        ...saved,
        sendEnabled: options.sendEnabled && saved.sendEnabled,
        emergencyStopped: saved.emergencyStopped || externalStop,
      };
    },

    async overview(token: string, signal?: AbortSignal): Promise<MarketingOverview> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      return parseMarketingOverview(await options.store.overview(actor, signal));
    },

    async listOwners(token: string, input: unknown, signal?: AbortSignal): Promise<MarketingOwnerList> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const query = parseMarketing(marketingOwnersQuerySchema, input);
      if (!options.store.listOwners) {
        return {
          items: [{ id: actor.id, displayName: actor.displayName }],
          truncated: false,
        };
      }
      const list = parseMarketingOwnerList(await options.store.listOwners(actor, query, signal));
      if (actor.role === "agent" && list.items.some((item) => item.id !== actor.id)) {
        throw new MarketingError("invalid_response", "agent_scope_violation");
      }
      return list;
    },

    async eligibleConversations(token: string, input: unknown, signal?: AbortSignal): Promise<MarketingEligiblePage> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const query = parseMarketing(marketingEligibleQuerySchema, input);
      const page = parseMarketingEligiblePage(await options.store.eligibleConversations(actor, query, signal));
      if (actor.role === "agent" && page.items.some((item) => item.ownerId !== actor.id)) {
        throw new MarketingError("invalid_response", "agent_scope_violation");
      }
      return page;
    },

    async listGroups(token: string, signal?: AbortSignal) {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      return parseMarketingGroupList(await options.store.listGroups(actor, signal));
    },

    async getGroup(token: string, groupIdInput: unknown, signal?: AbortSignal): Promise<MarketingGroupDetail> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const groupId = parseMarketingId(groupIdInput);
      const detail = parseMarketingGroupDetail(await options.store.getGroup(actor, groupId, signal));
      if (actor.role === "agent" && detail.members.some((m) => m.ownerId !== actor.id)) {
        throw new MarketingError("invalid_response", "agent_scope_violation");
      }
      return detail;
    },

    async createGroup(token: string, input: unknown, signal?: AbortSignal): Promise<MarketingGroupDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const parsed = parseMarketing(marketingCreateGroupInputSchema, input);
      return parseMarketingGroupDetail(await options.store.createGroup(actor, parsed, signal));
    },

    async renameGroup(token: string, groupIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingGroupDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const groupId = parseMarketingId(groupIdInput);
      const parsed = parseMarketing(marketingRenameGroupInputSchema, input);
      if (!options.store.renameGroup) throw new MarketingError("unavailable", "group_rename_unsupported");
      return parseMarketingGroupDetail(await options.store.renameGroup(actor, groupId, parsed, signal));
    },

    async deleteGroup(token: string, groupIdInput: unknown, signal?: AbortSignal): Promise<MarketingDeleteGroupResult> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const groupId = parseMarketingId(groupIdInput);
      if (!options.store.deleteGroup) throw new MarketingError("unavailable", "group_delete_unsupported");
      return parseMarketingDeleteGroupResult(await options.store.deleteGroup(actor, groupId, signal));
    },

    async addGroupMembers(token: string, groupIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingGroupDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const groupId = parseMarketingId(groupIdInput);
      const parsed = parseMarketing(marketingModifyGroupMembersInputSchema, input);
      return parseMarketingGroupDetail(await options.store.addGroupMembers(actor, groupId, parsed.conversationIds, signal));
    },

    async removeGroupMembers(token: string, groupIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingGroupDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const groupId = parseMarketingId(groupIdInput);
      const parsed = parseMarketing(marketingModifyGroupMembersInputSchema, input);
      return parseMarketingGroupDetail(await options.store.removeGroupMembers(actor, groupId, parsed.conversationIds, signal));
    },

    async listSubscriptions(token: string, input: unknown, signal?: AbortSignal) {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const query = parseMarketing(marketingSubscriptionQuerySchema, input);
      const result = parseMarketingSubscriptionList(await options.store.listSubscriptions(actor, query, signal));
      if (actor.role === "agent" && result.items.some((item) => item.ownerId !== actor.id)) {
        throw new MarketingError("invalid_response", "agent_scope_violation");
      }
      return result;
    },

    async recordOptIn(token: string, input: unknown, signal?: AbortSignal) {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const parsed = parseMarketing(marketingOptInInputSchema, input);
      if (Date.parse(parsed.optInAt) > now().getTime()) {
        throw new MarketingError("invalid_request", "opt_in_future_time");
      }
      return parseMarketingSubscriptionList(await options.store.recordOptIn(actor, parsed, signal));
    },

    async recordUnsubscribe(token: string, input: unknown, signal?: AbortSignal) {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const parsed = parseMarketing(marketingUnsubscribeInputSchema, input);
      return parseMarketingSubscriptionList(await options.store.recordUnsubscribe(actor, parsed, signal));
    },

    async uploadAsset(token: string, input: unknown, signal?: AbortSignal): Promise<MarketingAsset> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const parsed = parseMarketing(marketingUploadAssetInputSchema, input);
      const assetId = randomUUID();
      const stored = await options.assets.save(assetId, parsed.mimeType, parsed.base64Data);
      return parseMarketingAsset(await options.store.registerAsset(actor, {
        assetId,
        storageKey: stored.storageKey,
        mimeType: stored.mimeType,
        byteSize: stored.byteSize,
        sha256: stored.sha256,
      }, signal));
    },

    async readAssetBytes(token: string, assetIdInput: unknown, signal?: AbortSignal): Promise<{ bytes: Buffer; mimeType: MarketingAssetMime; sha256: string }> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const assetId = parseMarketingId(assetIdInput);
      const meta = await options.store.readAssetMeta(actor, assetId, signal);
      const bytes = await options.assets.read(meta.storageKey, meta.sha256, meta.mimeType);
      return { bytes, mimeType: meta.mimeType, sha256: meta.sha256 };
    },

    async listCampaigns(token: string, signal?: AbortSignal) {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const list = parseMarketingCampaignList(await options.store.listCampaigns(actor, signal));
      if (actor.role === "agent" && list.items.some((item) => item.createdBy.id !== actor.id)) {
        throw new MarketingError("invalid_response", "agent_scope_violation");
      }
      return list;
    },

    async getCampaign(token: string, campaignIdInput: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const campaignId = parseMarketingId(campaignIdInput);
      const detail = parseMarketingCampaignDetail(await options.store.getCampaign(actor, campaignId, signal));
      if (actor.role === "agent" && detail.createdBy.id !== actor.id) {
        throw new MarketingError("forbidden", "campaign_forbidden");
      }
      return detail;
    },

    async createCampaign(token: string, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const parsed = parseMarketing(marketingCreateCampaignInputSchema, input);
      const renderedCaption = renderMarketingCaption({
        bodyText: parsed.bodyText,
        ctaUrl: parsed.ctaUrl,
        unsubscribeHint: parsed.unsubscribeHint,
      });
      const contentSha256 = computeCaptionDigest(renderedCaption);
      const schedule = parsed.scheduledAtMyt ? validateScheduleWindow(parsed.scheduledAtMyt) : { scheduledAtUtc: null, expiresAtUtc: null };
      const detail = parseMarketingCampaignDetail(await options.store.createCampaign(actor, {
        ...parsed,
        renderedCaption,
        contentSha256,
        ...schedule,
      }, signal));
      if (detail.renderedCaption !== renderedCaption || detail.contentSha256 !== contentSha256) {
        throw new MarketingError("invalid_response", "caption_mismatch");
      }
      return detail;
    },

    async updateCampaign(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const campaignId = parseMarketingId(campaignIdInput);
      const parsed = parseMarketing(marketingUpdateCampaignInputSchema, input);
      const renderedCaption = renderMarketingCaption({
        bodyText: parsed.bodyText,
        ctaUrl: parsed.ctaUrl,
        unsubscribeHint: parsed.unsubscribeHint,
      });
      const contentSha256 = computeCaptionDigest(renderedCaption);
      const schedule = parsed.scheduledAtMyt ? validateScheduleWindow(parsed.scheduledAtMyt) : { scheduledAtUtc: null, expiresAtUtc: null };
      const detail = parseMarketingCampaignDetail(await options.store.updateCampaign(actor, campaignId, {
        ...parsed,
        renderedCaption,
        contentSha256,
        ...schedule,
      }, signal));
      if (detail.version !== parsed.expectedVersion + 1 || detail.status !== "draft") {
        throw new MarketingError("invalid_response", "update_must_bump_version_and_reset_draft");
      }
      return detail;
    },

    async copyCampaign(token: string, campaignIdInput: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const campaignId = parseMarketingId(campaignIdInput);
      const detail = parseMarketingCampaignDetail(await options.store.copyCampaign(actor, campaignId, signal));
      if (detail.status !== "draft" || detail.copiedFromCampaignId !== campaignId) {
        throw new MarketingError("invalid_response", "copy_invalid");
      }
      return detail;
    },

    async previewCampaign(token: string, campaignIdInput: unknown, signal?: AbortSignal): Promise<MarketingPreviewSnapshot> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const campaignId = parseMarketingId(campaignIdInput);
      const snapshot = parseMarketingPreviewSnapshot(await options.store.previewCampaign(actor, campaignId, signal));
      const expectedDedupe = buildMarketingDedupeSummary(snapshot.dedupeSummary.rawSelectedCount, snapshot.recipients);
      if (
        snapshot.campaignId !== campaignId ||
        snapshot.dedupeSummary.deduplicatedCount !== expectedDedupe.deduplicatedCount ||
        snapshot.dedupeSummary.eligibleCount !== expectedDedupe.eligibleCount ||
        snapshot.dedupeSummary.skippedCount !== expectedDedupe.skippedCount
      ) {
        throw new MarketingError("invalid_response", "dedupe_summary_mismatch");
      }
      return snapshot;
    },

    async submitCampaign(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      const campaignId = parseMarketingId(campaignIdInput);
      const parsed = parseMarketing(marketingSubmitCampaignInputSchema, input);
      const detail = parseMarketingCampaignDetail(await options.store.submitCampaign(actor, campaignId, parsed, signal));
      if (
        detail.id !== campaignId ||
        detail.version !== parsed.expectedVersion ||
        detail.status !== "pending_review" ||
        !detail.scheduledAtMyt ||
        !detail.scheduledAtUtc
      ) {
        throw new MarketingError("invalid_response", "submit_state_mismatch");
      }
      return detail;
    },

    async approveCampaign(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      requireManagerOrAdmin(actor);
      const campaignId = parseMarketingId(campaignIdInput);
      const parsed = parseMarketing(marketingApproveCampaignInputSchema, input);
      const schedule = validateScheduleWindow(parsed.scheduledAtMyt);
      const current = parseMarketingCampaignDetail(await options.store.getCampaign(actor, campaignId, signal));
      const assetMeta = await options.store.readAssetMeta(actor, current.assetId, signal);
      if (assetMeta.assetId !== current.assetId || assetMeta.sha256 !== current.imageSha256) {
        throw new MarketingError("conflict", "asset_digest_mismatch");
      }
      await options.assets.read(assetMeta.storageKey, current.imageSha256, assetMeta.mimeType);
      const detail = parseMarketingCampaignDetail(await options.store.approveCampaign(actor, campaignId, {
        expectedVersion: parsed.expectedVersion,
        previewHash: parsed.previewHash,
        scheduledAtMyt: parsed.scheduledAtMyt,
        scheduledAtUtc: schedule.scheduledAtUtc,
        expiresAtUtc: schedule.expiresAtUtc,
        ...(parsed.comment !== undefined ? { comment: parsed.comment } : {}),
      }, signal));
      if (
        detail.id !== campaignId ||
        detail.version !== parsed.expectedVersion ||
        detail.status !== "scheduled" ||
        detail.scheduledAtMyt !== parsed.scheduledAtMyt
      ) {
        throw new MarketingError("invalid_response", "approve_state_mismatch");
      }
      return detail;
    },

    async rejectCampaign(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      requireManagerOrAdmin(actor);
      const campaignId = parseMarketingId(campaignIdInput);
      const parsed = parseMarketing(marketingRejectCampaignInputSchema, input);
      const detail = parseMarketingCampaignDetail(await options.store.rejectCampaign(actor, campaignId, parsed, signal));
      if (detail.id !== campaignId || detail.version !== parsed.expectedVersion || detail.status !== "rejected") {
        throw new MarketingError("invalid_response", "reject_state_mismatch");
      }
      return detail;
    },

    async pauseCampaign(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      requireManagerOrAdmin(actor);
      const campaignId = parseMarketingId(campaignIdInput);
      const parsed = parseMarketing(marketingCampaignLifecycleInputSchema, input);
      return parseMarketingCampaignDetail(await options.store.pauseCampaign(actor, campaignId, parsed, signal));
    },

    async resumeCampaign(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      requireManagerOrAdmin(actor);
      const campaignId = parseMarketingId(campaignIdInput);
      const parsed = parseMarketing(marketingCampaignLifecycleInputSchema, input);
      return parseMarketingCampaignDetail(await options.store.resumeCampaign(actor, campaignId, parsed, signal));
    },

    async cancelCampaign(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingCampaignDetail> {
      requireWrites();
      const actor = await options.authenticator.authenticate(token);
      requireManagerOrAdmin(actor);
      const campaignId = parseMarketingId(campaignIdInput);
      const parsed = parseMarketing(marketingCampaignLifecycleInputSchema, input);
      return parseMarketingCampaignDetail(await options.store.cancelCampaign(actor, campaignId, parsed, signal));
    },

    async listDeliveries(token: string, campaignIdInput: unknown, input: unknown, signal?: AbortSignal): Promise<MarketingDeliveryPage> {
      requireEnabled();
      const actor = await options.authenticator.authenticate(token);
      const campaignId = parseMarketingId(campaignIdInput);
      const query = parseMarketing(marketingDeliveryQuerySchema, input);
      return parseMarketingDeliveryPage(await options.store.listDeliveries(actor, campaignId, query, signal));
    },
  });
}

export type MarketingService = ReturnType<typeof createMarketingService>;
