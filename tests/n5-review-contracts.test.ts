import { describe, expect, it } from "vitest";

import {
  parseAutomaticReplyActivities,
  parseAutomaticReplyActivity,
  parseRefreshInventoryPreviewInput,
  parseRegisterInventoryPreviewInput,
  parseRejectInventoryDraftInput,
  parseReplaceStalePreviewInput,
  parseReviewDetail,
  parseReviewQueueItem,
  parseSystemStatus,
} from "../packages/review-store/src/contracts.js";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_ID = "22222222-2222-4222-8222-222222222222";
const DRAFT_ID = "33333333-3333-4333-8333-333333333333";
const ACTOR_ID = "44444444-4444-4444-8444-444444444444";
const OCCURRED_AT = "2026-09-29T01:00:00.000Z";
const QUERIED_AT = "2026-09-29T09:00:00+08:00";
const FINGERPRINT = "a".repeat(64);

function registerInput() {
  return {
    requestId: REQUEST_ID,
    channelMessageId: "wamid.fictional-001",
    authorizationJid: "12025550101@s.whatsapp.net",
    chatJid: "12025550101@s.whatsapp.net",
    bodyText: 'Is "Fictional Primer" in stock?',
    occurredAt: OCCURRED_AT,
    route: {
      action: "inventory_search" as const,
      products: [{ keyword: "Fictional Primer" }],
      replyLanguage: "en" as const,
    },
    model: "MiniMax-M3" as const,
    promptVersion: "n4b-inventory-route-v4" as const,
    latencyMs: 25,
    usage: { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
    preview: {
      status: "reply_ready" as const,
      customerText: "The fictional item is available.",
      replyLanguage: "en" as const,
      requiresHumanApproval: true as const,
      delivery: "local_only" as const,
      queriedAt: QUERIED_AT,
    },
    factFingerprint: FINGERPRINT,
  };
}

function queueItem() {
  return {
    draftId: DRAFT_ID,
    conversationId: CONVERSATION_ID,
    conversationVersion: 1,
    customerText: "The fictional item is available.",
    replyLanguage: "en" as const,
    previewStatus: "reply_ready" as const,
    status: "pending_review" as const,
    queriedAt: QUERIED_AT,
    assignedTo: ACTOR_ID,
    createdAt: OCCURRED_AT,
  };
}

describe("N5 review contracts", () => {
  it("accepts only the safe held boolean and keeps unavailable legacy status absent", () => {
    expect(parseReviewQueueItem({ ...queueItem(), legalHoldActive: true }).legalHoldActive).toBe(true);
    expect(parseReviewQueueItem(queueItem()).legalHoldActive).toBeUndefined();
    expect(() => parseReviewQueueItem({ ...queueItem(), legalHoldActive: "true" })).toThrow();
    expect(() => parseReviewQueueItem({ ...queueItem(), legalHoldActive: true, caseReference: "PRIVATE-CASE" })).toThrow();
  });
  it("parses and deeply freezes every accepted DTO", () => {
    const register = parseRegisterInventoryPreviewInput(registerInput());
    const queue = parseReviewQueueItem(queueItem());
    const detail = parseReviewDetail({
      ...queueItem(),
      customerMessage: 'Is "Fictional Primer" in stock?',
      route: registerInput().route,
      factFingerprint: FINGERPRINT,
    });
    const refresh = parseRefreshInventoryPreviewInput({
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
      expectedFactFingerprint: FINGERPRINT,
      customerText: "The fictional item is still available.",
      queriedAt: QUERIED_AT,
    });
    const replacement = parseReplaceStalePreviewInput({
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
      route: { action: "unsupported", replyLanguage: "ms" },
      previewStatus: "human_required",
      customerText: "Sila hubungi khidmat pelanggan.",
      factFingerprint: "b".repeat(64),
    });
    const rejection = parseRejectInventoryDraftInput({
      draftId: DRAFT_ID,
      expectedConversationVersion: 1,
      comment: "Needs human handling",
    });

    for (const value of [register, queue, detail, refresh, replacement, rejection]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    expect(Object.isFrozen(register.route)).toBe(true);
    expect(Object.isFrozen(register.route.action === "inventory_search" && register.route.products)).toBe(true);
    expect(Object.isFrozen(detail.route)).toBe(true);
    expect(Object.isFrozen(register.usage)).toBe(true);
    expect(Object.isFrozen(register.preview)).toBe(true);
  });

  it.each([
    "productCode",
    "source",
    "warehouse",
    "quantity",
    "sql",
    "metadata",
    "phone",
    "rawProviderResponse",
  ])("rejects forbidden or arbitrary metadata key %s", (key) => {
    expect(() => parseRegisterInventoryPreviewInput({
      ...registerInput(),
      [key]: "private-value",
    })).toThrow("invalid_review_contract");
  });

  it("rejects invalid route, content, metrics, fingerprint, and identifiers", () => {
    const invalid = [
      { ...registerInput(), route: { ...registerInput().route, products: Array.from({ length: 6 }, (_, index) => ({ keyword: `Product ${index}` })) } },
      { ...registerInput(), route: { action: "unsupported", replyLanguage: "fr" } },
      { ...registerInput(), preview: { ...registerInput().preview, customerText: "x".repeat(4_097) } },
      { ...registerInput(), latencyMs: -1 },
      { ...registerInput(), usage: { promptTokens: -1, completionTokens: 1, totalTokens: 0 } },
      { ...registerInput(), factFingerprint: "A".repeat(64) },
      { ...registerInput(), requestId: "not-a-uuid" },
      { ...registerInput(), channelMessageId: "bad\nmessage" },
      { ...registerInput(), chatJid: "12025550101@example.com" },
      { ...registerInput(), occurredAt: "not-a-timestamp" },
    ];

    for (const value of invalid) {
      expect(() => parseRegisterInventoryPreviewInput(value)).toThrow("invalid_review_contract");
    }
    expect(() => parseReviewQueueItem({ ...queueItem(), conversationVersion: 0 }))
      .toThrow("invalid_review_contract");
  });

  it("rejects prototype, hidden, accessor, and symbol properties", () => {
    const prototypeValue = Object.assign(Object.create({ productCode: "hidden" }), registerInput());
    const hiddenValue = registerInput();
    Object.defineProperty(hiddenValue, "hidden", { value: "private", enumerable: false });
    const accessorValue = registerInput();
    Object.defineProperty(accessorValue, "source", { get: () => "private", enumerable: true });
    const symbolValue = registerInput() as Record<PropertyKey, unknown>;
    symbolValue[Symbol("quantity")] = 1;

    for (const value of [prototypeValue, hiddenValue, accessorValue, symbolValue]) {
      expect(() => parseRegisterInventoryPreviewInput(value)).toThrow("invalid_review_contract");
    }
  });

  it("accepts explicit null for a non-stock automatic reply but rejects missing or malformed query times", () => {
    const activity = { customerMessage: "What are the ingredients?", customerReply: "Fictional approved ingredients",
      language: "en", queriedAt: null, deliveryState: "queued", investigationStatus: "not_required" };
    expect(parseAutomaticReplyActivity(activity)).toEqual(activity);
    expect(parseAutomaticReplyActivities([activity])).toEqual([activity]);
    for (const queriedAt of [undefined, "", "invalid", 0]) {
      expect(() => parseAutomaticReplyActivity({ ...activity, queriedAt })).toThrow("invalid_review_contract");
    }
    const { queriedAt: _, ...missingTime } = activity;
    expect(() => parseAutomaticReplyActivity(missingTime)).toThrow("invalid_review_contract");
  });

  it("accepts only the closed automatic activity and system status fields", () => {
    const activity = {
      customerMessage: "Do you have fictional primer?",
      customerReply: "Yes, 8 UNIT are available.",
      language: "en" as const,
      queriedAt: QUERIED_AT,
      deliveryState: "delivered" as const,
      investigationStatus: "not_required" as const,
    };
    const status = {
      api: "ready" as const,
      connector: "unready" as const,
      worker: "unready" as const,
      autoCount: "ready" as const,
      miniMax: "ready" as const,
      supabase: "ready" as const,
      review: "ready" as const,
      humanApprovedSend: "disabled" as const,
      automaticSend: "disabled" as const,
    };

    expect(parseAutomaticReplyActivity(activity)).toEqual(activity);
    expect(parseAutomaticReplyActivities([activity])).toEqual([activity]);
    expect(parseSystemStatus(status)).toEqual(status);
    expect(Object.isFrozen(parseAutomaticReplyActivities([activity]))).toBe(true);
    expect(Object.isFrozen(parseSystemStatus(status))).toBe(true);

    for (const forbidden of [
      { ...activity, jid: "12025550101@s.whatsapp.net" },
      { ...activity, itemCode: "PRIVATE" },
      { ...activity, warehouse: "PRIVATE" },
      { ...activity, source: "autocount" },
      { ...activity, sql: "select private" },
      { ...activity, rawError: "provider detail" },
    ]) {
      expect(() => parseAutomaticReplyActivity(forbidden)).toThrow("invalid_review_contract");
    }
    expect(() => parseSystemStatus({ ...status, databaseError: "private" }))
      .toThrow("invalid_review_contract");
    expect(() => parseSystemStatus({ ...status, connector: "healthy" }))
      .toThrow("invalid_review_contract");
  });
});
