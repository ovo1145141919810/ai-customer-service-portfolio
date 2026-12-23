import { z } from "zod";

import type { ApprovedRelationshipInput } from "../../query-layer/src/approved-relationships.js";
import type { NormalizedColumnType } from "../../query-layer/src/catalog-types.js";
import { InventoryAgentError } from "./errors.js";

const identifier = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/);
const key = z.object({ id: identifier, kind: z.enum(["primary", "unique"]), columns: z.tuple([identifier]) }).strict();
const object = z.object({ schema: identifier, name: identifier, kind: z.literal("table"), uniqueCodeKey: key.optional() }).strict();
const operations = z.array(z.enum(["select", "filter:eq", "filter:contains", "sort", "join", "fixed:eq", "group", "sum", "aggregate"])).min(1);
const field = z.object({
  column: identifier,
  type: z.enum(["text", "decimal"]),
  nativeType: identifier,
  precision: z.number().int().nonnegative().optional(),
  scale: z.number().int().nonnegative().optional(),
  operations,
}).strict();
const side = z.object({ schema: identifier, object: identifier, columns: z.tuple([identifier]) }).strict();
const relationship = z.object({
  id: identifier,
  source: z.literal("autocount"),
  left: side,
  right: side,
  operatorNote: z.enum(["Approved technical product key", "Approved technical warehouse key with catalog FK evidence"]),
}).strict();
const predicate = z.object({
  field: z.enum(["productActive", "warehouseActive"]),
  operator: z.enum(["eq", "in"]),
  value: z.union([z.string().regex(/^[A-Za-z0-9_]{1,8}$/), z.array(z.string().regex(/^[A-Za-z0-9_]{1,8}$/)).min(1)]),
}).strict();
const policySchema = z.object({
  version: z.literal(1), source: z.literal("autocount"), database: z.literal("SAMPLE_SANDBOXMSB"),
  objects: z.object({ product: object, warehouse: object, inventory: object }).strict(),
  fields: z.object({
    productCode: field, productName: field, productUnit: field, productActive: field,
    warehouseCode: field, warehouseName: field, warehouseActive: field,
    inventoryProductKey: field, inventoryUnit: field, inventoryWarehouseKey: field, bookQuantity: field,
  }).strict(),
  fixedPredicates: z.object({ productActive: z.array(predicate).length(1), warehouseEligible: z.array(predicate).length(1) }).strict(),
  relationships: z.array(relationship).length(2),
  missingInventoryRowMeansZero: z.literal(true),
}).strict();

export interface PolicyObjectRef {
  readonly schema: string;
  readonly name: string;
  readonly kind: "table";
  readonly uniqueCodeKey?: { readonly id: string; readonly kind: "primary" | "unique"; readonly columns: readonly [string] } | undefined;
}
export interface PolicyFieldRef {
  readonly column: string;
  readonly type: NormalizedColumnType;
  readonly nativeType: string;
  readonly precision?: number | undefined;
  readonly scale?: number | undefined;
  readonly operations: readonly string[];
}
export interface ProductInventoryFieldMap {
  readonly productCode: PolicyFieldRef;
  readonly productName: PolicyFieldRef;
  readonly productUnit: PolicyFieldRef;
  readonly productActive: PolicyFieldRef;
  readonly warehouseCode: PolicyFieldRef;
  readonly warehouseName: PolicyFieldRef;
  readonly warehouseActive: PolicyFieldRef;
  readonly inventoryProductKey: PolicyFieldRef;
  readonly inventoryUnit: PolicyFieldRef;
  readonly inventoryWarehouseKey: PolicyFieldRef;
  readonly bookQuantity: PolicyFieldRef;
}
export interface FixedPolicyPredicate {
  readonly field: "productActive" | "warehouseActive";
  readonly operator: "eq" | "in";
  readonly value: string | readonly string[];
}
export interface ProductInventoryPolicy {
  readonly version: 1;
  readonly source: "autocount";
  readonly database: "SAMPLE_SANDBOXMSB";
  readonly objects: { readonly product: PolicyObjectRef; readonly warehouse: PolicyObjectRef; readonly inventory: PolicyObjectRef };
  readonly fields: ProductInventoryFieldMap;
  readonly fixedPredicates: { readonly productActive: readonly FixedPolicyPredicate[]; readonly warehouseEligible: readonly FixedPolicyPredicate[] };
  readonly relationships: readonly ApprovedRelationshipInput[];
  readonly missingInventoryRowMeansZero: true;
}

export function parseProductInventoryPolicy(input: unknown): ProductInventoryPolicy {
  const parsed = policySchema.safeParse(input);
  if (!parsed.success) throw new InventoryAgentError("inventory_mapping_incomplete");
  return parsed.data;
}
