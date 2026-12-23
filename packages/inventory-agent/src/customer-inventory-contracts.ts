import { z } from "zod";

import { InventoryAgentError } from "./errors.js";
import { parseConsultationRequest, type ConsultationRoute } from "../../product-knowledge/src/contracts.js";

export type ReplyLanguage = "zh" | "en" | "ms";

export interface CustomerInventoryPreviewRequest {
  readonly message: string;
}

export type CustomerInventoryRoute =
  | ConsultationRoute
  | {
      readonly action: "inventory_search";
      readonly products: readonly { readonly keyword: string }[];
      readonly replyLanguage: ReplyLanguage;
    }
  | { readonly action: "too_many_products"; readonly replyLanguage: ReplyLanguage }
  | { readonly action: "unsupported"; readonly replyLanguage: ReplyLanguage };

const replyLanguageSchema = z.enum(["zh", "en", "ms"]);
const keywordSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  .refine((value) => !/\p{C}/u.test(value));

const requestSchema = z.object({
  message: z.string().trim().min(2).max(500),
}).strict();

const productSchema = z.object({ keyword: keywordSchema }).strict();
const routeSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("inventory_search"),
    products: z.array(productSchema).min(1).max(5),
    replyLanguage: replyLanguageSchema,
  }).strict(),
  z.object({
    action: z.literal("too_many_products"),
    replyLanguage: replyLanguageSchema,
  }).strict(),
  z.object({
    action: z.literal("unsupported"),
    replyLanguage: replyLanguageSchema,
  }).strict(),
]);

function hasOnlyPlainData(value: unknown): boolean {
  if (value === null || typeof value !== "object") return true;
  if (Array.isArray(value)) return value.every(hasOnlyPlainData);
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  if (Object.getOwnPropertySymbols(value).length > 0) return false;

  for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(value))) {
    if (descriptor.get || descriptor.set || !hasOnlyPlainData(descriptor.value)) {
      return false;
    }
  }
  return true;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function parseClosed<T>(schema: z.ZodType<T>, input: unknown): T {
  if (!hasOnlyPlainData(input)) throw new InventoryAgentError("invalid_request");
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new InventoryAgentError("invalid_request");
  return deepFreeze(parsed.data);
}

export function parseCustomerInventoryPreviewRequest(
  input: unknown,
): CustomerInventoryPreviewRequest {
  return parseClosed(requestSchema, input);
}

export function parseCustomerInventoryRoute(input: unknown): CustomerInventoryRoute {
  if (hasOnlyPlainData(input) && input !== null && typeof input === "object" &&
      "action" in input && input.action === "product_consultation") {
    try { return parseConsultationRequest(input) as ConsultationRoute; }
    catch { throw new InventoryAgentError("invalid_request"); }
  }
  return parseClosed(routeSchema, input);
}
