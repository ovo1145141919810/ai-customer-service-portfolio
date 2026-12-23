import { z } from "zod";
import { ReviewAuthError, type ReviewActor, type ReviewAuthenticator } from "../../review-auth/src/supabase-review-auth.js";
import { GovernanceError, backupOperationSchema, createHoldSchema, conversationHoldSchema, conversationHoldIdsSchema, governanceStatusSchema, legalHoldSchema, parseGovernance, restoreDrillStatusSchema } from "./contracts.js";
export { conversationHoldSchema } from "./contracts.js";
import type { GovernanceStore } from "./supabase-governance-store.js";

export type GovernanceServiceCategory = GovernanceError["category"] | "unauthorized";
export class GovernanceServiceError extends Error {
  constructor(readonly category: GovernanceServiceCategory) { super(category); }
}
export const browserBackupSchema = z.object({ backupId: z.uuid(), state: z.enum(["started", "verified", "failed"]),
  startedAt: z.iso.datetime({ offset: true }), verifiedAt: z.iso.datetime({ offset: true }).nullable(),
  failedAt: z.iso.datetime({ offset: true }).nullable(), errorCategory: backupOperationSchema.shape.errorCategory }).strict();
export const browserGovernanceStatusSchema = governanceStatusSchema.omit({ lastBackup: true }).extend({ lastBackup: browserBackupSchema.nullable(), restoreDrill: restoreDrillStatusSchema.optional() }).strict();
export const governanceCapabilitiesSchema = z.object({ canManageRetention: z.boolean() }).strict();
const actorSchema = z.object({ id: z.uuid().toLowerCase(), role: z.enum(["agent", "manager", "admin"]), displayName: z.string().min(1).max(100) }).strict();
type Store = Pick<GovernanceStore, "listStatus" | "listHolds" | "createHold" | "releaseHold" | "readConversationHolds">;

export function createGovernanceService(options: { authenticator: ReviewAuthenticator; store: Store; readRestoreDrill?:()=>Promise<unknown> }) {
  async function request<T>(token: string, admin: boolean, action: (actor: ReviewActor) => Promise<T>): Promise<T> {
    try {
      const actor = parseGovernance(actorSchema, await options.authenticator.authenticate(token), "unavailable");
      if (admin && actor.role !== "admin") throw new GovernanceError("forbidden");
      return await action(actor);
    } catch (error) {
      if (error instanceof GovernanceServiceError) throw error;
      if (error instanceof GovernanceError) throw new GovernanceServiceError(error.category);
      if (error instanceof ReviewAuthError) throw new GovernanceServiceError(error.category === "auth_unavailable" ? "unavailable" : error.category);
      throw new GovernanceServiceError("unavailable");
    }
  }
  return {
    capabilities: (token: string) => request(token, false, async actor => ({ canManageRetention: actor.role === "admin" })),
    listStatus: (token: string) => request(token, true, async actor => {
      const status = parseGovernance(governanceStatusSchema, await options.store.listStatus(actor), "unavailable");
      let restoreDrill: z.infer<typeof restoreDrillStatusSchema> = 'unavailable';
      if (options.readRestoreDrill) {
        try { const result = restoreDrillStatusSchema.safeParse(await options.readRestoreDrill()); if (result.success) restoreDrill = result.data; }
        catch { /* Local evidence is unavailable; the authorized SQL status remains valid. */ }
      }
      const b = status.lastBackup;
      return parseGovernance(browserGovernanceStatusSchema, { ...status, restoreDrill, lastBackup: b === null ? null : {
        backupId: b.backupId, state: b.state, startedAt: b.startedAt, verifiedAt: b.verifiedAt, failedAt: b.failedAt, errorCategory: b.errorCategory,
      } }, "unavailable");
    }),
    listHolds: (token: string) => request(token, true, async actor =>
      parseGovernance(z.array(legalHoldSchema).max(100), await options.store.listHolds(actor), "unavailable")),
    createHold: (token: string, input: unknown) => request(token, true, async actor => {
      const value = parseGovernance(createHoldSchema, input);
      const hold = parseGovernance(legalHoldSchema, await options.store.createHold(actor, value), "unavailable");
      if (hold.scope !== value.scope || hold.subjectId !== value.subjectId || hold.caseReference !== value.caseReference || hold.createdBy !== actor.id || hold.state !== "active")
        throw new GovernanceError("unavailable");
      return hold;
    }),
    releaseHold: (token: string, input: unknown) => request(token, true, async actor => {
      const id = parseGovernance(z.uuid().toLowerCase(), input);
      const hold = parseGovernance(legalHoldSchema, await options.store.releaseHold(actor, id), "unavailable");
      if (hold.holdId !== id || hold.state !== "released" || hold.releasedBy !== actor.id) throw new GovernanceError("unavailable");
      return hold;
    }),
    readConversationHolds: (token: string, input: unknown) => request(token, false, async actor => {
      const ids = parseGovernance(conversationHoldIdsSchema, input);
      const rows = parseGovernance(z.array(conversationHoldSchema).max(200), await options.store.readConversationHolds(actor, ids), "unavailable");
      if (rows.length !== ids.length || new Set(rows.map(row => row.conversationId)).size !== ids.length || rows.some(row => !ids.includes(row.conversationId)))
        throw new GovernanceError("unavailable");
      return rows;
    }),
  };
}
export type GovernanceService = ReturnType<typeof createGovernanceService>;
