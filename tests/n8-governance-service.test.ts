import { describe, expect, it, vi } from "vitest";
import { ReviewAuthError } from "../packages/review-auth/src/supabase-review-auth.js";
import { GovernanceError } from "../packages/data-governance/src/contracts.js";
import { createGovernanceService } from "../packages/data-governance/src/governance-service.js";

const id = "11111111-1111-4111-8111-111111111111", conversationId = "22222222-2222-4222-8222-222222222222", at = "2026-10-29T04:00:00Z";
const actor = { id, role: "admin" as const, displayName: "Fixture" };
const input = { scope: "conversation" as const, subjectId: conversationId, caseReference: "CASE-1" };
const hold = { ...input, holdId: id, state: "active", createdBy: id, createdAt: at, releasedBy: null, releasedAt: null };
function fixture(readRestoreDrill?:()=>Promise<unknown>) {
  const authenticator = { authenticate: vi.fn().mockResolvedValue(actor) };
  const store = { listStatus: vi.fn().mockResolvedValue({ nextRetentionAt: at, nextBackupAt: at, activeHoldCount: 1, lastDryRun: null,
    lastRetentionRun: null, lastBackup: { backupId: id, sourceFingerprint: "a".repeat(64), keyVersion: "v1", objectPrefix: `fixture/${id}/`,
      state: "verified", startedAt: at, verifiedAt: at, failedAt: null, errorCategory: null } }),
    listHolds: vi.fn().mockResolvedValue([hold]), createHold: vi.fn().mockResolvedValue(hold),
    releaseHold: vi.fn().mockResolvedValue({ ...hold, state: "released", releasedBy: id, releasedAt: at }),
    readConversationHolds: vi.fn().mockResolvedValue([{ conversationId, legalHoldActive: true }]) };
  return { authenticator, store, service: createGovernanceService({ authenticator, store, ...(readRestoreDrill?{readRestoreDrill}:{}) }) };
}
describe("N8 current authenticated governance", () => {
  it('reads a fixed restore state only after admin and SQL authorization',async()=>{
    const read=vi.fn(async()=>'verified'),f=fixture(read);
    f.authenticator.authenticate.mockResolvedValueOnce({...actor,role:'manager'});
    await expect(f.service.listStatus('token')).rejects.toThrow('forbidden');expect(read).not.toHaveBeenCalled();
    f.store.listStatus.mockRejectedValueOnce(new GovernanceError('forbidden'));
    await expect(f.service.listStatus('token')).rejects.toThrow('forbidden');expect(read).not.toHaveBeenCalled();
    expect((await f.service.listStatus('token')).restoreDrill).toBe('verified');expect(read).toHaveBeenCalledOnce();
  });
  it('keeps valid backup status when local restore metadata is absent, invalid or unavailable',async()=>{
    expect((await fixture().service.listStatus('token')).restoreDrill).toBe('unavailable');
    for(const state of ['not_verified','unavailable','verified']){
      const result=await fixture(async()=>state).service.listStatus('token');expect(result.restoreDrill).toBe(state);
      expect(JSON.stringify(result)).not.toMatch(/sourceFingerprint|objectPrefix|keyVersion/);
    }
    for(const value of [true,'unknown',{privatePath:'fictional-private-path'}]){
      const result=await fixture(async()=>value).service.listStatus('token');expect(result.restoreDrill).toBe('unavailable');
      expect(result.lastBackup?.state).toBe('verified');expect(JSON.stringify(result)).not.toContain('fictional-private-path');
    }
    expect((await fixture(async()=>{throw new Error('fictional-secret');}).service.listStatus('token')).restoreDrill).toBe('unavailable');
  });
  it('does not accept browser restore state from the unchanged SQL status contract',async()=>{
    const read=vi.fn(async()=>'verified'),f=fixture(read),status=await f.store.listStatus();
    f.store.listStatus.mockResolvedValueOnce({...status,restoreDrill:'verified'});
    await expect(f.service.listStatus('token')).rejects.toThrow('unavailable');expect(read).not.toHaveBeenCalled();
  });
  it("returns only the current admin capability without admin metadata for agents", async () => {
    const { service, authenticator, store } = fixture();
    expect(await service.capabilities("token")).toEqual({ canManageRetention: true });
    authenticator.authenticate.mockResolvedValue({ ...actor, role: "agent" });
    expect(await service.capabilities("token")).toEqual({ canManageRetention: false });
    expect(store.listStatus).not.toHaveBeenCalled(); expect(store.listHolds).not.toHaveBeenCalled();
  });
  it("authenticates every admin request and projects backup metadata without paths/keys/fingerprints", async () => {
    const { service, authenticator, store } = fixture();
    const status = await service.listStatus("token");
    expect(status.lastBackup).toEqual({ backupId: id, state: "verified", startedAt: at, verifiedAt: at, failedAt: null, errorCategory: null });
    expect(JSON.stringify(status)).not.toMatch(/objectPrefix|sourceFingerprint|keyVersion|fixture\//);
    await service.listHolds("token"); await service.createHold("token", input); await service.releaseHold("token", id);
    expect(authenticator.authenticate).toHaveBeenCalledTimes(4);
    expect(store.createHold).toHaveBeenCalledWith(actor, input);
  });
  it("denies admin metadata/mutations for agents and managers before RPC", async () => {
    for (const role of ["agent", "manager"]) {
      const { service, authenticator, store } = fixture(); authenticator.authenticate.mockResolvedValue({ ...actor, role });
      for (const call of [() => service.listStatus("token"), () => service.listHolds("token"),
        () => service.createHold("token", input), () => service.releaseHold("token", id)]) await expect(call()).rejects.toThrow("forbidden");
      expect(store.listStatus).not.toHaveBeenCalled(); expect(store.createHold).not.toHaveBeenCalled();
    }
  });
  it("propagates only fixed categories for expired, disabled/deleted or demoted actors", async () => {
    for (const category of ["unauthorized", "forbidden", "auth_unavailable"] as const) {
      const { service, authenticator, store } = fixture(); authenticator.authenticate.mockRejectedValue(new ReviewAuthError(category));
      await expect(service.createHold("token", input)).rejects.toThrow(category === "auth_unavailable" ? "unavailable" : category);
      expect(store.createHold).not.toHaveBeenCalled();
    }
    const { service, store } = fixture(); store.createHold.mockRejectedValue(new GovernanceError("forbidden"));
    await expect(service.createHold("token", input)).rejects.toThrow("forbidden");
    store.releaseHold.mockRejectedValue(new GovernanceError("conflict"));
    await expect(service.releaseHold("token", id)).rejects.toThrow("conflict");
  });
  it("agents receive only bound booleans and reassignment is rechecked by SQL", async () => {
    const { service, authenticator, store } = fixture(); authenticator.authenticate.mockResolvedValue({ ...actor, role: "agent" });
    expect(await service.readConversationHolds("token", [conversationId])).toEqual([{ conversationId, legalHoldActive: true }]);
    store.readConversationHolds.mockRejectedValue(new GovernanceError("not_found"));
    await expect(service.readConversationHolds("token", [conversationId])).rejects.toThrow("not_found");
    expect(store.readConversationHolds).toHaveBeenCalledTimes(2);
  });
  it("rejects narrative/unknown input and unsafe or foreign outputs without leaking errors", async () => {
    const { service, store } = fixture();
    await expect(service.createHold("token", { ...input, caseReference: "a complaint narrative" })).rejects.toThrow("invalid_request");
    expect(store.createHold).not.toHaveBeenCalled();
    store.readConversationHolds.mockResolvedValue([{ conversationId: id, legalHoldActive: true }]);
    await expect(service.readConversationHolds("token", [conversationId])).rejects.toThrow("unavailable");
    store.listHolds.mockResolvedValue([{ ...hold, password: "fictional-canary" }]);
    await expect(service.listHolds("token")).rejects.toThrow("unavailable");
    store.releaseHold.mockRejectedValue(new Error("fictional private SQL password"));
    await expect(service.releaseHold("token", id)).rejects.toThrow(/^unavailable$/);
  });
});
