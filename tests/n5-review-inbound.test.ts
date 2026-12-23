import { describe, expect, it, vi } from "vitest";

import type { NormalizedInboundEventV1 as NormalizedInboundEvent } from "../packages/channel-contracts/src/whatsapp-contracts.js";
import type { CustomerInventoryPreviewPipelineResult } from "../packages/inventory-agent/src/customer-inventory-preview.js";
import { CustomerInventoryPreviewError } from "../packages/inventory-agent/src/minimax-inventory-router.js";
import { InventoryDraftError } from "../packages/inventory-agent/src/inventory-orchestrator.js";
import { ReviewInboundProcessor } from "../packages/messaging/src/review-inbound-processor.js";
import { ReviewStoreError } from "../packages/review-store/src/supabase-review-store.js";

const JID = "12025550107@s.whatsapp.net";
const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const CHANNEL_ID = "wamid.fictional-inbound-001";
const DRAFT_ID = "22222222-2222-4222-8222-222222222222";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const FINGERPRINT = "a".repeat(64);

function event(patch: Partial<NormalizedInboundEvent> = {}): NormalizedInboundEvent {
  return {
    schemaVersion: 1,
    requestId: REQUEST_ID,
    channelMessageId: CHANNEL_ID,
    chatJid: JID,
    senderJid: JID,
    fromMe: false,
    messageType: "text",
    bodyText: "Do you have Fictional Primer in stock?",
    occurredAt: "2026-09-30T08:00:00.000Z",
    upsertType: "notify",
    ...patch,
  };
}

function pipelineResult(): CustomerInventoryPreviewPipelineResult {
  return {
    routing: {
      route: {
        action: "inventory_search",
        products: [{ keyword: "Fictional Primer" }],
        replyLanguage: "en",
      },
      model: "MiniMax-M3",
      promptVersion: "n4b-inventory-route-v4",
      latencyMs: 25,
      usage: { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
    },
    execution: {
      response: {
        status: "reply_ready",
        customerText: "The current total inventory recorded in the system for “Fictional Primer” is 12 UNIT.",
        replyLanguage: "en",
        requiresHumanApproval: true,
        delivery: "local_only",
        queriedAt: "2026-09-30T16:00:00+08:00",
      },
      factFingerprint: FINGERPRINT,
    },
  };
}

function fixture(options: {
  readonly pipeline?: boolean;
  readonly observeFailure?: (observation: unknown) => void;
  readonly customerIdentity?: import("../packages/customer-identity/src/runtime.js").CustomerIdentityRuntime;
} = {}) {
  const preview = vi.fn(async () => pipelineResult());
  const reserveInboundEvent = vi.fn(async (_input: unknown): Promise<{
    status: "reserved" | "duplicate" | "in_progress";
  }> => ({ status: "reserved" }));
  const releaseInboundReservation = vi.fn(async (_input: unknown): Promise<{
    status: "released" | "completed" | "missing";
  }> => ({ status: "released" }));
  const loadRecentCustomerVisibleReplies = vi.fn(async () => [] as readonly string[]);
  const finalizeInventoryPreview = vi.fn(async (_input: unknown): Promise<{
    conversationId: string;
    draftId: string;
    deliveryId?: string;
    duplicate: boolean;
    reviewStatus: "pending_review" | "superseded" | "automatic_queued";
  }> => ({
    conversationId: CONVERSATION_ID,
    draftId: DRAFT_ID,
    duplicate: false,
    reviewStatus: "pending_review" as const,
  }));
  const registerInboundFailure = vi.fn(async (_input: unknown) => ({
    conversationId: CONVERSATION_ID,
    duplicate: false,
  }));
  const processor = new ReviewInboundProcessor({
    ...(options.customerIdentity ? {customerIdentity:options.customerIdentity} : {}),
    ...(options.pipeline === false ? {} : { previewPipeline: { preview } }),
    reviewStore: {
      reserveInboundEvent,
      loadRecentCustomerVisibleReplies,
      releaseInboundReservation,
      finalizeInventoryPreview,
      registerInboundFailure,
    },
    allowedJids: new Set([JID]),
    autoReplyConfig: null,
    readArmState: vi.fn(async () => "disarmed" as const),
    now: () => new Date("2026-09-30T08:01:00.000Z"),
    ...(options.observeFailure === undefined
      ? {}
      : { observeFailure: options.observeFailure }),
  });
  return {
    processor,
    preview,
    reserveInboundEvent,
    loadRecentCustomerVisibleReplies,
    releaseInboundReservation,
    finalizeInventoryPreview,
    registerInboundFailure,
  };
}

describe("ReviewInboundProcessor", () => {
  it("still persists a preview failure when the diagnostic sink throws", async () => {
    const value = fixture({observeFailure: () => {throw Error("diagnostic unavailable");}});
    value.preview.mockRejectedValueOnce(new CustomerInventoryPreviewError("provider_invalid_response"));
    expect(await value.processor.process(event())).toEqual({kind: "human_required"});
    expect(value.registerInboundFailure).toHaveBeenCalledOnce();
  });

  it("observes a safe preview diagnostic while retaining the existing human failure path", async () => {
    const observations: unknown[] = [];
    const value = fixture({ observeFailure: x => observations.push(x) });
    const failure = new CustomerInventoryPreviewError("provider_invalid_response");
    Object.assign(failure, { diagnostic: { reason: "route_contract", fields: { needs: "missing" } } });
    value.preview.mockRejectedValueOnce(failure);
    expect(await value.processor.process(event())).toEqual({kind: "human_required"});
    expect(observations).toEqual([{stage: "preview", category: "provider_invalid_response",
      routing: {reason: "route_contract", fields: {needs: "missing"}}}]);
    expect(value.registerInboundFailure).toHaveBeenCalledOnce();
    expect(value.finalizeInventoryPreview).not.toHaveBeenCalled();
    expect(JSON.stringify(observations)).not.toContain(JID);
  });

  it("identity_lookup_waits_for_actual_message_persistence_not_only_reservation_hash",async()=>{
    const order:string[]=[];
    const identity={status:"ready" as const,initialize:vi.fn(async()=>{}),reserveInbound:vi.fn(async()=>{order.push("reserved");return {status:"reserved" as const,contactId:CONVERSATION_ID,identityVersion:1};}),matchReserved:vi.fn(async()=>{order.push("identity_match");}),observe:vi.fn(async()=>{}),close:vi.fn(async()=>{})};
    const value=fixture({customerIdentity:identity});
    value.preview.mockImplementation(async()=>{order.push("preview");return pipelineResult();});
    value.finalizeInventoryPreview.mockImplementation(async()=>{order.push("message_persisted");return {conversationId:CONVERSATION_ID,draftId:DRAFT_ID,duplicate:false,reviewStatus:"pending_review"};});
    await value.processor.process({...event(),schemaVersion:2,channelAccountId:"test_line",identity:{lid:null,phone:{state:"available",e164:"+12025550107",origin:"whatsapp_pn",observedAt:"2026-09-30T08:00:00.000Z"}}});
    expect(order).toEqual(["reserved","preview","message_persisted","identity_match"]);
  });
  it("v2 durable reservation starts matching without waiting or changing public preview",async()=>{
    const identity={status:"ready" as const,initialize:vi.fn(async()=>{}),reserveInbound:vi.fn(async()=>({status:"reserved" as const,contactId:CONVERSATION_ID,identityVersion:1})),matchReserved:vi.fn(()=>new Promise<void>(()=>{})),observe:vi.fn(async()=>{}),close:vi.fn(async()=>{})};
    const value=fixture({customerIdentity:identity});
    const inbound={...event(),schemaVersion:2 as const,channelAccountId:"test_line",identity:{lid:null,phone:{state:"available" as const,e164:"+12025550107",origin:"whatsapp_pn" as const,observedAt:"2026-09-30T08:00:00.000Z"}}};
    await expect(value.processor.process(inbound)).resolves.toEqual({kind:"pending_review"});
    expect(identity.reserveInbound).toHaveBeenCalledExactlyOnceWith(inbound,JID);expect(value.reserveInboundEvent).not.toHaveBeenCalled();expect(identity.matchReserved).toHaveBeenCalledOnce();expect(value.preview).toHaveBeenCalledWith({message:inbound.bodyText},REQUEST_ID);
  });
  it("refuses opt-in knowledge previews without typed persistence and call accounting", async () => {
    const value = fixture();
    const result = pipelineResult();
    value.preview.mockResolvedValueOnce({ ...result,
      routing: { ...result.routing, promptVersion: "pk-consult-route-v1", route: {
        action: "product_consultation", replyLanguage: "en", needs: [],
        products: [{ keyword: "Fictional Primer", reference: null, intents: ["ingredients"] }],
      } },
    });
    await expect(value.processor.process(event())).rejects.toThrow("store_unavailable");
    expect(value.releaseInboundReservation).toHaveBeenCalledOnce();
    expect(value.finalizeInventoryPreview).not.toHaveBeenCalled();
    expect(value.registerInboundFailure).not.toHaveBeenCalled();
  });

  it("reports only the safe store category when inbound reservation fails", async () => {
    const observations: unknown[] = [];
    const value = fixture({
      observeFailure: (observation) => observations.push(observation),
    });
    value.reserveInboundEvent.mockRejectedValueOnce(
      new ReviewStoreError("store_unavailable"),
    );

    await expect(value.processor.process(event())).rejects.toThrow("store_unavailable");

    expect(observations).toEqual([
      { stage: "reserve", category: "store_unavailable" },
    ]);
  });

  it("ignores self-authored and non-allowlisted events before provider or persistence", async () => {
    const value = fixture();

    await expect(value.processor.process(event({ fromMe: true }))).resolves.toEqual({
      kind: "ignored",
      reason: "self_authored",
    });
    await expect(value.processor.process(event({
      requestId: "44444444-4444-4444-8444-444444444444",
      channelMessageId: "wamid.fictional-inbound-002",
      chatJid: "12025550108@s.whatsapp.net",
      senderJid: "12025550108@s.whatsapp.net",
    }))).resolves.toEqual({ kind: "ignored", reason: "not_allowlisted" });

    expect(value.preview).not.toHaveBeenCalled();
    expect(value.reserveInboundEvent).not.toHaveBeenCalled();
    expect(value.finalizeInventoryPreview).not.toHaveBeenCalled();
    expect(value.registerInboundFailure).not.toHaveBeenCalled();
  });

  it("persists only the closed customer-safe route, preview, metrics, and fingerprint", async () => {
    const value = fixture();
    const unsafeResult = {
      ...pipelineResult(),
      rawProviderResponse: "PRIVATE-PROVIDER-RESPONSE",
      execution: {
        ...pipelineResult().execution,
        productCode: "PRIVATE-CODE",
        warehouses: [{ name: "PRIVATE-WAREHOUSE", quantity: "12" }],
        sql: "PRIVATE-SQL",
        sourceRow: { token: "PRIVATE-TOKEN" },
      },
    } as never;
    value.preview.mockResolvedValueOnce(unsafeResult);

    await expect(value.processor.process(event())).resolves.toEqual({
      kind: "pending_review",
    });
    expect(value.preview).toHaveBeenCalledExactlyOnceWith(
      { message: "Do you have Fictional Primer in stock?" },
      REQUEST_ID,
    );
    expect(value.reserveInboundEvent).toHaveBeenCalledExactlyOnceWith({
      requestId: REQUEST_ID,
      channelMessageId: CHANNEL_ID,
      authorizationJid: JID,
      chatJid: JID,
      bodyText: "Do you have Fictional Primer in stock?",
      occurredAt: "2026-09-30T08:00:00.000Z",
    });
    expect(value.finalizeInventoryPreview).toHaveBeenCalledExactlyOnceWith({
      requestId: REQUEST_ID,
      channelMessageId: CHANNEL_ID,
      authorizationJid: JID,
      chatJid: JID,
      bodyText: "Do you have Fictional Primer in stock?",
      occurredAt: "2026-09-30T08:00:00.000Z",
      route: pipelineResult().routing.route,
      model: "MiniMax-M3",
      promptVersion: "n4b-inventory-route-v4",
      latencyMs: 25,
      usage: { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
      preview: pipelineResult().execution.response,
      factFingerprint: FINGERPRINT,
      decision: "unready",
      automaticAllowedJids: [],
    });
    const persisted = JSON.stringify(value.finalizeInventoryPreview.mock.calls[0]?.[0]);
    for (const forbidden of [
      "PRIVATE-CODE",
      "PRIVATE-WAREHOUSE",
      "PRIVATE-SQL",
      "PRIVATE-PROVIDER-RESPONSE",
      "PRIVATE-TOKEN",
      "warehouses",
      "sourceRow",
    ]) expect(persisted).not.toContain(forbidden);
    expect(value.registerInboundFailure).not.toHaveBeenCalled();
  });

  it("loads only the reserved conversation's recent sent replies for an inventory product reference", async () => {
    const value = fixture();
    const priorReply = [
      "根据名称关键词找到以下候选产品，是否适合仍需客服结合你的需求确认：",
      "- Meadow Test Gel - 20gm",
      "- Daybreak Face Cleanser 120g",
    ].join("\n");
    value.loadRecentCustomerVisibleReplies.mockResolvedValueOnce([priorReply]);
    const followUp = event({ bodyText: "那第一个有库存吗？" });

    await expect(value.processor.process(followUp)).resolves.toEqual({
      kind: "pending_review",
    });

    expect(value.loadRecentCustomerVisibleReplies).toHaveBeenCalledExactlyOnceWith({
      kind: "inbound_request",
      requestId: REQUEST_ID,
      before: followUp.occurredAt,
    });
    expect(value.preview).toHaveBeenCalledExactlyOnceWith(
      { message: followUp.bodyText },
      REQUEST_ID,
      { recentCustomerVisibleReplies: [priorReply] },
    );
  });

  it("deduplicates request or channel IDs in the persistent reservation before provider work", async () => {
    const value = fixture();
    value.reserveInboundEvent
      .mockResolvedValueOnce({ status: "reserved" })
      .mockResolvedValue({ status: "duplicate" });

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "pending_review" });
    await expect(value.processor.process(event())).resolves.toEqual({ kind: "duplicate" });
    await expect(value.processor.process(event({
      requestId: "55555555-5555-4555-8555-555555555555",
    }))).resolves.toEqual({ kind: "duplicate" });

    expect(value.preview).toHaveBeenCalledTimes(1);
    expect(value.reserveInboundEvent).toHaveBeenCalledTimes(3);
    expect(value.finalizeInventoryPreview).toHaveBeenCalledTimes(1);
    expect(value.registerInboundFailure).not.toHaveBeenCalled();
  });

  it.each([
    new CustomerInventoryPreviewError("provider_timeout"),
    new InventoryDraftError("query_timeout"),
  ])("persists a stable failure category and switches to human handling: %#", async (failure) => {
    const value = fixture();
    value.preview.mockRejectedValueOnce(failure);

    await expect(value.processor.process(event())).resolves.toEqual({
      kind: "human_required",
    });
    expect(value.finalizeInventoryPreview).not.toHaveBeenCalled();
    expect(value.registerInboundFailure).toHaveBeenCalledExactlyOnceWith({
      requestId: REQUEST_ID,
      channelMessageId: CHANNEL_ID,
      authorizationJid: JID,
      chatJid: JID,
      bodyText: "Do you have Fictional Primer in stock?",
      occurredAt: "2026-09-30T08:00:00.000Z",
      errorCategory: failure instanceof CustomerInventoryPreviewError
        ? "provider_timeout"
        : "query_timeout",
    });
  });

  it("returns duplicate when the transactional store reports an existing event", async () => {
    const value = fixture();
    value.finalizeInventoryPreview.mockResolvedValueOnce({
      conversationId: CONVERSATION_ID,
      draftId: DRAFT_ID,
      duplicate: true,
      reviewStatus: "pending_review",
    });

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "duplicate" });
    expect(value.preview).toHaveBeenCalledTimes(1);
    expect(value.finalizeInventoryPreview).toHaveBeenCalledTimes(1);
  });

  it("uses the allowlisted PN as identity while preserving the LID delivery route", async () => {
    const value = fixture();
    const lid = "12025550109@lid";

    await expect(value.processor.process(event({ chatJid: lid }))).resolves.toEqual({
      kind: "pending_review",
    });

    expect(value.reserveInboundEvent).toHaveBeenCalledWith(expect.objectContaining({
      authorizationJid: JID,
      chatJid: lid,
    }));
    expect(value.finalizeInventoryPreview).toHaveBeenCalledWith(expect.objectContaining({
      authorizationJid: JID,
      chatJid: lid,
    }));
  });

  it("stops a persistent duplicate before MiniMax or AutoCount after restart", async () => {
    const value = fixture();
    value.reserveInboundEvent.mockResolvedValueOnce({ status: "duplicate" });

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "duplicate" });

    expect(value.preview).not.toHaveBeenCalled();
    expect(value.finalizeInventoryPreview).not.toHaveBeenCalled();
    expect(value.registerInboundFailure).not.toHaveBeenCalled();
  });

  it("returns retry_later for an active reservation without calling a provider", async () => {
    const value = fixture();
    value.reserveInboundEvent.mockResolvedValueOnce({ status: "in_progress" });

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "retry_later" });

    expect(value.preview).not.toHaveBeenCalled();
    expect(value.finalizeInventoryPreview).not.toHaveBeenCalled();
    expect(value.registerInboundFailure).not.toHaveBeenCalled();
  });

  it("turns an unclassified provider failure into a persisted human handoff", async () => {
    const value = fixture();
    value.preview.mockRejectedValueOnce(new Error("unexpected_provider_failure"));

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "human_required" });

    expect(value.registerInboundFailure).toHaveBeenCalledWith(expect.objectContaining({
      errorCategory: "provider_error",
    }));
    expect(value.releaseInboundReservation).not.toHaveBeenCalled();
  });

  it("releases an unfinished reservation and surfaces a retryable persistence failure", async () => {
    const value = fixture();
    const failure = new Error("store_unavailable");
    value.finalizeInventoryPreview.mockRejectedValueOnce(failure);
    value.registerInboundFailure.mockRejectedValueOnce(failure);

    await expect(value.processor.process(event())).rejects.toBe(failure);

    expect(value.releaseInboundReservation).toHaveBeenCalledExactlyOnceWith({
      requestId: REQUEST_ID,
      channelMessageId: CHANNEL_ID,
    });
  });

  it("treats a completed reservation as duplicate when a finalization response was lost", async () => {
    const value = fixture();
    const failure = new Error("response_lost");
    value.finalizeInventoryPreview.mockRejectedValueOnce(failure);
    value.registerInboundFailure.mockRejectedValueOnce(failure);
    value.releaseInboundReservation.mockResolvedValueOnce({ status: "completed" });

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "duplicate" });
  });

  it("does not expose a superseded completion as a pending review", async () => {
    const value = fixture();
    value.finalizeInventoryPreview.mockResolvedValueOnce({
      conversationId: CONVERSATION_ID,
      draftId: DRAFT_ID,
      duplicate: false,
      reviewStatus: "superseded",
    });

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "superseded" });
  });

  it("persists provider-unavailable human handling when the preview pipeline is absent", async () => {
    const value = fixture({ pipeline: false });

    await expect(value.processor.process(event())).resolves.toEqual({ kind: "human_required" });

    expect(value.preview).not.toHaveBeenCalled();
    expect(value.registerInboundFailure).toHaveBeenCalledWith(expect.objectContaining({
      authorizationJid: JID,
      chatJid: JID,
      errorCategory: "provider_unavailable",
    }));
  });
});
