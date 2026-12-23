import { z } from "zod";
import type { ReviewActor, ReviewAuthenticator } from "../../review-auth/src/supabase-review-auth.js";
import type { SupabaseReviewClients } from "../../review-store/src/supabase-clients.js";
import { SalesWorkspaceError, parseWorkspaceId } from "./contracts.js";

const version = z.number().int().positive().max(2147483647);
const requestFields = { requestId: z.uuid(), expectedConversationVersion: version, expectedWorkspaceVersion: version, locale: z.enum(["en", "zh", "ms"]) };
export const manualRequestSchema = z.union([
  z.strictObject({ ...requestFields, text: z.string().min(1).max(4096).refine(v => v.trim().length > 0 && !v.includes("\0")) }),
  z.strictObject({ ...requestFields, templateId: z.uuid(), retryOfDeliveryId: z.uuid().optional() }),
]);
const templateChoice = z.strictObject({ id: z.uuid(), label: z.string().min(1), language: z.string().regex(/^(zh|en|ms)(_[A-Z]{2})?$/), body: z.string().min(1).max(1024), retryOfDeliveryId: z.uuid().optional() });
export const manualStateSchema = z.object({ conversationId: z.uuid(), conversationVersion: version, workspaceVersion: version,
  canSend: z.boolean(), reason: z.enum(["ready", "takeover_required", "in_flight", "service_window_closed", "unavailable"]),
  windowClosesAt: z.iso.datetime({offset:true}).optional(), windowRemainingMs: z.number().int().min(0).max(86400000).optional(),
  approvedTemplates: z.array(templateChoice).optional(),
  maxLength: z.literal(4096) }).strict();
export const manualDeliverySchema = z.object({ requestId: z.uuid(), conversationId: z.uuid(), deliveryId: z.uuid(),
  metaFailureCode: z.number().int().nonnegative().optional(),
  state: z.enum(["queued", "sending", "accepted", "delivered", "read", "failed", "uncertain", "cancelled"]) }).strict();
export type ManualRequest = z.infer<typeof manualRequestSchema>;
export type ManualState = z.infer<typeof manualStateSchema>;
export type ManualDelivery = z.infer<typeof manualDeliverySchema>;
export function parseManual<T>(schema: z.ZodType<T>, value: unknown, response = false): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new SalesWorkspaceError(response ? "invalid_response" : "invalid_request");
  return result.data;
}
export interface ManualReplyStore {
  state(actor: ReviewActor, id: string, signal?: AbortSignal): Promise<unknown>;
  enqueue(actor: ReviewActor, id: string, input: ManualRequest, signal?: AbortSignal): Promise<unknown>;
  status(actor: ReviewActor, id: string, requestId: string, signal?: AbortSignal): Promise<unknown>;
}
export function createManualReplyStore(clients: SupabaseReviewClients): ManualReplyStore {
  async function rpc(actor: ReviewActor, name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    try {
      const bounded = signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000);
      bounded.throwIfAborted();
      const result = await clients.serviceClient.rpc(name, { p_actor_id: parseWorkspaceId(actor.id), ...args }).abortSignal(bounded);
      if (result.error?.code === "ZW024") throw new SalesWorkspaceError("service_window_closed");
      if (result.error) throw new SalesWorkspaceError(result.error.code === "40001" ? "conflict" : ["42501", "P0002"].includes(result.error.code ?? "")
        ? "not_found" : result.error.code === "22023" ? "invalid_request" : "unavailable");
      return result.data;
    } catch (error) { if (error instanceof SalesWorkspaceError) throw error; throw new SalesWorkspaceError("unavailable"); }
  }
  return {
    state: (actor, id, signal) => rpc(actor, "workspace_manual_state", { p_conversation_id: id }, signal),
    enqueue: (actor, id, input, signal) => rpc(actor, "workspace_manual_enqueue", { p_conversation_id: id, p_request: input }, signal),
    status: (actor, id, requestId, signal) => rpc(actor, "workspace_manual_status", { p_conversation_id: id, p_request_id: requestId }, signal),
  };
}
export function createManualReplyService(options: { authenticator: ReviewAuthenticator; store: ManualReplyStore; writesEnabled: boolean;
  senderReady(): Promise<boolean>; templateSenderEnabled?: boolean }) {
  const delivery = (value: unknown, id: string, requestId: string) => {
    const result = parseManual(manualDeliverySchema, value, true);
    if (result.conversationId !== id || result.requestId !== requestId) throw new SalesWorkspaceError("invalid_response");
    return result;
  };
  return {
    async state(token: string, inputId: string, signal?: AbortSignal) {
      const actor = await options.authenticator.authenticate(token), id = parseWorkspaceId(inputId);
      const result = parseManual(manualStateSchema, await options.store.state(actor, id, signal), true);
      if (result.conversationId !== id) throw new SalesWorkspaceError("invalid_response");
      const ready = options.writesEnabled && await options.senderReady();
      const { approvedTemplates, ...base } = result;
      if (!ready) return { ...base, canSend: false, reason: "unavailable" as const };
      return options.templateSenderEnabled && approvedTemplates ? result : base;
    },
    async enqueue(token: string, inputId: string, input: unknown, signal?: AbortSignal) {
      const actor = await options.authenticator.authenticate(token), id = parseWorkspaceId(inputId), request = parseManual(manualRequestSchema, input);
      if (!options.writesEnabled) throw new SalesWorkspaceError("read_only");
      if ("templateId" in request && !options.templateSenderEnabled) throw new SalesWorkspaceError("unavailable");
      if (!await options.senderReady()) throw new SalesWorkspaceError("unavailable");
      return delivery(await options.store.enqueue(actor, id, request, signal), id, request.requestId);
    },
    async status(token: string, inputId: string, inputRequestId: string, signal?: AbortSignal) {
      const actor = await options.authenticator.authenticate(token), id = parseWorkspaceId(inputId), requestId = parseWorkspaceId(inputRequestId);
      return delivery(await options.store.status(actor, id, requestId, signal), id, requestId);
    },
  };
}
export type ManualReplyService = ReturnType<typeof createManualReplyService>;

export async function manualSenderReady(origin="http://127.0.0.1:7714"): Promise<boolean> {
  try {
    const result = await fetch(origin+"/health/manual-replies", { signal: AbortSignal.timeout(1500), cache: "no-store", redirect: "error" });
    if (!result.ok) return false;
    const value: unknown = await result.json();
    return z.object({ status: z.literal("ready"), service: z.literal("manual-replies") }).strict().safeParse(value).success;
  } catch { return false; }
}
