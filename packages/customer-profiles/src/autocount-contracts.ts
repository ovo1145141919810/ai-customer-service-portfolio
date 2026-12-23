import { z } from "zod";

const optionalText = z.string().min(1).max(1024).nullable();
const phones = z.array(z.string().min(1).max(100)).max(3);
const time = z.iso.datetime({ offset: true });

export const customerAccountDetailsSchema = z.object({
  accountCode: z.string().min(1).max(128),
  companyName: optionalText,
  active: z.boolean(),
  phones,
  email: optionalText,
  contacts: z.array(z.object({ name: optionalText, phones, email: optionalText }).strict()).max(51),
  contactsComplete: z.boolean(),
  queriedAt: time,
}).strict();

export const customerPurchasePageSchema = z.object({
  status: z.enum(["ready", "unverified", "unavailable"]),
  items: z.array(z.object({
    documentType: z.enum(["invoice", "cash_sale", "credit_note"]),
    documentNumber: z.string().min(1).max(128),
    occurredAt: time,
    itemCode: optionalText,
    description: optionalText,
    unit: optionalText,
    quantity: z.string().regex(/^-?\d+(?:\.\d+)?$/u).max(64).nullable(),
  }).strict()).max(25),
  page: z.number().int().min(1).max(80_000_000),
  nextPage: z.number().int().min(2).max(80_000_000).nullable(),
  queriedAt: time,
}).strict();

export type CustomerAccountDetails = z.infer<typeof customerAccountDetailsSchema>;
export type CustomerPurchasePage = z.infer<typeof customerPurchasePageSchema>;
