import { QueryLayerError, type QueryErrorCategory } from "../../query-layer/src/errors.js";
import { z } from "zod";
import { parseInventoryDraftRequest } from "./contracts.js";
import { renderInventoryEvidence } from "./evidence.js";
import type { FindProductsResult, GetProductInventoryResult } from "./inventory-tools.js";
import { InventoryAgentError, type InventoryAgentErrorCategory } from "./errors.js";
import type { InventoryTools } from "./inventory-tools.js";

export interface InventoryAgentContext {
  readonly operatorId: "staff_test";
  readonly role: "inventory_read_test";
  readonly channel: "local_n4_probe";
}

const INVENTORY_AGENT_CONTEXT: InventoryAgentContext = Object.freeze({
  operatorId: "staff_test",
  role: "inventory_read_test",
  channel: "local_n4_probe",
});

export type InventoryDraftTool = "find_products" | "get_product_inventory";

export type InventoryDraftErrorCategory =
  InventoryAgentErrorCategory;

const DRAFT_ERROR_CATEGORIES: readonly InventoryDraftErrorCategory[] = [
  "invalid_request",
  "product_not_found",
  "too_many_matches",
  "inventory_unit_mismatch",
  "inventory_mapping_incomplete",
  "inventory_changed_during_query",
  "query_timeout",
  "permission_denied",
  "source_unavailable",
  "malformed_source_result",
];

export class InventoryDraftError extends Error {
  readonly category: InventoryDraftErrorCategory;
  readonly tool?: InventoryDraftTool;

  constructor(category: InventoryDraftErrorCategory, tool?: InventoryDraftTool) {
    const safeCategory = DRAFT_ERROR_CATEGORIES.includes(category)
      ? category
      : "source_unavailable";
    super(safeCategory);
    this.name = "InventoryDraftError";
    this.category = safeCategory;
    if (tool !== undefined) this.tool = tool;
  }
}

export type InventoryDraftResponse =
  | {
      readonly tool: "find_products";
      readonly status: FindProductsResult["status"];
      readonly result: FindProductsResult;
      readonly source: "autocount";
      readonly delivery: "local_only";
      readonly requiresHumanApproval: true;
    }
  | {
      readonly tool: "get_product_inventory";
      readonly status: GetProductInventoryResult["status"];
      readonly result: GetProductInventoryResult;
      readonly evidence: string;
      readonly source: "autocount";
      readonly queriedAt: string;
      readonly delivery: "local_only";
      readonly requiresHumanApproval: true;
    };

export interface InventoryDraftHandler {
  handle(input: unknown, requestId: string): Promise<InventoryDraftResponse>;
}

const productCandidateSchema = z.object({
  productCode: z.string().min(1),
  productName: z.string().min(1),
  unit: z.string().min(1),
  active: z.literal(true),
}).strict();

const findProductsResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("selected"),
    product: productCandidateSchema,
  }).strict(),
  z.object({
    status: z.literal("candidates"),
    candidates: z.array(productCandidateSchema).min(2).max(10),
  }).strict(),
  z.object({
    status: z.literal("product_not_found"),
  }).strict(),
  z.object({
    status: z.literal("too_many_matches"),
    candidates: z.array(productCandidateSchema).length(10),
  }).strict(),
]);

const warehouseBookQuantitySchema = z.object({
  warehouseCode: z.string().min(1),
  warehouseName: z.string().min(1),
  bookQuantity: z.string().min(1),
}).strict();

const getProductInventoryResultSchema = z.object({
  status: z.enum(["inventory_ready", "inventory_empty", "inventory_negative"]),
  product: productCandidateSchema,
  warehouses: z.array(warehouseBookQuantitySchema).min(1).max(200),
  totalBookQuantity: z.string().min(1),
  unit: z.string().min(1),
  hasNegativeInventory: z.boolean(),
  source: z.literal("autocount"),
  queriedAt: z.string().min(1),
}).strict();

const findProductsResponseSchema = z.object({
  tool: z.literal("find_products"),
  status: z.enum(["selected", "candidates", "product_not_found", "too_many_matches"]),
  result: findProductsResultSchema,
  source: z.literal("autocount"),
  delivery: z.literal("local_only"),
  requiresHumanApproval: z.literal(true),
}).strict().refine((value) => value.status === value.result.status);

const inventoryResponseSchema = z.object({
  tool: z.literal("get_product_inventory"),
  status: z.enum(["inventory_ready", "inventory_empty", "inventory_negative"]),
  result: getProductInventoryResultSchema,
  evidence: z.string().min(1),
  source: z.literal("autocount"),
  queriedAt: z.string().min(1),
  delivery: z.literal("local_only"),
  requiresHumanApproval: z.literal(true),
}).strict().refine((value) =>
  value.status === value.result.status &&
  value.source === value.result.source &&
  value.queriedAt === value.result.queriedAt);

const inventoryDraftResponseSchema = z.discriminatedUnion("tool", [
  findProductsResponseSchema,
  inventoryResponseSchema,
]);

function exactDataRecord(
  input: unknown,
  expectedKeys: readonly string[],
): Readonly<Record<string, unknown>> | undefined {
  try {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined;
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return undefined;
    const ownKeys = Reflect.ownKeys(input);
    if (
      ownKeys.length !== expectedKeys.length ||
      ownKeys.some((key) => typeof key !== "string" || !expectedKeys.includes(key))
    ) return undefined;
    for (const key of expectedKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor || !("value" in descriptor) || descriptor.enumerable !== true) {
        return undefined;
      }
    }
    return input as Readonly<Record<string, unknown>>;
  } catch {
    return undefined;
  }
}

function exactDataArray(input: unknown): readonly unknown[] | undefined {
  try {
    if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) return undefined;
    const ownKeys = Reflect.ownKeys(input);
    if (ownKeys.length !== input.length + 1) return undefined;
    for (const key of ownKeys) {
      if (key === "length") continue;
      if (typeof key !== "string") return undefined;
      const index = Number(key);
      if (
        !Number.isSafeInteger(index) ||
        index < 0 ||
        index >= input.length ||
        String(index) !== key
      ) return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor || !("value" in descriptor) || descriptor.enumerable !== true) {
        return undefined;
      }
    }
    const lengthDescriptor = Object.getOwnPropertyDescriptor(input, "length");
    if (!lengthDescriptor || !("value" in lengthDescriptor)) return undefined;
    return input;
  } catch {
    return undefined;
  }
}

function ownValue(record: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.getOwnPropertyDescriptor(record, key)?.value;
}

function hasExactProductCandidateShape(input: unknown): boolean {
  return exactDataRecord(input, ["productCode", "productName", "unit", "active"]) !== undefined;
}

function hasExactFindProductsResultShape(input: unknown): boolean {
  try {
    const base = exactDataRecord(input, Reflect.ownKeys(input as object).filter(
      (key): key is string => typeof key === "string",
    ));
    if (!base) return false;
    const status = ownValue(base, "status");
    if (status === "selected") {
      const record = exactDataRecord(input, ["status", "product"]);
      return record !== undefined && hasExactProductCandidateShape(ownValue(record, "product"));
    }
    if (status === "product_not_found") {
      return exactDataRecord(input, ["status"]) !== undefined;
    }
    if (status === "candidates" || status === "too_many_matches") {
      const record = exactDataRecord(input, ["status", "candidates"]);
      if (!record) return false;
      const candidates = exactDataArray(ownValue(record, "candidates"));
      return candidates !== undefined && candidates.every(hasExactProductCandidateShape);
    }
    return false;
  } catch {
    return false;
  }
}

function hasExactWarehouseShape(input: unknown): boolean {
  return exactDataRecord(input, ["warehouseCode", "warehouseName", "bookQuantity"]) !== undefined;
}

function hasExactInventoryResultShape(input: unknown): boolean {
  try {
    const record = exactDataRecord(input, [
      "status",
      "product",
      "warehouses",
      "totalBookQuantity",
      "unit",
      "hasNegativeInventory",
      "source",
      "queriedAt",
    ]);
    if (!record || !hasExactProductCandidateShape(ownValue(record, "product"))) return false;
    const warehouses = exactDataArray(ownValue(record, "warehouses"));
    return warehouses !== undefined && warehouses.every(hasExactWarehouseShape);
  } catch {
    return false;
  }
}

function hasExactInventoryDraftResponseShape(input: unknown): boolean {
  try {
    const base = exactDataRecord(input, Reflect.ownKeys(input as object).filter(
      (key): key is string => typeof key === "string",
    ));
    if (!base) return false;
    const tool = ownValue(base, "tool");
    if (tool === "find_products") {
      const record = exactDataRecord(input, [
        "tool",
        "status",
        "result",
        "source",
        "delivery",
        "requiresHumanApproval",
      ]);
      return record !== undefined && hasExactFindProductsResultShape(ownValue(record, "result"));
    }
    if (tool === "get_product_inventory") {
      const record = exactDataRecord(input, [
        "tool",
        "status",
        "result",
        "evidence",
        "source",
        "queriedAt",
        "delivery",
        "requiresHumanApproval",
      ]);
      return record !== undefined &&
        hasExactInventoryResultShape(ownValue(record, "result"));
    }
    return false;
  } catch {
    return false;
  }
}

function immutable<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (candidate: unknown): void => {
    if (typeof candidate !== "object" || candidate === null || Object.isFrozen(candidate)) return;
    for (const child of Object.values(candidate)) freeze(child);
    Object.freeze(candidate);
  };
  freeze(clone);
  return clone;
}

function malformedToolResult(tool: InventoryDraftTool): never {
  throw new InventoryDraftError("malformed_source_result", tool);
}

function rebuildFindProductsResult(input: unknown): FindProductsResult {
  if (!hasExactFindProductsResultShape(input)) return malformedToolResult("find_products");
  const parsed = findProductsResultSchema.safeParse(input);
  if (!parsed.success) return malformedToolResult("find_products");
  return parsed.data;
}

function rebuildGetProductInventoryResult(input: unknown): GetProductInventoryResult {
  if (!hasExactInventoryResultShape(input)) return malformedToolResult("get_product_inventory");
  const parsed = getProductInventoryResultSchema.safeParse(input);
  if (!parsed.success) return malformedToolResult("get_product_inventory");
  return parsed.data;
}

export function rebuildInventoryDraftResponse(input: unknown): InventoryDraftResponse {
  if (!hasExactInventoryDraftResponseShape(input)) {
    throw new InventoryDraftError("source_unavailable");
  }
  const parsed = inventoryDraftResponseSchema.safeParse(input);
  if (!parsed.success) throw new InventoryDraftError("source_unavailable");
  return immutable(parsed.data as InventoryDraftResponse);
}

export function normalizeInventoryDraftError(error: InventoryDraftError): Readonly<{
  category: InventoryDraftErrorCategory;
  tool?: InventoryDraftTool;
}> {
  let category: unknown;
  let tool: unknown;
  try {
    category = error.category;
    tool = error.tool;
  } catch {
    return Object.freeze({ category: "source_unavailable" });
  }
  const safeCategory = typeof category === "string" &&
    DRAFT_ERROR_CATEGORIES.includes(category as InventoryDraftErrorCategory)
    ? category as InventoryDraftErrorCategory
    : "source_unavailable";
  if (tool === "find_products" || tool === "get_product_inventory") {
    return Object.freeze({ category: safeCategory, tool });
  }
  return Object.freeze({ category: safeCategory });
}

const MAPPING_QUERY_ERRORS: ReadonlySet<QueryErrorCategory> = new Set([
  "invalid_scope",
  "scope_expired",
  "source_not_allowed",
  "object_not_found",
  "object_not_allowed",
  "column_not_found",
  "column_not_allowed",
  "relationship_not_approved",
  "cross_database_dependency",
  "unsupported_operation",
  "catalog_unavailable",
]);

function toolError(error: unknown, tool: InventoryDraftTool): InventoryDraftError {
  if (error instanceof InventoryDraftError) return new InventoryDraftError(error.category, tool);
  if (error instanceof InventoryAgentError) return new InventoryDraftError(error.category, tool);
  if (error instanceof QueryLayerError) {
    if (
      error.category === "permission_denied" ||
      error.category === "query_timeout" ||
      error.category === "source_unavailable" ||
      error.category === "malformed_source_result"
    ) return new InventoryDraftError(error.category, tool);
    if (MAPPING_QUERY_ERRORS.has(error.category)) {
      return new InventoryDraftError("inventory_mapping_incomplete", tool);
    }
  }
  return new InventoryDraftError("source_unavailable", tool);
}

export function createInventoryOrchestrator(options: {
  readonly tools: InventoryTools;
}): InventoryDraftHandler {
  return {
    async handle(input: unknown, requestId: string): Promise<InventoryDraftResponse> {
      void requestId;
      void INVENTORY_AGENT_CONTEXT;
      let request;
      try {
        request = parseInventoryDraftRequest(input);
      } catch (error) {
        if (error instanceof InventoryAgentError) throw new InventoryDraftError(error.category);
        throw new InventoryDraftError("invalid_request");
      }

      if (request.kind === "find_products") {
        try {
          const safeResult = immutable(rebuildFindProductsResult(
            await options.tools.findProducts(request.keyword),
          ));
          return rebuildInventoryDraftResponse({
            tool: "find_products",
            status: safeResult.status,
            result: safeResult,
            source: "autocount",
            delivery: "local_only",
            requiresHumanApproval: true,
          });
        } catch (error) {
          throw toolError(error, "find_products");
        }
      }

      let safeResult: GetProductInventoryResult;
      try {
        safeResult = immutable(rebuildGetProductInventoryResult(
          await options.tools.getProductInventory(request.productCode),
        ));
      } catch (error) {
        throw toolError(error, "get_product_inventory");
      }
      let evidence: string;
      try {
        evidence = renderInventoryEvidence(safeResult);
      } catch (error) {
        throw toolError(error, "get_product_inventory");
      }

      return rebuildInventoryDraftResponse({
        tool: "get_product_inventory",
        status: safeResult.status,
        result: safeResult,
        evidence,
        source: "autocount",
        queriedAt: safeResult.queriedAt,
        delivery: "local_only",
        requiresHumanApproval: true,
      });
    },
  };
}
