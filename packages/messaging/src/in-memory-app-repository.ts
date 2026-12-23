import { randomUUID } from "node:crypto";

import type {
  DeliveryUpdate,
  NormalizedInboundEvent,
  SendResult,
} from "../../channel-contracts/src/whatsapp-contracts.js";
import {
  canTransitionDelivery,
  isReceiptRegression,
} from "./outbound-state.js";
import type {
  AppRepository,
  DeliveryRecord,
  DeliveryState,
  RegisterInboundResult,
} from "./types.js";

export interface RepositorySnapshot {
  deliveries: DeliveryRecord[];
}

export class InMemoryAppRepository implements AppRepository {
  private readonly requestIds = new Map<string, string>();
  private readonly channelMessageIds = new Map<string, string>();
  private readonly conversations = new Map<string, string>();
  private readonly deliveries = new Map<string, DeliveryRecord>();
  private readonly providerMessageIds = new Map<string, string>();

  async registerInbound(
    event: NormalizedInboundEvent,
    reply: string,
  ): Promise<RegisterInboundResult> {
    if (
      this.requestIds.has(event.requestId) ||
      this.channelMessageIds.has(event.channelMessageId)
    ) {
      return { kind: "duplicate" };
    }

    const delivery: DeliveryRecord = {
      id: randomUUID(),
      chatJid: event.chatJid,
      text: reply,
      state: "queued",
    };
    this.requestIds.set(event.requestId, delivery.id);
    this.channelMessageIds.set(event.channelMessageId, delivery.id);
    this.conversations.set(event.senderJid, event.chatJid);
    this.deliveries.set(delivery.id, delivery);
    return { kind: "queued", delivery: structuredClone(delivery) };
  }

  async markSending(deliveryId: string): Promise<DeliveryRecord> {
    return this.transition(deliveryId, "sending");
  }

  async applySendResult(
    deliveryId: string,
    result: SendResult,
  ): Promise<DeliveryRecord> {
    const delivery = this.requireDelivery(deliveryId);
    this.assertTransition(delivery.state, result.state);

    if (result.state === "accepted") {
      this.assignProviderMessageId(delivery, result.providerMessageId);
      delete delivery.errorCategory;
    } else {
      delivery.errorCategory = result.errorCategory;
      delete delivery.providerMessageId;
    }
    delivery.state = result.state;
    return structuredClone(delivery);
  }

  async applyDeliveryUpdate(update: DeliveryUpdate): Promise<DeliveryRecord> {
    if (update.deliveryId === undefined) throw new Error("unknown_delivery");
    const delivery = this.requireDelivery(update.deliveryId);

    if ("providerMessageId" in update) {
      this.assertProviderMessageId(delivery, update.providerMessageId);
    }
    if (isReceiptRegression(delivery.state, update.state)) {
      return structuredClone(delivery);
    }
    this.assertTransition(delivery.state, update.state);

    if ("providerMessageId" in update) {
      this.assignProviderMessageId(delivery, update.providerMessageId);
      delete delivery.errorCategory;
    } else {
      delivery.errorCategory = update.errorCategory;
      delete delivery.providerMessageId;
    }
    delivery.state = update.state;
    return structuredClone(delivery);
  }

  snapshot(): RepositorySnapshot {
    return {
      deliveries: structuredClone([...this.deliveries.values()]),
    };
  }

  private transition(
    deliveryId: string,
    nextState: DeliveryState,
  ): DeliveryRecord {
    const delivery = this.requireDelivery(deliveryId);
    this.assertTransition(delivery.state, nextState);
    delivery.state = nextState;
    return structuredClone(delivery);
  }

  private requireDelivery(deliveryId: string): DeliveryRecord {
    const delivery = this.deliveries.get(deliveryId);
    if (!delivery) {
      throw new Error("Unknown delivery");
    }
    return delivery;
  }

  private assertTransition(from: DeliveryState, to: DeliveryState): void {
    if (!canTransitionDelivery(from, to)) {
      throw new Error(`Invalid delivery transition: ${from} -> ${to}`);
    }
  }

  private assertProviderMessageId(
    delivery: DeliveryRecord,
    providerMessageId: string,
  ): void {
    if (
      delivery.providerMessageId !== undefined &&
      delivery.providerMessageId !== providerMessageId
    ) {
      throw new Error("Provider message ID does not match delivery");
    }
    const existingDeliveryId = this.providerMessageIds.get(providerMessageId);
    if (existingDeliveryId !== undefined && existingDeliveryId !== delivery.id) {
      throw new Error("Provider message ID already belongs to another delivery");
    }
  }

  private assignProviderMessageId(
    delivery: DeliveryRecord,
    providerMessageId: string,
  ): void {
    this.assertProviderMessageId(delivery, providerMessageId);
    delivery.providerMessageId = providerMessageId;
    this.providerMessageIds.set(providerMessageId, delivery.id);
  }
}
