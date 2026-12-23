import { z } from "zod";
import { channelAccountIdSchema, identityAliasesSchema, oneToOneJidSchema } from "../../channel-contracts/src/whatsapp-contracts.js";
import { customerIdentitySummarySchema } from "../../customer-identity/src/public-schemas.js";

const uuid = z.uuid();
const timestamp = z.iso.datetime({ offset: true });
export const resumeAiInputSchema = z.object({expectedConversationVersion:z.number().int().positive()}).strict();
export const resumeAiResultSchema = z.object({status:z.enum(["resumed","already_ai"]),conversationVersion:z.number().int().positive()}).strict();
export type ResumeAiResult = z.infer<typeof resumeAiResultSchema>;
const token = z.string().min(1).max(512).regex(/^[A-Za-z0-9_-]+$/);
const limit = z.number().int().min(1).max(100).default(50);
const kind = z.enum(["text", "image", "audio", "video", "document", "unsupported"]);
const deliveryState = z.enum(["queued", "sending", "accepted", "delivered", "read", "failed", "uncertain", "cancelled", "unknown"]);
const syncStatus = z.enum(["disabled", "waiting", "syncing", "partial", "received", "failed"]);
const historyRevision = z.string().regex(/^[1-9]\d{0,19}:\d{1,20}$/);
const cursor = z.object({
  v: z.literal(1), kind: z.enum(["list", "messages"]), conversationId: uuid.nullable(),
  at: timestamp.nullable(), id: uuid,
}).strict().refine(value => value.kind === "list"
  ? value.conversationId === null : value.conversationId !== null && value.at !== null);
const listQuery = z.object({ limit, before: token.optional() }).strict();
const messageQuery = listQuery.extend({ after: token.optional(), ids: z.array(uuid).min(1).max(100).optional() }).strict()
  .refine(value => !(value.before && value.after) && (!value.ids || (!value.before && !value.after && new Set(value.ids).size === value.ids.length)));
const item = z.object({
  conversationId: uuid, label: z.string().min(1).max(128), preview: z.string().max(4096).nullable(),
  lastMessageAt: timestamp.nullable(), assignedTo: uuid.nullable(),
  mode: z.enum(["ai_assist", "human_only"]), legacy: z.boolean(), pendingDraftId: uuid.nullable(),
}).strict();
const page = z.object({ items: z.array(item).max(100), nextCursor: token.nullable() }).strict();
export const inboundProcessingStatusSchema=z.object({state:z.enum(['waiting','processing','recovering','reply_queued','continued','human_only','technical_followup','pdf_revoked',
  'pdf_unbound','pdf_denied','pdf_clarified','pdf_retry','pdf_uncertain']),
  updatedAt:timestamp,reason:z.enum(['processing_timeout','processing_failed']).nullable()}).strict();
const message = z.object({
  id: uuid, direction: z.enum(["inbound", "outbound"]),
  origin: z.enum(["live", "history", "append", "phone", "application", "legacy"]),
  kind, bodyText: z.string().max(4096).nullable(), occurredAt: timestamp, deliveryState,
  processing:inboundProcessingStatusSchema.nullable().optional(),
}).strict();
const messagePage = z.object({
  items: z.array(message).max(100), olderCursor: token.nullable(), newerCursor: token.nullable(),
  hasMoreNewer: z.boolean(), historyRevision,
}).strict();
const detail = item.extend({
  conversationVersion: z.number().int().positive(), historyRevision,
  identity: customerIdentitySummarySchema.extend({ canConfirm: z.literal(false) }).nullable(),
  pendingDeliveries: z.array(z.object({
    deliveryId: uuid, content: z.string().min(1).max(4096), state: deliveryState,
  }).strict()).max(100), syncStatus,
}).strict();
const displayMessage = z.object({
  eventId: uuid, channelMessageId: z.string().min(6).max(256), chatJid: oneToOneJidSchema,
  direction: z.enum(["inbound", "outbound"]), source: z.enum(["live", "history", "append", "phone"]),
  kind, bodyText: z.string().min(1).max(4096).nullable(), occurredAt: timestamp,
  identity: identityAliasesSchema.nullable(),
  recognizedMedia: z.literal(true).optional(),
}).strict().refine(value => (value.kind !== "text" || value.bodyText !== null) && (!value.recognizedMedia ||
  (value.source === "live" && value.direction === "inbound" && (value.kind === "audio" || value.kind === "image") && Boolean(value.bodyText?.trim()))));
const chat = z.object({
  chatJid: oneToOneJidSchema, displayName: z.string().min(1).max(128).nullable(),
  lastMessageAt: timestamp.nullable(), identity: identityAliasesSchema.nullable(),
}).strict();
export const displayBatchSchema = z.object({
  schemaVersion: z.literal(1), batchId: uuid, channelAccountId: channelAccountIdSchema,
  liveBoundaryId:uuid.optional(),
  messages: z.array(displayMessage).max(25), chats: z.array(chat).max(25), syncStatus,
}).strict().refine(value => new Set(value.messages.map(m => m.channelMessageId)).size === value.messages.length &&
  new Set(value.messages.map(m => m.eventId)).size === value.messages.length &&
  new Set(value.chats.map(c => c.chatJid)).size === value.chats.length);
const captureResult = z.object({
  saved: z.number().int().min(0).max(50), duplicate: z.number().int().min(0).max(50),
  skipped: z.number().int().min(0).max(50), businessEventIds: z.array(uuid).max(25),
}).strict().refine(value => new Set(value.businessEventIds).size === value.businessEventIds.length &&
  value.businessEventIds.length <= value.saved + value.duplicate);

type Immutable<T> = T extends readonly (infer U)[] ? readonly Immutable<U>[]
  : T extends object ? { readonly [K in keyof T]: Immutable<T[K]> } : T;
export type InboxCursor = Immutable<z.infer<typeof cursor>>;
export type InboxListQuery = Immutable<z.infer<typeof listQuery>>;
export type InboxMessageQuery = Immutable<z.infer<typeof messageQuery>>;
export type InboxItem = Immutable<z.infer<typeof item>>;
export type InboxPage = Immutable<z.infer<typeof page>>;
export type InboxMessage = Immutable<z.infer<typeof message>>;
export type InboxDeliveryState = z.infer<typeof deliveryState>;
export type InboxMessagePage = Immutable<z.infer<typeof messagePage>>;
export type InboxDetail = Immutable<z.infer<typeof detail>>;
export type InboxSyncStatus = z.infer<typeof syncStatus>;
export type DisplayMessage = Immutable<z.infer<typeof displayMessage>>;
const displayBatch=displayBatchSchema;
export type DisplayBatch = Immutable<z.infer<typeof displayBatch>>;
export type CaptureResult = Immutable<z.infer<typeof captureResult>>;

export class InboxContractError extends Error {
  constructor() { super("invalid_inbox_contract"); }
}

function plain(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value !== "object") return typeof value !== "function";
  if (seen.has(value) || Object.getOwnPropertySymbols(value).length) return false;
  if (Object.getPrototypeOf(value) !== (Array.isArray(value) ? Array.prototype : Object.prototype)) return false;
  seen.add(value);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (Array.isArray(value) && key === "length") continue;
    if (descriptor.get || descriptor.set || !descriptor.enumerable || !plain(descriptor.value, seen)) return false;
  }
  seen.delete(value);
  return true;
}

function freeze<T>(value: T): Immutable<T> {
  if (value !== null && typeof value === "object") {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value as Immutable<T>;
}

function parse<T>(schema: z.ZodType<T>, input: unknown): Immutable<T> {
  if (!plain(input)) throw new InboxContractError();
  const result = schema.safeParse(input);
  if (!result.success) throw new InboxContractError();
  return freeze(result.data);
}

export function encodeInboxCursor(value: unknown): string {
  return btoa(JSON.stringify(parse(cursor, value))).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function decodeInboxCursor(value: string): InboxCursor {
  try {
    parse(token, value);
    const result = parse(cursor, JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))));
    if (encodeInboxCursor(result) !== value) throw new InboxContractError();
    return result;
  } catch { throw new InboxContractError(); }
}

export function parseInboxListQuery(input: unknown): InboxListQuery {
  const result = parse(listQuery, input);
  if (result.before && decodeInboxCursor(result.before).kind !== "list") throw new InboxContractError();
  return result;
}

export function parseInboxMessageQuery(input: unknown, conversationId: string): InboxMessageQuery {
  parse(uuid, conversationId);
  const result = parse(messageQuery, input);
  for (const value of [result.before, result.after]) {
    if (!value) continue;
    const parsed = decodeInboxCursor(value);
    if (parsed.kind !== "messages" || parsed.conversationId !== conversationId) throw new InboxContractError();
  }
  return result.ids ? freeze({ ...result, limit: 100 }) : result;
}

export const parseInboxItem = (input: unknown): InboxItem => parse(item, input);
export function parseInboxPage(input: unknown): InboxPage {
  const result = parse(page, input);
  if (result.nextCursor && decodeInboxCursor(result.nextCursor).kind !== "list") throw new InboxContractError();
  return result;
}
export const parseInboxDetail = (input: unknown): InboxDetail => parse(detail, input);
export function parseInboxMessagePage(input: unknown): InboxMessagePage {
  const result = parse(messagePage, input);
  let conversationId: string | null = null;
  for (const value of [result.olderCursor, result.newerCursor]) {
    if (!value) continue;
    const parsed = decodeInboxCursor(value);
    if (parsed.kind !== "messages" || (conversationId !== null && conversationId !== parsed.conversationId)) {
      throw new InboxContractError();
    }
    conversationId = parsed.conversationId;
  }
  if (result.hasMoreNewer && result.newerCursor === null) throw new InboxContractError();
  return result;
}
export const parseDisplayBatch = (input: unknown): DisplayBatch => parse(displayBatch, input);
export const parseCaptureResult = (input: unknown): CaptureResult => parse(captureResult, input);
