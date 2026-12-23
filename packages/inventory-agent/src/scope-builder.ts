import type { AccessScope, ScopeOperation } from "../../query-layer/src/access-scope.js";
import { assertValidatedProductInventoryPolicy, type ValidatedProductInventoryPolicy } from "./policy-validator.js";

function frozenScope(scope: AccessScope): AccessScope {
  const clone = structuredClone(scope);
  const freeze = (value: unknown): void => {
    if (value === null || typeof value !== "object" || Object.isFrozen(value)) return;
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  };
  freeze(clone);
  return clone;
}

function base(nowMs: () => number, scopeId: string, maxRows: number): Pick<AccessScope, "scopeId" | "expiresAt" | "sources" | "maxRows"> {
  return { scopeId, expiresAt: new Date(nowMs() + 60_000).toISOString(), sources: ["autocount"], maxRows };
}

function column(name: string, operations: ScopeOperation[]): { name: string; operations: ScopeOperation[] } {
  return { name, operations };
}

export function buildProductSearchScope(validated: ValidatedProductInventoryPolicy, nowMs: () => number): AccessScope {
  assertValidatedProductInventoryPolicy(validated);
  const { policy } = validated;
  return frozenScope({
    ...base(nowMs, "n4_product_search", 11),
    grants: [{ source: "autocount", schema: policy.objects.product.schema, object: policy.objects.product.name, columns: [
      column(policy.fields.productCode.column, ["select", "filter", "sort"]),
      column(policy.fields.productName.column, ["select", "filter"]),
      column(policy.fields.productUnit.column, ["select"]),
      column(policy.fields.productActive.column, ["select", "filter"]),
    ] }],
    relationshipIds: [],
  });
}

export function buildInventoryScope(validated: ValidatedProductInventoryPolicy, nowMs: () => number): AccessScope {
  assertValidatedProductInventoryPolicy(validated);
  const { policy } = validated;
  return frozenScope({
    ...base(nowMs, "n4_inventory_lookup", 200),
    grants: [
      { source: "autocount", schema: policy.objects.product.schema, object: policy.objects.product.name, columns: [
        column(policy.fields.productCode.column, ["select", "filter", "sort", "join"]),
        column(policy.fields.productName.column, ["select"]),
        column(policy.fields.productUnit.column, ["select"]),
        column(policy.fields.productActive.column, ["select", "filter"]),
      ] },
      { source: "autocount", schema: policy.objects.inventory.schema, object: policy.objects.inventory.name, columns: [
        column(policy.fields.inventoryProductKey.column, ["filter", "join"]),
        column(policy.fields.inventoryUnit.column, ["select", "group", "sort"]),
        column(policy.fields.inventoryWarehouseKey.column, ["select", "group", "join", "sort"]),
        column(policy.fields.bookQuantity.column, ["aggregate"]),
      ] },
      { source: "autocount", schema: policy.objects.warehouse.schema, object: policy.objects.warehouse.name, columns: [
        column(policy.fields.warehouseCode.column, ["select", "sort", "join", "aggregate"]),
        column(policy.fields.warehouseName.column, ["select"]),
        column(policy.fields.warehouseActive.column, ["filter"]),
      ] },
    ],
    relationshipIds: policy.relationships.map((relationship) => relationship.id),
  });
}
