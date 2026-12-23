import { createHash } from "node:crypto";
import { normalizePublicProductName, normalizedProductDisplayName } from "../../product-knowledge/src/product-profile-resolver.js";
import {parseSalesInquiry} from "../../product-knowledge/src/sales-inquiry.js";
import { sanitizePublicRequestText } from "../../product-knowledge/src/public-reply-organizer.js";
import { renderCustomerInventoryReply } from "./customer-inventory-renderer.js";
import { addDecimals, canonicalDecimal } from "./decimal.js";
import { InventoryDraftError, rebuildInventoryDraftResponse, type InventoryDraftHandler, type InventoryDraftResponse } from "./inventory-orchestrator.js";
import type { ProductCandidate } from "./inventory-tools.js";

interface LookupBase {
  readonly source: "autocount";
  readonly keyword: string;
  readonly observedAt: string;
}

export type AuthoritativeInventoryLookupResult = LookupBase & (
  | { readonly kind: "resolved"; readonly product: ProductCandidate; readonly total: string;
      readonly queriedAt: string; readonly stockFingerprint: string }
  | { readonly kind: "candidates"; readonly candidates: readonly ProductCandidate[]; readonly hasMore: boolean }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable"; readonly reason: "source_unavailable" | "invalid_identity" | "invalid_stock" |
      "stale_stock" | "unsafe_public_text" }
);

type UnavailableReason = Extract<AuthoritativeInventoryLookupResult, {kind: "unavailable"}>["reason"];

function safePublicIdentity(product: ProductCandidate): boolean {
  if (!product.productCode || product.productCode.trim() !== product.productCode ||
      !product.productName || !product.unit || product.active !== true ||
      product.productCode.length > 128 || /\p{C}/u.test(product.productCode) ||
      product.productName.length > 300 || product.unit.length > 50) return false;
  if (sanitizePublicRequestText(product.productName, [product.productCode]) !== product.productName ||
      sanitizePublicRequestText(product.unit, [product.productCode]) !== product.unit) return false;
  try {
    renderCustomerInventoryReply({replyLanguage: "en", items: [{kind: "resolved",
      productName: product.productName, uom: product.unit, total: "0"}]});
    return true;
  } catch { return false; }
}

function validRequestId(value: string): boolean {
  return typeof value === "string" && !!value.trim() && value.length <= 100 && !/\p{C}/u.test(value);
}

async function readStock(input: {
  readonly product: ProductCandidate;
  readonly keyword: string;
  readonly requestId: string;
  readonly startedAt: number;
  readonly now: () => Date;
  readonly inventoryHandler: InventoryDraftHandler;
}): Promise<AuthoritativeInventoryLookupResult> {
  const {product} = input;
  const base = {source: "autocount" as const, keyword: input.keyword,
    observedAt: new Date(input.startedAt).toISOString()};
  const unavailable = (reason: UnavailableReason): AuthoritativeInventoryLookupResult =>
    Object.freeze({...base, kind: "unavailable", reason});
  let answer: InventoryDraftResponse;
  try {
    answer = rebuildInventoryDraftResponse(await input.inventoryHandler.handle(
      {kind: "get_product_inventory", productCode: product.productCode}, `${input.requestId}:stock`,
    ));
  } catch { return unavailable("source_unavailable"); }
  if (answer.tool !== "get_product_inventory") return unavailable("invalid_stock");
  const stock = answer.result;
  if (/\p{C}/u.test(stock.product.productName + stock.product.unit + stock.unit) ||
      stock.product.productCode !== product.productCode || stock.product.productName.trim() !== product.productName ||
      stock.product.unit.trim() !== product.unit || stock.unit.trim() !== product.unit ||
      stock.status === "inventory_negative" || stock.hasNegativeInventory) return unavailable("invalid_stock");
  const time = Date.parse(answer.queriedAt), now = input.now().getTime();
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/u.test(answer.queriedAt) ||
      !Number.isFinite(now) || !Number.isFinite(time) || now < input.startedAt || time > now || now - time > 120_000) return unavailable("stale_stock");
  try {
    const total = canonicalDecimal(stock.totalBookQuantity, 38, 8);
    const codes = new Set<string>();
    let sum = "0";
    for (const warehouse of stock.warehouses) {
      const code = warehouse.warehouseCode.normalize("NFKC").toLowerCase();
      const quantity = canonicalDecimal(warehouse.bookQuantity, 38, 8);
      if (codes.has(code) || quantity.startsWith("-") || quantity !== warehouse.bookQuantity) return unavailable("invalid_stock");
      codes.add(code); sum = addDecimals(sum, quantity, 38, 8);
    }
    if (total.startsWith("-") || total !== stock.totalBookQuantity || sum !== total ||
        (stock.status === "inventory_empty") !== (total === "0")) return unavailable("invalid_stock");
    const warehouses = [...stock.warehouses].sort((a, b) => a.warehouseCode < b.warehouseCode ? -1 : a.warehouseCode > b.warehouseCode ? 1 : 0)
      .map(({warehouseCode, warehouseName, bookQuantity}) => ({warehouseCode, warehouseName, bookQuantity}));
    const stockFingerprint = createHash("sha256").update(JSON.stringify({source: "autocount",
      productCode: product.productCode, productName: product.productName, unit: product.unit, total, warehouses})).digest("hex");
    return Object.freeze({...base, kind: "resolved", product, total, queriedAt: answer.queriedAt, stockFingerprint});
  } catch { return unavailable("invalid_stock"); }
}

export function createAuthoritativeInventoryLookup(options: {
  readonly inventoryHandler: InventoryDraftHandler;
  readonly now: () => Date;
}): {
  lookup(input: {readonly keyword: string; readonly requestId: string}): Promise<AuthoritativeInventoryLookupResult>;
  readSelected(input: {readonly product: ProductCandidate; readonly requestId: string}): Promise<AuthoritativeInventoryLookupResult>;
  readBinding(input: {readonly sourceId: string; readonly uom: string | null; readonly publicName: string; readonly specification?: string;
    readonly requestId: string}): Promise<AuthoritativeInventoryLookupResult>;
} {
  return Object.freeze({
    // Internal correspondence check only. Public sends need durable, revocable binding evidence first.
    async readBinding(input) {
      const startedAt = options.now().getTime();
      if (!validRequestId(input.requestId) || !Number.isFinite(startedAt) ||
          typeof input.publicName !== "string" || !input.publicName.trim() || input.publicName.length > 300 ||
          /\p{C}/u.test(input.publicName) || typeof input.sourceId !== "string" || !input.sourceId.trim() ||
          input.sourceId.trim() !== input.sourceId || input.sourceId.length > 128 || /\p{C}/u.test(input.sourceId)) {
        throw new InventoryDraftError("invalid_request");
      }
      const base = {source: "autocount" as const, keyword: input.publicName, observedAt: new Date(startedAt).toISOString()};
      const unavailable = (reason: UnavailableReason): AuthoritativeInventoryLookupResult => ({...base, kind: "unavailable", reason});
      if (typeof input.uom !== "string" || !input.uom.trim() || input.uom !== input.uom.trim()) return unavailable("invalid_identity");
      let search: InventoryDraftResponse;
      try {
        search = rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
          {kind: "find_products", keyword: input.sourceId}, `${input.requestId}:binding`,
        ));
      } catch { return unavailable("source_unavailable"); }
      if (search.tool !== "find_products") return unavailable("source_unavailable");
      if (search.result.status !== "selected") return unavailable("invalid_identity");
      const product = {...search.result.product, productName: search.result.product.productName.trim(), unit: search.result.product.unit.trim()};
      if (product.productCode !== input.sourceId || product.unit.toUpperCase() !== input.uom.toUpperCase()) return unavailable("invalid_identity");
      const expectedSize = parseSalesInquiry(input.specification ?? input.publicName).specification;
      const currentSize = parseSalesInquiry(product.productName).specification;
      if (expectedSize !== undefined && currentSize !== undefined && expectedSize !== currentSize) return unavailable("invalid_identity");
      if (!safePublicIdentity(product)) return unavailable("unsafe_public_text");
      return readStock({...options, product, keyword: input.publicName, requestId: input.requestId, startedAt});
    },
    async readSelected(input) {
      const startedAt = options.now().getTime();
      if (!Number.isFinite(startedAt) || !validRequestId(input.requestId) ||
          !input.product || typeof input.product.productCode !== "string" ||
          typeof input.product.productName !== "string" || typeof input.product.unit !== "string" ||
          !safePublicIdentity(input.product) || input.product.productName.trim() !== input.product.productName ||
          input.product.unit.trim() !== input.product.unit) throw new InventoryDraftError("invalid_request");
      return readStock({...options, ...input, keyword: input.product.productName, startedAt});
    },
    async lookup(input) {
      const startedAt = options.now().getTime();
      if (typeof input.keyword !== "string" || input.keyword.trim().length < 2 || input.keyword.trim().length > 300 ||
          /\p{C}/u.test(input.keyword) || typeof input.requestId !== "string" || !input.requestId.trim() ||
          !validRequestId(input.requestId) || !Number.isFinite(startedAt)) {
        throw new InventoryDraftError("invalid_request");
      }
      const keyword = input.keyword.trim();
      const base = {source: "autocount" as const, keyword, observedAt: new Date(startedAt).toISOString()};
      const unavailable = (reason: UnavailableReason): AuthoritativeInventoryLookupResult =>
        Object.freeze({...base, kind: "unavailable", reason});
      const notFound = (): AuthoritativeInventoryLookupResult => Object.freeze({...base, kind: "not_found"});
      const findProducts = async (name: string, suffix: string) => rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
        {kind: "find_products", keyword: name}, `${input.requestId}:${suffix}`,
      ));
      let search: InventoryDraftResponse;
      let displayRetry = false;
      try {
        search = await findProducts(keyword,"find");
        if (search.tool === "find_products" && search.result.status === "product_not_found") {
          const prefix = keyword.match(/^\S+\s+\S+(?=\s)/u)?.[0];
          const displayKey = normalizedProductDisplayName(keyword);
          if (!prefix || !parseSalesInquiry(keyword).specification ||
              displayKey !== normalizePublicProductName(keyword)) return notFound();
          // AutoCount uses a contiguous name search. The prefix discovers records;
          // only complete, separator-equivalent names are eligible for a stock read.
          search = await findProducts(prefix,"display-name");
          displayRetry = true;
        }
      } catch { return unavailable("source_unavailable"); }
      if (search.tool !== "find_products") return unavailable("source_unavailable");
      if (search.result.status === "product_not_found" || displayRetry && search.result.status === "too_many_matches") return notFound();
      const sourceProducts = search.result.status === "selected" ? [search.result.product] : search.result.candidates;
      if (sourceProducts.some(product => /\p{C}/u.test(product.productName + product.unit))) return unavailable("unsafe_public_text");
      const canonical = sourceProducts.map(product => Object.freeze({...product, productName: product.productName.trim(), unit: product.unit.trim()}));
      if (new Set(canonical.map(product => product.productCode.normalize("NFKC").toLowerCase())).size !== canonical.length) {
        return unavailable("invalid_identity");
      }
      const products = displayRetry ? canonical.filter(product =>
        normalizedProductDisplayName(product.productName)===normalizedProductDisplayName(keyword)) : canonical;
      if (!products.length) return notFound();
      if (products.some(product => !safePublicIdentity(product))) return unavailable("unsafe_public_text");
      const exact = displayRetry ? products :
        products.filter(product => normalizePublicProductName(product.productName) === normalizePublicProductName(keyword));
      if (search.result.status === "too_many_matches" || exact.length !== 1) {
        return Object.freeze({...base, kind: "candidates", candidates: Object.freeze(products.slice(0, 8)),
          hasMore: search.result.status === "too_many_matches" || products.length > 8});
      }
      const product = exact[0]!;
      return readStock({...options, product, keyword, requestId: input.requestId, startedAt});
    },
  });
}
