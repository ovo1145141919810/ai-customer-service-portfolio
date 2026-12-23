import type {
  ProductResolution,
  ResolveProductInput,
  ResolvedPublicProduct,
  SentProductAnchor,
  PublicProductSource, LivePublicProduct,
} from "./contracts.js";
import type { ProductKnowledgeStore } from "./product-knowledge-store.js";

const EQUIVALENT_HYPHENS = /[‐‑‒–—―−]/gu;
const OUTER_QUOTES = /^[\s"'“”‘’「」『』《》]+|[\s"'“”‘’「」『』《》]+$/gu;

export function normalizePublicProductName(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(OUTER_QUOTES, "")
    .replace(EQUIVALENT_HYPHENS, "-")
    .replace(/\s*-\s*/gu, " - ")
    .replace(/\s+/gu, " ")
    .replace(/[A-Z]/gu, (character) => character.toLowerCase());
}

export function normalizedProductDisplayName(value: string): string {
  return normalizePublicProductName(value.normalize("NFKC").replace(/\s+[‐‑‒–—―−-]\s+/gu, " "));
}

function matchesUnqualifiedSize(product: ResolvedPublicProduct, keyword: string): boolean {
  const name = normalizedProductDisplayName(product.profile.publicName);
  const base = name.replace(/\s+\d+(?:\.\d+)?\s*(?:gm|ml|kg|g|l)$/u, "");
  return base !== name && base === keyword;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function uniqueProducts(
  values: readonly ResolvedPublicProduct[],
): readonly ResolvedPublicProduct[] {
  const products = new Map<string, ResolvedPublicProduct>();
  for (const value of values) {
    if (!products.has(value.profile.id)) products.set(value.profile.id, value);
  }
  return [...products.values()];
}

function isExact(
  product: ResolvedPublicProduct,
  normalizedKeyword: string,
  locale: ResolveProductInput["locale"],
): boolean {
  return [product.profile.publicName, ...product.profile.aliases
    .filter((alias) => alias.locale === locale)
    .map((alias) => alias.text)]
    .some((value) => normalizePublicProductName(value) === normalizedKeyword);
}

function eligibleAnchors(input: ResolveProductInput): readonly SentProductAnchor[] {
  const now = new Date(input.now).getTime();
  if (!Number.isFinite(now)) return [];
  const cutoff = now - 30 * 60 * 1_000;
  return input.anchors
    .filter((anchor) => {
      const sentAt = new Date(anchor.sentAt).getTime();
      return anchor.conversationId === input.conversationId &&
        Number.isFinite(sentAt) && sentAt >= cutoff && sentAt <= now;
    })
    .sort((left, right) =>
      new Date(right.sentAt).getTime() - new Date(left.sentAt).getTime() ||
      compareText(right.messageId, left.messageId));
}

function referencedProductId(input: ResolveProductInput): string | null {
  if (input.reference === null) return null;
  for (const anchor of eligibleAnchors(input)) {
    if (anchor.selectedProductId === null && anchor.candidates.length === 0) return null;
    if (typeof input.reference === "number") {
      if (anchor.candidates.length === 0) continue;
      return anchor.candidates[input.reference - 1]?.productId ?? null;
    }
    if (anchor.selectedProductId !== null) return anchor.selectedProductId;
    if (anchor.candidates.length === 1) return anchor.candidates[0]!.productId;
    if (anchor.candidates.length > 0) return null;
  }
  return null;
}

export function resolveLiveProduct(product: LivePublicProduct): ResolvedPublicProduct {
  const {profile, ...live} = product;
  return {profile, article: null, live};
}

export function createProductProfileResolver(store: ProductKnowledgeStore | PublicProductSource): {
  resolve(input: ResolveProductInput): Promise<ProductResolution>;
} {
  return Object.freeze({
    async resolve(input: ResolveProductInput): Promise<ProductResolution> {
      if (input.keyword !== null) {
        const normalizedKeyword = normalizePublicProductName(input.keyword);
        if (normalizedKeyword.length === 0) {
          return { status: "clarify", missing: "product_selection" };
        }
        const searchInput = {
          keyword: input.keyword.trim().replace(OUTER_QUOTES, ""),
          locale: input.locale,
          limit: 9 as const,
        };
        const found = "search" in store ? await store.search(searchInput) : null;
        const products = uniqueProducts(found ? found.products.map(resolveLiveProduct) : await (store as ProductKnowledgeStore).searchPublished(searchInput));
        const ranked = [...products].sort((left, right) =>
          Number(isExact(right, normalizedKeyword, input.locale)) -
            Number(isExact(left, normalizedKeyword, input.locale)) ||
          compareText(
            normalizePublicProductName(left.profile.publicName),
            normalizePublicProductName(right.profile.publicName),
          ) || compareText(left.profile.id, right.profile.id));
        const exact = ranked.filter((product) => isExact(product, normalizedKeyword, input.locale));
        if (exact.length === 1 && found?.hasMore !== true) return { status: "selected", product: exact[0]! };
        const uniqueLive = found?.hasMore === false && ranked.length === 1 ? ranked[0] : undefined;
        if (uniqueLive?.profile.state === "active" && input.allowUnqualifiedSize === true &&
            matchesUnqualifiedSize(uniqueLive,normalizedKeyword)) return {status:"selected",product:uniqueLive};
        const candidates = exact.length > 1 ? exact : ranked;
        if (candidates.length === 0) {
          return { status: "clarify", missing: "product_selection" };
        }
        return {
          status: "candidates",
          products: candidates.slice(0, 8),
          hasMore: candidates.length > 8 || found?.hasMore === true,
        };
      }

      const productId = referencedProductId(input);
      if (productId === null) return { status: "clarify", missing: "product_selection" };
      const live = "read" in store ? await store.read({productId, locale: input.locale, intents: ["inventory"]}) : null;
      const current = "read" in store ? live && resolveLiveProduct(live) : await store.getPublished(productId, input.locale);
      return current === null
        ? { status: "clarify", missing: "product_selection" }
        : { status: "selected", product: current };
    },
  });
}
