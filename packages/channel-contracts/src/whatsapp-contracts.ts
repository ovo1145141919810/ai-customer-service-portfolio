import { z } from "zod";

export const oneToOneJidSchema = z
  .string()
  .regex(/^\d+@(s\.whatsapp\.net|lid)$/);

export const normalizedInboundEventV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    requestId: z.string().min(8).max(128),
    channelMessageId: z.string().min(6).max(128),
    chatJid: oneToOneJidSchema,
    senderJid: oneToOneJidSchema,
    fromMe: z.boolean(),
    messageType: z.literal("text"),
    bodyText: z.string().min(1).max(4_096),
    occurredAt: z.iso.datetime({ offset: true }),
    upsertType: z.literal("notify"),
    quotedMessageId: z.string().min(1).max(256).nullable().optional(),
  })
  .strict();

export const channelAccountIdSchema=z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
export const phoneResolutionSchema=z.discriminatedUnion("state",[
  z.object({state:z.literal("available"),e164:z.string().regex(/^\+[1-9]\d{6,14}$/),origin:z.enum(["whatsapp_pn","whatsapp_payload","whatsapp_mapping","customer_claim","legacy_unattributed"]),observedAt:z.iso.datetime({offset:true})}).strict(),
  z.object({state:z.literal("pending"),reason:z.enum(["missing","invalid","conflicting_evidence"])}).strict(),
]);
export const identityAliasesSchema=z.object({phone:phoneResolutionSchema,lid:z.string().regex(/^\d+@lid$/).nullable()}).strict();
export const normalizedInboundEventV2Schema=normalizedInboundEventV1Schema.extend({schemaVersion:z.literal(2),
  messageType:z.enum(["text","audio","image"]),channelAccountId:channelAccountIdSchema,identity:identityAliasesSchema,
  recovery:z.object({boundaryId:z.uuid(),firstObservedAt:z.iso.datetime({offset:true})}).strict().optional()}).strict();
export const normalizedInboundEventSchema=z.discriminatedUnion("schemaVersion",[normalizedInboundEventV1Schema,normalizedInboundEventV2Schema]);
export const identityObservationSchema=z.object({schemaVersion:z.literal(1),eventId:z.uuid(),channelAccountId:channelAccountIdSchema,aliases:identityAliasesSchema}).strict();
export type NormalizedInboundEventV1=z.infer<typeof normalizedInboundEventV1Schema>;
export type NormalizedInboundEventV2=z.infer<typeof normalizedInboundEventV2Schema>;

export interface LivePrivateInboundScope {
  readonly accountId: string;
  readonly startedAt: string;
}
export const livePrivateInboundScopeSchema = z.object({ accountId: channelAccountIdSchema, startedAt: z.iso.datetime({ offset: true }) }).strict();
export const allPrivateReplyScopeSchema = z.object({ mode: z.literal("all_private"), accountId: channelAccountIdSchema }).strict();
export type AllPrivateReplyScope = Readonly<z.infer<typeof allPrivateReplyScopeSchema>>;

export function resolveLivePrivateAuthorization(input: unknown, scope: LivePrivateInboundScope, now: Date): string | null {
  const parsed = normalizedInboundEventV2Schema.safeParse(input);
  if (!parsed.success || !livePrivateInboundScopeSchema.safeParse(scope).success) return null;
  const event = parsed.data, occurred = Date.parse(event.occurredAt), start = Date.parse(scope.startedAt), at = now.getTime();
  if (event.fromMe || event.channelAccountId !== scope.accountId || !Number.isFinite(at) || occurred < start || occurred > at) return null;
  if (event.chatJid.endsWith("@lid") && event.identity.lid !== event.chatJid) return null;
  const phone = event.identity.phone;
  if (phone.state !== "available") return event.senderJid === event.chatJid ? event.chatJid : null;
  if (!["whatsapp_pn", "whatsapp_payload", "whatsapp_mapping"].includes(phone.origin)) return null;
  const pn = `${phone.e164.slice(1)}@s.whatsapp.net`;
  if ((event.chatJid.endsWith("@s.whatsapp.net") && event.chatJid !== pn) ||
      (event.senderJid !== event.chatJid && event.senderJid !== pn)) return null;
  return pn;
}

const internalSendRequestV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    deliveryId: z.uuid(),
    authorizationJid: oneToOneJidSchema.optional(),
    chatJid: oneToOneJidSchema,
    text: z.string().min(1).max(4_096),
  })
  .strict();
const internalSendRequestV2Schema=internalSendRequestV1Schema.extend({
  schemaVersion:z.literal(2),authorizationJid:oneToOneJidSchema,channelAccountId:channelAccountIdSchema,
  queuedAt:z.iso.datetime({offset:true}),expiresAt:z.iso.datetime({offset:true}),
}).strict().refine(value=>Date.parse(value.expiresAt)-Date.parse(value.queuedAt)===120_000);
export const marketingImageMimeSchema = z.enum(["image/jpeg", "image/png"]);

export const marketingSendRequestV4Schema = z
  .object({
    schemaVersion: z.literal(4),
    deliveryId: z.uuid(),
    workerId: z.uuid(),
    claimToken: z.uuid(),
    channelAccountId: channelAccountIdSchema,
    authorizationJid: oneToOneJidSchema,
    chatJid: oneToOneJidSchema,
    campaignId: z.uuid(),
    campaignVersion: z.number().int().min(1).max(2_147_483_647),
    assetId: z.uuid(),
    imageSha256: z.string().regex(/^[0-9a-f]{64}$/),
    contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
    mimeType: marketingImageMimeSchema,
    imageBase64: z.string().min(4).max(7_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
    caption: z.string().min(1).max(4_096),
    queuedAt: z.iso.datetime({ offset: true }),
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .strict()
  .refine(
    (value) => Date.parse(value.expiresAt) > Date.parse(value.queuedAt),
    { message: "invalid_marketing_window" },
  );

export type MarketingSendRequestV4 = z.infer<typeof marketingSendRequestV4Schema>;

export const internalSendRequestSchema=z.discriminatedUnion("schemaVersion",[internalSendRequestV1Schema,internalSendRequestV2Schema]);
export const internalSendRequestWithMarketingSchema = z.discriminatedUnion("schemaVersion", [
  internalSendRequestV1Schema,
  internalSendRequestV2Schema,
  marketingSendRequestV4Schema,
]);

const providerMessageId = z.string().min(6).max(256);

export const deliveryUpdateSchema = z.discriminatedUnion("state", [
  z
    .object({
      deliveryId: z.uuid(),
      state: z.literal("accepted"),
      providerMessageId,
    })
    .strict(),
  z
    .object({
      deliveryId: z.uuid().optional(),
      channelAccountId: channelAccountIdSchema.optional(),
      state: z.literal("delivered"),
      providerMessageId,
    })
    .strict(),
  z
    .object({
      deliveryId: z.uuid().optional(),
      channelAccountId: channelAccountIdSchema.optional(),
      state: z.literal("read"),
      providerMessageId,
    })
    .strict(),
  z
    .object({
      deliveryId: z.uuid(),
      state: z.literal("failed"),
      errorCategory: z.string().min(1).max(64),
    })
    .strict(),
  z
    .object({
      deliveryId: z.uuid(),
      state: z.literal("uncertain"),
      errorCategory: z.string().min(1).max(64),
    })
    .strict(),
]);

export const sendResultSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("accepted"), providerMessageId }).strict(),
  z
    .object({
      state: z.literal("failed"),
      errorCategory: z.string().min(1).max(64),
    })
    .strict(),
  z
    .object({
      state: z.literal("uncertain"),
      errorCategory: z.string().min(1).max(64),
    })
    .strict(),
]);

export type NormalizedInboundEvent = z.infer<
  typeof normalizedInboundEventSchema
>;
export type InternalSendRequest = z.infer<typeof internalSendRequestSchema>;
export type DeliveryUpdate = z.infer<typeof deliveryUpdateSchema>;
export type SendResult = z.infer<typeof sendResultSchema>;
