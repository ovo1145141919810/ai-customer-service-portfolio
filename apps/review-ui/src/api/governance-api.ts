import { z } from "zod";
import { GovernanceError, createHoldSchema, legalHoldSchema, conversationHoldSchema, parseGovernance } from "../../../../packages/data-governance/src/contracts.js";
import { browserGovernanceStatusSchema, governanceCapabilitiesSchema } from "../../../../packages/data-governance/src/governance-service.js";
import { ReviewApiError } from "./review-api.js";

export type GovernanceStatus = z.infer<typeof browserGovernanceStatusSchema>;
export type LegalHold = z.infer<typeof legalHoldSchema>;
export type CreateHold = z.infer<typeof createHoldSchema>;
export interface GovernanceApi {
  capabilities(signal?: AbortSignal): Promise<{ canManageRetention: boolean }>;
  status(signal?: AbortSignal): Promise<GovernanceStatus>;
  holds(signal?: AbortSignal): Promise<readonly LegalHold[]>;
  createHold(input: CreateHold): Promise<LegalHold>;
  releaseHold(id: string): Promise<LegalHold>;
  conversationHold(id: string, signal?: AbortSignal): Promise<{ conversationId: string; legalHoldActive: boolean }>;
}
export function createGovernanceApi(options: { getAccessToken(): string | undefined; handleUnauthorized(): void | Promise<void>; fetcher?: typeof fetch }): GovernanceApi {
  async function call<T>(path: string, body: unknown, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
    const token = options.getAccessToken(); if (!token) throw new ReviewApiError("unauthorized");
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined, cancel: (() => void) | undefined;
    const stale = () => options.getAccessToken() !== token;
    try {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const aborted = new Promise<never>((_, reject) => { cancel = () => { controller.abort(); reject(new DOMException("Aborted", "AbortError")); }; signal?.addEventListener("abort", cancel, { once: true }); });
      const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { reject(new ReviewApiError("network")); controller.abort(); }, 10_000); });
      const work = async () => {
        const response = await (options.fetcher ?? fetch)(path, { method: body === undefined ? "GET" : "POST", cache: "no-store", credentials: "same-origin", signal: controller.signal,
          headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        if (stale()) throw new DOMException("Aborted", "AbortError");
        if (response.status === 401) { await options.handleUnauthorized(); throw new ReviewApiError("unauthorized"); }
        if (!response.ok) throw new ReviewApiError(({ 400: "invalid_request", 403: "forbidden", 404: "not_found", 409: "conflict" } as const)[response.status as 400 | 403 | 404 | 409] ?? "service_unavailable");
        const value: unknown = await response.json();
        if (stale()) throw new DOMException("Aborted", "AbortError");
        return parseGovernance(schema, value, "unavailable");
      };
      return await Promise.race([work(), deadline, aborted]);
    } catch (error) {
      if (signal?.aborted || (stale() && !(error instanceof ReviewApiError))) throw new DOMException("Aborted", "AbortError");
      if (error instanceof ReviewApiError) throw error;
      throw new ReviewApiError(error instanceof GovernanceError ? "service_unavailable" : "network");
    } finally { clearTimeout(timer); if (cancel) signal?.removeEventListener("abort", cancel); }
  }
  async function input<T>(schema: z.ZodType<T>, value: unknown) {
    try { return parseGovernance(schema, value); } catch { throw new ReviewApiError("invalid_request"); }
  }
  return {
    capabilities: signal => call("/internal/n8/capabilities", undefined, governanceCapabilitiesSchema, signal),
    status: signal => call("/internal/n8/retention", undefined, browserGovernanceStatusSchema, signal),
    holds: signal => call("/internal/n8/legal-holds", undefined, z.array(legalHoldSchema).max(100), signal),
    async createHold(value) {
      const expected = await input(createHoldSchema, value), result = await call("/internal/n8/legal-holds", expected, legalHoldSchema);
      if (result.scope !== expected.scope || result.subjectId !== expected.subjectId || result.caseReference !== expected.caseReference || result.state !== "active") throw new ReviewApiError("service_unavailable");
      return result;
    },
    async releaseHold(value) {
      const id = await input(z.uuid().toLowerCase(), value), result = await call(`/internal/n8/legal-holds/${id}/release`, {}, legalHoldSchema);
      if (result.holdId !== id || result.state !== "released") throw new ReviewApiError("service_unavailable"); return result;
    },
    async conversationHold(value, signal) {
      const id = await input(z.uuid().toLowerCase(), value), result = await call(`/internal/n8/conversations/${id}/hold`, undefined, conversationHoldSchema, signal);
      if (result.conversationId !== id) throw new ReviewApiError("service_unavailable"); return result;
    },
  };
}
