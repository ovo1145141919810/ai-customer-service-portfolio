import {describe, expect, it, vi} from "vitest";
import {createReplyEvidenceValidator} from "../packages/product-knowledge/src/reply-evidence-validator.js";
import type {ProductKnowledgeStore} from "../packages/product-knowledge/src/product-knowledge-store.js";
import type {InventoryDraftHandler} from "../packages/inventory-agent/src/inventory-orchestrator.js";
import type {EvidenceSnapshotV3} from "../packages/product-knowledge/src/contracts.js";

const at = "2026-10-23T04:00:00Z";
const evidence: EvidenceSnapshotV3 = {schemaVersion: 3, replyKind: "inventory", locale: "en", conversationVersion: 1,
  request: {action: "product_consultation", replyLanguage: "en", needs: [],
    products: [{keyword: "Fictional Gel 20gm", reference: null, intents: ["inventory"]}]},
  results: [{source: "autocount", kind: "not_found", keyword: "Fictional Gel 20gm", observedAt: at}],
  missing: [], queriedAt: null};
const old = {store: {} as ProductKnowledgeStore, inventoryHandler: {handle: vi.fn()} as unknown as InventoryDraftHandler,
  now: () => new Date(at)};

describe("separate AutoCount evidence send-time gate", () => {
  it("rejects v3 when the new validator has not been explicitly installed", async () => {
    expect(await createReplyEvidenceValidator(old).validate(evidence)).toMatchObject({status: "unavailable"});
    expect(vi.mocked(old.inventoryHandler.handle)).not.toHaveBeenCalled();
  });
  it("delegates only v3 to the source-code reread validator when explicitly installed", async () => {
    const valid = {status: "valid" as const, validatedAt: at, factFingerprint: "a".repeat(64)};
    const validate = vi.fn(async () => valid);
    const validator = createReplyEvidenceValidator({...old,
      authoritativeInventory: {validate} as never});
    expect(await validator.validate(evidence)).toEqual(valid);
    expect(validate).toHaveBeenCalledOnce();
  });
  it("refreshes v3 only through the explicit AutoCount source-code path", async () => {
    const refreshed = {response: {status: "reply_ready", customerText: "Fictional Gel: 13 Tube", replyLanguage: "en"},
      evidence, factFingerprint: "b".repeat(64)};
    const refresh = vi.fn(async () => refreshed);
    await expect(createReplyEvidenceValidator(old).refresh(evidence)).rejects.toThrow();
    const validator = createReplyEvidenceValidator({...old,
      authoritativeInventory: {validate: vi.fn(), refresh} as never});
    expect(await validator.refresh(evidence)).toEqual(refreshed);
    expect(refresh).toHaveBeenCalledOnce();
  });
});
