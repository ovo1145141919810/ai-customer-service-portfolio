import type { CatalogObject, CatalogSnapshot } from "../../query-layer/src/catalog-types.js";
import { InventoryAgentError } from "./errors.js";
import type { PolicyFieldRef, PolicyObjectRef, ProductInventoryPolicy } from "./product-inventory-policy.js";

export interface ValidatedProductInventoryPolicy { readonly policy: ProductInventoryPolicy }
const validatedPolicies = new WeakSet<object>();

export function assertValidatedProductInventoryPolicy(input: unknown): asserts input is ValidatedProductInventoryPolicy {
  if (typeof input !== "object" || input === null || !validatedPolicies.has(input)) {
    throw new InventoryAgentError("inventory_mapping_incomplete");
  }
}

const expectedFields = {
  productCode: ["product", "ItemCode", "text", "select,filter:eq,sort,join"],
  productName: ["product", "Description", "text", "select,filter:contains,sort"],
  productUnit: ["product", "BaseUOM", "text", "select"],
  productActive: ["product", "IsActive", "text", "select,fixed:eq"],
  warehouseCode: ["warehouse", "Location", "text", "select,sort,join,aggregate"],
  warehouseName: ["warehouse", "Description", "text", "select,sort"],
  warehouseActive: ["warehouse", "IsActive", "text", "fixed:eq"],
  inventoryProductKey: ["inventory", "ItemCode", "text", "filter:eq,join"],
  inventoryUnit: ["inventory", "UOM", "text", "select,group,sort"],
  inventoryWarehouseKey: ["inventory", "Location", "text", "select,group,join,sort"],
  bookQuantity: ["inventory", "BalQty", "decimal", "select,sum"],
} as const;

function fail(): never { throw new InventoryAgentError("inventory_mapping_incomplete"); }
function same(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right); }

function requireObject(ref: PolicyObjectRef, objects: readonly CatalogObject[], name: string, code?: string): CatalogObject {
  if (ref.schema !== "dbo" || ref.name !== name || ref.kind !== "table") fail();
  const matches = objects.filter((object) => object.schema === ref.schema && object.name === ref.name);
  if (matches.length !== 1 || matches[0]?.kind !== "table" || !matches[0].queryable) fail();
  const object = matches[0]!;
  if (code === undefined) {
    if (ref.uniqueCodeKey !== undefined) fail();
  } else {
    const key = ref.uniqueCodeKey;
    if (!key || key.columns.length !== 1 || key.columns[0] !== code) fail();
    if (object.keys.filter((candidate) => candidate.id === key.id && candidate.kind === key.kind && same(candidate.columns, key.columns)).length !== 1) fail();
  }
  return object;
}

function requireField(ref: PolicyFieldRef, object: CatalogObject, name: string, type: string, operations: string): void {
  if (ref.column !== name || ref.type !== type || ref.operations.join(",") !== operations) fail();
  const matches = object.columns.filter((column) => column.name === name);
  if (matches.length !== 1) fail();
  const column = matches[0]!;
  if (column.type !== ref.type || column.nativeType !== ref.nativeType || column.precision !== ref.precision || column.scale !== ref.scale) fail();
  if (type === "decimal" && (column.nativeType !== "decimal" || column.precision !== 25 || column.scale !== 8)) fail();
}

function deepFreeze(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) deepFreeze(child);
  Object.freeze(value);
}

export function validateProductInventoryPolicy(
  policy: ProductInventoryPolicy,
  catalog: CatalogSnapshot,
): ValidatedProductInventoryPolicy {
  try {
    if (policy.source !== "autocount" || policy.database !== "SAMPLE_SANDBOXMSB" || policy.version !== 1 || policy.missingInventoryRowMeansZero !== true) fail();
    if (catalog.source !== policy.source || catalog.database !== policy.database) fail();
    const product = requireObject(policy.objects.product, catalog.objects, "Item", "ItemCode");
    const warehouse = requireObject(policy.objects.warehouse, catalog.objects, "Location", "Location");
    const inventory = requireObject(policy.objects.inventory, catalog.objects, "ItemBatchBalQty");
    const bound = { product, warehouse, inventory };
    for (const [key, [role, column, type, operations]] of Object.entries(expectedFields) as [keyof typeof expectedFields, typeof expectedFields[keyof typeof expectedFields]][]) {
      requireField(policy.fields[key], bound[role], column, type, operations);
    }
    for (const [left, right] of [
      [policy.fields.productCode, policy.fields.inventoryProductKey],
      [policy.fields.inventoryWarehouseKey, policy.fields.warehouseCode],
    ]) {
      if (!left || !right || left.type !== right.type || left.nativeType !== right.nativeType || left.precision !== right.precision || left.scale !== right.scale) fail();
    }
    if (!same(policy.fixedPredicates, {
      productActive: [{ field: "productActive", operator: "eq", value: "T" }],
      warehouseEligible: [{ field: "warehouseActive", operator: "eq", value: "T" }],
    })) fail();
    const requiredRelationships = [
      { id: "n4_item_inventory", source: "autocount", left: { schema: "dbo", object: "Item", columns: ["ItemCode"] }, right: { schema: "dbo", object: "ItemBatchBalQty", columns: ["ItemCode"] }, operatorNote: "Approved technical product key" },
      { id: "n4_inventory_location", source: "autocount", left: { schema: "dbo", object: "ItemBatchBalQty", columns: ["Location"] }, right: { schema: "dbo", object: "Location", columns: ["Location"] }, operatorNote: "Approved technical warehouse key with catalog FK evidence" },
    ];
    if (!same(policy.relationships, requiredRelationships)) fail();
    if (catalog.relationships.filter((relationship) => relationship.origin === "foreign_key" && relationship.source === "autocount" && same(relationship.left, requiredRelationships[1]!.left) && same(relationship.right, requiredRelationships[1]!.right)).length !== 1) fail();
    const result: ValidatedProductInventoryPolicy = { policy: structuredClone(policy) };
    deepFreeze(result);
    validatedPolicies.add(result);
    return result;
  } catch {
    return fail();
  }
}
