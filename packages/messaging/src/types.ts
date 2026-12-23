import type {
  DeliveryUpdate,
  InternalSendRequest,
  NormalizedInboundEvent,
  SendResult,
} from "../../channel-contracts/src/whatsapp-contracts.js";

export type { InternalSendRequest } from "../../channel-contracts/src/whatsapp-contracts.js";

export type DeliveryState =
  | "queued"
  | "sending"
  | "accepted"
  | "delivered"
  | "read"
  | "failed"
  | "uncertain"
  | "cancelled";

export interface DeliveryRecord {
  id: string;
  chatJid: string;
  text: string;
  state: DeliveryState;
  providerMessageId?: string;
  errorCategory?: string;
}

export interface DeliveryUpdateResult {
  readonly id: string;
  readonly state: DeliveryState;
}

export class DeliveryReceiptNotFoundError extends Error {
  constructor() {
    super("delivery_receipt_not_found");
    this.name = "DeliveryReceiptNotFoundError";
  }
}

export interface DeliveryUpdateRepository {
  applyDeliveryUpdate(update: DeliveryUpdate): Promise<DeliveryUpdateResult>;
}

export type RegisterInboundResult =
  | { kind: "duplicate" }
  | { kind: "queued"; delivery: DeliveryRecord };

export interface AppRepository extends DeliveryUpdateRepository {
  registerInbound(
    event: NormalizedInboundEvent,
    reply: string,
  ): Promise<RegisterInboundResult>;
  markSending(deliveryId: string): Promise<DeliveryRecord>;
  applySendResult(
    deliveryId: string,
    result: SendResult,
  ): Promise<DeliveryRecord>;
}

export interface OutboundGateway {
  isReady?(): Promise<boolean>;
  send(request: InternalSendRequest): Promise<SendResult>;
}
