import { z } from "zod";
import { channelAccountIdSchema } from "../../channel-contracts/src/whatsapp-contracts.js";
import type { ReviewActor } from "../../review-auth/src/supabase-review-auth.js";
import {
  MarketingError,
  marketingAssetMimeSchema,
  parseMarketing,
  parseMarketingId,
} from "./contracts.js";
import type { MarketingAssetRecord, MarketingStore } from "./service.js";

export type MarketingRpc = (
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<{ readonly data: unknown; readonly error: unknown }>;

const rpcEnvelopeSchema = z.object({
  data: z.unknown().optional().transform((v) => v ?? null),
  error: z.unknown().optional().transform((v) => v ?? null),
});

const assetMetaSchema = z.object({
  assetId: z.uuid(),
  storageKey: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png)$/),
  mimeType: marketingAssetMimeSchema,
  byteSize: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.iso.datetime({ offset: true }),
}).strict();

function readRpcErrorField(error: unknown, key: string): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const value = Object.getOwnPropertyDescriptor(error, key)?.value;
  return typeof value === "string" ? value : undefined;
}

function mapRpcError(error: unknown): MarketingError {
  const code = readRpcErrorField(error, "code");
  const message = readRpcErrorField(error, "message");
  if (code === "42501") return new MarketingError("forbidden", message);
  if (code === "P0002") return new MarketingError("not_found", message);
  if (code === "40001" || code === "PT409" || code === "23505") return new MarketingError("conflict", message);
  if (code === "22023") return new MarketingError("invalid_request", message);
  return new MarketingError("unavailable", message);
}

/**
 * Persists all marketing center state exclusively through service_role PostgreSQL RPCs.
 */
export function createSupabaseMarketingStore(
  callRpc: MarketingRpc,
  channelAccountIdInput: string,
): MarketingStore {
  const channelAccountId = parseMarketing(channelAccountIdSchema, channelAccountIdInput);

  async function rpc(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectAbort: (() => void) | undefined;
    const onAbort = () => {
      controller.abort();
      rejectAbort?.();
    };
    try {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const aborted = new Promise<never>((_, reject) => {
        rejectAbort = () => reject(new DOMException("Aborted", "AbortError"));
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new MarketingError("unavailable", "rpc_timeout"));
        }, 8_000);
      });
      const raw = await Promise.race([
        callRpc(name, { p_channel_account_id: channelAccountId, ...args }, controller.signal),
        timeout,
        aborted,
      ]);
      const parsed = rpcEnvelopeSchema.safeParse(raw);
      if (!parsed.success) {
        throw new MarketingError("unavailable", "invalid_rpc_envelope");
      }
      if (parsed.data.error) {
        throw mapRpcError(parsed.data.error);
      }
      return parsed.data.data;
    } catch (error) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (error instanceof MarketingError) throw error;
      throw new MarketingError("unavailable");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  const actorArgs = (actor: ReviewActor, args: Record<string, unknown> = {}) => ({
    p_actor_id: parseMarketingId(actor.id),
    ...args,
  });

  const store: MarketingStore = {
    controls: (actor, signal) => rpc("mc_controls", actorArgs(actor), signal),

    setEmergencyStop: (actor, stopped, reason, signal) =>
      rpc("mc_set_emergency_stop", actorArgs(actor, { p_stopped: stopped, p_reason: reason }), signal),

    overview: (actor, signal) => rpc("mc_overview", actorArgs(actor), signal),

    listOwners: (actor, query, signal) =>
      rpc("mc_list_owners", actorArgs(actor, { p_q: query.q, p_limit: query.limit }), signal),

    eligibleConversations: (actor, query, signal) =>
      rpc("mc_eligible_conversations", actorArgs(actor, {
        p_sales_stage: query.salesStage === undefined ? null : query.salesStage === null ? "__null__" : query.salesStage,
        p_owner_id: query.ownerId ?? null,
        p_q: query.q,
        p_limit: query.limit,
      }), signal),

    listGroups: (actor, signal) => rpc("mc_list_groups", actorArgs(actor), signal),

    getGroup: (actor, groupId, signal) =>
      rpc("mc_get_group", actorArgs(actor, { p_group_id: parseMarketingId(groupId) }), signal),

    createGroup: (actor, input, signal) =>
      rpc("mc_create_group", actorArgs(actor, {
        p_name: input.name,
        p_description: input.description ?? null,
        p_conversation_ids: input.conversationIds ?? [],
      }), signal),

    renameGroup: (actor, groupId, input, signal) =>
      rpc("mc_rename_group", actorArgs(actor, {
        p_group_id: parseMarketingId(groupId),
        p_name: input.name,
        p_description: input.description ?? null,
        p_has_description: input.description !== undefined,
      }), signal),

    deleteGroup: (actor, groupId, signal) =>
      rpc("mc_delete_group", actorArgs(actor, { p_group_id: parseMarketingId(groupId) }), signal),

    addGroupMembers: (actor, groupId, conversationIds, signal) =>
      rpc("mc_add_group_members", actorArgs(actor, {
        p_group_id: parseMarketingId(groupId),
        p_conversation_ids: [...conversationIds],
      }), signal),

    removeGroupMembers: (actor, groupId, conversationIds, signal) =>
      rpc("mc_remove_group_members", actorArgs(actor, {
        p_group_id: parseMarketingId(groupId),
        p_conversation_ids: [...conversationIds],
      }), signal),

    listSubscriptions: (actor, query, signal) =>
      rpc("mc_list_subscriptions", actorArgs(actor, {
        p_status: query.status ?? null,
        p_q: query.q,
        p_limit: query.limit,
      }), signal),

    recordOptIn: (actor, input, signal) =>
      rpc("mc_record_opt_in", actorArgs(actor, {
        p_contact_id: parseMarketingId(input.contactId),
        p_opt_in_at: input.optInAt,
        p_opt_in_evidence: input.optInEvidence,
      }), signal),

    recordUnsubscribe: (actor, input, signal) =>
      rpc("mc_record_unsubscribe", actorArgs(actor, {
        p_contact_id: parseMarketingId(input.contactId),
        p_reason: input.reason ?? null,
      }), signal),

    registerAsset: (actor, asset, signal) =>
      rpc("mc_register_asset", actorArgs(actor, {
        p_asset_id: parseMarketingId(asset.assetId),
        p_storage_key: asset.storageKey,
        p_mime_type: asset.mimeType,
        p_byte_size: asset.byteSize,
        p_sha256: asset.sha256,
      }), signal),

    async readAssetMeta(actor, assetId, signal): Promise<MarketingAssetRecord> {
      const data = await rpc("mc_read_asset_meta", actorArgs(actor, { p_asset_id: parseMarketingId(assetId) }), signal);
      return parseMarketing(assetMetaSchema, data, true);
    },

    listCampaigns: (actor, signal) => rpc("mc_list_campaigns", actorArgs(actor), signal),

    getCampaign: (actor, campaignId, signal) =>
      rpc("mc_get_campaign", actorArgs(actor, { p_campaign_id: parseMarketingId(campaignId) }), signal),

    createCampaign: (actor, input, signal) =>
      rpc("mc_create_campaign", actorArgs(actor, {
        p_title: input.title,
        p_asset_id: parseMarketingId(input.assetId),
        p_body_text: input.bodyText,
        p_cta_url: input.ctaUrl,
        p_unsubscribe_hint: input.unsubscribeHint,
        p_group_ids: [...input.groupIds],
        p_scheduled_at_myt: input.scheduledAtMyt ?? null,
      }), signal),

    updateCampaign: (actor, campaignId, input, signal) =>
      rpc("mc_update_campaign", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_expected_version: input.expectedVersion,
        p_title: input.title,
        p_asset_id: parseMarketingId(input.assetId),
        p_body_text: input.bodyText,
        p_cta_url: input.ctaUrl,
        p_unsubscribe_hint: input.unsubscribeHint,
        p_group_ids: [...input.groupIds],
        p_scheduled_at_myt: input.scheduledAtMyt ?? null,
      }), signal),

    copyCampaign: (actor, campaignId, signal) =>
      rpc("mc_copy_campaign", actorArgs(actor, { p_campaign_id: parseMarketingId(campaignId) }), signal),

    previewCampaign: (actor, campaignId, signal) =>
      rpc("mc_preview_campaign", actorArgs(actor, { p_campaign_id: parseMarketingId(campaignId) }), signal),

    submitCampaign: (actor, campaignId, input, signal) =>
      rpc("mc_submit_campaign", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_expected_version: input.expectedVersion,
        p_preview_hash: input.previewHash,
      }), signal),

    approveCampaign: (actor, campaignId, input, signal) =>
      rpc("mc_approve_campaign", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_expected_version: input.expectedVersion,
        p_preview_hash: input.previewHash,
        p_scheduled_at_myt: input.scheduledAtMyt,
        p_comment: input.comment ?? null,
      }), signal),

    rejectCampaign: (actor, campaignId, input, signal) =>
      rpc("mc_reject_campaign", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_expected_version: input.expectedVersion,
        p_comment: input.comment,
      }), signal),

    pauseCampaign: (actor, campaignId, input, signal) =>
      rpc("mc_pause_campaign", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_expected_version: input.expectedVersion,
        p_reason: input.reason ?? null,
      }), signal),

    resumeCampaign: (actor, campaignId, input, signal) =>
      rpc("mc_resume_campaign", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_expected_version: input.expectedVersion,
        p_reason: input.reason ?? null,
      }), signal),

    cancelCampaign: (actor, campaignId, input, signal) =>
      rpc("mc_cancel_campaign", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_expected_version: input.expectedVersion,
        p_reason: input.reason ?? null,
      }), signal),

    listDeliveries: (actor, campaignId, query, signal) =>
      rpc("mc_list_deliveries", actorArgs(actor, {
        p_campaign_id: parseMarketingId(campaignId),
        p_state: query.state ?? null,
        p_q: query.q,
        p_limit: query.limit,
      }), signal),
  };

  return Object.freeze(store);
}
