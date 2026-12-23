import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { InventoryDraftHandler } from "../../inventory-agent/src/inventory-orchestrator.js";
import { rebuildInventoryDraftResponse } from "../../inventory-agent/src/inventory-orchestrator.js";
import type { ReviewActor } from "../../review-auth/src/supabase-review-auth.js";
import { parseReviewDetail, type ReviewDetail } from "../../review-store/src/contracts.js";

export interface InternalEvidenceCandidate {
  readonly productCode: string;
  readonly productName: string;
  readonly unit: string;
}

export interface InternalEvidenceWarehouse {
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly bookQuantity: string;
}

export type InternalEvidenceItem =
  | {
      readonly kind: "inventory";
      readonly keyword: string;
      readonly status: "inventory_ready" | "inventory_empty" | "inventory_negative";
      readonly productCode: string;
      readonly productName: string;
      readonly unit: string;
      readonly warehouses: readonly InternalEvidenceWarehouse[];
      readonly totalBookQuantity: string;
      readonly hasNegativeInventory: boolean;
      readonly queriedAt: string;
    }
  | {
      readonly kind: "candidates" | "too_many_matches";
      readonly keyword: string;
      readonly candidates: readonly InternalEvidenceCandidate[];
    }
  | { readonly kind: "product_not_found"; readonly keyword: string };

export interface InternalEvidence {
  readonly source: "autocount";
  readonly items: readonly InternalEvidenceItem[];
}

export interface InternalInventoryEvidenceService {
  load(actor: ReviewActor, input: {
    readonly draftId: string;
    readonly expectedConversationVersion: number;
  }): Promise<InternalEvidence>;
}

export type InternalInventoryEvidenceErrorCategory =
  | "invalid_request"
  | "conflict"
  | "source_unavailable";

export class InternalInventoryEvidenceError extends Error {
  constructor(readonly category: InternalInventoryEvidenceErrorCategory) {
    super(category);
    this.name = "InternalInventoryEvidenceError";
  }
}

const inputSchema = z.object({
  draftId: z.uuid(),
  expectedConversationVersion: z.number().int().positive(),
}).strict();
const candidateSchema = z.object({
  productCode: z.string().min(1).max(128),
  productName: z.string().min(1).max(500),
  unit: z.string().min(1).max(100),
}).strict();
const warehouseSchema = z.object({
  warehouseCode: z.string().min(1).max(128),
  warehouseName: z.string().min(1).max(500),
  bookQuantity: z.string().min(1).max(100),
}).strict();
const evidenceItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("inventory"),
    keyword: z.string().min(2).max(80),
    status: z.enum(["inventory_ready", "inventory_empty", "inventory_negative"]),
    productCode: z.string().min(1).max(128),
    productName: z.string().min(1).max(500),
    unit: z.string().min(1).max(100),
    warehouses: z.array(warehouseSchema).min(1).max(200),
    totalBookQuantity: z.string().min(1).max(100),
    hasNegativeInventory: z.boolean(),
    queriedAt: z.iso.datetime({ offset: true }),
  }).strict(),
  z.object({
    kind: z.literal("candidates"),
    keyword: z.string().min(2).max(80),
    candidates: z.array(candidateSchema).min(2).max(10),
  }).strict(),
  z.object({
    kind: z.literal("too_many_matches"),
    keyword: z.string().min(2).max(80),
    candidates: z.array(candidateSchema).length(10),
  }).strict(),
  z.object({
    kind: z.literal("product_not_found"),
    keyword: z.string().min(2).max(80),
  }).strict(),
]);
const evidenceSchema = z.object({
  source: z.literal("autocount"),
  items: z.array(evidenceItemSchema).min(1).max(5),
}).strict();

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function parseInternalEvidence(input: unknown): InternalEvidence {
  const parsed = evidenceSchema.safeParse(input);
  if (!parsed.success) throw new InternalInventoryEvidenceError("source_unavailable");
  return deepFreeze(parsed.data) as InternalEvidence;
}

function candidate(value: {
  readonly productCode: string;
  readonly productName: string;
  readonly unit: string;
}): InternalEvidenceCandidate {
  return Object.freeze({
    productCode: value.productCode,
    productName: value.productName,
    unit: value.unit,
  });
}

export function createInternalInventoryEvidenceService(options: {
  readonly loadCurrentReview: (
    actor: ReviewActor,
    draftId: string,
  ) => Promise<ReviewDetail>;
  readonly inventoryHandler: InventoryDraftHandler;
}): InternalInventoryEvidenceService {
  return Object.freeze({
    async load(actor: ReviewActor, inputValue: {
      readonly draftId: string;
      readonly expectedConversationVersion: number;
    }) {
      const parsed = inputSchema.safeParse(inputValue);
      if (!parsed.success) throw new InternalInventoryEvidenceError("invalid_request");

      const detail = parseReviewDetail(
        await options.loadCurrentReview(actor, parsed.data.draftId),
      );
      if (detail.conversationVersion !== parsed.data.expectedConversationVersion) {
        throw new InternalInventoryEvidenceError("conflict");
      }
      if (detail.route.action !== "inventory_search") {
        throw new InternalInventoryEvidenceError("source_unavailable");
      }

      const requestId = randomUUID();
      const items: InternalEvidenceItem[] = [];
      try {
        for (let index = 0; index < detail.route.products.length; index += 1) {
          const keyword = detail.route.products[index]!.keyword;
          const found = rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
            { kind: "find_products", keyword },
            `${requestId}:${index}:find`,
          ));
          if (found.tool !== "find_products") {
            throw new InternalInventoryEvidenceError("source_unavailable");
          }
          if (found.result.status === "product_not_found") {
            items.push(Object.freeze({ kind: "product_not_found", keyword }));
            continue;
          }
          if (found.result.status === "candidates" || found.result.status === "too_many_matches") {
            items.push(Object.freeze({
              kind: found.result.status,
              keyword,
              candidates: Object.freeze(found.result.candidates.map(candidate)),
            }));
            continue;
          }

          const selected = found.result.product;
          const inventory = rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
            { kind: "get_product_inventory", productCode: selected.productCode },
            `${requestId}:${index}:inventory`,
          ));
          if (
            inventory.tool !== "get_product_inventory" ||
            inventory.result.product.productCode !== selected.productCode ||
            inventory.result.product.productName !== selected.productName ||
            inventory.result.product.unit !== selected.unit ||
            inventory.result.unit !== selected.unit
          ) {
            throw new InternalInventoryEvidenceError("source_unavailable");
          }
          items.push(Object.freeze({
            kind: "inventory",
            keyword,
            status: inventory.result.status,
            productCode: selected.productCode,
            productName: selected.productName,
            unit: selected.unit,
            warehouses: Object.freeze(inventory.result.warehouses.map((warehouse) => Object.freeze({
              warehouseCode: warehouse.warehouseCode,
              warehouseName: warehouse.warehouseName,
              bookQuantity: warehouse.bookQuantity,
            }))),
            totalBookQuantity: inventory.result.totalBookQuantity,
            hasNegativeInventory: inventory.result.hasNegativeInventory,
            queriedAt: inventory.result.queriedAt,
          }));
        }
      } catch (error) {
        if (error instanceof InternalInventoryEvidenceError) throw error;
        throw new InternalInventoryEvidenceError("source_unavailable");
      }

      return parseInternalEvidence({ source: "autocount", items });
    },
  });
}
