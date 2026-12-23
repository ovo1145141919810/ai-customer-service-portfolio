import { describe, expect, it, vi } from "vitest";

import { ReviewAuthError } from "../packages/review-auth/src/supabase-review-auth.js";
import { ReviewStoreError } from "../packages/review-store/src/supabase-review-store.js";
import { createReviewService } from "../packages/review-service/src/review-service.js";

const ACTOR = Object.freeze({
  id: "11111111-1111-4111-8111-111111111111",
  role: "agent" as const,
  displayName: "Fictional Agent",
});
const DRAFT_ID = "22222222-2222-4222-8222-222222222222";
const DELIVERY_ID = "33333333-3333-4333-8333-333333333333";
const REPLACEMENT_ID = "44444444-4444-4444-8444-444444444444";
const FINGERPRINT = "a".repeat(64);
const QUERIED_AT = "2026-10-01T09:05:00+08:00";
const ALLOWED_JIDS = Object.freeze(["12025550101@s.whatsapp.net"]);

function detail(patch: Record<string, unknown> = {}) {
  return {
    draftId: DRAFT_ID,
    conversationId: "55555555-5555-4555-8555-555555555555",
    conversationVersion: 3,
    customerText: "Stock is 10 UNIT.\nChecked at: 2026-10-01 09:00 (Malaysia time)",
    replyLanguage: "en" as const,
    previewStatus: "reply_ready" as const,
    status: "pending_review" as const,
    queriedAt: "2026-10-01T09:00:00+08:00",
    assignedTo: ACTOR.id,
    createdAt: "2026-10-01T01:00:00.000Z",
    customerMessage: 'Is "Fictional Primer" in stock?',
    route: {
      action: "inventory_search" as const,
      products: [{ keyword: "Fictional Primer" }],
      replyLanguage: "en" as const,
    },
    factFingerprint: FINGERPRINT,
    ...patch,
  };
}

function execution(factFingerprint = FINGERPRINT) {
  return {
    response: {
      status: "reply_ready" as const,
      customerText: "Stock is 10 UNIT.\nChecked at: 2026-10-01 09:05 (Malaysia time)",
      replyLanguage: "en" as const,
      requiresHumanApproval: true as const,
      delivery: "local_only" as const,
      queriedAt: QUERIED_AT,
    },
    factFingerprint,
  };
}

function fixture() {
  const order: string[] = [];
  const authenticate = vi.fn(async () => {
    order.push("authenticate");
    return ACTOR;
  });
  const getDetail = vi.fn(async () => {
    order.push("get-detail");
    return detail();
  });
  const replaceStale = vi.fn(async () => ({ ...detail(), draftId: REPLACEMENT_ID }));
  const approveInventoryDraft = vi.fn(async () => {
    order.push("approve-rpc");
    return { draftId: DRAFT_ID, deliveryId: DELIVERY_ID, state: "queued" as const };
  });
  const store = {
    applyDeliveryUpdate: vi.fn(),
    reserveInboundEvent: vi.fn(),
    loadRecentCustomerVisibleReplies: vi.fn(async () => [] as readonly string[]),
    loadSentProductAnchors: vi.fn(async () => [] as const),
    releaseInboundReservation: vi.fn(),
    finalizeInventoryPreview: vi.fn(),
    registerInboundFailure: vi.fn(),
    listPending: vi.fn(),
    listAutomaticReplies: vi.fn(),
    getDetail,
    getHistory: vi.fn(async () => ({ items: [], nextOffset: null })),
    refresh: vi.fn(),
    replaceStale,
    reject: vi.fn(),
    approveInventoryDraft,
  };
  const execute = vi.fn(async () => {
    order.push("autocount");
    return execution();
  });
  const service = createReviewService({
    authenticator: { authenticate },
    store,
    routeExecutor: { execute },
    approvedSendAllowedJids: ALLOWED_JIDS,
  });
  return { service, store, execute, authenticate, order };
}

describe("N5 approval service", () => {
  it("authenticates and loads the current version before re-querying the stored route", async () => {
    const value = fixture();

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).resolves.toEqual({ status: "queued", deliveryId: DELIVERY_ID });

    expect(value.order).toEqual(["authenticate", "get-detail", "autocount", "approve-rpc"]);
    expect(value.execute).toHaveBeenCalledExactlyOnceWith(
      detail().route,
      expect.any(String),
      detail().customerMessage,
    );
    expect(value.store.approveInventoryDraft).toHaveBeenCalledExactlyOnceWith(ACTOR, {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
      expectedFactFingerprint: FINGERPRINT,
      refreshedContent: detail().customerText,
      refreshedQueriedAt: detail().queriedAt,
      allowedJids: ALLOWED_JIDS,
    });
    expect(value.service).not.toHaveProperty("send");
  });

  it("replaces changed facts and never creates an approval or delivery", async () => {
    const value = fixture();
    value.execute.mockResolvedValueOnce(execution("b".repeat(64)));

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).resolves.toEqual({ status: "stale", replacementDraftId: REPLACEMENT_ID });

    expect(value.store.replaceStale).toHaveBeenCalledExactlyOnceWith(ACTOR, "token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
      route: detail().route,
      previewStatus: "reply_ready",
      customerText: "Stock is 10 UNIT.\nChecked at: 2026-10-01 09:05 (Malaysia time)",
      factFingerprint: "b".repeat(64),
      queriedAt: QUERIED_AT,
    });
    expect(value.store.approveInventoryDraft).not.toHaveBeenCalled();
  });

  it("cannot approve a stale inventory route for a product-knowledge question", async () => {
    const value = fixture();
    value.store.getDetail.mockResolvedValueOnce(detail({
      customerMessage: 'What are the ingredient benefits of "Fictional Primer"?',
    }));
    value.execute.mockResolvedValueOnce({
      ...execution("b".repeat(64)),
      response: {
        ...execution().response,
        customerText: "Public ingredient-benefit reply",
      },
    });

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).resolves.toEqual({ status: "stale", replacementDraftId: REPLACEMENT_ID });

    const repairedRoute = { action: "unsupported" as const, replyLanguage: "en" as const };
    expect(value.execute).toHaveBeenCalledWith(
      repairedRoute,
      expect.any(String),
      'What are the ingredient benefits of "Fictional Primer"?',
    );
    expect(value.store.replaceStale).toHaveBeenCalledWith(
      ACTOR,
      "token",
      expect.objectContaining({ route: repairedRoute }),
    );
    expect(value.store.approveInventoryDraft).not.toHaveBeenCalled();
  });

  it("reuses the same inventory conversation context during the final approval re-check", async () => {
    const value = fixture();
    const priorReply = [
      "The following candidate products matched the name keywords. Customer service still needs to confirm suitability for your needs:",
      "- Fictional Primer",
      "- Fictional Cleanser",
    ].join("\n");
    value.store.getDetail.mockResolvedValueOnce(detail({
      customerMessage: "Is the first one in stock?",
      route: { action: "unsupported", replyLanguage: "en" },
    }));
    value.store.loadRecentCustomerVisibleReplies.mockResolvedValueOnce([priorReply]);

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).resolves.toEqual({ status: "queued", deliveryId: DELIVERY_ID });

    expect(value.store.loadRecentCustomerVisibleReplies).toHaveBeenCalledExactlyOnceWith({
      kind: "conversation",
      conversationId: detail().conversationId,
      before: detail().createdAt,
    });
    expect(value.execute).toHaveBeenCalledWith(
      { action: "unsupported", replyLanguage: "en" },
      expect.any(String),
      "Is the first one in stock?",
      { recentCustomerVisibleReplies: [priorReply] },
    );
  });

  it("replaces a draft when customer-safe wording changes outside the query time", async () => {
    const value = fixture();
    value.execute.mockResolvedValueOnce({
      ...execution(),
      response: {
        ...execution().response,
        customerText: "Different customer wording with the same facts.",
      },
    });

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).resolves.toEqual({ status: "stale", replacementDraftId: REPLACEMENT_ID });
    expect(value.store.approveInventoryDraft).not.toHaveBeenCalled();
  });

  it("compares query times as Malaysia display time when Supabase returns UTC", async () => {
    const value = fixture();
    value.store.getDetail.mockResolvedValueOnce(detail({
      queriedAt: "2026-10-01T01:00:00.000Z",
    }));

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).resolves.toEqual({ status: "queued", deliveryId: DELIVERY_ID });

    expect(value.store.replaceStale).not.toHaveBeenCalled();
    expect(value.store.approveInventoryDraft).toHaveBeenCalledTimes(1);
  });

  it("creates no approval when AutoCount fails or returns an unsafe result", async () => {
    const failed = fixture();
    failed.execute.mockRejectedValueOnce(new Error("private-source-detail"));
    await expect(failed.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).rejects.toMatchObject({ category: "source_unavailable" });
    expect(failed.store.approveInventoryDraft).not.toHaveBeenCalled();

    const noTime = fixture();
    noTime.execute.mockResolvedValueOnce({
      ...execution(),
      response: { ...execution().response, queriedAt: undefined },
    } as never);
    await expect(noTime.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).rejects.toMatchObject({ category: "source_unavailable" });
    expect(noTime.store.approveInventoryDraft).not.toHaveBeenCalled();
  });

  it("rejects a changed conversation version before querying AutoCount", async () => {
    const value = fixture();
    value.store.getDetail.mockResolvedValueOnce(detail({ conversationVersion: 4 }));

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).rejects.toMatchObject({ category: "conflict" });
    expect(value.execute).not.toHaveBeenCalled();
    expect(value.store.approveInventoryDraft).not.toHaveBeenCalled();
  });

  it.each(["conflict", "forbidden"] as const)(
    "maps inaccessible, stale, rejected, reassigned, or already-approved rows to %s",
    async (category) => {
      const value = fixture();
      value.store.getDetail.mockRejectedValueOnce(new ReviewStoreError(category));

      await expect(value.service.approve("token", {
        draftId: DRAFT_ID,
        expectedConversationVersion: 3,
      })).rejects.toMatchObject({ category });
      expect(value.execute).not.toHaveBeenCalled();
      expect(value.store.approveInventoryDraft).not.toHaveBeenCalled();
    },
  );

  it("rejects a disabled actor before reading a draft", async () => {
    const value = fixture();
    value.authenticate.mockRejectedValueOnce(new ReviewAuthError("forbidden"));

    await expect(value.service.approve("token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).rejects.toMatchObject({ category: "forbidden" });
    expect(value.store.getDetail).not.toHaveBeenCalled();
  });

  it("allows one queued result when simultaneous approvals reach the atomic RPC", async () => {
    const value = fixture();
    let claimed = false;
    value.store.approveInventoryDraft.mockImplementation(async () => {
      if (claimed) throw new ReviewStoreError("conflict");
      claimed = true;
      return { draftId: DRAFT_ID, deliveryId: DELIVERY_ID, state: "queued" };
    });

    const results = await Promise.allSettled([
      value.service.approve("token-a", { draftId: DRAFT_ID, expectedConversationVersion: 3 }),
      value.service.approve("token-b", { draftId: DRAFT_ID, expectedConversationVersion: 3 }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(value.store.approveInventoryDraft).toHaveBeenCalledTimes(2);
  });
});
