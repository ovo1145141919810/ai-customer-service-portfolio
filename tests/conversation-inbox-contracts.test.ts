import { describe, expect, it } from "vitest";
import {
  decodeInboxCursor, encodeInboxCursor, parseCaptureResult, parseDisplayBatch,
  parseInboxDetail, parseInboxItem, parseInboxListQuery, parseInboxMessagePage,
  parseInboxMessageQuery, parseInboxPage,
} from "../packages/conversation-inbox/src/contracts.js";

const conversationId = "00000000-0000-4000-8000-000000000001";
const otherConversationId = "00000000-0000-4000-8000-000000000002";
const eventId = "00000000-0000-4000-8000-000000000003";
const at = "2026-10-15T01:00:00.000Z";
const messageCursor = { v: 1 as const, kind: "messages" as const, conversationId, at, id: eventId };
const item = {
  conversationId, label: "Fictional contact", preview: null, lastMessageAt: at,
  assignedTo: null, mode: "human_only", legacy: true, pendingDraftId: null,
};
const message = {
  eventId, channelMessageId: "fictional-message-001", chatJid: "12025550106@s.whatsapp.net",
  direction: "inbound", source: "live", kind: "text", bodyText: "测试\nHello\nTerima kasih",
  occurredAt: at, identity: null,
};
const batch = {
  schemaVersion: 1, batchId: eventId, channelAccountId: "fictional-account",
  messages: [message], chats: [], syncStatus: "waiting",
};

describe("inbox read contracts", () => {
  it("defaults a page to 50 without mutating the caller", () => {
    const input = {};
    expect(parseInboxListQuery(input)).toEqual({ limit: 50 });
    expect(input).toEqual({});
  });

  it.each([0, -1, 101, 1.5, "50", Number.NaN])("rejects invalid page size %s", (limit) => {
    expect(() => parseInboxListQuery({ limit })).toThrow();
  });

  it("accepts 100 but rejects both message cursors", () => {
    expect(parseInboxMessageQuery({ limit: 100 }, conversationId)).toEqual({ limit: 100 });
    const cursor = encodeInboxCursor(messageCursor);
    expect(() => parseInboxMessageQuery({ before: cursor, after: cursor }, conversationId)).toThrow();
  });

  it("does not accept a cursor from a different conversation", () => {
    const after = encodeInboxCursor(messageCursor);
    expect(parseInboxMessageQuery({ after }, conversationId)).toEqual({ limit: 50, after });
    expect(() => parseInboxMessageQuery({ after }, otherConversationId)).toThrow();
  });

  it("does not accept a message cursor as list pagination", () => {
    expect(() => parseInboxListQuery({ before: encodeInboxCursor(messageCursor) })).toThrow();
  });

  it("bounds loaded-message revalidation without allowing cursor mixing", () => {
    expect(parseInboxMessageQuery({ ids: [eventId] }, conversationId)).toEqual({ limit: 100, ids: [eventId] });
    expect(() => parseInboxMessageQuery({ ids: [eventId], after: encodeInboxCursor(messageCursor) }, conversationId)).toThrow();
    expect(() => parseInboxMessageQuery({ ids: Array(101).fill(eventId) }, conversationId)).toThrow();
    expect(() => parseInboxMessageQuery({ ids: [eventId, eventId] }, conversationId)).toThrow();
  });

  it("roundtrips a null-activity list boundary without inventing a date", () => {
    const cursor = { v: 1 as const, kind: "list" as const, conversationId: null, at: null, id: eventId };
    const encoded = encodeInboxCursor(cursor);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeInboxCursor(encoded)).toEqual(cursor);
  });

  it.each(["", "a".repeat(513), "====", "e30", "not base64!"])("rejects malformed cursors", (token) => {
    expect(() => decodeInboxCursor(token)).toThrow();
  });

  it("rejects missing message timestamps and unknown cursor keys", () => {
    expect(() => encodeInboxCursor({ ...messageCursor, at: null })).toThrow();
    expect(() => encodeInboxCursor({ ...messageCursor, rawPhone: "not-allowed" })).toThrow();
  });

  it("accepts conversations without drafts and freezes parsed projections", () => {
    const parsed = parseInboxPage({ items: [item], nextCursor: null });
    expect(parsed.items[0]?.pendingDraftId).toBeNull();
    expect(Object.isFrozen(parsed.items)).toBe(true);
    expect(Object.isFrozen(parsed.items[0])).toBe(true);
  });

  it("does not leak a route through an extra list field", () => {
    expect(() => parseInboxItem({ ...item, chatJid: message.chatJid })).toThrow();
  });

  it("keeps pagination highwater separate from has-more state", () => {
    const cursor = encodeInboxCursor(messageCursor);
    expect(parseInboxMessagePage({
      items: [], olderCursor: null, newerCursor: cursor, hasMoreNewer: false, historyRevision: "3:0",
    })).toMatchObject({ newerCursor: cursor, hasMoreNewer: false });
  });

  it("rejects a message page whose cursors point at different customers", () => {
    expect(() => parseInboxMessagePage({
      items: [], olderCursor: encodeInboxCursor(messageCursor),
      newerCursor: encodeInboxCursor({ ...messageCursor, conversationId: otherConversationId }),
      hasMoreNewer: false, historyRevision: "3:0",
    })).toThrow();
  });

  it("rejects more-newer pages without a usable continuation", () => {
    expect(() => parseInboxMessagePage({
      items: [], olderCursor: null, newerCursor: null, hasMoreNewer: true, historyRevision: "3:0",
    })).toThrow();
  });

  it("rejects a confirmation control in read-only identity", () => {
    const identity = {
      status: "phone_pending", reason: "phone_missing", identityVersion: 1, lookupRevision: 0,
      phoneOrigin: null, maskedPhone: null, phoneE164: null, queriedAt: null,
      candidates: [], bindingStatus: "unverified", canConfirm: true,
    };
    expect(() => parseInboxDetail({
      ...item, conversationVersion: 1, historyRevision: "1:0", identity,
      pendingDeliveries: [], syncStatus: "disabled",
    })).toThrow();
  });
});

describe("display capture contracts", () => {
  it("retains multilingual text exactly without treating it as instructions", () => {
    expect(parseDisplayBatch(batch).messages[0]?.bodyText).toBe("测试\nHello\nTerima kasih");
  });

  it("accepts a non-text placeholder with no body or download metadata", () => {
    expect(parseDisplayBatch({ ...batch, messages: [{ ...message, kind: "image", bodyText: null }] })
      .messages[0]?.bodyText).toBeNull();
  });

  it.each(["eligible", "allowSend", "admission"])("rejects externally provided automation field %s", (field) => {
    expect(() => parseDisplayBatch({ ...batch, [field]: true })).toThrow();
    expect(() => parseDisplayBatch({ ...batch, messages: [{ ...message, [field]: true }] })).toThrow();
  });

  it("bounds batches before persistence", () => {
    expect(() => parseDisplayBatch({ ...batch, messages: Array.from({ length: 26 }, () => message) })).toThrow();
  });

  it.each([
    { chatJid: "12025550106@g.us" }, { chatJid: "status@broadcast" },
    { occurredAt: "not-a-time" }, { channelMessageId: "short" },
    { kind: "text", bodyText: null }, { bodyText: "x".repeat(4097) },
    { downloadUrl: "https://example.invalid/private" },
  ])("rejects unsupported message boundary %#", (patch) => {
    expect(() => parseDisplayBatch({ ...batch, messages: [{ ...message, ...patch }] })).toThrow();
  });

  it("rejects unknown account formats and duplicate message IDs in a batch", () => {
    expect(() => parseDisplayBatch({ ...batch, channelAccountId: "../other" })).toThrow();
    expect(() => parseDisplayBatch({ ...batch, messages: [message, { ...message, eventId: otherConversationId }] })).toThrow();
  });

  it("rejects accessors without invoking them", () => {
    let read = false;
    const input = Object.defineProperty({}, "messages", { enumerable: true, get() { read = true; return []; } });
    expect(() => parseDisplayBatch(input)).toThrow();
    expect(read).toBe(false);
  });

  it("rejects cyclic or custom-prototype input", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.value = cyclic;
    expect(() => parseDisplayBatch(cyclic)).toThrow();
    expect(() => parseDisplayBatch(Object.create(batch))).toThrow();
  });

  it("requires unique bounded business event IDs, not send permissions", () => {
    expect(parseCaptureResult({ saved: 1, duplicate: 0, skipped: 0, businessEventIds: [eventId] }).saved).toBe(1);
    expect(() => parseCaptureResult({ saved: -1, duplicate: 0, skipped: 0, businessEventIds: [] })).toThrow();
    expect(() => parseCaptureResult({ saved: 1, duplicate: 0, skipped: 0, businessEventIds: [eventId, eventId] })).toThrow();
    expect(() => parseCaptureResult({ saved: 1, duplicate: 0, skipped: 0, businessEventIds: [], allowSend: true })).toThrow();
  });
});
