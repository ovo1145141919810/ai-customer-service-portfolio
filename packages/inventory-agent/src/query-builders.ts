import type { QueryRequest } from "../../contracts/src/query-request.js";
import { assertValidatedProductInventoryPolicy, type ValidatedProductInventoryPolicy } from "./policy-validator.js";

function buildRequest(validated: ValidatedProductInventoryPolicy, keyword: string, kind: "code" | "name"): QueryRequest {
  assertValidatedProductInventoryPolicy(validated);
  const { policy } = validated;
  const object = "product";
  const ref = (column: string) => ({ object, column });
  const active = policy.fixedPredicates.productActive.map((predicate) => ({
    column: ref(policy.fields[predicate.field].column),
    operator: "eq" as const,
    value: predicate.value as string,
  }));
  return {
    source: "autocount",
    from: { schema: policy.objects.product.schema, name: policy.objects.product.name, alias: object },
    joins: [],
    select: [
      { kind: "column", column: ref(policy.fields.productCode.column), alias: "productCode" },
      { kind: "column", column: ref(policy.fields.productName.column), alias: "productName" },
      { kind: "column", column: ref(policy.fields.productUnit.column), alias: "unit" },
      { kind: "column", column: ref(policy.fields.productActive.column), alias: "active" },
    ],
    where: [
      { column: ref(kind === "code" ? policy.fields.productCode.column : policy.fields.productName.column), operator: kind === "code" ? "eq" : "contains", value: keyword },
      ...active,
    ],
    groupBy: [],
    orderBy: [{ column: ref(policy.fields.productCode.column), direction: "asc" }],
    limit: kind === "code" ? 2 : 11,
    offset: 0,
    timeoutMs: 10_000,
  };
}

export function buildExactCodeRequest(validated: ValidatedProductInventoryPolicy, keyword: string): QueryRequest {
  return buildRequest(validated, keyword, "code");
}

export function buildFallbackNameRequest(validated: ValidatedProductInventoryPolicy, keyword: string): QueryRequest {
  return buildRequest(validated, keyword, "name");
}

function fixedValue(value: string | readonly string[]): string {
  if (typeof value !== "string") throw new Error("validated policy predicate changed");
  return value;
}

export function buildExactProductIdentityRequest(
  validated: ValidatedProductInventoryPolicy,
  productCode: string,
): QueryRequest {
  return buildExactCodeRequest(validated, productCode);
}

export function buildWarehouseCountRequest(validated: ValidatedProductInventoryPolicy): QueryRequest {
  assertValidatedProductInventoryPolicy(validated);
  const { policy } = validated;
  const object = "warehouse";
  const ref = (column: string) => ({ object, column });
  return {
    source: "autocount",
    from: { schema: policy.objects.warehouse.schema, name: policy.objects.warehouse.name, alias: object },
    joins: [],
    select: [{ kind: "aggregate", fn: "count", column: ref(policy.fields.warehouseCode.column), alias: "warehouseCount" }],
    where: [{
      column: ref(policy.fields.warehouseActive.column),
      operator: "eq",
      value: fixedValue(policy.fixedPredicates.warehouseEligible[0]!.value),
    }],
    groupBy: [],
    orderBy: [],
    limit: 2,
    offset: 0,
    timeoutMs: 10_000,
  };
}

export function buildWarehouseListRequest(validated: ValidatedProductInventoryPolicy): QueryRequest {
  assertValidatedProductInventoryPolicy(validated);
  const { policy } = validated;
  const object = "warehouse";
  const ref = (column: string) => ({ object, column });
  return {
    source: "autocount",
    from: { schema: policy.objects.warehouse.schema, name: policy.objects.warehouse.name, alias: object },
    joins: [],
    select: [
      { kind: "column", column: ref(policy.fields.warehouseCode.column), alias: "warehouseCode" },
      { kind: "column", column: ref(policy.fields.warehouseName.column), alias: "warehouseName" },
    ],
    where: [{
      column: ref(policy.fields.warehouseActive.column),
      operator: "eq",
      value: fixedValue(policy.fixedPredicates.warehouseEligible[0]!.value),
    }],
    groupBy: [],
    orderBy: [{ column: ref(policy.fields.warehouseCode.column), direction: "asc" }],
    limit: 200,
    offset: 0,
    timeoutMs: 10_000,
  };
}

function inventoryRequest(
  validated: ValidatedProductInventoryPolicy,
  productCode: string,
  kind: "detail" | "total",
): QueryRequest {
  assertValidatedProductInventoryPolicy(validated);
  const { policy } = validated;
  const inventoryRef = (column: string) => ({ object: "inventory", column });
  const productRef = (column: string) => ({ object: "product", column });
  const warehouseRef = (column: string) => ({ object: "warehouse", column });
  const common = {
    source: "autocount" as const,
    from: { schema: policy.objects.inventory.schema, name: policy.objects.inventory.name, alias: "inventory" },
    joins: [
      { relationshipId: "n4_item_inventory", type: "inner" as const, alias: "product" },
      { relationshipId: "n4_inventory_location", type: "inner" as const, alias: "warehouse" },
    ],
    where: [
      { column: productRef(policy.fields.productCode.column), operator: "eq" as const, value: productCode },
      { column: productRef(policy.fields.productActive.column), operator: "eq" as const, value: fixedValue(policy.fixedPredicates.productActive[0]!.value) },
      { column: warehouseRef(policy.fields.warehouseActive.column), operator: "eq" as const, value: fixedValue(policy.fixedPredicates.warehouseEligible[0]!.value) },
    ],
    offset: 0,
    timeoutMs: 10_000,
  };
  if (kind === "detail") {
    return {
      ...common,
      select: [
        { kind: "column", column: inventoryRef(policy.fields.inventoryWarehouseKey.column), alias: "warehouseCode" },
        { kind: "column", column: inventoryRef(policy.fields.inventoryUnit.column), alias: "unit" },
        { kind: "aggregate", fn: "sum", column: inventoryRef(policy.fields.bookQuantity.column), alias: "bookQuantity" },
      ],
      groupBy: [
        inventoryRef(policy.fields.inventoryWarehouseKey.column),
        inventoryRef(policy.fields.inventoryUnit.column),
      ],
      orderBy: [
        { column: inventoryRef(policy.fields.inventoryWarehouseKey.column), direction: "asc" },
        { column: inventoryRef(policy.fields.inventoryUnit.column), direction: "asc" },
      ],
      limit: 200,
    };
  }
  return {
    ...common,
    select: [
      { kind: "column", column: inventoryRef(policy.fields.inventoryUnit.column), alias: "unit" },
      { kind: "aggregate", fn: "sum", column: inventoryRef(policy.fields.bookQuantity.column), alias: "totalBookQuantity" },
    ],
    groupBy: [inventoryRef(policy.fields.inventoryUnit.column)],
    orderBy: [],
    limit: 2,
  };
}

export function buildGroupedInventoryRequest(
  validated: ValidatedProductInventoryPolicy,
  productCode: string,
): QueryRequest {
  return inventoryRequest(validated, productCode, "detail");
}

export function buildInventoryTotalRequest(
  validated: ValidatedProductInventoryPolicy,
  productCode: string,
): QueryRequest {
  return inventoryRequest(validated, productCode, "total");
}
