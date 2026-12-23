import { describe, expect, it } from "vitest";
const path = "../packages/sales-workspace/src/contracts.js";
const subject = await import(/* @vite-ignore */ path).catch(() => null) as typeof import("../packages/sales-workspace/src/contracts.js") | null;
const id = "11111111-1111-4111-8111-111111111111";
function contracts() { expect(subject?.parseWorkspaceAction).toBeTypeOf("function"); return subject!; }
describe("workspace mutation boundary", () => {
  it("accepts an optional phone-order review flag and keeps older state responses valid", () => {
    const original = { conversationId: id, workspaceVersion: 2, owner: null, serviceStatus: null, salesStage: null,
      note: null, allowedActions: ["claim"] };
    expect(contracts().parseWorkspaceState(original)).toEqual(original);
    expect(contracts().parseWorkspaceState({ ...original, phoneOrderReviewRequired: true }))
      .toEqual({ ...original, phoneOrderReviewRequired: true });
    expect(() => contracts().parseWorkspaceState({ ...original, phoneOrderReviewRequired: "true" })).toThrow();
  });
  it("requires independent workspace CAS for claiming without inventing an AI version", () => {
    const c = contracts();
    expect(c.parseWorkspaceAction({ type: "claim", expectedWorkspaceVersion: 4 })).toEqual({ type: "claim", expectedWorkspaceVersion: 4 });
    expect(() => c.parseWorkspaceAction({ type: "claim", expectedConversationVersion: 4 })).toThrow();
  });
  it("requires both versions for changing the reply mode", () => {
    const c = contracts();
    expect(c.parseWorkspaceAction({ type: "takeover", expectedWorkspaceVersion: 2, expectedConversationVersion: 7 }).type).toBe("takeover");
    expect(() => c.parseWorkspaceAction({ type: "resume", expectedWorkspaceVersion: 2 })).toThrow();
  });
  it.each([
    { type: "claim", expectedWorkspaceVersion: "1" },
    { type: "claim", expectedWorkspaceVersion: 0 },
    { type: "claim", expectedWorkspaceVersion: 1, actorId: id },
    { type: "assign", expectedWorkspaceVersion: 1, assigneeId: id, reason: "" },
    { type: "note", expectedWorkspaceVersion: 1, text: "x".repeat(2001) },
    { type: "progress", expectedWorkspaceVersion: 1, serviceStatus: "assigned", salesStage: "human_only" },
  ])("rejects incorrect types, privileges or mixed workflow axes: %j", input => {
    const c = contracts();
    expect(() => c.parseWorkspaceAction(input)).toThrow();
  });
  it("keeps optional classifications explicitly unset, not inferred from ownership", () => {
    expect(contracts().parseWorkspaceAction({ type: "progress", expectedWorkspaceVersion: 1, serviceStatus: null, salesStage: null }))
      .toEqual({ type: "progress", expectedWorkspaceVersion: 1, serviceStatus: null, salesStage: null });
  });
  it("supports clearing a private note and requires reasons for transfer", () => {
    const c = contracts();
    expect(c.parseWorkspaceAction({ type: "note", expectedWorkspaceVersion: 1, text: "" }).type).toBe("note");
    expect(c.parseWorkspaceAction({ type: "assign", expectedWorkspaceVersion: 1, assigneeId: id, reason: "Shift handover" }).type).toBe("assign");
  });
  it("bounds and validates list scope, search and paging", () => {
    const c = contracts();
    expect(c.parseWorkspaceListQuery({ scope: "mine", q: "  Maya  " })).toEqual({ scope: "mine", q: "Maya", limit: 50 });
    expect(() => c.parseWorkspaceListQuery({ scope: "everyone" })).toThrow();
    expect(() => c.parseWorkspaceListQuery({ scope: "all", q: "x".repeat(81) })).toThrow();
    expect(() => c.parseWorkspaceListQuery({ scope: "all", limit: 101 })).toThrow();
    expect(() => c.parseWorkspaceListQuery({ scope: "all", actorId: id })).toThrow();
  });
  it("does not allow full identity, purchases or notes to ride in list preview rows", () => {
    const c = contracts();
    const row = { conversationId: id, label: "Fixture", preview: "Question", lastMessageAt: null, ownerId: null,
      ownerName: null, mode: "ai_assist", workspaceVersion: 1, serviceStatus: null, salesStage: null, canOpenDetail: false };
    expect(c.parseWorkspacePage({ items: [row], nextCursor: null }).items).toHaveLength(1);
    expect(() => c.parseWorkspacePage({ items: [{ ...row, phoneE164: "+12025550113" }], nextCursor: null })).toThrow();
    expect(() => c.parseWorkspacePage({ items: [{ ...row, preview: "x".repeat(241) }], nextCursor: null })).toThrow();
  });
});
