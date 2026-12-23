import { describe, expect, it } from "vitest";

import {
  deliveryUpdateSchema,
  internalSendRequestSchema,
  normalizedInboundEventSchema,
} from "../packages/channel-contracts/src/whatsapp-contracts.js";

const inbound = {
  schemaVersion: 1,
  requestId: "wa_ABC123456789",
  channelMessageId: "ABC123456789",
  chatJid: "12025550100@lid",
  senderJid: "12025550101@s.whatsapp.net",
  fromMe: false,
  messageType: "text",
  bodyText: "hello",
  occurredAt: "2026-09-24T03:00:00.000Z",
  upsertType: "notify",
};

describe("WhatsApp channel contracts", () => {
  it("accepts the exact N2 inbound envelope", () => {
    expect(normalizedInboundEventSchema.parse(inbound)).toEqual(inbound);
  });

  it.each([
    { ...inbound, chatJid: "12025550103@g.us" },
    { ...inbound, bodyText: "x".repeat(4_097) },
    { ...inbound, upsertType: "append" },
    { ...inbound, unexpected: true },
  ])("rejects unsupported inbound data", (value) => {
    expect(() => normalizedInboundEventSchema.parse(value)).toThrow();
  });

  it("accepts only an allowlist-bound text send contract", () => {
    expect(
      internalSendRequestSchema.parse({
        schemaVersion: 1,
        deliveryId: "0f7f1581-7c7c-4ced-8f09-a9082eea9840",
        chatJid: "12025550100@lid",
        text: "【测试系统】已收到您的消息，本回复仅用于本地联调。",
      }),
    ).toBeTruthy();
  });

  it("rejects a receipt without the provider message ID required by accepted", () => {
    expect(() =>
      deliveryUpdateSchema.parse({
        deliveryId: "0f7f1581-7c7c-4ced-8f09-a9082eea9840",
        state: "accepted",
      }),
    ).toThrow();
  });

  it("accepts a post-restart receipt keyed only by provider message ID", () => {
    expect(deliveryUpdateSchema.parse({
      state: "read",
      providerMessageId: "provider-message-1",
    })).toEqual({
      state: "read",
      providerMessageId: "provider-message-1",
    });
  });
});
