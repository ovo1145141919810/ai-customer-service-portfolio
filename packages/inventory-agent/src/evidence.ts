import type { GetProductInventoryResult } from "./inventory-tools.js";
import { InventoryAgentError } from "./errors.js";
import { InvalidExactDecimalError, addDecimals, canonicalDecimal, compareDecimals } from "./decimal.js";

export const NEGATIVE_INVENTORY_WARNING =
  "Negative book inventory was detected. It may involve unposted documents, inventory adjustments, or data timing; internal staff must verify it.";

const UNSAFE_UNICODE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const UNSUPPORTED_QUANTITY_CLAIM = /available\s+stock|sellable|可用库存|可售库存/i;
const DECIMAL_PRECISION = 38;
const DECIMAL_SCALE = 8;

function malformed(): never {
  throw new InventoryAgentError("malformed_source_result");
}

function evidenceValue(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    UNSAFE_UNICODE.test(value) ||
    value.normalize("NFKC").includes("|")
  ) malformed();
  return value;
}

function canonicalQuantity(value: unknown): string {
  const text = evidenceValue(value);
  try {
    if (canonicalDecimal(text, DECIMAL_PRECISION, DECIMAL_SCALE) !== text) malformed();
  } catch (error) {
    if (error instanceof InvalidExactDecimalError) malformed();
    throw error;
  }
  return text;
}

function ordinal(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function renderInventoryEvidence(result: GetProductInventoryResult): string {
  const productCode = evidenceValue(result.product.productCode);
  const productName = evidenceValue(result.product.productName);
  const productUnit = evidenceValue(result.product.unit);
  const unit = evidenceValue(result.unit);
  const totalBookQuantity = canonicalQuantity(result.totalBookQuantity);
  const queriedAt = evidenceValue(result.queriedAt);
  if (productUnit !== unit || result.source !== "autocount") malformed();

  const hasNegativeStatus = result.status === "inventory_negative";
  if (hasNegativeStatus !== result.hasNegativeInventory) malformed();

  const warehouses = result.warehouses.map((warehouse) => ({
    warehouseCode: evidenceValue(warehouse.warehouseCode),
    warehouseName: evidenceValue(warehouse.warehouseName),
    bookQuantity: canonicalQuantity(warehouse.bookQuantity),
  })).sort((left, right) =>
    ordinal(left.warehouseCode, right.warehouseCode) || ordinal(left.warehouseName, right.warehouseName));

  const anyNegative = warehouses.some((warehouse) =>
    compareDecimals(warehouse.bookQuantity, "0", DECIMAL_PRECISION, DECIMAL_SCALE) < 0);
  const allZero = warehouses.every((warehouse) =>
    compareDecimals(warehouse.bookQuantity, "0", DECIMAL_PRECISION, DECIMAL_SCALE) === 0);
  let detailTotal = "0";
  try {
    for (const warehouse of warehouses) {
      detailTotal = addDecimals(
        detailTotal,
        warehouse.bookQuantity,
        DECIMAL_PRECISION,
        DECIMAL_SCALE,
      );
    }
  } catch (error) {
    if (error instanceof InvalidExactDecimalError) malformed();
    throw error;
  }
  if (compareDecimals(detailTotal, totalBookQuantity, DECIMAL_PRECISION, DECIMAL_SCALE) !== 0) malformed();
  const expectedStatus = anyNegative
    ? "inventory_negative"
    : allZero
      ? "inventory_empty"
      : "inventory_ready";
  if (result.status !== expectedStatus || result.hasNegativeInventory !== anyNegative) malformed();

  const lines = [
    `Product code: ${productCode}`,
    `Product name: ${productName}`,
    `Unit: ${unit}`,
    "Warehouses:",
    ...warehouses.map((warehouse) =>
      `Warehouse code: ${warehouse.warehouseCode} | Warehouse name: ${warehouse.warehouseName} | Book quantity: ${warehouse.bookQuantity}`),
    `Database total book quantity: ${totalBookQuantity}`,
    "Source: autocount",
    `Queried at: ${queriedAt}`,
    "Internal verification: Internal staff must verify the book quantities before use.",
    ...(anyNegative ? [NEGATIVE_INVENTORY_WARNING] : []),
  ];
  const rendered = lines.join("\n");
  if (UNSUPPORTED_QUANTITY_CLAIM.test(rendered)) malformed();
  const warningCount = rendered.split(NEGATIVE_INVENTORY_WARNING).length - 1;
  if (warningCount !== (anyNegative ? 1 : 0)) malformed();
  return rendered;
}
