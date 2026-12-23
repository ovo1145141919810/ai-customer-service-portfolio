import { z } from "zod";
import { customerAccountDetailsSchema, customerPurchasePageSchema } from "./autocount-contracts.js";

export const customerProfileSummaryKind = z.enum(["need", "fact", "commitment", "follow_up"]);
export const customerProfileSummarySchema = z.array(z.strictObject({
  kind: customerProfileSummaryKind,
  text: z.string().min(1).max(400),
  messageId: z.uuid(),
})).max(12);

const profileFields = {
  archivedAccount: z.strictObject({
    accountCode: z.string().min(1).max(128),
    active: z.boolean(),
    verifiedAt: z.iso.datetime({ offset: true }),
  }).optional(),
  archived: z.boolean(),
  archiveState: z.enum(["open", "pending", "ready"]),
  canArchive: z.boolean(),
  classification: z.enum(["historical", "new", "pending", "review"]),
  profileId: z.uuid().nullable(),
  summaries: z.array(z.strictObject({
    conversationId: z.uuid(),
    archivedAt: z.iso.datetime({ offset: true }),
    summary: customerProfileSummarySchema,
  })).max(50),
};

export const customerProfileSnapshotSchema = z.strictObject({
  ...profileFields,
  contactId: z.uuid(),
  identityVersion: z.int().positive().nullable(),
  refreshMatch: z.boolean(),
  debtorKey: z.string().regex(/^[1-9]\d{0,18}$/).nullable(),
});

export const customerProfileSchema = z.strictObject({
  ...profileFields,
  account: customerAccountDetailsSchema.nullable(),
  accountUnavailable: z.boolean(),
  purchases: customerPurchasePageSchema.nullable(),
});

export const customerProfileArchiveInputSchema = z.strictObject({
  expectedVersion: z.int().positive().max(2147483647),
  expectedHistoryRevision: z.string().regex(/^(?:0|[1-9]\d{0,18}):(?:0|[1-9]\d{0,18})$/u),
});
export const customerProfileArchiveResultSchema = z.strictObject({ status: z.enum(["archived", "already_archived", "busy", "stale"]) });
export const customerProfilePageSchema = z.int().min(1).max(100000);

export const customerProfileMessageSchema = z.strictObject({ id: z.uuid(), direction: z.enum(["inbound", "outbound"]), text: z.string().max(20000) });
export const customerProfileJobSchema = z.strictObject({
  conversationId: z.uuid(), leaseToken: z.uuid(), contactId: z.uuid(), identityVersion: z.int().positive().nullable(),
  refreshMatch: z.boolean(), forbiddenText: z.array(z.string().min(1).max(256)).max(24), messages: z.array(customerProfileMessageSchema).max(200),
});

export type CustomerProfile = z.infer<typeof customerProfileSchema>;
export type CustomerProfileArchiveResult = z.infer<typeof customerProfileArchiveResultSchema>;
export type CustomerProfileMessage = z.infer<typeof customerProfileMessageSchema>;
export type CustomerProfileSummary = z.infer<typeof customerProfileSummarySchema>;
