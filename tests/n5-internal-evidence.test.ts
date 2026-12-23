import { describe, expect, it, vi } from "vitest";

import { InventoryDraftError } from "../packages/inventory-agent/src/inventory-orchestrator.js";
import { ReviewAuthError } from "../packages/review-auth/src/supabase-review-auth.js";
import { ReviewStoreError } from "../packages/review-store/src/supabase-review-store.js";
import { createReviewService, ReviewServiceError } from "../packages/review-service/src/review-service.js";

const ACTOR = Object.freeze({
  id: "11111111-1111-4111-8111-111111111111",
  role: "agent" as const,
  displayName: "Fictional Agent",
});
const DRAFT_ID = "22222222-2222-4222-8222-222222222222";

function reviewDetail() {
  return Object.freeze({
    draftId: DRAFT_ID,
    conversationId: "33333333-3333-4333-8333-333333333333",
    conversationVersion: 4,
    customerText: "Fictional customer-safe reply",
    replyLanguage: "en" as const,
    previewStatus: "reply_ready" as const,
    status: "pending_review" as const,
    queriedAt: "2026-09-30T09:00:00+08:00",
    assignedTo: ACTOR.id,
    createdAt: "2026-09-30T01:00:00.000Z",
    customerMessage: "Do you have Fictional Primer?",
    route: Object.freeze({
      action: "inventory_search" as const,
      products: Object.freeze([
        Object.freeze({ keyword: "Fictional Primer" }),
        Object.freeze({ keyword: "Fictional Sealant" }),
      ]),
      replyLanguage: "en" as const,
    }),
    factFingerprint: "a".repeat(64),
  });
}

function fixture() {
  const order: string[] = [];
  const authenticate = vi.fn(async () => {
    order.push("authenticate");
    return ACTOR;
  });
  const store = {
    applyDeliveryUpdate: vi.fn(),
    reserveInboundEvent: vi.fn(),
    loadRecentCustomerVisibleReplies: vi.fn(async () => [] as readonly string[]),
    loadSentProductAnchors: vi.fn(async () => [] as const),
    releaseInboundReservation: vi.fn(),
    finalizeInventoryPreview: vi.fn(),
    registerInboundFailure: vi.fn(),
    listPending: vi.fn(),
    listAutomaticReplies: vi.fn(),
    getDetail: vi.fn(async () => {
      order.push("get-detail");
      return reviewDetail();
    }),
    getHistory: vi.fn(async () => ({ items: [], nextOffset: null })),
    refresh: vi.fn(),
    replaceStale: vi.fn(),
    reject: vi.fn(),
    approveInventoryDraft: vi.fn(),
  };
  const handle = vi.fn(async (input: unknown) => {
    const request = input as { kind: string; keyword?: string; productCode?: string };
    order.push(`${request.kind}:${request.keyword ?? request.productCode}`);
    if (request.kind === "find_products" && request.keyword === "Fictional Primer") {
      return {
        tool: "find_products" as const,
        status: "selected" as const,
        result: {
          status: "selected" as const,
          product: {
            productCode: "FP-001",
            productName: "Fictional Primer 1L",
            unit: "TIN",
            active: true as const,
          },
        },
        source: "autocount" as const,
        delivery: "local_only" as const,
        requiresHumanApproval: true as const,
      };
    }
    if (request.kind === "get_product_inventory") {
      return {
        tool: "get_product_inventory" as const,
        status: "inventory_negative" as const,
        result: {
          status: "inventory_negative" as const,
          product: {
            productCode: "FP-001",
            productName: "Fictional Primer 1L",
            unit: "TIN",
            active: true as const,
          },
          warehouses: [
            { warehouseCode: "MAIN", warehouseName: "Main Warehouse", bookQuantity: "12" },
            { warehouseCode: "ZERO", warehouseName: "Zero Warehouse", bookQuantity: "0" },
            { warehouseCode: "ADJ", warehouseName: "Adjustment Warehouse", bookQuantity: "-2" },
          ],
          totalBookQuantity: "10",
          unit: "TIN",
          hasNegativeInventory: true,
          source: "autocount" as const,
          queriedAt: "2026-09-30T09:05:00+08:00",
        },
        evidence: "internal renderer output is not forwarded",
        source: "autocount" as const,
        queriedAt: "2026-09-30T09:05:00+08:00",
        delivery: "local_only" as const,
        requiresHumanApproval: true as const,
      };
    }
    return {
      tool: "find_products" as const,
      status: "candidates" as const,
      result: {
        status: "candidates" as const,
        candidates: [
          { productCode: "FS-001", productName: "Fictional Sealant White", unit: "TUBE", active: true as const },
          { productCode: "FS-002", productName: "Fictional Sealant Clear", unit: "TUBE", active: true as const },
        ],
      },
      source: "autocount" as const,
      delivery: "local_only" as const,
      requiresHumanApproval: true as const,
    };
  });
  const routeExecute = vi.fn();
  const service = createReviewService({
    authenticator: { authenticate },
    store,
    routeExecutor: { execute: routeExecute },
    inventoryHandler: { handle },
  });
  return { service, authenticate, store, handle, routeExecute, order };
}

describe("N5 transient internal inventory evidence", () => {
  it("authenticates and validates current access/version before using persisted keywords", async () => {
    const value = fixture();

    const evidence = await value.service.evidence("fictional-token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 4,
    });

    expect(value.order).toEqual([
      "authenticate",
      "get-detail",
      "find_products:Fictional Primer",
      "get_product_inventory:FP-001",
      "find_products:Fictional Sealant",
    ]);
    expect(value.store.getDetail).toHaveBeenCalledExactlyOnceWith(ACTOR, "fictional-token", DRAFT_ID);
    expect(value.routeExecute).not.toHaveBeenCalled();
    expect(evidence).toEqual({
      source: "autocount",
      items: [
        {
          kind: "inventory",
          keyword: "Fictional Primer",
          status: "inventory_negative",
          productCode: "FP-001",
          productName: "Fictional Primer 1L",
          unit: "TIN",
          warehouses: [
            { warehouseCode: "MAIN", warehouseName: "Main Warehouse", bookQuantity: "12" },
            { warehouseCode: "ZERO", warehouseName: "Zero Warehouse", bookQuantity: "0" },
            { warehouseCode: "ADJ", warehouseName: "Adjustment Warehouse", bookQuantity: "-2" },
          ],
          totalBookQuantity: "10",
          hasNegativeInventory: true,
          queriedAt: "2026-09-30T09:05:00+08:00",
        },
        {
          kind: "candidates",
          keyword: "Fictional Sealant",
          candidates: [
            { productCode: "FS-001", productName: "Fictional Sealant White", unit: "TUBE" },
            { productCode: "FS-002", productName: "Fictional Sealant Clear", unit: "TUBE" },
          ],
        },
      ],
    });
    expect(JSON.stringify(evidence)).not.toContain("internal renderer output");
    expect(JSON.stringify(evidence)).not.toContain("requiresHumanApproval");
    expect(value.store.refresh).not.toHaveBeenCalled();
    expect(value.store.replaceStale).not.toHaveBeenCalled();
    expect(value.store.reject).not.toHaveBeenCalled();
    expect(value.store.finalizeInventoryPreview).not.toHaveBeenCalled();
  });

  it("returns no partial evidence when auth, access, version, mapping, or source checks fail", async () => {
    const unauthorized = fixture();
    unauthorized.authenticate.mockRejectedValueOnce(new ReviewAuthError("unauthorized"));
    await expect(unauthorized.service.evidence("bad-token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 4,
    })).rejects.toEqual(new ReviewServiceError("unauthorized"));
    expect(unauthorized.handle).not.toHaveBeenCalled();

    const forbidden = fixture();
    forbidden.store.getDetail.mockRejectedValueOnce(new ReviewStoreError("forbidden"));
    await expect(forbidden.service.evidence("fictional-token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 4,
    })).rejects.toEqual(new ReviewServiceError("forbidden"));
    expect(forbidden.handle).not.toHaveBeenCalled();

    const stale = fixture();
    await expect(stale.service.evidence("fictional-token", {
      draftId: DRAFT_ID,
      expectedConversationVersion: 3,
    })).rejects.toEqual(new ReviewServiceError("conflict"));
    expect(stale.handle).not.toHaveBeenCalled();

    for (const category of ["inventory_mapping_incomplete", "source_unavailable"] as const) {
      const failed = fixture();
      const successful = failed.handle.getMockImplementation()!;
      failed.handle
        .mockImplementationOnce(successful)
        .mockImplementationOnce(successful)
        .mockImplementationOnce(async () => {
        throw new InventoryDraftError(category, "find_products");
      });
      let error: unknown;
      try {
        await failed.service.evidence("fictional-token", {
          draftId: DRAFT_ID,
          expectedConversationVersion: 4,
        });
      } catch (caught) {
        error = caught;
      }
      expect(error).toEqual(new ReviewServiceError("source_unavailable"));
      expect(JSON.stringify(error)).not.toContain("Fictional Primer");
      expect(failed.handle).toHaveBeenCalledTimes(3);
      expect(failed.store.refresh).not.toHaveBeenCalled();
      expect(failed.store.replaceStale).not.toHaveBeenCalled();
    }
  });
});
