import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { parseKnowledgeEvidencePreview, type KnowledgeEvidencePreview, type PublicFact } from "../../product-knowledge/src/contracts.js";
import type { ProductKnowledgeStore } from "../../product-knowledge/src/product-knowledge-store.js";

import { z } from "zod";

import {
  ReviewAuthError,
  type ReviewActor,
  type ReviewAuthenticator,
} from "../../review-auth/src/supabase-review-auth.js";
import {
  parseAutomaticReplyActivities,
  parseConversationHistoryPage,
  parseReviewDetail,
  parseReviewQueueItems,
  parseSystemStatus,
  type AutomaticReplyActivity,
  type ConversationHistoryPage,
  type ReviewDetail,
  type ReviewQueueItem,
  type SystemStatus,
} from "../../review-store/src/contracts.js";
import {
  ReviewStoreError,
  type ReviewStore,
} from "../../review-store/src/supabase-review-store.js";
import type { CustomerInventoryRouteExecutor } from "../../inventory-agent/src/customer-inventory-preview.js";
import type { InventoryDraftHandler } from "../../inventory-agent/src/inventory-orchestrator.js";
import type { ReplyEvidenceValidator } from "../../product-knowledge/src/reply-evidence-validator.js";
import {
  applyProductKnowledgeRoutingPolicy,
  needsProductConversationContext,
} from "../../inventory-agent/src/product-knowledge-intent.js";
import { formatMalaysiaQueryTime } from "../../inventory-agent/src/customer-inventory-renderer.js";
import {
  createInternalInventoryEvidenceService,
  InternalInventoryEvidenceError,
  type InternalEvidence,
} from "./internal-inventory-evidence.js";

export type ReviewServiceErrorCategory =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid_request"
  | "source_unavailable"
  | "service_unavailable";

export class ReviewServiceError extends Error {
  constructor(readonly category: ReviewServiceErrorCategory) {
    super(category);
    this.name = "ReviewServiceError";
  }
}

export interface ReviewService {
  list(accessToken: string): Promise<readonly ReviewQueueItem[]>;
  listAutomaticReplies(accessToken: string): Promise<readonly AutomaticReplyActivity[]>;
  systemStatus(
    accessToken: string,
    readStatus: () => unknown | Promise<unknown>,
  ): Promise<SystemStatus>;
  get(accessToken: string, draftId: string): Promise<ReviewDetail>;
  history(accessToken: string, draftId: string, offset: number): Promise<ConversationHistoryPage>;
  requery(accessToken: string, input: {
    readonly draftId: string;
    readonly expectedConversationVersion: number;
  }): Promise<ReviewDetail>;
  approve(accessToken: string, input: {
    readonly draftId: string;
    readonly expectedConversationVersion: number;
  }): Promise<
    | { readonly status: "queued"; readonly deliveryId: string }
    | { readonly status: "stale"; readonly replacementDraftId: string }
  >;
  reject(accessToken: string, input: {
    readonly draftId: string;
    readonly expectedConversationVersion: number;
    readonly comment?: string;
  }): Promise<{ readonly status: "rejected" }>;
  evidence(accessToken: string, input: {
    readonly draftId: string;
    readonly expectedConversationVersion: number;
  }): Promise<InternalEvidence | KnowledgeEvidencePreview>;
}

const requeryInput = z.object({
  draftId: z.uuid(),
  expectedConversationVersion: z.number().int().positive(),
}).strict();
const rejectInput = requeryInput.extend({
  comment: z.string().min(1).max(1_000).refine((value) => value.trim() === value).optional(),
}).strict();
const execution = z.object({
  response: z.object({
    status: z.enum(["reply_ready", "clarification_required", "human_required"]),
    customerText: z.string().min(1).max(4_096),
    replyLanguage: z.enum(["zh", "en", "ms"]),
    requiresHumanApproval: z.literal(true),
    delivery: z.literal("local_only"),
    queriedAt: z.iso.datetime({ offset: true }).optional(),
  }).strict(),
  factFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

function mapAuthError(error: unknown): never {
  if (error instanceof ReviewAuthError) {
    if (error.category === "unauthorized") throw new ReviewServiceError("unauthorized");
    if (error.category === "forbidden") throw new ReviewServiceError("forbidden");
  }
  throw new ReviewServiceError("service_unavailable");
}

function mapStoreError(error: unknown): never {
  if (error instanceof ReviewStoreError) {
    if (error.category === "conflict") throw new ReviewServiceError("conflict");
    if (error.category === "forbidden") throw new ReviewServiceError("forbidden");
    if (error.category === "not_found") throw new ReviewServiceError("not_found");
  }
  throw new ReviewServiceError("service_unavailable");
}

function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ReviewServiceError("invalid_request");
  return parsed.data;
}

function sameFingerprint(left: string, right: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(left) || !/^[0-9a-f]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

function withoutQueryTime(text: string, queriedAt?: string): string {
  if (!queriedAt) return text;
  const displayTime = formatMalaysiaQueryTime(queriedAt);
  return text.split(displayTime).join("<query-time>");
}

function sameCustomerTextExceptTime(
  oldText: string,
  oldTime: string | undefined,
  nextText: string,
  nextTime: string | undefined,
): boolean {
  return withoutQueryTime(oldText, oldTime) === withoutQueryTime(nextText, nextTime);
}

export function createReviewService(options: {
  readonly authenticator: ReviewAuthenticator;
  readonly store: ReviewStore;
  readonly routeExecutor: CustomerInventoryRouteExecutor;
  readonly inventoryHandler?: InventoryDraftHandler;
  readonly evidenceValidator?: ReplyEvidenceValidator;
  readonly knowledgeStore?: ProductKnowledgeStore;
  readonly isKnowledgeReady?: () => boolean;
  readonly approvedSendAllowedJids?: readonly string[];
}): ReviewService {
  async function authenticate(accessToken: string): Promise<ReviewActor> {
    try {
      return await options.authenticator.authenticate(accessToken);
    } catch (error) {
      return mapAuthError(error);
    }
  }

  async function replaceGrounded(actor: ReviewActor, accessToken: string, current: ReviewDetail): Promise<ReviewDetail> {
    if (!options.evidenceValidator || !options.store.replaceGroundedPreview || !current.evidence) {
      throw new ReviewServiceError("service_unavailable");
    }
    let next;
    try { next = await options.evidenceValidator.refresh(current.evidence,{customerMessage:current.customerMessage}); }
    catch { throw new ReviewServiceError("source_unavailable"); }
    if (next.response.replyLanguage !== current.replyLanguage) throw new ReviewServiceError("source_unavailable");
    try {
      return withKnowledgeEvidence(actor, parseReviewDetail(await options.store.replaceGroundedPreview(actor, accessToken, {
        draftId: current.draftId, expectedConversationVersion: current.conversationVersion,
        route: next.evidence.request, evidence: next.evidence, previewStatus: next.response.status,
        customerText: next.response.customerText, factFingerprint: next.factFingerprint,
        ...(next.response.queriedAt === undefined ? {} : { queriedAt: next.response.queriedAt }),
      })));
    } catch (error) { return mapStoreError(error); }
  }

  async function withKnowledgeEvidence(actor: ReviewActor, detail: ReviewDetail): Promise<ReviewDetail> {
    if (!detail.evidence) return detail;
    if (detail.evidence.schemaVersion === 3) return parseReviewDetail({...detail, knowledgeEvidence: null});
    if (detail.evidence.schemaVersion === 2 || detail.evidence.schemaVersion===8) {
      if (!options.store.loadKnowledgeTemplateFallback) return parseReviewDetail({...detail, knowledgeEvidence: null});
      const snapshot = detail.evidence.schemaVersion===8?detail.evidence.knowledge:detail.evidence;
      try {
        const templateFallback = await options.store.loadKnowledgeTemplateFallback(actor, detail.draftId);
        const times = snapshot.products.map(product => product.source.queriedAt).sort((a, b) => new Date(b).getTime() - new Date(a).getTime());
        const names = detail.evidence.schemaVersion===8 ? detail.evidence.knowledgeNames : snapshot.candidates;
        const products = snapshot.products.flatMap(product => {
          const named = names.find(row => row.productId === product.productId);
          return named && product.facts.length > 0 ? [{publicName:named.publicName,source:product.source.kind,queriedAt:product.source.queriedAt}] : [];
        });
        return parseReviewDetail({...detail, knowledgeEvidence: parseKnowledgeEvidencePreview({
          replyKind: snapshot.replyKind, publicFacts: snapshot.products.flatMap(product => product.facts), missing: snapshot.missing,
          ...(products.length ? {products} : {}),
          templateFallback, queriedAt: snapshot.queriedAt ?? times[0] ?? null, validatedAt: detail.validatedAt ?? null,
        })});
      } catch { return parseReviewDetail({...detail, knowledgeEvidence: null}); }
    }
    if (!options.knowledgeStore || options.isKnowledgeReady?.() !== true || !options.store.loadKnowledgeTemplateFallback) {
      return parseReviewDetail({ ...detail, knowledgeEvidence: null });
    }
    const snapshot = detail.evidence;
    const publicFacts: PublicFact[] = [];
    let sourceUnavailable = false;
    try {
      const templateFallback = await options.store.loadKnowledgeTemplateFallback(actor, detail.draftId);
      for (const saved of snapshot.products) {
        const product = await options.knowledgeStore.getPublished(saved.productId, snapshot.locale);
        const selected = saved.factIds.map(id => product?.article?.facts.find(fact => fact.factId === id));
        const digest = createHash("sha256").update(JSON.stringify(selected), "utf8").digest("hex");
        const matches = product?.profile.state === "active" && product.profile.id === saved.productId &&
          product.profile.profileVersion === saved.profileVersion && (product.article?.articleId ?? null) === saved.articleId &&
          (product.article?.version ?? null) === saved.articleVersion && digest === saved.factHash;
        sourceUnavailable ||= !matches;
        for (const fact of selected) {
          if (matches && fact) publicFacts.push(fact);
        }
      }
      return parseReviewDetail({ ...detail, knowledgeEvidence: parseKnowledgeEvidencePreview({
        replyKind: snapshot.replyKind, publicFacts, missing: [...new Set([...snapshot.missing, ...(sourceUnavailable ? ["source_unavailable"] : [])])],
        templateFallback, queriedAt: snapshot.queriedAt, validatedAt: detail.validatedAt ?? null,
      }) });
    } catch { return parseReviewDetail({ ...detail, knowledgeEvidence: null }); }
  }

  async function approveGrounded(actor: ReviewActor, accessToken: string, current: ReviewDetail) {
    if (!options.evidenceValidator || !options.store.approveGroundedDraft || !current.evidence) {
      throw new ReviewServiceError("service_unavailable");
    }
    let validation;
    try { validation = await options.evidenceValidator.validate(current.evidence); }
    catch { throw new ReviewServiceError("source_unavailable"); }
    if (validation.status === "unavailable") throw new ReviewServiceError("source_unavailable");
    if (validation.status !== "valid" || !sameFingerprint(current.factFingerprint, validation.factFingerprint)) {
      const replacement = await replaceGrounded(actor, accessToken, current);
      return { status: "stale" as const, replacementDraftId: replacement.draftId };
    }
    try {
      const approved = await options.store.approveGroundedDraft(actor, {
        draftId: current.draftId, expectedConversationVersion: current.conversationVersion,
        expectedFactFingerprint: current.factFingerprint, validatedAt: validation.validatedAt,
        allowedJids: options.approvedSendAllowedJids ?? [],
      });
      return { status: "queued" as const, deliveryId: approved.deliveryId };
    } catch (error) { return mapStoreError(error); }
  }

  return Object.freeze({
    async list(accessToken: string) {
      const actor = await authenticate(accessToken);
      try {
        return parseReviewQueueItems(await options.store.listPending(actor, accessToken));
      } catch (error) {
        return mapStoreError(error);
      }
    },

    async listAutomaticReplies(accessToken: string) {
      const actor = await authenticate(accessToken);
      try {
        return parseAutomaticReplyActivities(
          await options.store.listAutomaticReplies(actor, accessToken),
        );
      } catch (error) {
        return mapStoreError(error);
      }
    },

    async systemStatus(accessToken: string, readStatus: () => unknown | Promise<unknown>) {
      await authenticate(accessToken);
      try {
        return parseSystemStatus(await readStatus());
      } catch {
        throw new ReviewServiceError("service_unavailable");
      }
    },

    async get(accessToken: string, draftId: string) {
      const actor = await authenticate(accessToken);
      try {
        return withKnowledgeEvidence(actor, parseReviewDetail(await options.store.getDetail(actor, accessToken, draftId)));
      } catch (error) {
        return mapStoreError(error);
      }
    },

    async history(accessToken: string, draftId: string, offset: number) {
      const actor = await authenticate(accessToken);
      if (!z.uuid().safeParse(draftId).success ||
        !Number.isInteger(offset) || offset < 0 || offset > 99_999_999) {
        throw new ReviewServiceError("invalid_request");
      }
      try {
        return parseConversationHistoryPage(
          await options.store.getHistory(actor, accessToken, draftId, offset),
        );
      } catch (error) {
        return mapStoreError(error);
      }
    },

    async requery(accessToken: string, inputValue: unknown) {
      const actor = await authenticate(accessToken);
      const input = parseInput(requeryInput, inputValue);
      let current: ReviewDetail;
      try {
        current = parseReviewDetail(
          await options.store.getDetail(actor, accessToken, input.draftId),
        );
      } catch (error) {
        return mapStoreError(error);
      }
      if (current.conversationVersion !== input.expectedConversationVersion) {
        throw new ReviewServiceError("conflict");
      }
      const effectiveRoute = applyProductKnowledgeRoutingPolicy(
        current.route,
        current.customerMessage,
      );
      const routeChanged = effectiveRoute.action !== current.route.action;
      if (current.evidence !== undefined) return replaceGrounded(actor, accessToken, current);
      if (effectiveRoute.action === "product_consultation") {
        throw new ReviewServiceError("service_unavailable");
      }

      let next: z.infer<typeof execution>;
      try {
        const context = needsProductConversationContext(current.customerMessage)
          ? Object.freeze({
              recentCustomerVisibleReplies:
                await options.store.loadRecentCustomerVisibleReplies({
                  kind: "conversation",
                  conversationId: current.conversationId,
                  before: current.createdAt,
                }),
            })
          : undefined;
        next = execution.parse(context === undefined
          ? await options.routeExecutor.execute(
              effectiveRoute,
              randomUUID(),
              current.customerMessage,
            )
          : await options.routeExecutor.execute(
              effectiveRoute,
              randomUUID(),
              current.customerMessage,
              context,
            ));
      } catch {
        throw new ReviewServiceError("source_unavailable");
      }
      if (next.response.replyLanguage !== current.route.replyLanguage) {
        throw new ReviewServiceError("source_unavailable");
      }

      const unchanged = !routeChanged &&
        sameFingerprint(current.factFingerprint, next.factFingerprint) &&
        sameCustomerTextExceptTime(
          current.customerText,
          current.queriedAt,
          next.response.customerText,
          next.response.queriedAt,
        );
      try {
        if (unchanged) {
          return parseReviewDetail(await options.store.refresh(actor, accessToken, {
            draftId: current.draftId,
            expectedConversationVersion: input.expectedConversationVersion,
            expectedFactFingerprint: current.factFingerprint,
            customerText: next.response.customerText,
            ...(next.response.queriedAt === undefined ? {} : { queriedAt: next.response.queriedAt }),
          }));
        }
        return parseReviewDetail(await options.store.replaceStale(actor, accessToken, {
          draftId: current.draftId,
          expectedConversationVersion: input.expectedConversationVersion,
          route: effectiveRoute,
          previewStatus: next.response.status,
          customerText: next.response.customerText,
          factFingerprint: next.factFingerprint,
          ...(next.response.queriedAt === undefined ? {} : { queriedAt: next.response.queriedAt }),
        }));
      } catch (error) {
        return mapStoreError(error);
      }
    },

    async reject(accessToken: string, inputValue: unknown) {
      const actor = await authenticate(accessToken);
      const input = parseInput(rejectInput, inputValue);
      try {
        return await options.store.reject(actor, {
          draftId: input.draftId,
          expectedConversationVersion: input.expectedConversationVersion,
          ...(input.comment === undefined ? {} : { comment: input.comment }),
        });
      } catch (error) {
        return mapStoreError(error);
      }
    },

    async approve(accessToken: string, inputValue: unknown) {
      const actor = await authenticate(accessToken);
      const input = parseInput(requeryInput, inputValue);
      let current: ReviewDetail;
      try {
        current = parseReviewDetail(
          await options.store.getDetail(actor, accessToken, input.draftId),
        );
      } catch (error) {
        return mapStoreError(error);
      }
      if (current.conversationVersion !== input.expectedConversationVersion) {
        throw new ReviewServiceError("conflict");
      }
      const effectiveRoute = applyProductKnowledgeRoutingPolicy(
        current.route,
        current.customerMessage,
      );
      const routeChanged = effectiveRoute.action !== current.route.action;
      if (current.evidence !== undefined) return approveGrounded(actor, accessToken, current);
      if (effectiveRoute.action === "product_consultation" || current.queriedAt === undefined) {
        throw new ReviewServiceError("service_unavailable");
      }

      let next: z.infer<typeof execution>;
      try {
        const context = needsProductConversationContext(current.customerMessage)
          ? Object.freeze({
              recentCustomerVisibleReplies:
                await options.store.loadRecentCustomerVisibleReplies({
                  kind: "conversation",
                  conversationId: current.conversationId,
                  before: current.createdAt,
                }),
            })
          : undefined;
        next = execution.parse(context === undefined
          ? await options.routeExecutor.execute(
              effectiveRoute,
              randomUUID(),
              current.customerMessage,
            )
          : await options.routeExecutor.execute(
              effectiveRoute,
              randomUUID(),
              current.customerMessage,
              context,
            ));
      } catch {
        throw new ReviewServiceError("source_unavailable");
      }
      if (
        next.response.replyLanguage !== current.route.replyLanguage ||
        next.response.queriedAt === undefined
      ) throw new ReviewServiceError("source_unavailable");

      const unchanged = !routeChanged &&
        sameFingerprint(current.factFingerprint, next.factFingerprint) &&
        sameCustomerTextExceptTime(
          current.customerText,
          current.queriedAt,
          next.response.customerText,
          next.response.queriedAt,
        );
      if (!unchanged) {
        try {
          const replacement = parseReviewDetail(await options.store.replaceStale(
            actor,
            accessToken,
            {
              draftId: current.draftId,
              expectedConversationVersion: input.expectedConversationVersion,
              route: effectiveRoute,
              previewStatus: next.response.status,
              customerText: next.response.customerText,
              factFingerprint: next.factFingerprint,
              queriedAt: next.response.queriedAt,
            },
          ));
          return { status: "stale" as const, replacementDraftId: replacement.draftId };
        } catch (error) {
          return mapStoreError(error);
        }
      }

      try {
        const approved = await options.store.approveInventoryDraft(actor, {
          draftId: current.draftId,
          expectedConversationVersion: input.expectedConversationVersion,
          expectedFactFingerprint: current.factFingerprint,
          refreshedContent: current.customerText,
          refreshedQueriedAt: current.queriedAt,
          allowedJids: options.approvedSendAllowedJids ?? [],
        });
        return { status: "queued" as const, deliveryId: approved.deliveryId };
      } catch (error) {
        return mapStoreError(error);
      }
    },

    async evidence(accessToken: string, inputValue: unknown) {
      const actor = await authenticate(accessToken);
      let current: ReviewDetail | undefined;
      if (options.knowledgeStore || options.evidenceValidator) {
        const parsed = requeryInput.safeParse(inputValue);
        if (!parsed.success) throw new ReviewServiceError("invalid_request");
        try { current = parseReviewDetail(await options.store.getDetail(actor, accessToken, parsed.data.draftId)); }
        catch (error) { return mapStoreError(error); }
        if (current.conversationVersion !== parsed.data.expectedConversationVersion) throw new ReviewServiceError("conflict");
        if (current.evidence) {
          const projection = (await withKnowledgeEvidence(actor, current)).knowledgeEvidence;
          if (!projection) throw new ReviewServiceError("source_unavailable");
          return projection;
        }
      }
      if (!options.inventoryHandler) throw new ReviewServiceError("source_unavailable");
      const evidenceService = createInternalInventoryEvidenceService({
        inventoryHandler: options.inventoryHandler,
        async loadCurrentReview(currentActor, draftId) {
          if (current) return current;
          try {
            return parseReviewDetail(
              await options.store.getDetail(currentActor, accessToken, draftId),
            );
          } catch (error) {
            return mapStoreError(error);
          }
        },
      });
      try {
        return await evidenceService.load(actor, inputValue as {
          readonly draftId: string;
          readonly expectedConversationVersion: number;
        });
      } catch (error) {
        if (error instanceof ReviewServiceError) throw error;
        if (error instanceof InternalInventoryEvidenceError) {
          throw new ReviewServiceError(error.category);
        }
        throw new ReviewServiceError("source_unavailable");
      }
    },
  });
}
