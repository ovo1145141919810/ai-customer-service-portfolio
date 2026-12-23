import { z } from "zod";

const id = z.uuid().toLowerCase(), time = z.iso.datetime({ offset: true }), count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const governanceErrorCategory = z.enum(["invalid_request", "forbidden", "not_found", "unavailable", "timeout", "conflict"]);
export class GovernanceError extends Error {
  constructor(readonly category: z.infer<typeof governanceErrorCategory>) { super(category); }
}
export const retentionClassSchema = z.enum(["approval", "audit", "delivery", "inbound_event", "draft", "ai_run", "message",
  "insight_attempt", "insight", "conversation", "released_hold", "retention_run"]);
export const retentionCountsSchema = z.record(retentionClassSchema, count);
export type RetentionCounts = z.infer<typeof retentionCountsSchema>;
export const retentionSnapshotSchema = z.object({ snapshotId: id, asOf: time, eligible: retentionCountsSchema, held: retentionCountsSchema }).strict();
export const retentionDeleteSchema = z.object({ snapshotId: id, dataClass: retentionClassSchema, limit: z.number().int().min(1).max(500) }).strict();
export const retentionRunSchema = z.object({ runId: id, snapshotId: id, asOf: time, deleted: retentionCountsSchema, more: z.boolean(),
  status: z.enum(["completed", "failed"]), errorCategory: governanceErrorCategory.nullable() }).strict().refine(value =>
  value.status === "completed" ? value.errorCategory === null : value.errorCategory !== null && !value.more && Object.values(value.deleted).every(n => n === 0));
const caseReference = z.string().min(1).max(120).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
export const createHoldSchema = z.object({ scope: z.enum(["contact", "conversation"]), subjectId: id, caseReference }).strict();
export const conversationHoldSchema = z.object({ conversationId: id, legalHoldActive: z.boolean() }).strict();
export const conversationHoldIdsSchema = z.array(id).max(200).refine(value => new Set(value).size === value.length);
export const legalHoldSchema = createHoldSchema.extend({ holdId: id, state: z.enum(["active", "released"]), createdBy: id,
  createdAt: time, releasedBy: id.nullable(), releasedAt: time.nullable() }).refine(value => value.state === "active"
    ? value.releasedBy === null && value.releasedAt === null
    : value.releasedBy !== null && value.releasedAt !== null && Date.parse(value.releasedAt) >= Date.parse(value.createdAt));
export const backupBeginSchema = z.object({ backupId: id, sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  keyVersion: z.string().regex(/^v[1-9]\d{0,8}$/), objectPrefix: z.string().max(128) }).strict().refine(value =>
  new RegExp(`^[a-z0-9][a-z0-9-]{0,63}/${value.backupId}/$`).test(value.objectPrefix));
export const backupOperationSchema = backupBeginSchema.safeExtend({ state: z.enum(["started", "verified", "failed"]),
  startedAt: time, verifiedAt: time.nullable(), failedAt: time.nullable(), errorCategory: governanceErrorCategory.nullable() }).refine(value =>
    value.state === "started" ? value.verifiedAt === null && value.failedAt === null && value.errorCategory === null
      : value.state === "verified" ? value.verifiedAt !== null && value.failedAt === null && value.errorCategory === null && Date.parse(value.verifiedAt) >= Date.parse(value.startedAt)
        : value.failedAt !== null && value.verifiedAt === null && value.errorCategory !== null && Date.parse(value.failedAt) >= Date.parse(value.startedAt));
export const backupVerifiedSchema = z.object({ backupId: id, encryptedBytes: count.refine(value => value > 0),
  encryptedSha256: z.string().regex(/^[a-f0-9]{64}$/), manifestSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const backupFailedSchema = z.object({ backupId: id, errorCategory: governanceErrorCategory }).strict();
export const backupExpiryRequestSchema = z.object({ backupId: id, claimId: id, sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const backupExpiryClaimSchema = z.object({ backup: backupOperationSchema, claimId: id, claimedAt: time,
  encryptedBytes: count.refine(value => value > 0), encryptedSha256: z.string().regex(/^[a-f0-9]{64}$/), manifestSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
  .refine(value => value.backup.state === 'verified' && value.backup.verifiedAt !== null && Date.parse(value.claimedAt) >= Date.parse(value.backup.verifiedAt) + 180 * 86_400_000);
export const backupExpiryReceiptSchema = z.object({ backupId: id, claimId: id, outcome: z.enum(['deleted','released']) }).strict();
export const backupStatusSchema = z.object({ sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/), asOf: time,
  lastVerifiedAt: time.nullable(), activeBackupId: id.nullable() }).strict().refine(value =>
  value.lastVerifiedAt === null || Date.parse(value.lastVerifiedAt) <= Date.parse(value.asOf));
export const governanceStatusSchema = z.object({ nextRetentionAt: time.nullable(), nextBackupAt: time.nullable(), activeHoldCount: count,
  lastDryRun: retentionSnapshotSchema.nullable(), lastRetentionRun: retentionRunSchema.nullable(), lastBackup: backupOperationSchema.nullable() }).strict();
export const restoreDrillStatusSchema = z.enum(['verified','not_verified','unavailable']);

function plain(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value !== "object") return ["string", "number", "boolean"].includes(typeof value) || value === null;
  if (seen.has(value) || Object.getOwnPropertySymbols(value).length ||
    Object.getPrototypeOf(value) !== (Array.isArray(value) ? Array.prototype : Object.prototype)) return false;
  seen.add(value);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (Array.isArray(value) && key === "length") continue;
    if (Array.isArray(value) && !/^(?:0|[1-9]\d*)$/.test(key)) return false;
    if (descriptor.get || descriptor.set || !descriptor.enumerable || !plain(descriptor.value, seen)) return false;
  }
  seen.delete(value); return true;
}
function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object") { for (const nested of Object.values(value)) freeze(nested); Object.freeze(value); }
  return value;
}
export function parseGovernance<T>(schema: z.ZodType<T>, input: unknown, category: "invalid_request" | "unavailable" = "invalid_request"): T {
  try {
    if (plain(input)) { const result = schema.safeParse(input); if (result.success) return freeze(result.data); }
  } catch { /* Only the closed category crosses this boundary. */ }
  throw new GovernanceError(category);
}
