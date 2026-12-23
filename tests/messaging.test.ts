import { describe, expect, it } from "vitest";

import type {
  NormalizedInboundEventV1 as NormalizedInboundEvent,
  SendResult,
} from "../packages/channel-contracts/src/whatsapp-contracts.js";
import { InMemoryAppRepository } from "../packages/messaging/src/in-memory-app-repository.js";
import {
  FIXED_N2_REPLY,
  InboundProcessor,
} from "../packages/messaging/src/inbound-processor.js";
import { canTransitionDelivery } from "../packages/messaging/src/outbound-state.js";
import type {
  InternalSendRequest,
  OutboundGateway,
} from "../packages/messaging/src/types.js";

class RecordingGateway implements OutboundGateway {
  readonly requests: InternalSendRequest[] = [];

  constructor(private readonly result: SendResult) {}

  async send(request: InternalSendRequest): Promise<SendResult> {
    this.requests.push(structuredClone(request));
    return this.result;
  }
}

function validEvent(
  patch: Partial<NormalizedInboundEvent> = {},
): NormalizedInboundEvent {
  return {
    schemaVersion: 1,
    requestId: "request_AAAAAAAA",
    channelMessageId: "channel_AAAAAAAA",
    chatJid: "12025550100@lid",
    senderJid: "12025550101@s.whatsapp.net",
    fromMe: false,
    messageType: "text",
    bodyText: "hello",
    occurredAt: "2026-09-24T03:00:00.000Z",
    upsertType: "notify",
    ...patch,
  };
}

function fixture(
  result: SendResult = {
    state: "accepted",
    providerMessageId: "provider-message-1",
  },
  allowedJids = new Set(["12025550101@s.whatsapp.net"]),
) {
  const repository = new InMemoryAppRepository();
  const gateway = new RecordingGateway(result);
  const processor = new InboundProcessor({
    repository,
    outboundGateway: gateway,
    allowedJids,
  });
  return { repository, gateway, processor };
}

async function repositoryWithAcceptedDelivery() {
  const { processor, repository } = fixture();
  await processor.process(validEvent());
  return repository;
}

describe("N2 message processing", () => {
  it("creates one delivery for concurrent duplicate channel messages", async () => {
    const repository = new InMemoryAppRepository();
    const gateway = new RecordingGateway({
      state: "accepted",
      providerMessageId: "provider-message-1",
    });
    const processor = new InboundProcessor({
      repository,
      outboundGateway: gateway,
      allowedJids: new Set(["12025550101@s.whatsapp.net"]),
    });

    const results = await Promise.all([
      processor.process(validEvent({ requestId: "request_AAAAAAAA" })),
      processor.process(validEvent({ requestId: "request_BBBBBBBB" })),
    ]);

    expect(results.map((result) => result.kind).sort()).toEqual([
      "duplicate",
      "sent",
    ]);
    expect(gateway.requests).toHaveLength(1);
    expect(repository.snapshot().deliveries).toHaveLength(1);
  });

  it.each([
    { patch: { fromMe: true }, reason: "self_authored" },
    {
      patch: { senderJid: "12025550102@s.whatsapp.net" },
      reason: "not_allowlisted",
    },
  ] as const)(
    "does not send ignored inbound events",
    async ({ patch, reason }) => {
      const { processor, gateway } = fixture();
      await expect(processor.process(validEvent(patch))).resolves.toEqual({
        kind: "ignored",
        reason,
      });
      expect(gateway.requests).toHaveLength(0);
    },
  );

  it("marks a timed-out send uncertain and never retries it", async () => {
    const { processor, repository, gateway } = fixture({
      state: "uncertain",
      errorCategory: "send_timeout",
    });

    await processor.process(validEvent());
    await processor.process(validEvent());

    expect(gateway.requests).toHaveLength(1);
    expect(repository.snapshot().deliveries[0]?.state).toBe("uncertain");
  });

  it("never regresses a read delivery on late receipts", async () => {
    const repository = await repositoryWithAcceptedDelivery();
    const delivery = repository.snapshot().deliveries[0]!;
    const providerMessageId = delivery.providerMessageId!;

    await repository.applyDeliveryUpdate({
      deliveryId: delivery.id,
      state: "delivered",
      providerMessageId,
    });
    await repository.applyDeliveryUpdate({
      deliveryId: delivery.id,
      state: "read",
      providerMessageId,
    });
    await repository.applyDeliveryUpdate({
      deliveryId: delivery.id,
      state: "delivered",
      providerMessageId,
    });
    await repository.applyDeliveryUpdate({
      deliveryId: delivery.id,
      state: "accepted",
      providerMessageId,
    });

    expect(repository.snapshot().deliveries[0]?.state).toBe("read");
  });

  it("deduplicates a repeated request ID with a different channel ID", async () => {
    const { processor, gateway } = fixture();

    await expect(processor.process(validEvent())).resolves.toMatchObject({
      kind: "sent",
    });
    await expect(
      processor.process(
        validEvent({ channelMessageId: "channel_BBBBBBBB" }),
      ),
    ).resolves.toEqual({ kind: "duplicate" });
    expect(gateway.requests).toHaveLength(1);
  });

  it("sends the fixed reply to the original chat JID", async () => {
    const { processor, gateway } = fixture();

    await processor.process(validEvent());

    expect(FIXED_N2_REPLY).toBe(
      "【测试系统】已收到您的消息，本回复仅用于本地联调。",
    );
    expect(gateway.requests).toEqual([
      expect.objectContaining({
        schemaVersion: 1,
        chatJid: "12025550100@lid",
        text: FIXED_N2_REPLY,
      }),
    ]);
  });

  it("records a definite send failure", async () => {
    const { processor, repository } = fixture({
      state: "failed",
      errorCategory: "not_connected",
    });

    await expect(processor.process(validEvent())).resolves.toMatchObject({
      kind: "sent",
      state: "failed",
    });
    expect(repository.snapshot().deliveries[0]).toMatchObject({
      state: "failed",
      errorCategory: "not_connected",
    });
  });

  it("rejects forbidden application state transitions", async () => {
    const repository = new InMemoryAppRepository();
    const registered = await repository.registerInbound(
      validEvent(),
      FIXED_N2_REPLY,
    );
    expect(registered.kind).toBe("queued");
    if (registered.kind !== "queued") {
      throw new Error("expected a queued delivery");
    }

    expect(canTransitionDelivery("queued", "delivered")).toBe(false);
    await expect(
      repository.applyDeliveryUpdate({
        deliveryId: registered.delivery.id,
        state: "delivered",
        providerMessageId: "provider-message-1",
      }),
    ).rejects.toThrow(/queued.*delivered/);
  });

  it("accepts an allowlist match on the chat JID", async () => {
    const { processor, gateway } = fixture(
      {
        state: "accepted",
        providerMessageId: "provider-message-1",
      },
      new Set(["12025550100@lid"]),
    );

    await expect(processor.process(validEvent())).resolves.toMatchObject({
      kind: "sent",
    });
    expect(gateway.requests).toHaveLength(1);
  });
});
