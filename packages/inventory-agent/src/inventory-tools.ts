import type { QueryCoordinator, QueryResult } from "../../query-layer/src/query-coordinator.js";
import { QueryLayerError } from "../../query-layer/src/errors.js";
import { InventoryAgentError } from "./errors.js";
import { assertValidatedProductInventoryPolicy, type ValidatedProductInventoryPolicy } from "./policy-validator.js";
import { InvalidExactDecimalError, addDecimals, canonicalDecimal, compareDecimals } from "./decimal.js";
import {
  buildExactCodeRequest,
  buildExactProductIdentityRequest,
  buildFallbackNameRequest,
  buildGroupedInventoryRequest,
  buildInventoryTotalRequest,
  buildWarehouseCountRequest,
  buildWarehouseListRequest,
} from "./query-builders.js";
import { buildProductSearchScope } from "./scope-builder.js";
import { buildInventoryScope } from "./scope-builder.js";

export interface ProductCandidate {
  readonly productCode: string;
  readonly productName: string;
  readonly unit: string;
  readonly active: true;
}

export type FindProductsResult =
  | { readonly status: "selected"; readonly product: ProductCandidate }
  | { readonly status: "candidates"; readonly candidates: readonly ProductCandidate[] }
  | { readonly status: "product_not_found" }
  | { readonly status: "too_many_matches"; readonly candidates: readonly ProductCandidate[] };

export interface WarehouseBookQuantity {
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly bookQuantity: string;
}

export interface GetProductInventoryResult {
  readonly status: "inventory_ready" | "inventory_empty" | "inventory_negative";
  readonly product: ProductCandidate;
  readonly warehouses: readonly WarehouseBookQuantity[];
  readonly totalBookQuantity: string;
  readonly unit: string;
  readonly hasNegativeInventory: boolean;
  readonly source: "autocount";
  readonly queriedAt: string;
}

export interface InventoryTools {
  findProducts(keyword: string): Promise<FindProductsResult>;
  getProductInventory(productCode: string): Promise<GetProductInventoryResult>;
}

export interface InventoryToolsOptions {
  readonly policy: ValidatedProductInventoryPolicy;
  readonly coordinator: Pick<QueryCoordinator, "execute">;
  readonly nowMs: () => number;
}

const SQL_SUM_DECIMAL_PRECISION = 38;
const SQL_SUM_DECIMAL_SCALE = 8;

function candidate(input: unknown, activeValue: string): ProductCandidate {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new QueryLayerError("malformed_source_result", "rows");
  }
  const row = input as Readonly<Record<string, unknown>>;
  const keys = Object.keys(row);
  if (
    keys.length !== 4 ||
    !["productCode", "productName", "unit", "active"].every((key) => Object.hasOwn(row, key)) ||
    typeof row.productCode !== "string" ||
    row.productCode.length === 0 ||
    typeof row.productName !== "string" ||
    row.productName.length === 0 ||
    typeof row.unit !== "string" ||
    row.unit.length === 0 ||
    row.active !== activeValue
  ) {
    throw new QueryLayerError("malformed_source_result", "rows");
  }
  return Object.freeze({ productCode: row.productCode, productName: row.productName, unit: row.unit, active: true });
}

function rows(result: QueryResult, max: number, activeValue: string): readonly ProductCandidate[] {
  if (!Array.isArray(result.rows) || result.rows.length > max ||
    Array.from({ length: result.rows.length }, (_, index) => index).some((index) => !Object.hasOwn(result.rows, index))) {
    throw new QueryLayerError("malformed_source_result", "rows");
  }
  return Object.freeze(result.rows.map((row) => candidate(row, activeValue)));
}

function malformed(): never {
  throw new QueryLayerError("malformed_source_result", "rows");
}

function rawRows(result: QueryResult, max: number): readonly Readonly<Record<string, unknown>>[] {
  if (
    !Array.isArray(result.rows) ||
    result.rows.length > max ||
    Array.from({ length: result.rows.length }, (_, index) => index).some((index) => !Object.hasOwn(result.rows, index))
  ) return malformed();
  return result.rows.map((value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return malformed();
    return value as Readonly<Record<string, unknown>>;
  });
}

function exactRow(row: Readonly<Record<string, unknown>>, keys: readonly string[]): Readonly<Record<string, unknown>> {
  const actual = Object.keys(row);
  if (actual.length !== keys.length || keys.some((key) => !Object.hasOwn(row, key))) return malformed();
  return row;
}

function nonEmptyText(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) return malformed();
  return value;
}

function exactQuantity(value: unknown): string {
  if (typeof value !== "string") return malformed();
  try {
    return canonicalDecimal(value, SQL_SUM_DECIMAL_PRECISION, SQL_SUM_DECIMAL_SCALE);
  } catch (error) {
    if (error instanceof InvalidExactDecimalError) return malformed();
    throw error;
  }
}

function addQuantity(left: string, right: string): string {
  try {
    return addDecimals(left, right, SQL_SUM_DECIMAL_PRECISION, SQL_SUM_DECIMAL_SCALE);
  } catch (error) {
    if (error instanceof InvalidExactDecimalError) return malformed();
    throw error;
  }
}

function compareQuantity(left: string, right: string): -1 | 0 | 1 {
  try {
    return compareDecimals(left, right, SQL_SUM_DECIMAL_PRECISION, SQL_SUM_DECIMAL_SCALE);
  } catch (error) {
    if (error instanceof InvalidExactDecimalError) return malformed();
    throw error;
  }
}

function warehouseCount(result: QueryResult): bigint {
  const values = rawRows(result, 2);
  if (values.length !== 1) return malformed();
  const value = exactRow(values[0]!, ["warehouseCount"]).warehouseCount;
  let count: bigint;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) return malformed();
    count = BigInt(value);
  } else if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)) {
    count = BigInt(value);
  } else {
    return malformed();
  }
  if (count === 0n || count > 200n) throw new InventoryAgentError("inventory_mapping_incomplete");
  return count;
}

interface WarehouseIdentity {
  readonly warehouseCode: string;
  readonly warehouseName: string;
}

function warehouses(result: QueryResult, expectedCount: bigint): readonly WarehouseIdentity[] {
  const values = rawRows(result, 200);
  const seen = new Set<string>();
  const mapped = values.map((value) => {
    const row = exactRow(value, ["warehouseCode", "warehouseName"]);
    const warehouseCode = nonEmptyText(row.warehouseCode);
    const warehouseName = nonEmptyText(row.warehouseName);
    if (seen.has(warehouseCode)) return malformed();
    seen.add(warehouseCode);
    return Object.freeze({ warehouseCode, warehouseName });
  });
  if (BigInt(mapped.length) !== expectedCount || BigInt(seen.size) !== expectedCount) return malformed();
  return Object.freeze(mapped);
}

interface InventoryDetail {
  readonly warehouseCode: string;
  readonly unit: string;
  readonly bookQuantity: string;
}

function details(result: QueryResult, knownWarehouses: ReadonlySet<string>): readonly InventoryDetail[] {
  const seen = new Set<string>();
  return Object.freeze(rawRows(result, 200).map((value) => {
    const row = exactRow(value, ["warehouseCode", "unit", "bookQuantity"]);
    const warehouseCode = nonEmptyText(row.warehouseCode);
    const unit = nonEmptyText(row.unit);
    if (!knownWarehouses.has(warehouseCode)) return malformed();
    const key = `${warehouseCode}\u0000${unit}`;
    if (seen.has(key)) return malformed();
    seen.add(key);
    return Object.freeze({ warehouseCode, unit, bookQuantity: exactQuantity(row.bookQuantity) });
  }));
}

interface InventoryTotal {
  readonly unit: string;
  readonly totalBookQuantity: string;
}

function total(result: QueryResult): InventoryTotal | undefined {
  const values = rawRows(result, 2);
  const mapped = values.map((value) => {
    const row = exactRow(value, ["unit", "totalBookQuantity"]);
    return Object.freeze({ unit: nonEmptyText(row.unit), totalBookQuantity: exactQuantity(row.totalBookQuantity) });
  });
  if (mapped.length > 1) {
    if (new Set(mapped.map((value) => value.unit)).size > 1) throw new InventoryAgentError("inventory_unit_mismatch");
    return malformed();
  }
  return mapped[0];
}

interface ReconciledAttempt {
  readonly mismatch: boolean;
  readonly warehouses?: readonly WarehouseBookQuantity[];
  readonly totalBookQuantity?: string;
  readonly hasNegativeInventory?: boolean;
  readonly allZero?: boolean;
}

function frozenResult<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (candidate: unknown): void => {
    if (typeof candidate !== "object" || candidate === null || Object.isFrozen(candidate)) return;
    for (const child of Object.values(candidate)) freeze(child);
    Object.freeze(candidate);
  };
  freeze(clone);
  return clone;
}

export function createInventoryTools(options: InventoryToolsOptions): InventoryTools {
  assertValidatedProductInventoryPolicy(options.policy);
  const { policy, coordinator, nowMs } = options;
  const activeValue = policy.policy.fixedPredicates.productActive[0]?.value;
  if (typeof activeValue !== "string") throw new InventoryAgentError("inventory_mapping_incomplete");

  return {
    async findProducts(input: string): Promise<FindProductsResult> {
      if (typeof input !== "string") throw new InventoryAgentError("invalid_request");
      const keyword = input.trim();
      if (keyword.length < 2 || keyword.length > 300) throw new InventoryAgentError("invalid_request");

      const exact = rows(await coordinator.execute(
        buildExactCodeRequest(policy, keyword), buildProductSearchScope(policy, nowMs),
      ), 2, activeValue);
      if (exact.length > 1) throw new QueryLayerError("malformed_source_result", "rows");
      if (exact.length === 1) return { status: "selected", product: exact[0]! };

      const matches = rows(await coordinator.execute(
        buildFallbackNameRequest(policy, keyword), buildProductSearchScope(policy, nowMs),
      ), 11, activeValue);
      if (matches.length === 0) return { status: "product_not_found" };
      if (matches.length === 1) return { status: "selected", product: matches[0]! };
      if (matches.length === 11) return { status: "too_many_matches", candidates: Object.freeze(matches.slice(0, 10)) };
      return { status: "candidates", candidates: matches };
    },
    async getProductInventory(input: string): Promise<GetProductInventoryResult> {
      if (typeof input !== "string") throw new InventoryAgentError("invalid_request");
      const productCode = input.trim();
      if (productCode.length < 1 || productCode.length > 128) throw new InventoryAgentError("invalid_request");

      const identity = rows(await coordinator.execute(
        buildExactProductIdentityRequest(policy, productCode), buildInventoryScope(policy, nowMs),
      ), 2, activeValue);
      if (identity.length === 0) throw new InventoryAgentError("product_not_found");
      if (identity.length !== 1) return malformed();
      const product = identity[0]!;
      if (product.productCode !== productCode) return malformed();

      const reconcile = async (): Promise<ReconciledAttempt> => {
        const scope = buildInventoryScope(policy, nowMs);
        const count = warehouseCount(await coordinator.execute(buildWarehouseCountRequest(policy), scope));
        const warehouseList = warehouses(await coordinator.execute(buildWarehouseListRequest(policy), scope), count);
        const detailResult = await coordinator.execute(buildGroupedInventoryRequest(policy, productCode), scope);
        const totalResult = await coordinator.execute(buildInventoryTotalRequest(policy, productCode), scope);
        const known = new Set(warehouseList.map((value) => value.warehouseCode));
        const inventoryDetails = details(detailResult, known);
        const inventoryTotal = total(totalResult);

        const detailUnits = new Set(inventoryDetails.map((value) => value.unit));
        if (
          detailUnits.size > 1 ||
          (detailUnits.size === 1 && !detailUnits.has(product.unit)) ||
          (inventoryTotal !== undefined && inventoryTotal.unit !== product.unit)
        ) throw new InventoryAgentError("inventory_unit_mismatch");

        const byWarehouse = new Map<string, string>();
        for (const value of inventoryDetails) {
          if (byWarehouse.has(value.warehouseCode)) throw new InventoryAgentError("inventory_unit_mismatch");
          byWarehouse.set(value.warehouseCode, value.bookQuantity);
        }
        const complete = warehouseList.map((value) => Object.freeze({
          warehouseCode: value.warehouseCode,
          warehouseName: value.warehouseName,
          bookQuantity: byWarehouse.get(value.warehouseCode) ?? "0",
        }));
        let detailTotal = "0";
        for (const value of complete) detailTotal = addQuantity(detailTotal, value.bookQuantity);

        if (inventoryDetails.length > 0 && inventoryTotal === undefined) return { mismatch: true };
        const authoritativeTotal = inventoryTotal?.totalBookQuantity ?? "0";
        if (compareQuantity(detailTotal, authoritativeTotal) !== 0) return { mismatch: true };
        return {
          mismatch: false,
          warehouses: Object.freeze(complete),
          totalBookQuantity: authoritativeTotal,
          hasNegativeInventory: complete.some((value) => compareQuantity(value.bookQuantity, "0") < 0),
          allZero: complete.every((value) => compareQuantity(value.bookQuantity, "0") === 0),
        };
      };

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const reconciled = await reconcile();
        if (reconciled.mismatch) continue;
        const hasNegativeInventory = reconciled.hasNegativeInventory!;
        return frozenResult({
          status: hasNegativeInventory
            ? "inventory_negative" as const
            : reconciled.allZero
              ? "inventory_empty" as const
              : "inventory_ready" as const,
          product,
          warehouses: reconciled.warehouses!,
          totalBookQuantity: reconciled.totalBookQuantity!,
          unit: product.unit,
          hasNegativeInventory,
          source: "autocount" as const,
          queriedAt: new Date(nowMs()).toISOString(),
        });
      }
      throw new InventoryAgentError("inventory_changed_during_query");
    },
  };
}
