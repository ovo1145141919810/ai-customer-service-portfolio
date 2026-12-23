import { describe, expect, it, vi } from "vitest";

import { ReviewAuthError } from "../packages/review-auth/src/supabase-review-auth.js";
import { ReviewStoreError } from "../packages/review-store/src/supabase-review-store.js";
import { createReviewService, ReviewServiceError } from "../packages/review-service/src/review-service.js";

const ACTOR = Object.freeze({
  id: "11111111-1111-4111-8111-111111111111",
  role: "agent" as const,
  displayName: "Fictional Agent",
});
const DRAFT_ID = "22222222-2222-4222-8222-222222222222";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const OLD_TIME = "2026-09-29T09:00:00+08:00";
const NEW_TIME = "2026-09-29T09:05:00+08:00";
const FINGERPRINT = "a".repeat(64);

function detail() {
  return Object.freeze({
    draftId: DRAFT_ID,
    conversationId: CONVERSATION_ID,
    conversationVersion: 1,
    customerText: "Stock is 10 UNIT.\nChecked at: 2026-09-29 09:00 (Malaysia time)",
    replyLanguage: "en" as const,
    previewStatus: "reply_ready" as const,
    status: "pending_review" as const,
    queriedAt: OLD_TIME,
    assignedTo: ACTOR.id,
    createdAt: "2026-09-29T01:00:00.000Z",
    customerMessage: 'Is "Fictional Primer" in stock?' as string,
    route: Object.freeze({
      action: "inventory_search" as const,
      products: Object.freeze([Object.freeze({ keyword: "Fictional Primer" })]),
      replyLanguage: "en" as const,
    }),
    factFingerprint: FINGERPRINT,
  });
}

function fixture(execution = {
  response: {
    status: "reply_ready" as const,
    customerText: "Stock is 10 UNIT.\nChecked at: 2026-09-29 09:05 (Malaysia time)",
    replyLanguage: "en" as const,
    requiresHumanApproval: true as const,
    delivery: "local_only" as const,
    queriedAt: NEW_TIME,
  },
  factFingerprint: FINGERPRINT,
}) {
  const { customerMessage: _customerMessage, route: _route, factFingerprint: _fingerprint, ...queueItem } = detail();
  const authenticate = vi.fn(async () => ACTOR);
  const store = {
    applyDeliveryUpdate: vi.fn(),
    reserveInboundEvent: vi.fn(),
    loadRecentCustomerVisibleReplies: vi.fn(async () => [] as readonly string[]),
    loadSentProductAnchors: vi.fn(async () => [] as const),
    releaseInboundReservation: vi.fn(),
    finalizeInventoryPreview: vi.fn(),
    registerInboundFailure: vi.fn(),
    listPending: vi.fn(async () => [queueItem]),
    listAutomaticReplies: vi.fn(async () => [{
      customerMessage: "Do you have fictional primer?",
      customerReply: "Stock is 10 UNIT.",
      language: "en" as const,
      queriedAt: OLD_TIME,
      deliveryState: "delivered" as const,
      investigationStatus: "not_required" as const,
    }]),
    getDetail: vi.fn(async () => detail()),
    getHistory: vi.fn(async () => ({ items: [], nextOffset: null })),
    refresh: vi.fn(async () => ({ ...detail(), customerText: execution.response.customerText, queriedAt: execution.response.queriedAt })),
    replaceStale: vi.fn(async () => ({ ...detail(), draftId: "44444444-4444-4444-8444-444444444444", conversationVersion: 2 })),
    reject: vi.fn(async () => ({ status: "rejected" as const })),
    approveInventoryDraft: vi.fn(),
  };
  const execute = vi.fn(async () => execution);
  const service = createReviewService({
    authenticator: { authenticate },
    store,
    routeExecutor: { execute },
  });
  return { service, authenticate, store, execute };
}

describe("N5 review service", () => {
  it("authenticates before reading a bounded conversation history page", async () => {
    const value = fixture();
    const history = Reflect.get(value.service, "history");

    await expect(Promise.resolve().then(() => Reflect.apply(
      history,
      value.service,
      ["token", DRAFT_ID, 50],
    ))).resolves.toEqual({ items: [], nextOffset: null });
    expect(value.authenticate).toHaveBeenCalledBefore(value.store.getHistory);
    expect(value.store.getHistory).toHaveBeenCalledExactlyOnceWith(
      ACTOR,
      "token",
      DRAFT_ID,
      50,
    );
  });

  it("authenticates before every queue/detail/store operation", async () => {
    const value = fixture();
    await value.service.list("token");
    await value.service.get("token", DRAFT_ID);
    await value.service.reject("token", { draftId: DRAFT_ID, expectedConversationVersion: 1 });

    expect(value.authenticate).toHaveBeenCalledTimes(3);
    expect(value.store.listPending).toHaveBeenCalledWith(ACTOR, "token");
    expect(value.store.getDetail).toHaveBeenCalledWith(ACTOR, "token", DRAFT_ID);
    expect(value.store.reject).toHaveBeenCalledWith(ACTOR, {
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
    });
  });

  it("authenticates automatic activity and status before reading either source", async () => {
    const value = fixture();
    const readStatus = vi.fn(async () => ({
      api: "ready" as const,
      connector: "unready" as const,
      worker: "unready" as const,
      autoCount: "ready" as const,
      miniMax: "ready" as const,
      supabase: "ready" as const,
      review: "ready" as const,
      humanApprovedSend: "disabled" as const,
      automaticSend: "disabled" as const,
    }));

    await expect(value.service.listAutomaticReplies("token")).resolves.toHaveLength(1);
    await expect(value.service.systemStatus("token", readStatus)).resolves.toMatchObject({ api: "ready" });

    expect(value.store.listAutomaticReplies).toHaveBeenCalledExactlyOnceWith(ACTOR, "token");
    expect(value.authenticate).toHaveBeenCalledBefore(value.store.listAutomaticReplies);
    expect(value.authenticate).toHaveBeenCalledBefore(readStatus);
  });

  it.each(["unauthorized", "forbidden"] as const)(
    "does not read automatic activity or status for %s staff",
    async (category) => {
      const value = fixture();
      const readStatus = vi.fn();
      value.authenticate.mockRejectedValue(new ReviewAuthError(category));

      await expect(value.service.listAutomaticReplies("token"))
        .rejects.toMatchObject({ category });
      await expect(value.service.systemStatus("token", readStatus))
        .rejects.toMatchObject({ category });
      expect(value.store.listAutomaticReplies).not.toHaveBeenCalled();
      expect(readStatus).not.toHaveBeenCalled();
    },
  );

  it("re-queries the persisted route without MiniMax and refreshes identical facts", async () => {
    const value = fixture();
    await value.service.requery("token", { draftId: DRAFT_ID, expectedConversationVersion: 1 });

    expect(value.authenticate).toHaveBeenCalledBefore(value.store.getDetail);
    expect(value.execute).toHaveBeenCalledExactlyOnceWith(
      detail().route,
      expect.any(String),
      detail().customerMessage,
    );
    expect(value.store.refresh).toHaveBeenCalledExactlyOnceWith(ACTOR, "token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
      expectedFactFingerprint: FINGERPRINT,
      customerText: expect.stringContaining("09:05"),
      queriedAt: NEW_TIME,
    });
    expect(value.store.replaceStale).not.toHaveBeenCalled();
  });

  it("repairs a persisted inventory misclassification before re-querying product knowledge", async () => {
    const value = fixture({
      response: {
        status: "reply_ready",
        customerText: "Public ingredient-benefit reply",
        replyLanguage: "en",
        requiresHumanApproval: true,
        delivery: "local_only",
        queriedAt: NEW_TIME,
      },
      factFingerprint: "b".repeat(64),
    });
    value.store.getDetail.mockResolvedValueOnce({
      ...detail(),
      customerMessage: 'What are the ingredient benefits of "Fictional Primer"?',
    });

    await value.service.requery("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
    });

    const repairedRoute = { action: "unsupported" as const, replyLanguage: "en" as const };
    expect(value.execute).toHaveBeenCalledExactlyOnceWith(
      repairedRoute,
      expect.any(String),
      'What are the ingredient benefits of "Fictional Primer"?',
    );
    expect(value.store.replaceStale).toHaveBeenCalledWith(
      ACTOR,
      "token",
      expect.objectContaining({ route: repairedRoute }),
    );
    expect(value.store.refresh).not.toHaveBeenCalled();
  });

  it("reuses the same conversation's recent sent replies when re-querying an inventory product reference", async () => {
    const value = fixture({
      response: {
        status: "reply_ready",
        customerText: "Public ingredient reply",
        replyLanguage: "en",
        requiresHumanApproval: true,
        delivery: "local_only",
        queriedAt: NEW_TIME,
      },
      factFingerprint: "b".repeat(64),
    });
    const priorReply = [
      "The following candidate products matched the name keywords. Customer service still needs to confirm suitability for your needs:",
      "- Fictional Primer",
      "- Fictional Cleanser",
    ].join("\n");
    value.store.getDetail.mockResolvedValueOnce({
      ...detail(),
      customerMessage: "Is the first one in stock?",
      route: { action: "unsupported" as const, replyLanguage: "en" as const },
    } as never);
    value.store.loadRecentCustomerVisibleReplies.mockResolvedValueOnce([priorReply]);

    await value.service.requery("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
    });

    expect(value.store.loadRecentCustomerVisibleReplies).toHaveBeenCalledExactlyOnceWith({
      kind: "conversation",
      conversationId: CONVERSATION_ID,
      before: detail().createdAt,
    });
    expect(value.execute).toHaveBeenCalledWith(
      { action: "unsupported", replyLanguage: "en" },
      expect.any(String),
      "Is the first one in stock?",
      { recentCustomerVisibleReplies: [priorReply] },
    );
  });

  it.each([
    { fingerprint: "b".repeat(64), text: "Stock is 11 UNIT.\nChecked at: 2026-09-29 09:05 (Malaysia time)" },
    { fingerprint: FINGERPRINT, text: "Renderer wording changed unexpectedly" },
  ])("replaces a stale preview when facts or non-time text changes", async ({ fingerprint, text }) => {
    const value = fixture({
      response: {
        status: "reply_ready",
        customerText: text,
        replyLanguage: "en",
        requiresHumanApproval: true,
        delivery: "local_only",
        queriedAt: NEW_TIME,
      },
      factFingerprint: fingerprint,
    });

    await value.service.requery("token", { draftId: DRAFT_ID, expectedConversationVersion: 1 });
    expect(value.store.replaceStale).toHaveBeenCalledExactlyOnceWith(ACTOR, "token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
      route: detail().route,
      previewStatus: "reply_ready",
      customerText: text,
      factFingerprint: fingerprint,
      queriedAt: NEW_TIME,
    });
    expect(value.store.refresh).not.toHaveBeenCalled();
  });

  it("normalizes store and AutoCount failures and exposes no direct send method", async () => {
    const value = fixture();
    value.store.getDetail.mockRejectedValueOnce(new ReviewStoreError("conflict"));
    await expect(value.service.requery("token", { draftId: DRAFT_ID, expectedConversationVersion: 1 }))
      .rejects.toMatchObject({ category: "conflict" });

    const source = fixture();
    source.execute.mockRejectedValueOnce(new Error("private AutoCount detail"));
    let error: unknown;
    try {
      await source.service.requery("token", { draftId: DRAFT_ID, expectedConversationVersion: 1 });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ReviewServiceError);
    expect(String(error)).not.toContain("private AutoCount detail");
    expect(source.service).toHaveProperty("approve");
    expect(source.service).not.toHaveProperty("send");
  });
});
