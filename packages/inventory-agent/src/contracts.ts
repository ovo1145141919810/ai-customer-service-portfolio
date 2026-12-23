import { z } from "zod";

import { InventoryAgentError } from "./errors.js";

const inventoryDraftRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("find_products"),
    keyword: z.string().trim().min(2).max(300),
  }).strict(),
  z.object({
    kind: z.literal("get_product_inventory"),
    productCode: z.string().trim().min(1).max(128),
  }).strict(),
]);

export type InventoryDraftRequest = z.infer<typeof inventoryDraftRequestSchema>;

export function parseInventoryDraftRequest(input: unknown): InventoryDraftRequest {
  const result = inventoryDraftRequestSchema.safeParse(input);
  if (!result.success) throw new InventoryAgentError("invalid_request");
  return result.data;
}
