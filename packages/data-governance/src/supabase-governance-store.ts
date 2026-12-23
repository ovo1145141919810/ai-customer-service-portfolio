import { z } from "zod";
import type { ReviewActor } from "../../review-auth/src/supabase-review-auth.js";
import { GovernanceError, backupBeginSchema, backupFailedSchema, backupOperationSchema, backupStatusSchema, backupVerifiedSchema,
  backupExpiryRequestSchema, backupExpiryClaimSchema, backupExpiryReceiptSchema,
  createHoldSchema, conversationHoldIdsSchema, conversationHoldSchema, governanceStatusSchema, legalHoldSchema, parseGovernance, retentionDeleteSchema,
  retentionRunSchema, retentionSnapshotSchema } from "./contracts.js";

type Rpc = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<{ data: unknown; error: unknown }>;
const actorSchema = z.object({ id: z.uuid().toLowerCase(), role: z.enum(["agent", "manager", "admin"]), displayName: z.string().min(1).max(100) }).strict();
const expirySchema = z.object({ asOf: z.iso.datetime({ offset: true }), sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const envelope = z.object({ data: z.unknown(), error: z.unknown() }).strict();
function adminId(actor: ReviewActor): string {
  const value = parseGovernance(actorSchema, actor);
  if (value.role !== "admin") throw new GovernanceError("forbidden"); return value.id;
}

// Transport is server-injected; this module never constructs a database client or a deletion timer.
export function createGovernanceStore(callRpc: Rpc) {
  async function rpc<T>(name: string, args: Record<string, unknown>, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectAbort: (() => void) | undefined;
    const abort = () => { controller.abort(); rejectAbort?.(); };
    try {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const aborted = new Promise<never>((_, reject) => { rejectAbort = () => reject(new DOMException("Aborted", "AbortError")); });
      signal?.addEventListener("abort", abort, { once: true });
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new GovernanceError("timeout")); }, 5000); });
      const result = parseGovernance(envelope, await Promise.race([callRpc(name, args, controller.signal), timeout, aborted]), "unavailable");
      if (result.error) {
        const code = typeof result.error === "object" ? Object.getOwnPropertyDescriptor(result.error, "code")?.value : null;
        throw new GovernanceError(code === "42501" ? "forbidden" : code === "P0002" ? "not_found" : code === "40001" ? "conflict" : "unavailable");
      }
      return parseGovernance(schema, result.data, "unavailable");
    } catch (error) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (error instanceof GovernanceError) throw error;
      throw new GovernanceError("unavailable");
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
  }
  function sameBackup(value: z.infer<typeof backupOperationSchema>, expected: string) {
    if (value.backupId !== expected) throw new GovernanceError("unavailable"); return value;
  }
  return {
    async readBackupStatus(sourceFingerprint: string, signal?: AbortSignal) {
      const expected = parseGovernance(z.string().regex(/^[a-f0-9]{64}$/), sourceFingerprint);
      const result = await rpc("n8_backup_status", { p_source_fingerprint: expected }, backupStatusSchema, signal);
      if (result.sourceFingerprint !== expected) throw new GovernanceError("unavailable"); return result;
    },
    async readConversationHolds(actor: ReviewActor, input: readonly string[], signal?: AbortSignal) {
      const actorId = parseGovernance(actorSchema, actor).id, ids = parseGovernance(conversationHoldIdsSchema, input);
      const rows = await rpc("n8_read_conversation_holds", { p_actor_id: actorId, p_conversation_ids: ids }, z.array(conversationHoldSchema).max(200), signal);
      if (rows.length !== ids.length || new Set(rows.map(row => row.conversationId)).size !== ids.length || rows.some(row => !ids.includes(row.conversationId)))
        throw new GovernanceError("unavailable");
      return rows;
    },
    dryRunRetention: (signal?: AbortSignal) => rpc("n8_retention_dry_run", {}, retentionSnapshotSchema, signal),
    async deleteRetentionBatch(input: z.infer<typeof retentionDeleteSchema>, signal?: AbortSignal) {
      const value = parseGovernance(retentionDeleteSchema, input);
      const result = await rpc("n8_retention_delete_batch", { p_input: value }, retentionRunSchema, signal);
      if (result.snapshotId !== value.snapshotId || Object.entries(result.deleted).some(([key, amount]) => amount > (key === value.dataClass ? value.limit : 0))) throw new GovernanceError("unavailable");
      return result;
    },
    listStatus: async (actor: ReviewActor, signal?: AbortSignal) => rpc("n8_status", { p_actor_id: adminId(actor) }, governanceStatusSchema, signal),
    listHolds: async (actor: ReviewActor, signal?: AbortSignal) => rpc("n8_list_holds", { p_actor_id: adminId(actor) }, z.array(legalHoldSchema).max(100), signal),
    async createHold(actor: ReviewActor, input: z.infer<typeof createHoldSchema>, signal?: AbortSignal) {
      const actorId = adminId(actor), value = parseGovernance(createHoldSchema, input);
      const result = await rpc("n8_create_hold", { p_actor_id: actorId, p_input: value }, legalHoldSchema, signal);
      if (result.scope !== value.scope || result.subjectId !== value.subjectId || result.caseReference !== value.caseReference ||
        result.createdBy !== actorId || result.state !== "active") throw new GovernanceError("unavailable");
      return result;
    },
    async releaseHold(actor: ReviewActor, holdId: string, signal?: AbortSignal) {
      const actorId = adminId(actor), expected = parseGovernance(z.uuid().toLowerCase(), holdId);
      const result = await rpc("n8_release_hold", { p_actor_id: actorId, p_hold_id: expected }, legalHoldSchema, signal);
      if (result.holdId !== expected || result.state !== "released" || result.releasedBy !== actorId) throw new GovernanceError("unavailable");
      return result;
    },
    async beginBackup(input: z.infer<typeof backupBeginSchema>, signal?: AbortSignal) {
      const value = parseGovernance(backupBeginSchema, input);
      const result = sameBackup(await rpc("n8_begin_backup", { p_input: value }, backupOperationSchema, signal), value.backupId);
      if (result.state !== "started" || result.sourceFingerprint !== value.sourceFingerprint || result.objectPrefix !== value.objectPrefix ||
        result.keyVersion !== value.keyVersion) throw new GovernanceError("unavailable");
      return result;
    },
    async markBackupVerified(input: z.infer<typeof backupVerifiedSchema>, signal?: AbortSignal) {
      const value = parseGovernance(backupVerifiedSchema, input);
      const result = sameBackup(await rpc("n8_mark_backup_verified", { p_input: value }, backupOperationSchema, signal), value.backupId);
      if (result.state !== "verified") throw new GovernanceError("unavailable"); return result;
    },
    async markBackupFailed(input: z.infer<typeof backupFailedSchema>, signal?: AbortSignal) {
      const value = parseGovernance(backupFailedSchema, input);
      const result = sameBackup(await rpc("n8_mark_backup_failed", { p_input: value }, backupOperationSchema, signal), value.backupId);
      if (result.state !== "failed" || result.errorCategory !== value.errorCategory) throw new GovernanceError("unavailable"); return result;
    },
    async listExpirableBackups(input: z.infer<typeof expirySchema>, signal?: AbortSignal) {
      const value = parseGovernance(expirySchema, input);
      const rows = await rpc("n8_expirable_backups", { p_as_of: value.asOf, p_source_fingerprint: value.sourceFingerprint }, z.array(backupOperationSchema).max(100), signal);
      if (rows.some(row => row.state !== "verified" || row.sourceFingerprint !== value.sourceFingerprint || row.verifiedAt === null ||
        Date.parse(row.verifiedAt) + 180 * 86_400_000 > Date.parse(value.asOf))) throw new GovernanceError("unavailable");
      return rows;
    },
    async beginBackupExpiry(input: z.infer<typeof backupExpiryRequestSchema>, signal?: AbortSignal) {
      const value = parseGovernance(backupExpiryRequestSchema, input);
      const result = await rpc('n8_begin_backup_expiry', { p_input: value }, backupExpiryClaimSchema, signal);
      if (result.backup.backupId !== value.backupId || result.backup.sourceFingerprint !== value.sourceFingerprint || result.claimId !== value.claimId) throw new GovernanceError('unavailable');
      return result;
    },
    async finishBackupExpiry(input: z.infer<typeof backupExpiryRequestSchema>, signal?: AbortSignal) {
      const value = parseGovernance(backupExpiryRequestSchema, input);
      const result = await rpc('n8_finish_backup_expiry', { p_input: value }, backupExpiryReceiptSchema, signal);
      if (result.backupId !== value.backupId || result.claimId !== value.claimId || result.outcome !== 'deleted') throw new GovernanceError('unavailable');
      return result;
    },
    async cancelBackupExpiry(input: z.infer<typeof backupExpiryRequestSchema>, signal?: AbortSignal) {
      const value = parseGovernance(backupExpiryRequestSchema, input);
      const result = await rpc('n8_cancel_backup_expiry', { p_input: value }, backupExpiryReceiptSchema, signal);
      if (result.backupId !== value.backupId || result.claimId !== value.claimId || result.outcome !== 'released') throw new GovernanceError('unavailable');
      return result;
    },
  };
}
export type GovernanceStore = ReturnType<typeof createGovernanceStore>;
