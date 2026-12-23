import type { NormalizedInboundEvent } from "../../channel-contracts/src/whatsapp-contracts.js";
import type { AppRepository, OutboundGateway } from "./types.js";

export const FIXED_N2_REPLY =
  "【测试系统】已收到您的消息，本回复仅用于本地联调。";

export type ProcessInboundResult =
  | { kind: "ignored"; reason: "self_authored" | "not_allowlisted" | "outside_test_scope" }
  | { kind: "acceptance_recorded" }
  | { kind: "duplicate" }
  | { kind: "retry_later" }
  | { kind: "superseded" }
  | { kind: "automatic_queued" }
  | { kind: "pending_review" }
  | { kind: "human_required" }
  | {
      kind: "sent";
      deliveryId: string;
      state: "accepted" | "failed" | "uncertain";
    };

export interface InboundMessageProcessor {
  process(event: NormalizedInboundEvent): Promise<ProcessInboundResult>;
}

export interface InboundProcessorOptions {
  repository: AppRepository;
  outboundGateway: OutboundGateway;
  allowedJids: ReadonlySet<string>;
}

export class InboundProcessor implements InboundMessageProcessor {
  constructor(private readonly options: InboundProcessorOptions) {}

  async process(event: NormalizedInboundEvent): Promise<ProcessInboundResult> {
    if (event.fromMe) {
      return { kind: "ignored", reason: "self_authored" };
    }
    if (
      !this.options.allowedJids.has(event.senderJid) &&
      !this.options.allowedJids.has(event.chatJid)
    ) {
      return { kind: "ignored", reason: "not_allowlisted" };
    }

    const registered = await this.options.repository.registerInbound(
      event,
      FIXED_N2_REPLY,
    );
    if (registered.kind === "duplicate") {
      return registered;
    }

    const delivery = await this.options.repository.markSending(
      registered.delivery.id,
    );
    const result = await this.options.outboundGateway.send({
      schemaVersion: 1,
      deliveryId: delivery.id,
      chatJid: delivery.chatJid,
      text: delivery.text,
    });
    const stored = await this.options.repository.applySendResult(
      delivery.id,
      result,
    );
    return {
      kind: "sent",
      deliveryId: stored.id,
      state: result.state,
    };
  }
}
