import { createHash } from "node:crypto";

import {
  normalizedInboundEventV1Schema,
  type NormalizedInboundEventV1,
} from "../../channel-contracts/src/whatsapp-contracts.js";

const URL_NAMESPACE = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");

function messageRequestId(channelMessageId: string): string {
  const bytes = createHash("sha1")
    .update(URL_NAMESPACE)
    .update(`whatsapp://message/${channelMessageId}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function timestampSeconds(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") {
    const converted = Number(value);
    return Number.isFinite(converted) ? converted : undefined;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const converted = Number(value);
    return Number.isFinite(converted) ? converted : undefined;
  }
  const object = record(value);
  const toNumber = object?.toNumber;
  if (typeof toNumber === "function") {
    try {
      const converted = toNumber.call(value);
      return typeof converted === "number" && Number.isFinite(converted)
        ? converted
        : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function textBody(message: Record<string, unknown>): string | undefined {
  if (typeof message.conversation === "string") {
    return message.conversation;
  }
  const extended = record(message.extendedTextMessage);
  return typeof extended?.text === "string" ? extended.text : undefined;
}

export function normalizeMessageUpsert(input: unknown): NormalizedInboundEventV1[] {
  const upsert = record(input);
  if (upsert?.type !== "notify" || !Array.isArray(upsert.messages)) {
    return [];
  }

  const events: NormalizedInboundEventV1[] = [];
  for (const item of upsert.messages) {
    const message = record(item);
    const key = record(message?.key);
    const content = record(message?.message);
    if (!message || !key || !content || key.fromMe !== false) continue;

    const channelMessageId = key.id;
    const chatJid = key.remoteJid;
    if (
      typeof channelMessageId !== "string" ||
      typeof chatJid !== "string" ||
      !/^\d+@(s\.whatsapp\.net|lid)$/.test(chatJid)
    ) {
      continue;
    }
    const bodyText = textBody(content);
    const seconds = timestampSeconds(message.messageTimestamp);
    if (!bodyText || seconds === undefined) continue;

    const occurredAt = new Date(seconds * 1_000);
    if (!Number.isFinite(occurredAt.getTime())) continue;

    const senderJid =
      chatJid.endsWith("@lid") &&
      typeof key.senderPn === "string" &&
      key.senderPn.endsWith("@s.whatsapp.net")
        ? key.senderPn
        : chatJid.endsWith("@lid") &&
            typeof key.remoteJidAlt === "string" &&
            key.remoteJidAlt.endsWith("@s.whatsapp.net")
          ? key.remoteJidAlt
          : chatJid;
    const context = record(record(content.extendedTextMessage)?.contextInfo);
    const quote = context?.stanzaId;
    const candidate = normalizedInboundEventV1Schema.safeParse({
      ...(context && (quote != null || context.quotedMessage != null)
        ? { quotedMessageId: typeof quote === "string" && quote.length > 0 && quote.length <= 256 &&
            (!context.remoteJid || context.remoteJid === chatJid) ? quote : null }
        : {}),
      schemaVersion: 1,
      requestId: messageRequestId(channelMessageId),
      channelMessageId,
      chatJid,
      senderJid,
      fromMe: false,
      messageType: "text",
      bodyText,
      occurredAt: occurredAt.toISOString(),
      upsertType: "notify",
    });
    if (candidate.success) events.push(candidate.data);
  }
  return events;
}
