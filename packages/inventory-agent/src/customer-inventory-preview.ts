import { createHash } from "node:crypto";

import {
  parseCustomerInventoryPreviewRequest,
  parseCustomerInventoryRoute,
  type CustomerInventoryRoute,
  type ReplyLanguage,
} from "./customer-inventory-contracts.js";
import {
  renderCustomerInventoryReply,
  type CustomerInventoryItemOutcome,
} from "./customer-inventory-renderer.js";
import {
  InventoryDraftError,
  normalizeInventoryDraftError,
  rebuildInventoryDraftResponse,
  type InventoryDraftHandler,
} from "./inventory-orchestrator.js";
import type { ProductCandidate } from "./inventory-tools.js";
import {
  MAX_CUSTOMER_PRODUCT_CANDIDATES,
  productContextClarification,
  resolveProductConversationContext,
  type CustomerConversationContext,
} from "./product-conversation-context.js";
import {
  applyProductKnowledgeRoutingPolicy,
  detectProductContextReference,
  detectProductKnowledgeIntent,
  hasInventoryIntent,
} from "./product-knowledge-intent.js";
import type {
  CustomerInventoryRouter,
  CustomerInventoryRoutingResult,
} from "./minimax-inventory-router.js";
import type { EvidenceSnapshot, EvidenceSnapshotV3, ModelAttempt, ModelAttemptObserver } from "../../product-knowledge/src/contracts.js";
import type { ProductConsultation, ProductConsultationContext } from "../../product-knowledge/src/product-consultation.js";
import type {AutoCountSentAnchor, createAuthoritativeInventoryConsultation} from "./authoritative-inventory-consultation.js";
import {createMixedSourceConsultation} from "../../product-knowledge/src/mixed-source-consultation.js";
import type {MixedSourceEvidence} from "../../product-knowledge/src/mixed-source-evidence.js";

export interface CustomerInventoryPreviewResponse {
  readonly status: "reply_ready" | "clarification_required" | "human_required";
  readonly customerText: string;
  readonly replyLanguage: ReplyLanguage;
  readonly requiresHumanApproval: true;
  readonly delivery: "local_only";
  readonly queriedAt?: string;
}

export interface CustomerInventoryPreviewHandler {
  handle(
    input: unknown,
    requestId: string,
    observeMetrics?: (metrics: CustomerInventoryPreviewMetrics) => void,
  ): Promise<CustomerInventoryPreviewResponse>;
}

export interface CustomerInventoryPreviewMetrics {
  readonly productCount: number;
}

export interface CustomerInventoryPreviewExecution {
  readonly publicProducts?: readonly {readonly productId:string;readonly publicName:string}[];
  readonly response: CustomerInventoryPreviewResponse;
  readonly factFingerprint: string;
  readonly evidence?: EvidenceSnapshot;
  readonly inventoryEvidence?: EvidenceSnapshotV3;
  readonly mixedEvidence?: MixedSourceEvidence;
  readonly modelAttempts?: readonly ModelAttempt[];
}

export type CustomerPreviewContext = CustomerConversationContext |
  (ProductConsultationContext & {readonly inventoryAnchors?: readonly AutoCountSentAnchor[]});

export type { CustomerConversationContext } from "./product-conversation-context.js";

export interface CustomerInventoryPreviewPipelineResult {
  readonly routing: CustomerInventoryRoutingResult;
  readonly execution: CustomerInventoryPreviewExecution;
}

export interface CustomerInventoryRouteExecutor {
  execute(
    route: CustomerInventoryRoute,
    requestId: string,
    customerMessage: string,
    context?: CustomerPreviewContext,
    observer?: ModelAttemptObserver,
  ): Promise<CustomerInventoryPreviewExecution>;
}

export interface UnsupportedCustomerReplyHandler {
  findKnownProduct?(keyword: string, asOf: Date): Promise<string | undefined>;
  handle(
    message: string,
    requestId: string,
    replyLanguage: ReplyLanguage,
    context?: CustomerConversationContext,
  ): Promise<CustomerInventoryPreviewExecution | undefined>;
}

export interface CustomerInventoryPreviewPipeline {
  previewPlanned?(route:import('../../product-knowledge/src/contracts.js').ConsultationRoute,message:string,requestId:string,
    context?:CustomerPreviewContext,observer?:ModelAttemptObserver):Promise<CustomerInventoryPreviewPipelineResult>;
  readonly consultationEnabled?: boolean;
  readonly onDemand?: boolean;
  readonly authoritativeInventoryEnabled?: boolean;
  preview(
    input: unknown,
    requestId: string,
    context?: CustomerPreviewContext,
    observer?: ModelAttemptObserver,
  ): Promise<CustomerInventoryPreviewPipelineResult>;
}

const PER_ITEM_ERROR_CATEGORIES = new Set([
  "product_not_found",
  "too_many_matches",
  "inventory_unit_mismatch",
  "inventory_mapping_incomplete",
  "inventory_changed_during_query",
  "query_timeout",
  "permission_denied",
  "source_unavailable",
  "malformed_source_result",
]);

function malaysiaIso(date: Date): string {
  const time = date.getTime();
  if (!Number.isFinite(time)) throw new Error("invalid_query_time");
  return `${new Date(time + 8 * 60 * 60 * 1_000).toISOString().slice(0, 19)}+08:00`;
}

function isDisplaySafetyError(error: unknown): boolean {
  return error instanceof Error && error.message === "unsafe_display_text";
}

function isPerItemInventoryError(error: unknown): boolean {
  if (!(error instanceof InventoryDraftError)) return false;
  return PER_ITEM_ERROR_CATEGORIES.has(normalizeInventoryDraftError(error).category);
}

function validateOutcome(
  replyLanguage: ReplyLanguage,
  outcome: CustomerInventoryItemOutcome,
): CustomerInventoryItemOutcome {
  renderCustomerInventoryReply({
    replyLanguage,
    items: [outcome],
    queriedAt: "2000-01-01T00:00:00+08:00",
  });
  return outcome;
}

interface ProcessedProduct {
  readonly outcome: CustomerInventoryItemOutcome;
  readonly queryCompleted: boolean;
}

type DiscoveredProduct =
  | {
      readonly kind: "outcome";
      readonly outcome: CustomerInventoryItemOutcome;
      readonly queryCompleted: boolean;
    }
  | {
      readonly kind: "selected";
      readonly keyword: string;
      readonly index: number;
      readonly product: ProductCandidate;
      readonly queryCompleted: true;
    };

function uniqueProducts(route: Extract<CustomerInventoryRoute, { action: "inventory_search" }>) {
  const seen = new Set<string>();
  const products: Array<{ readonly keyword: string }> = [];
  for (const product of route.products) {
    const key = product.keyword.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    products.push(Object.freeze({ keyword: product.keyword.trim() }));
  }
  return products;
}

function productNameForDisplay(value: string): string {
  return /\p{C}/u.test(value) ? value : value.trim();
}

const RELATED_SEARCH_GENERIC_TERMS = new Set([
  "cleanser",
  "cream",
  "gel",
  "lotion",
  "mask",
  "product",
  "products",
  "serum",
]);

function relatedProductSearchTerms(keyword: string): readonly string[] {
  const fullKeyword = comparableText(keyword);
  const seen = new Set<string>();
  const candidates: Array<{ readonly term: string; readonly index: number }> = [];
  for (const [index, term] of
    (keyword.normalize("NFKC").match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).entries()) {
    const normalized = term.toLowerCase();
    if (
      term.length < 4 ||
      comparableText(term) === fullKeyword ||
      RELATED_SEARCH_GENERIC_TERMS.has(normalized) ||
      /^\d+(?:[.,]\d+)?(?:g|gm|kg|ml|l|oz|pcs?|pc)$/iu.test(term) ||
      seen.has(normalized)
    ) continue;
    seen.add(normalized);
    candidates.push({ term, index });
  }
  return Object.freeze(candidates
    .sort((left, right) => right.term.length - left.term.length || left.index - right.index)
    .slice(0, 3)
    .map(({ term }) => term));
}

function customerCandidateNames(candidates: readonly ProductCandidate[]): readonly string[] {
  const names: string[] = [];
  for (const candidate of candidates) {
    const name = productNameForDisplay(candidate.productName);
    if (names.includes(name)) continue;
    names.push(name);
    if (names.length === MAX_CUSTOMER_PRODUCT_CANDIDATES) break;
  }
  return Object.freeze(names);
}

function comparableText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[-*/]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function restoreQuotedProductKeywords(
  message: string,
  products: readonly { readonly keyword: string }[],
): readonly { readonly keyword: string }[] {
  const slots = [...message.matchAll(/"([^"\r\n]{2,80})"/gu)]
    .map((match) => match[1]!);
  if (slots.length !== products.length) return products;
  return products.map((product, index) => Object.freeze({
    keyword: comparableText(product.keyword) === comparableText(slots[index]!)
      ? slots[index]!
      : product.keyword,
  }));
}

function hasReservedProductSyntax(product: string, replyLanguage: ReplyLanguage): boolean {
  if (/["“”]/u.test(product)) return true;
  if (replyLanguage === "zh") return /[、和]/u.test(product);
  const conjunction = replyLanguage === "ms" ? "dan" : "and";
  return product.includes(",") || new RegExp(`(^| )${conjunction}( |$)`, "u").test(product);
}

function containsProduct(message: string, product: string): boolean {
  const escapedProduct = product.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escapedProduct}(?![a-z0-9])`, "u").test(message);
}

function hasLocalizedInventoryIntent(message: string, replyLanguage: ReplyLanguage): boolean {
  if (replyLanguage === "zh") return message.includes("库存") || message.includes("现货");
  if (replyLanguage === "ms") return /(^| )(stok|tersedia)( |[?.!,]|$)/u.test(message);
  return /(^| )(stock|available|availability)( |[?.!,]|$)/u.test(message);
}

function explicitProductRequest(
  message: string,
  products: readonly { readonly keyword: string }[],
  replyLanguage: ReplyLanguage,
): boolean {
  const normalizedProducts = products.map((product) => comparableText(product.keyword));
  if (
    normalizedProducts.some((product) => product.length === 0) ||
    normalizedProducts.some((product) => hasReservedProductSyntax(product, replyLanguage)) ||
    new Set(normalizedProducts).size !== normalizedProducts.length
  ) return false;

  const normalizedMessage = comparableText(message);
  if (!/["“”]/u.test(normalizedMessage)) {
    return hasLocalizedInventoryIntent(normalizedMessage, replyLanguage) &&
      normalizedProducts.every((product) => containsProduct(normalizedMessage, product));
  }
  const quotedNames = [...normalizedMessage.matchAll(/["“]([^"“”\r\n]{2,80})["”]/gu)]
    .map((match) => comparableText(match[1]!));
  return hasLocalizedInventoryIntent(normalizedMessage, replyLanguage) &&
    quotedNames.length === normalizedProducts.length &&
    normalizedProducts.every((product, index) => product === quotedNames[index]);
}

async function discoverProduct(options: {
  readonly inventoryHandler: InventoryDraftHandler;
  readonly unsupportedHandler?: UnsupportedCustomerReplyHandler;
  readonly now: () => Date;
  readonly keyword: string;
  readonly index: number;
  readonly requestId: string;
  readonly replyLanguage: ReplyLanguage;
}): Promise<DiscoveredProduct> {
  let queryCompleted = false;
  try {
    const findProduct = async (keyword: string, requestId: string) => {
      const result = rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
        { kind: "find_products", keyword },
        requestId,
      ));
      queryCompleted = true;
      if (result.tool !== "find_products") throw new InventoryDraftError("malformed_source_result");
      return result;
    };
    let find = await findProduct(
      options.keyword,
      `${options.requestId}:${options.index}:find`,
    );
    queryCompleted = true;

    if (find.result.status === "product_not_found") {
      const knownProduct = await options.unsupportedHandler?.findKnownProduct?.(options.keyword, options.now());
      if (knownProduct !== undefined) {
        return {
          kind: "outcome",
          outcome: validateOutcome(options.replyLanguage, { kind: "stock_unconfirmed", productName: knownProduct }),
          queryCompleted,
        };
      }
      const relatedTerms = relatedProductSearchTerms(options.keyword);
      for (let relatedIndex = 0; relatedIndex < relatedTerms.length; relatedIndex += 1) {
        find = await findProduct(
          relatedTerms[relatedIndex]!,
          `${options.requestId}:${options.index}:find-related-${relatedIndex + 1}`,
        );
        if (find.result.status === "product_not_found") continue;
        const relatedCandidates = find.result.status === "selected"
          ? [find.result.product]
          : find.result.candidates;
        const productNames = customerCandidateNames(relatedCandidates);
        if (productNames.length === 0) continue;
        return {
          kind: "outcome",
          outcome: validateOutcome(options.replyLanguage, {
            kind: "ambiguous",
            productNames,
          }),
          queryCompleted,
        };
      }
      return {
        kind: "outcome",
        outcome: validateOutcome(options.replyLanguage, {
          kind: "not_found",
          keyword: options.keyword,
        }),
        queryCompleted,
      };
    }
    if (find.result.status === "too_many_matches") {
      return {
        kind: "outcome",
        outcome: validateOutcome(options.replyLanguage, {
          kind: "ambiguous",
          productNames: customerCandidateNames(find.result.candidates),
        }),
        queryCompleted,
      };
    }
    if (find.result.status === "candidates") {
      return {
        kind: "outcome",
        outcome: validateOutcome(options.replyLanguage, {
          kind: "ambiguous",
          productNames: customerCandidateNames(find.result.candidates),
        }),
        queryCompleted,
      };
    }

    return {
      kind: "selected",
      keyword: options.keyword,
      index: options.index,
      product: find.result.product,
      queryCompleted: true,
    };
  } catch (error) {
    if (isDisplaySafetyError(error) || isPerItemInventoryError(error)) {
      return { kind: "outcome", outcome: { kind: "human_required" }, queryCompleted };
    }
    throw error;
  }
}

async function querySelectedProduct(options: {
  readonly inventoryHandler: InventoryDraftHandler;
  readonly discovered: Extract<DiscoveredProduct, { kind: "selected" }>;
  readonly requestId: string;
  readonly replyLanguage: ReplyLanguage;
}): Promise<ProcessedProduct> {
  try {
    const selected = options.discovered.product;
    const inventory = rebuildInventoryDraftResponse(await options.inventoryHandler.handle(
      { kind: "get_product_inventory", productCode: selected.productCode },
      `${options.requestId}:${options.discovered.index}:inventory`,
    ));
    if (inventory.tool !== "get_product_inventory") {
      throw new InventoryDraftError("malformed_source_result");
    }
    const result = inventory.result;
    if (
      result.product.productCode !== selected.productCode ||
      result.product.productName !== selected.productName ||
      result.product.unit !== selected.unit ||
      result.unit !== selected.unit ||
      result.status === "inventory_negative" ||
      result.hasNegativeInventory
    ) {
      return { outcome: { kind: "human_required" }, queryCompleted: true };
    }
    return {
      outcome: validateOutcome(options.replyLanguage, {
        kind: "resolved",
        productName: productNameForDisplay(result.product.productName),
        total: result.totalBookQuantity,
        uom: result.unit,
      }),
      queryCompleted: true,
    };
  } catch (error) {
    if (isDisplaySafetyError(error) || isPerItemInventoryError(error)) {
      return { outcome: { kind: "human_required" }, queryCompleted: true };
    }
    throw error;
  }
}

function response(
  replyLanguage: ReplyLanguage,
  rendered: ReturnType<typeof renderCustomerInventoryReply>,
  queriedAt?: string,
): CustomerInventoryPreviewResponse {
  return Object.freeze({
    status: rendered.status,
    customerText: rendered.customerText,
    replyLanguage,
    requiresHumanApproval: true as const,
    delivery: "local_only" as const,
    ...(queriedAt === undefined ? {} : { queriedAt }),
  });
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
}

export function createCustomerInventoryRouteExecutor(options: {
  readonly inventoryHandler: InventoryDraftHandler;
  readonly now: () => Date;
  readonly unsupportedHandler?: UnsupportedCustomerReplyHandler;
  readonly consultation?: ProductConsultation;
  readonly authoritativeInventory?: ReturnType<typeof createAuthoritativeInventoryConsultation>;
  readonly isAuthoritativeInventoryReady?: () => boolean;
  readonly isKnowledgeReady?: () => boolean;
}): CustomerInventoryRouteExecutor {
  return Object.freeze({
    async execute(
      routeInput: CustomerInventoryRoute,
      requestId: string,
      customerMessage: string,
      contextInput?: CustomerPreviewContext,
      observer?: ModelAttemptObserver,
    ): Promise<CustomerInventoryPreviewExecution> {
      let route = applyProductKnowledgeRoutingPolicy(
        parseCustomerInventoryRoute(routeInput),
        customerMessage,
        options.consultation !== undefined,
      );
      const publicContext = contextInput && "conversationId" in contextInput ? contextInput : {
        // Local-only previews have no persisted conversation. T7 supplies its real version.
        conversationId: "00000000-0000-4000-8000-000000000000", conversationVersion: 1,
        anchors: [], publicMessages: contextInput?.recentCustomerVisibleReplies ?? [],
      };
      if (options.authoritativeInventory && route.action === "product_consultation" &&
          options.consultation && route.needs.length===0 && route.products.some(product=>product.intents.includes("inventory")) &&
          route.products.some(product=>product.intents.some(intent=>intent!=="inventory"))) {
        if(options.isAuthoritativeInventoryReady?.()===false||options.isKnowledgeReady?.()===false)throw new InventoryDraftError("source_unavailable");
        if(!("inventoryAnchors" in publicContext)||!Array.isArray(publicContext.inventoryAnchors))throw new Error("inventory_context_unavailable");
        const result=await createMixedSourceConsultation({knowledge:options.consultation,inventory:options.authoritativeInventory})
          .execute(route,requestId,customerMessage,{...publicContext,inventoryAnchors:publicContext.inventoryAnchors},observer);
        return {response:result.response,factFingerprint:result.factFingerprint,mixedEvidence:result.evidence,modelAttempts:result.modelAttempts};
      }
      if (options.authoritativeInventory && route.action === "product_consultation" &&
          route.products.length > 0 && route.needs.length === 0 &&
          route.products.every(product => product.intents.length === 1 && product.intents[0] === "inventory")) {
        if (options.isAuthoritativeInventoryReady?.() === false) throw new InventoryDraftError("source_unavailable");
        if (!("inventoryAnchors" in publicContext) || !Array.isArray(publicContext.inventoryAnchors)) {
          throw new Error("inventory_context_unavailable");
        }
        const result = await options.authoritativeInventory.execute(route, requestId, customerMessage, {
          conversationId: publicContext.conversationId, conversationVersion: publicContext.conversationVersion,
          inventoryAnchors: publicContext.inventoryAnchors,
          productAnchors: publicContext.anchors,
          publicMessages: publicContext.publicMessages,
        });
        return {response: result.response, factFingerprint: result.factFingerprint,
          inventoryEvidence: result.evidence, modelAttempts: result.modelAttempts};
      }
      if (options.consultation && route.action !== "inventory_search") {
        if (options.isKnowledgeReady?.() === false && route.action === "product_consultation") {
          const rendered = renderCustomerInventoryReply({ replyLanguage: route.replyLanguage, routeOutcome: "unsupported" });
          return { response: response(route.replyLanguage, rendered), factFingerprint: fingerprint({ knowledge: "unready", locale: route.replyLanguage }) };
        }
        return options.consultation.execute(route, requestId, customerMessage, publicContext, observer);
      }
      if (route.action === "product_consultation") {
        route = { action: "unsupported", replyLanguage: route.replyLanguage };
      }
      const context = contextInput && "conversationId" in contextInput
        ? { recentCustomerVisibleReplies: contextInput.publicMessages } : contextInput;
      const explicitlyNamed = route.action === "inventory_search" &&
        route.products.every((product) => detectProductContextReference(product.keyword) === undefined) &&
        explicitProductRequest(customerMessage, uniqueProducts(route), route.replyLanguage);
      const contextProduct = explicitlyNamed ? undefined : resolveProductConversationContext(customerMessage, context);
      const inventoryOnly = hasInventoryIntent(customerMessage) &&
        detectProductKnowledgeIntent(customerMessage) === undefined;
      if (inventoryOnly && contextProduct !== undefined) {
        if (contextProduct.status === "unresolved") {
          const safeResponse = response(route.replyLanguage, {
            status: "clarification_required",
            customerText: productContextClarification(route.replyLanguage),
          });
          return Object.freeze({
            response: safeResponse,
            factFingerprint: fingerprint({
              replyLanguage: route.replyLanguage,
              status: safeResponse.status,
              contextResolution: "unresolved",
            }),
          });
        }
        route = Object.freeze({
          action: "inventory_search" as const,
          products: Object.freeze([Object.freeze({ keyword: contextProduct.productName })]),
          replyLanguage: route.replyLanguage,
        });
      }
      if (route.action !== "inventory_search") {
        if (route.action === "unsupported" && options.unsupportedHandler) {
          const handled = await options.unsupportedHandler.handle(
            customerMessage,
            requestId,
            route.replyLanguage,
            context,
          );
          if (handled !== undefined) return handled;
        }
        const rendered = renderCustomerInventoryReply({
          replyLanguage: route.replyLanguage,
          routeOutcome: route.action,
        });
        const safeResponse = response(route.replyLanguage, rendered);
        return Object.freeze({
          response: safeResponse,
          factFingerprint: fingerprint({
            replyLanguage: route.replyLanguage,
            status: safeResponse.status,
            routeOutcome: route.action,
          }),
        });
      }

      const outcomes: CustomerInventoryItemOutcome[] = [];
      let queryCompleted = false;
      const contextualInventoryRequest = inventoryOnly &&
        contextProduct?.status === "resolved";
      const products = contextualInventoryRequest
        ? Object.freeze([{ keyword: contextProduct.productName }])
        : restoreQuotedProductKeywords(customerMessage, uniqueProducts(route));
      if (
        !contextualInventoryRequest &&
        !explicitProductRequest(customerMessage, products, route.replyLanguage)
      ) {
        outcomes.push(...products.map(() => ({ kind: "human_required" as const })));
      } else {
        const discovered: DiscoveredProduct[] = [];
        for (let index = 0; index < products.length; index += 1) {
          const result = await discoverProduct({
            inventoryHandler: options.inventoryHandler,
            ...(options.unsupportedHandler === undefined ? {} : { unsupportedHandler: options.unsupportedHandler }),
            now: options.now,
            keyword: products[index]!.keyword,
            index,
            requestId,
            replyLanguage: route.replyLanguage,
          });
          discovered.push(result);
          queryCompleted ||= result.queryCompleted;
        }
        const allSelectedTargetsMatch = discovered.every((result) =>
          result.kind !== "selected" ||
          comparableText(result.keyword) === comparableText(result.product.productName));
        for (const result of discovered) {
          if (result.kind === "outcome") {
            outcomes.push(result.outcome);
          } else if (!allSelectedTargetsMatch) {
            outcomes.push({ kind: "human_required" });
          } else {
            const processed = await querySelectedProduct({
              inventoryHandler: options.inventoryHandler,
              discovered: result,
              requestId,
              replyLanguage: route.replyLanguage,
            });
            outcomes.push(processed.outcome);
            queryCompleted ||= processed.queryCompleted;
          }
        }
      }
      const queriedAt = queryCompleted ? malaysiaIso(options.now()) : undefined;
      const rendered = renderCustomerInventoryReply({
        replyLanguage: route.replyLanguage,
        items: outcomes,
        ...(queriedAt === undefined ? {} : { queriedAt }),
      });
      const safeResponse = response(route.replyLanguage, rendered, queriedAt);
      return Object.freeze({
        response: safeResponse,
        factFingerprint: fingerprint({
          replyLanguage: route.replyLanguage,
          status: safeResponse.status,
          items: outcomes,
        }),
      });
    },
  });
}

export function createCustomerInventoryPreviewPipeline(options: {
  readonly router: CustomerInventoryRouter;
  readonly executor: CustomerInventoryRouteExecutor;
  readonly authoritativeInventoryEnabled?: boolean;
}): CustomerInventoryPreviewPipeline {
  return Object.freeze({
    consultationEnabled: options.router.consultationEnabled === true,
    onDemand: options.router.onDemand === true,
    authoritativeInventoryEnabled: options.authoritativeInventoryEnabled === true,
    async preview(
      input: unknown,
      requestId: string,
      context?: CustomerPreviewContext,
      observer?: ModelAttemptObserver,
    ): Promise<CustomerInventoryPreviewPipelineResult> {
      const request = parseCustomerInventoryPreviewRequest(input);
      const routing = context && "publicMessages" in context
        ? await options.router.route(request.message, observer, context.publicMessages)
        : observer === undefined ? await options.router.route(request.message) : await options.router.route(request.message, observer);
      const rawExecution = observer !== undefined
        ? await options.executor.execute(routing.route, requestId, request.message, context, observer)
        : context === undefined
        ? await options.executor.execute(routing.route, requestId, request.message)
        : await options.executor.execute(routing.route, requestId, request.message, context);
      const execution = rawExecution.evidence === undefined && rawExecution.inventoryEvidence === undefined && rawExecution.mixedEvidence===undefined ? rawExecution : {
        ...rawExecution, modelAttempts: [...(routing.model === null ? [] : [{ phase: "route" as const, promptVersion: routing.promptVersion,
          status: "completed" as const, usage: routing.usage, latencyMs: routing.latencyMs, errorCategory: null }]),
        ...(rawExecution.modelAttempts ?? [])],
      };
      return Object.freeze({ routing, execution });
    },
  });
}

export function createCustomerInventoryPreviewHandler(options: {
  readonly pipeline: CustomerInventoryPreviewPipeline;
}): CustomerInventoryPreviewHandler {
  return Object.freeze({
    async handle(
      input: unknown,
      requestId: string,
      observeMetrics?: (metrics: CustomerInventoryPreviewMetrics) => void,
    ): Promise<CustomerInventoryPreviewResponse> {
      const result = await options.pipeline.preview(input, requestId);
      observeMetrics?.(Object.freeze({
        productCount: result.routing.route.action === "inventory_search"
          ? uniqueProducts(result.routing.route).length
          : 0,
      }));
      return result.execution.response;
    },
  });
}
