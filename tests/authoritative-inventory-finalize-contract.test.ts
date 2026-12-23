import {describe, expect, it, vi} from "vitest";
import {parseFinalizeAuthoritativeInventoryPreviewInput, parseFinalizeAutomaticAuthoritativeInventoryPreviewInput, parseReplaceGroundedPreviewInput, parseReviewDetail,
  ReviewContractError} from "../packages/review-store/src/contracts.js";
import {fingerprintInventoryEvidence} from "../packages/product-knowledge/src/reply-facts.js";
import {createSupabaseReviewStore} from "../packages/review-store/src/supabase-review-store.js";
import type {SupabaseReviewClients} from "../packages/review-store/src/supabase-clients.js";
import {createReviewApi} from "../apps/review-ui/src/api/review-api.js";

const at = "2026-10-23T04:00:00Z";
const jid = "12025550111@s.whatsapp.net";
const name = "Fictional Glow 20gm";
const route = {action: "product_consultation" as const, replyLanguage: "en" as const,
  products: [{keyword: name, reference: null, intents: ["inventory" as const]}], needs: []};
const evidence = {schemaVersion: 3 as const, replyKind: "inventory" as const, locale: "en" as const,
  conversationVersion: 2, request: route, results: [{source: "autocount" as const, kind: "resolved" as const,
    keyword: name, observedAt: at, product: {productCode: "PRIVATE-1", productName: name, unit: "Tube", active: true as const},
    total: "12", queriedAt: at, stockFingerprint: "a".repeat(64)}], missing: [], queriedAt: at};
const usage = {promptTokens: 8, completionTokens: 5, totalTokens: 13};
const base = {requestId: "00000000-0000-4000-8000-000000000001", channelMessageId: "fictional-inbound",
  authorizationJid: jid, chatJid: jid, bodyText: `Stock for ${name}?`, occurredAt: at,
  route, model: "MiniMax-M3" as const, promptVersion: "pk-consult-route-v2" as const, latencyMs: 1, usage,
  preview: {status: "reply_ready" as const, customerText: `${name}: 12 Tube`, replyLanguage: "en" as const,
    requiresHumanApproval: true as const, delivery: "local_only" as const, queriedAt: at},
  factFingerprint: fingerprintInventoryEvidence(evidence), decision: "human_review" as const,
  expectedConversationVersion: 2, evidence, modelAttempts: [{phase: "route" as const,
    promptVersion: "pk-consult-route-v2" as const, status: "completed" as const, usage, latencyMs: 1,
    errorCategory: null}]};

describe("closed AutoCount v3 finalization input", () => {
  it("decodes a v3 detail at the Review Desk API boundary", async () => {
    const detail = {draftId: "00000000-0000-4000-8000-000000000005",
      conversationId: "00000000-0000-4000-8000-000000000004", conversationVersion: 2,
      customerText: base.preview.customerText, customerMessage: base.bodyText,
      replyLanguage: "en", previewStatus: "reply_ready", status: "pending_review",
      createdAt: at, queriedAt: at, assignedTo: null, route, factFingerprint: base.factFingerprint,
      evidence};
    const api = createReviewApi({getAccessToken: () => "fictional-token", handleUnauthorized: async () => {},
      fetcher: async () => new Response(JSON.stringify(detail), {status: 200})});
    await expect(api.get(detail.draftId)).resolves.toMatchObject({evidence: {schemaVersion: 3}});
  });
  it("decodes a retained v3 draft for the employee review page", () => {
    expect(parseReviewDetail({draftId: "00000000-0000-4000-8000-000000000005",
      conversationId: "00000000-0000-4000-8000-000000000004", conversationVersion: 2,
      customerText: base.preview.customerText, customerMessage: base.bodyText,
      replyLanguage: "en", previewStatus: "reply_ready", status: "pending_review",
      createdAt: at, queriedAt: at, assignedTo: null, route, factFingerprint: base.factFingerprint,
      evidence})).toMatchObject({evidence: {schemaVersion: 3}});
  });
  it("accepts a fresh, fingerprinted v3 replacement for human review", () => {
    expect(parseReplaceGroundedPreviewInput({draftId: "00000000-0000-4000-8000-000000000005",
      expectedConversationVersion: 2, route, evidence, previewStatus: "reply_ready",
      customerText: base.preview.customerText, factFingerprint: base.factFingerprint, queriedAt: at}))
      .toMatchObject({evidence: {schemaVersion: 3}});
  });
  it("accepts one route attempt with an independently hashed AutoCount identity", () => {
    expect(parseFinalizeAuthoritativeInventoryPreviewInput(base)).toMatchObject({evidence: {schemaVersion: 3},
      factFingerprint: base.factFingerprint});
  });
  it("accepts a deterministic zero-model route only with zero model accounting", () => {
    expect(parseFinalizeAuthoritativeInventoryPreviewInput({...base, model: null, usage: null, latencyMs: 0,
      modelAttempts: []})).toMatchObject({model: null, modelAttempts: []});
  });
  it.each([
    {factFingerprint: "f".repeat(64)}, {expectedConversationVersion: 3},
    {preview: {...base.preview, status: "clarification_required"}},
    {model: null, usage, modelAttempts: []},
    {modelAttempts: [...base.modelAttempts, {phase: "organize", promptVersion: "pk-public-organize-v2",
      status: "completed", usage, latencyMs: 1, errorCategory: null}]},
    {evidence: {...evidence, schemaVersion: 2}},
    {unknown: "field"},
  ])("rejects altered fingerprint, generation, status, model accounting, version or extra fields", change => {
    expect(() => parseFinalizeAuthoritativeInventoryPreviewInput({...base, ...change})).toThrow(ReviewContractError);
  });
  it("uses the guarded consultation RPC and rejects a delivery from the human-only method", async () => {
    const response: {conversation_id: string; draft_id: string; delivery_id: string | null;
      duplicate: boolean; review_status: string} = {conversation_id: "00000000-0000-4000-8000-000000000004",
      draft_id: "00000000-0000-4000-8000-000000000005", delivery_id: null,
      duplicate: false, review_status: "pending_review"};
    const rpc = vi.fn(async () => ({data: [response], error: null}));
    const store = createSupabaseReviewStore({clients: {serviceClient: {rpc}} as unknown as SupabaseReviewClients});
    expect(await store.finalizeAuthoritativeInventoryPreview!(base)).toMatchObject({reviewStatus: "pending_review"});
    expect(rpc).toHaveBeenCalledWith("pk_finalize_consultation_preview", {p_input: base});
    response.delivery_id = "00000000-0000-4000-8000-000000000006";
    await expect(store.finalizeAuthoritativeInventoryPreview!(base)).rejects.toThrow();
  });
  it("accepts only a fresh, fully checked automatic v3 contract", () => {
    const input = {...base, decision: "automatic" as const, automaticAllowedJids: [jid],
      armObservedAt: at, freshnessCutoff: "2026-10-23T03:58:00Z", dailyLimit: "unlimited" as const,
      policyVersion: "grounded-auto-v1" as const};
    expect(parseFinalizeAutomaticAuthoritativeInventoryPreviewInput(input)).toMatchObject({decision: "automatic"});
    expect(() => parseFinalizeAutomaticAuthoritativeInventoryPreviewInput({...input, factFingerprint: "f".repeat(64)}))
      .toThrow(ReviewContractError);
    expect(() => parseFinalizeAutomaticAuthoritativeInventoryPreviewInput({...input, automaticAllowedJids: []}))
      .toThrow(ReviewContractError);
    expect(() => parseFinalizeAutomaticAuthoritativeInventoryPreviewInput({...input, dailyLimit: 500}))
      .toThrow(ReviewContractError);
  });
  it("routes v3 automatic finalization through the guarded unlimited RPC", async () => {
    const input = {...base, decision: "automatic" as const, automaticAllowedJids: [jid],
      armObservedAt: at, freshnessCutoff: "2026-10-23T03:58:00Z", dailyLimit: "unlimited" as const,
      policyVersion: "grounded-auto-v1" as const};
    const rpc = vi.fn(async () => ({data: [{conversation_id: "00000000-0000-4000-8000-000000000004",
      draft_id: "00000000-0000-4000-8000-000000000005",
      delivery_id: "00000000-0000-4000-8000-000000000006", duplicate: false,
      review_status: "automatic_queued"}], error: null}));
    const store = createSupabaseReviewStore({clients: {serviceClient: {rpc}} as unknown as SupabaseReviewClients});
    expect(await store.finalizeAutomaticAuthoritativeInventoryPreview!(input)).toMatchObject({reviewStatus: "automatic_queued"});
    expect(rpc).toHaveBeenCalledWith("n8_finalize_unlimited_consultation_preview", {p_input: input});
  });
});
