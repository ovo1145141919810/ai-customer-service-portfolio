import { ReviewApiError } from "./review-api.js";
import { manualRequestSchema, manualDeliverySchema, manualStateSchema, parseManual, type ManualRequest, type ManualDelivery, type ManualState } from "../../../../packages/sales-workspace/src/manual-replies.js";
import { parseWorkspaceId, workspaceReadonlyHeader } from "../../../../packages/sales-workspace/src/contracts.js";

export interface ManualReplyApi {
  state(id: string, signal?: AbortSignal): Promise<ManualState>;
  send(id: string, input: ManualRequest, signal?: AbortSignal): Promise<ManualDelivery>;
  status(id: string, requestId: string, signal?: AbortSignal): Promise<ManualDelivery>;
}
export function createManualReplyApi(options: { getAccessToken(): string | undefined; handleUnauthorized(): void | Promise<void>; fetcher?: typeof fetch }): ManualReplyApi {
  async function request(path: string, signal?: AbortSignal, body?: ManualRequest) {
    const token = options.getAccessToken();
    if (!token) throw new ReviewApiError("unauthorized");
    try {
      const response = await (options.fetcher ?? fetch)(path, { method: body ? "POST" : "GET", cache: "no-store", credentials: "same-origin",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(7000)]) : AbortSignal.timeout(7000),
        headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
      if (response.status === 401) { await options.handleUnauthorized(); throw new ReviewApiError("unauthorized"); }
      if (response.status === 409) {
        const detail = await response.json().catch(()=>null);
        throw new ReviewApiError(detail?.error === "service_window_closed" ? "service_window_closed" : "conflict");
      }
      if (!response.ok) throw new ReviewApiError(response.status === 404 ? "not_found" : response.status === 403 ? "forbidden" : "service_unavailable");
      return { value: await response.json() as unknown, readonly: response.headers.get(workspaceReadonlyHeader) === "true" };
    } catch (error) { if (error instanceof ReviewApiError) throw error; throw new ReviewApiError("network"); }
  }
  const prefix = (id: string) => "/internal/workspace/conversations/" + parseWorkspaceId(id) + "/manual-replies";
  return {
    async state(id, signal) { const response = await request(prefix(id) + "/state", signal); const value = parseManual(manualStateSchema, response.value, true);
      if (value.conversationId !== id) throw new ReviewApiError("service_unavailable");
      return response.readonly ? { ...value, canSend: false, reason: "unavailable" } : value; },
    async send(id, input, signal) { const body = parseManual(manualRequestSchema, input); const value = parseManual(manualDeliverySchema, (await request(prefix(id), signal, body)).value, true);
      if (value.conversationId !== id || value.requestId !== body.requestId) throw new ReviewApiError("service_unavailable"); return value; },
    async status(id, requestId, signal) { const value = parseManual(manualDeliverySchema, (await request(prefix(id) + "/" + parseWorkspaceId(requestId), signal)).value, true);
      if (value.conversationId !== id || value.requestId !== requestId) throw new ReviewApiError("service_unavailable"); return value; },
  };
}
