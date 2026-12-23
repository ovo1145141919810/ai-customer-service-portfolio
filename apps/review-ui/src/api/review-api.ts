import {parseConsultationEvidence,type ConsultationEvidence} from "../../../../packages/product-knowledge/src/mixed-source-contracts.js";
import {
  parseConsultationRequest, parseKnowledgeEvidencePreview,
  type ConsultationRoute, type KnowledgeEvidencePreview,
} from "../../../../packages/product-knowledge/src/contracts.js";
import type {ConfirmBindingInput,CustomerIdentitySummary} from "../../../../packages/customer-identity/src/contracts.js";
import {confirmBindingInputSchema,customerIdentitySummarySchema} from "../../../../packages/customer-identity/src/public-schemas.js";
export type ReplyLanguage = "zh" | "en" | "ms";
export type PreviewStatus =
  | "reply_ready"
  | "clarification_required"
  | "human_required";

export type PersistedInventoryRoute =
  | {
      readonly action: "inventory_search";
      readonly products: readonly { readonly keyword: string }[];
      readonly replyLanguage: ReplyLanguage;
    }
  | { readonly action: "too_many_products"; readonly replyLanguage: ReplyLanguage }
  | { readonly action: "unsupported"; readonly replyLanguage: ReplyLanguage };

export interface ReviewQueueItem {
  readonly draftId: string;
  readonly conversationId: string;
  readonly conversationVersion: number;
  readonly customerText: string;
  readonly replyLanguage: ReplyLanguage;
  readonly previewStatus: PreviewStatus;
  readonly status: "pending_review";
  readonly queriedAt?: string;
  readonly assignedTo: string | null;
  readonly legalHoldActive?: boolean;
  readonly createdAt: string;
}

export interface ReviewDetail extends ReviewQueueItem {
  readonly customerMessage: string;
  readonly route: PersistedInventoryRoute | ConsultationRoute;
  readonly factFingerprint: string;
  readonly evidence?: ConsultationEvidence;
  readonly knowledgeEvidence?: KnowledgeEvidencePreview | null;
}

export interface ConversationMessage {
  readonly id: string;
  readonly direction: "inbound" | "outbound";
  readonly senderKind: "customer" | "staff" | "system";
  readonly bodyText: string;
  readonly occurredAt: string;
}

export interface ConversationHistoryPage {
  readonly items: readonly ConversationMessage[];
  readonly nextOffset: number | null;
}

export type AutomaticDeliveryState =
  | "queued"
  | "sending"
  | "accepted"
  | "delivered"
  | "read"
  | "failed"
  | "uncertain"
  | "cancelled";

export interface AutomaticReplyActivity {
  readonly customerMessage: string;
  readonly customerReply: string;
  readonly language: ReplyLanguage;
  readonly queriedAt: string | null;
  readonly deliveryState: AutomaticDeliveryState;
  readonly investigationStatus: "not_required" | "required";
  readonly productEvidence?: readonly {readonly source:"AutoCount"|"SOURCESET"|"Workbook"|"Company";readonly productName:string;readonly detail:string;readonly checkedAt:string}[];
}

export type SystemComponentStatus = "disabled" | "unready" | "ready";

export interface SystemStatus {
  readonly knowledge?: SystemComponentStatus;
  readonly api: SystemComponentStatus;
  readonly connector: SystemComponentStatus;
  readonly worker: SystemComponentStatus;
  readonly autoCount: SystemComponentStatus;
  readonly miniMax: SystemComponentStatus;
  readonly supabase: SystemComponentStatus;
  readonly review: SystemComponentStatus;
  readonly humanApprovedSend: SystemComponentStatus;
  readonly automaticSend: SystemComponentStatus;
}

export type ApproveReviewResult =
  | { readonly status: "queued"; readonly deliveryId: string }
  | { readonly status: "stale"; readonly replacementDraftId: string };

export interface InternalEvidenceCandidate {
  readonly productCode: string;
  readonly productName: string;
  readonly unit: string;
}

export interface InternalEvidenceWarehouse {
  readonly warehouseCode: string;
  readonly warehouseName: string;
  readonly bookQuantity: string;
}

export type InternalEvidenceItem =
  | {
      readonly kind: "inventory";
      readonly keyword: string;
      readonly status: "inventory_ready" | "inventory_empty" | "inventory_negative";
      readonly productCode: string;
      readonly productName: string;
      readonly unit: string;
      readonly warehouses: readonly InternalEvidenceWarehouse[];
      readonly totalBookQuantity: string;
      readonly hasNegativeInventory: boolean;
      readonly queriedAt: string;
    }
  | {
      readonly kind: "candidates" | "too_many_matches";
      readonly keyword: string;
      readonly candidates: readonly InternalEvidenceCandidate[];
    }
  | { readonly kind: "product_not_found"; readonly keyword: string };

export interface InternalEvidence {
  readonly source: "autocount";
  readonly items: readonly InternalEvidenceItem[];
}

export type ReviewApiErrorCategory =
  | "service_window_closed"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid_request"
  | "source_unavailable"
  | "service_unavailable"
  | "network";

export class ReviewApiError extends Error {
  constructor(readonly category: ReviewApiErrorCategory) {
    super(category);
    this.name = "ReviewApiError";
  }
}

export interface ReviewApi {
  customerIdentity(draftId:string,signal?:AbortSignal):Promise<CustomerIdentitySummary|null>;
  confirmCustomerBinding(input:ConfirmBindingInput):Promise<"confirmed"|"stale"|"binding_conflict">;
  list(signal?: AbortSignal): Promise<readonly ReviewQueueItem[]>;
  listAutomaticReplies(signal?: AbortSignal): Promise<readonly AutomaticReplyActivity[]>;
  getSystemStatus(signal?: AbortSignal): Promise<SystemStatus>;
  get(draftId: string, signal?: AbortSignal): Promise<ReviewDetail>;
  history?(
    draftId: string,
    offset?: number,
    signal?: AbortSignal,
  ): Promise<ConversationHistoryPage>;
  requery(draftId: string, expectedVersion: number): Promise<ReviewDetail>;
  approve(draftId: string, expectedVersion: number): Promise<ApproveReviewResult>;
  reject(draftId: string, expectedVersion: number, comment?: string): Promise<void>;
  getEvidence(
    draftId: string,
    expectedVersion: number,
    signal?: AbortSignal,
  ): Promise<InternalEvidence | KnowledgeEvidencePreview>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FINGERPRINT = /^[0-9a-f]{64}$/;
const REVIEW_PREFIX = "/internal/n5/reviews";
const QUEUE_READ_TIMEOUT_MS = 15_000;
const AUTOMATIC_REPLIES_PATH = "/internal/n5/automatic-replies";
const SYSTEM_STATUS_PATH = "/internal/n5/system-status";
const languages = new Set<ReplyLanguage>(["zh", "en", "ms"]);
const previewStatuses = new Set<PreviewStatus>([
  "reply_ready",
  "clarification_required",
  "human_required",
]);
const automaticDeliveryStates = new Set<AutomaticDeliveryState>([
  "queued",
  "sending",
  "accepted",
  "delivered",
  "read",
  "failed",
  "uncertain",
  "cancelled",
]);
const componentStatuses = new Set<SystemComponentStatus>([
  "disabled",
  "unready",
  "ready",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" &&
    /(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value));
}

function isLanguage(value: unknown): value is ReplyLanguage {
  return typeof value === "string" && languages.has(value as ReplyLanguage);
}

function parseQueueItem(value: unknown): ReviewQueueItem {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "draftId",
      "conversationId",
      "conversationVersion",
      "customerText",
      "replyLanguage",
      "previewStatus",
      "status",
      "queriedAt",
      "assignedTo",
      "legalHoldActive",
      "createdAt",
    ]) ||
    typeof value.draftId !== "string" || !UUID.test(value.draftId) ||
    typeof value.conversationId !== "string" || !UUID.test(value.conversationId) ||
    !Number.isInteger(value.conversationVersion) || Number(value.conversationVersion) < 1 ||
    typeof value.customerText !== "string" || value.customerText.length < 1 || value.customerText.length > 4_096 ||
    !isLanguage(value.replyLanguage) ||
    typeof value.previewStatus !== "string" || !previewStatuses.has(value.previewStatus as PreviewStatus) ||
    value.status !== "pending_review" ||
    (value.queriedAt !== undefined && !isTimestamp(value.queriedAt)) ||
    (value.assignedTo !== null && (typeof value.assignedTo !== "string" || !UUID.test(value.assignedTo))) ||
    (value.legalHoldActive !== undefined && typeof value.legalHoldActive !== "boolean") ||
    !isTimestamp(value.createdAt)
  ) {
    throw new ReviewApiError("service_unavailable");
  }
  return Object.freeze({
    draftId: value.draftId,
    conversationId: value.conversationId,
    conversationVersion: Number(value.conversationVersion),
    customerText: value.customerText,
    replyLanguage: value.replyLanguage,
    previewStatus: value.previewStatus as PreviewStatus,
    status: "pending_review",
    ...(value.queriedAt === undefined ? {} : { queriedAt: value.queriedAt }),
    assignedTo: value.assignedTo,
    ...(value.legalHoldActive === undefined ? {} : { legalHoldActive: value.legalHoldActive }),
    createdAt: value.createdAt,
  });
}

function parseRoute(value: unknown): PersistedInventoryRoute | ConsultationRoute {
  if (isRecord(value) && value.action === "product_consultation") {
    try { return parseConsultationRequest(value) as ConsultationRoute; }
    catch { throw new ReviewApiError("service_unavailable"); }
  }
  if (!isRecord(value) || !isLanguage(value.replyLanguage)) {
    throw new ReviewApiError("service_unavailable");
  }
  if (value.action === "inventory_search") {
    if (
      !hasOnlyKeys(value, ["action", "products", "replyLanguage"]) ||
      !Array.isArray(value.products) ||
      value.products.length < 1 || value.products.length > 5
    ) {
      throw new ReviewApiError("service_unavailable");
    }
    const products = value.products.map((product) => {
      if (
        !isRecord(product) ||
        !hasOnlyKeys(product, ["keyword"]) ||
        typeof product.keyword !== "string" ||
        product.keyword.length < 2 || product.keyword.length > 80 ||
        product.keyword.trim() !== product.keyword ||
        /\p{C}/u.test(product.keyword)
      ) {
        throw new ReviewApiError("service_unavailable");
      }
      return Object.freeze({ keyword: product.keyword });
    });
    return Object.freeze({
      action: "inventory_search",
      products: Object.freeze(products),
      replyLanguage: value.replyLanguage,
    });
  }
  if (
    (value.action === "too_many_products" || value.action === "unsupported") &&
    hasOnlyKeys(value, ["action", "replyLanguage"])
  ) {
    return Object.freeze({ action: value.action, replyLanguage: value.replyLanguage });
  }
  throw new ReviewApiError("service_unavailable");
}

function parseQueue(value: unknown): readonly ReviewQueueItem[] {
  if (!Array.isArray(value) || value.length > 200) {
    throw new ReviewApiError("service_unavailable");
  }
  return Object.freeze(value.map(parseQueueItem));
}

function parseDetail(value: unknown): ReviewDetail {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "draftId",
      "conversationId",
      "conversationVersion",
      "customerText",
      "replyLanguage",
      "previewStatus",
      "status",
      "queriedAt",
      "assignedTo",
      "legalHoldActive",
      "createdAt",
      "customerMessage",
      "route",
      "factFingerprint",
      "evidence",
      "knowledgeEvidence",
    ]) ||
    typeof value.customerMessage !== "string" ||
    value.customerMessage.length < 1 || value.customerMessage.length > 4_096 ||
    typeof value.factFingerprint !== "string" || !FINGERPRINT.test(value.factFingerprint)
  ) {
    throw new ReviewApiError("service_unavailable");
  }
  const queue = parseQueueItem({
    draftId: value.draftId,
    conversationId: value.conversationId,
    conversationVersion: value.conversationVersion,
    customerText: value.customerText,
    replyLanguage: value.replyLanguage,
    previewStatus: value.previewStatus,
    status: value.status,
    ...(value.queriedAt === undefined ? {} : { queriedAt: value.queriedAt }),
    assignedTo: value.assignedTo,
    ...(value.legalHoldActive === undefined ? {} : { legalHoldActive: value.legalHoldActive }),
    createdAt: value.createdAt,
  });
  const route = parseRoute(value.route);
  if (route.replyLanguage !== queue.replyLanguage) {
    throw new ReviewApiError("service_unavailable");
  }
  let extra: Pick<ReviewDetail, "evidence" | "knowledgeEvidence"> = {};
  try {
    extra = {
      ...(value.evidence === undefined ? {} : { evidence: parseConsultationEvidence(value.evidence) }),
      ...(value.knowledgeEvidence === undefined ? {} : { knowledgeEvidence: value.knowledgeEvidence === null
        ? null : parseKnowledgeEvidencePreview(value.knowledgeEvidence) }),
    };
  } catch { throw new ReviewApiError("service_unavailable"); }
  return Object.freeze({
    ...queue,
    customerMessage: value.customerMessage,
    route,
    factFingerprint: value.factFingerprint,
    ...extra,
  });
}

function parseConversationHistory(value: unknown): ConversationHistoryPage {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ["items", "nextOffset"]) ||
    Object.keys(value).length !== 2 ||
    !Array.isArray(value.items) ||
    value.items.length > 50 ||
    (value.nextOffset !== null &&
      (!Number.isInteger(value.nextOffset) || Number(value.nextOffset) < 1))
  ) {
    throw new ReviewApiError("service_unavailable");
  }
  const items = value.items.map((item) => {
    if (
      !isRecord(item) ||
      !hasOnlyKeys(item, ["id", "direction", "senderKind", "bodyText", "occurredAt"]) ||
      Object.keys(item).length !== 5 ||
      typeof item.id !== "string" || !UUID.test(item.id) ||
      (item.direction !== "inbound" && item.direction !== "outbound") ||
      (item.senderKind !== "customer" && item.senderKind !== "staff" && item.senderKind !== "system") ||
      typeof item.bodyText !== "string" || item.bodyText.length < 1 || item.bodyText.length > 4_096 ||
      !isTimestamp(item.occurredAt)
    ) {
      throw new ReviewApiError("service_unavailable");
    }
    return Object.freeze({
      id: item.id,
      direction: item.direction,
      senderKind: item.senderKind,
      bodyText: item.bodyText,
      occurredAt: item.occurredAt,
    });
  });
  return Object.freeze({
    items: Object.freeze(items),
    nextOffset: value.nextOffset === null ? null : Number(value.nextOffset),
  });
}

function parseAutomaticActivity(value: unknown): AutomaticReplyActivity {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "customerMessage",
      "customerReply",
      "language",
      "queriedAt",
      "deliveryState",
      "investigationStatus",
      "productEvidence",
    ]) ||
    Object.keys(value).length !== (value.productEvidence===undefined?6:7) ||
    typeof value.customerMessage !== "string" || value.customerMessage.length < 1 ||
    value.customerMessage.length > 4_096 ||
    typeof value.customerReply !== "string" || value.customerReply.length < 1 ||
    value.customerReply.length > 4_096 ||
    !isLanguage(value.language) ||
    (value.queriedAt !== null && !isTimestamp(value.queriedAt)) ||
    typeof value.deliveryState !== "string" ||
    !automaticDeliveryStates.has(value.deliveryState as AutomaticDeliveryState) ||
    (value.investigationStatus !== "not_required" && value.investigationStatus !== "required") ||
    (value.investigationStatus === "required") !==
      (value.deliveryState === "failed" || value.deliveryState === "uncertain")
  ) {
    throw new ReviewApiError("service_unavailable");
  }
  const sources=value.productEvidence;
  if(sources!==undefined&&(!Array.isArray(sources)||sources.length>10||sources.some(source=>!isRecord(source)||
    !hasOnlyKeys(source,['source','productName','detail','checkedAt'])||Object.keys(source).length!==4||
      !['AutoCount','SOURCESET','Workbook','Company'].includes(String(source.source))||typeof source.productName!=='string'||!source.productName||source.productName.length>300||
    typeof source.detail!=='string'||!source.detail||source.detail.length>500||!isTimestamp(source.checkedAt))))throw new ReviewApiError('service_unavailable');
  return Object.freeze({
    customerMessage: value.customerMessage,
    customerReply: value.customerReply,
    language: value.language,
    queriedAt: value.queriedAt,
    deliveryState: value.deliveryState as AutomaticDeliveryState,
    investigationStatus: value.investigationStatus,
    ...(sources===undefined?{}:{productEvidence:sources as NonNullable<AutomaticReplyActivity['productEvidence']>}),
  });
}

function parseAutomaticActivities(value: unknown): readonly AutomaticReplyActivity[] {
  if (!Array.isArray(value) || value.length > 200) {
    throw new ReviewApiError("service_unavailable");
  }
  return Object.freeze(value.map(parseAutomaticActivity));
}

function parseSystemStatus(value: unknown): SystemStatus {
  const keys = [
    "api",
    "connector",
    "worker",
    "autoCount",
    "miniMax",
    "supabase",
    "review",
    "humanApprovedSend",
    "automaticSend",
  ] as const;
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [...keys, "knowledge"]) ||
    (Object.keys(value).length !== keys.length && Object.keys(value).length !== keys.length + 1) ||
    (value.knowledge !== undefined && !componentStatuses.has(value.knowledge as SystemComponentStatus)) ||
    keys.some((key) =>
      typeof value[key] !== "string" ||
      !componentStatuses.has(value[key] as SystemComponentStatus))
  ) {
    throw new ReviewApiError("service_unavailable");
  }
  return Object.freeze({
    api: value.api as SystemComponentStatus,
    connector: value.connector as SystemComponentStatus,
    worker: value.worker as SystemComponentStatus,
    autoCount: value.autoCount as SystemComponentStatus,
    miniMax: value.miniMax as SystemComponentStatus,
    supabase: value.supabase as SystemComponentStatus,
    review: value.review as SystemComponentStatus,
    humanApprovedSend: value.humanApprovedSend as SystemComponentStatus,
    automaticSend: value.automaticSend as SystemComponentStatus,
    ...(value.knowledge === undefined ? {} : { knowledge: value.knowledge as SystemComponentStatus }),
  });
}

function parseEvidenceText(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > maximum) {
    throw new ReviewApiError("service_unavailable");
  }
  return value;
}

function parseEvidenceCandidate(value: unknown): InternalEvidenceCandidate {
  if (!isRecord(value) || !hasOnlyKeys(value, ["productCode", "productName", "unit"]) ||
      Object.keys(value).length !== 3) {
    throw new ReviewApiError("service_unavailable");
  }
  return Object.freeze({
    productCode: parseEvidenceText(value.productCode, 128),
    productName: parseEvidenceText(value.productName, 500),
    unit: parseEvidenceText(value.unit, 100),
  });
}

function parseEvidence(value: unknown): InternalEvidence {
  if (!isRecord(value) || !hasOnlyKeys(value, ["source", "items"]) ||
      Object.keys(value).length !== 2 || value.source !== "autocount" ||
      !Array.isArray(value.items) || value.items.length < 1 || value.items.length > 5) {
    throw new ReviewApiError("service_unavailable");
  }
  const items = value.items.map((item): InternalEvidenceItem => {
    if (!isRecord(item)) throw new ReviewApiError("service_unavailable");
    const keyword = parseEvidenceText(item.keyword, 80);
    if (keyword.length < 2) throw new ReviewApiError("service_unavailable");
    if (item.kind === "product_not_found") {
      if (!hasOnlyKeys(item, ["kind", "keyword"]) || Object.keys(item).length !== 2) {
        throw new ReviewApiError("service_unavailable");
      }
      return Object.freeze({ kind: "product_not_found", keyword });
    }
    if (item.kind === "candidates" || item.kind === "too_many_matches") {
      if (!hasOnlyKeys(item, ["kind", "keyword", "candidates"]) ||
          Object.keys(item).length !== 3 || !Array.isArray(item.candidates)) {
        throw new ReviewApiError("service_unavailable");
      }
      const candidates = Object.freeze(item.candidates.map(parseEvidenceCandidate));
      if (
        (item.kind === "candidates" && (candidates.length < 2 || candidates.length > 10)) ||
        (item.kind === "too_many_matches" && candidates.length !== 10)
      ) throw new ReviewApiError("service_unavailable");
      return Object.freeze({ kind: item.kind, keyword, candidates });
    }
    if (
      item.kind !== "inventory" ||
      !hasOnlyKeys(item, [
        "kind", "keyword", "status", "productCode", "productName", "unit",
        "warehouses", "totalBookQuantity", "hasNegativeInventory", "queriedAt",
      ]) || Object.keys(item).length !== 10 ||
      (item.status !== "inventory_ready" && item.status !== "inventory_empty" &&
        item.status !== "inventory_negative") ||
      !Array.isArray(item.warehouses) || item.warehouses.length < 1 || item.warehouses.length > 200 ||
      typeof item.hasNegativeInventory !== "boolean" || !isTimestamp(item.queriedAt)
    ) throw new ReviewApiError("service_unavailable");
    const warehouses = Object.freeze(item.warehouses.map((warehouse) => {
      if (!isRecord(warehouse) ||
          !hasOnlyKeys(warehouse, ["warehouseCode", "warehouseName", "bookQuantity"]) ||
          Object.keys(warehouse).length !== 3) throw new ReviewApiError("service_unavailable");
      return Object.freeze({
        warehouseCode: parseEvidenceText(warehouse.warehouseCode, 128),
        warehouseName: parseEvidenceText(warehouse.warehouseName, 500),
        bookQuantity: parseEvidenceText(warehouse.bookQuantity, 100),
      });
    }));
    if ((item.status === "inventory_negative") !== item.hasNegativeInventory) {
      throw new ReviewApiError("service_unavailable");
    }
    return Object.freeze({
      kind: "inventory",
      keyword,
      status: item.status,
      productCode: parseEvidenceText(item.productCode, 128),
      productName: parseEvidenceText(item.productName, 500),
      unit: parseEvidenceText(item.unit, 100),
      warehouses,
      totalBookQuantity: parseEvidenceText(item.totalBookQuantity, 100),
      hasNegativeInventory: item.hasNegativeInventory,
      queriedAt: item.queriedAt,
    });
  });
  return Object.freeze({ source: "autocount", items: Object.freeze(items) });
}

function isAbort(error: unknown): boolean {
  return isRecord(error) && error.name === "AbortError";
}

function mapStatus(status: number): ReviewApiErrorCategory {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 400) return "invalid_request";
  if (status === 503) return "source_unavailable";
  return "service_unavailable";
}

function validDraftId(draftId: string): void {
  if (!UUID.test(draftId)) throw new ReviewApiError("invalid_request");
}

function validExpectedVersion(expectedVersion: number): void {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new ReviewApiError("invalid_request");
  }
}

export function createReviewApi(options: {
  readonly getAccessToken: () => string | undefined;
  readonly handleUnauthorized: () => Promise<void>;
  readonly fetcher?: typeof fetch;
}): ReviewApi {
  const fetcher = options.fetcher ?? fetch;

  async function request(
    path: string,
    init: {
      readonly method?: "GET" | "POST";
      readonly body?: string;
      readonly signal?: AbortSignal;
      readonly allowConflictResponse?: boolean;
    },
  ): Promise<unknown> {
    const accessToken = options.getAccessToken();
    if (!accessToken || /\s/.test(accessToken)) {
      await options.handleUnauthorized();
      throw new ReviewApiError("unauthorized");
    }
    let response: Response;
    try {
      response = await fetcher(path, {
        method: init.method ?? "GET",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${accessToken}`,
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(init.body === undefined ? {} : { body: init.body }),
        ...(init.signal === undefined ? {} : { signal: init.signal }),
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new ReviewApiError("network");
    }
    if (response.status === 401) {
      await options.handleUnauthorized();
      throw new ReviewApiError("unauthorized");
    }
    if (!response.ok && !(init.allowConflictResponse && response.status === 409)) {
      throw new ReviewApiError(mapStatus(response.status));
    }
    try {
      return await response.json();
    } catch {
      throw new ReviewApiError("service_unavailable");
    }
  }

  async function readWithDeadline(path: string, signal?: AbortSignal): Promise<unknown> {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
      const timeout = setTimeout(abort, QUEUE_READ_TIMEOUT_MS);
      try {
        controller.signal.throwIfAborted();
        return await request(path, { signal: controller.signal });
      } catch (error) {
        if (signal?.aborted) controller.signal.throwIfAborted();
        if (controller.signal.aborted) throw new ReviewApiError("network");
        throw error;
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
      }
  }

  return Object.freeze({
    async list(signal?: AbortSignal) {
      return parseQueue(await readWithDeadline(REVIEW_PREFIX, signal));
    },
    async listAutomaticReplies(signal?: AbortSignal) {
      return parseAutomaticActivities(await readWithDeadline(AUTOMATIC_REPLIES_PATH, signal));
    },
    async getSystemStatus(signal?: AbortSignal) {
      return parseSystemStatus(await request(SYSTEM_STATUS_PATH, {
        ...(signal === undefined ? {} : { signal }),
      }));
    },
    async get(draftId: string, signal?: AbortSignal) {
      validDraftId(draftId);
      return parseDetail(await request(`${REVIEW_PREFIX}/${draftId}`, {
        ...(signal === undefined ? {} : { signal }),
      }));
    },
    async customerIdentity(draftId:string,signal?:AbortSignal){
      validDraftId(draftId);
      const value=await request(`${REVIEW_PREFIX}/${draftId}/customer-identity`,{...(signal===undefined?{}:{signal})});
      if(!isRecord(value)||Object.keys(value).length!==1||!("identity" in value))throw new ReviewApiError("service_unavailable");
      if(value.identity===null)return null;
      const parsed=customerIdentitySummarySchema.safeParse(value.identity);if(!parsed.success)throw new ReviewApiError("service_unavailable");return parsed.data;
    },
    async confirmCustomerBinding(input:ConfirmBindingInput){
      const parsed=confirmBindingInputSchema.safeParse(input);if(!parsed.success)throw new ReviewApiError("invalid_request");
      const {draftId,...body}=parsed.data;
      const value=await request(`${REVIEW_PREFIX}/${draftId}/customer-identity/confirm`,{method:"POST",body:JSON.stringify(body)});
      if(!isRecord(value)||Object.keys(value).length!==1||!(["confirmed","stale","binding_conflict"] as unknown[]).includes(value.status))throw new ReviewApiError("service_unavailable");
      return value.status as "confirmed"|"stale"|"binding_conflict";
    },
    async history(draftId: string, offset = 0, signal?: AbortSignal) {
      validDraftId(draftId);
      if (!Number.isInteger(offset) || offset < 0 || offset > 99_999_999) {
        throw new ReviewApiError("invalid_request");
      }
      const suffix = offset === 0 ? "" : `/${offset}`;
      return parseConversationHistory(await request(
        `${REVIEW_PREFIX}/${draftId}/history${suffix}`,
        { ...(signal === undefined ? {} : { signal }) },
      ));
    },
    async requery(draftId: string, expectedVersion: number) {
      validDraftId(draftId);
      validExpectedVersion(expectedVersion);
      return parseDetail(await request(`${REVIEW_PREFIX}/${draftId}/requery`, {
        method: "POST",
        body: JSON.stringify({ expectedConversationVersion: expectedVersion }),
      }));
    },
    async approve(draftId: string, expectedVersion: number) {
      validDraftId(draftId);
      validExpectedVersion(expectedVersion);
      const value = await request(`${REVIEW_PREFIX}/${draftId}/approve`, {
        method: "POST",
        body: JSON.stringify({ expectedConversationVersion: expectedVersion }),
        allowConflictResponse: true,
      });
      if (isRecord(value) && hasOnlyKeys(value, ["error"]) && value.error === "conflict") {
        throw new ReviewApiError("conflict");
      }
      if (
        isRecord(value) && value.status === "queued" &&
        hasOnlyKeys(value, ["status", "deliveryId"]) &&
        typeof value.deliveryId === "string" && UUID.test(value.deliveryId)
      ) return Object.freeze({ status: "queued" as const, deliveryId: value.deliveryId });
      if (
        isRecord(value) && value.status === "stale" &&
        hasOnlyKeys(value, ["status", "replacementDraftId"]) &&
        typeof value.replacementDraftId === "string" && UUID.test(value.replacementDraftId)
      ) {
        return Object.freeze({
          status: "stale" as const,
          replacementDraftId: value.replacementDraftId,
        });
      }
      throw new ReviewApiError("service_unavailable");
    },
    async reject(draftId: string, expectedVersion: number, comment?: string) {
      validDraftId(draftId);
      validExpectedVersion(expectedVersion);
      const value = await request(`${REVIEW_PREFIX}/${draftId}/reject`, {
        method: "POST",
        body: JSON.stringify({
          expectedConversationVersion: expectedVersion,
          ...(comment === undefined ? {} : { comment }),
        }),
      });
      if (!isRecord(value) || !hasOnlyKeys(value, ["status"]) || value.status !== "rejected") {
        throw new ReviewApiError("service_unavailable");
      }
    },
    async getEvidence(draftId: string, expectedVersion: number, signal?: AbortSignal) {
      validDraftId(draftId);
      validExpectedVersion(expectedVersion);
      const value = await request(`${REVIEW_PREFIX}/${draftId}/evidence`, {
        method: "POST",
        body: JSON.stringify({ expectedConversationVersion: expectedVersion }),
        ...(signal === undefined ? {} : { signal }),
      });
      if (isRecord(value) && "replyKind" in value) {
        try { return parseKnowledgeEvidencePreview(value); }
        catch { throw new ReviewApiError("service_unavailable"); }
      }
      return parseEvidence(value);
    },
  });
}
