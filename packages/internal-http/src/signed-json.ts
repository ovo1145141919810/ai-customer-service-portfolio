import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";

import type {
  NonceStore,
  WebhookVerificationResult,
} from "../../webhook-security/src/webhook-security.js";
import {
  createWebhookSignature,
  verifyWebhookRequest,
} from "../../webhook-security/src/webhook-security.js";

export const SIGNED_JSON_HEADERS = {
  timestamp: "x-whatsapp-timestamp",
  nonce: "x-whatsapp-nonce",
  signature: "x-whatsapp-signature",
} as const;

export class BodyTooLargeError extends Error {
  constructor() {
    super("request body exceeds limit");
    this.name = "BodyTooLargeError";
  }
}

export type N4SafeServiceStatus =
  | "selected"
  | "candidates"
  | "too_many_matches"
  | "product_not_found"
  | "inventory_ready"
  | "inventory_empty"
  | "inventory_negative"
  | "invalid_request"
  | "inventory_unit_mismatch"
  | "inventory_mapping_incomplete"
  | "inventory_changed_during_query"
  | "query_timeout"
  | "permission_denied"
  | "source_unavailable"
  | "malformed_source_result"
  | "provider_authentication"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_invalid_response"
  | "provider_error";

export type SafeServiceEvent =
  | {
      event: "request_rejected";
      service: "api" | "whatsapp-connector" | "review-ui";
      errorCategory: string;
    }
  | {
      event: "inbound_processed";
      service: "api";
      outcome:
        | "duplicate"
        | "ignored"
        | "automatic_queued"
        | "pending_review"
        | "acceptance_recorded"
        | "human_required"
        | "retry_later"
        | "superseded"
        | "accepted"
        | "failed"
        | "uncertain";
      elapsedMs: number;
    }
  | {
      event: "delivery_updated";
      service: "api";
      state: string;
      elapsedMs: number;
    }
  | {
      event: "send_processed";
      service: "whatsapp-connector";
      state: string;
      elapsedMs: number;
    }
  | {
      event: "channel_handoff_checked";
      service: "whatsapp-connector";
      outcome: "authorized" | "rejected" | "already_submitted" | "timeout" | "unavailable";
      elapsedMs: number;
    }
  | {
      event: "receipt_report_failed";
      service: "whatsapp-connector";
      errorCategory: string;
    }
  | {
      event: "n4_inventory_draft";
      service: "api";
      requestId: string;
      tool: "find_products" | "get_product_inventory";
      role: "inventory_read_test";
      source: "autocount";
      status: N4SafeServiceStatus;
      elapsedMs: number;
      candidateCount?: number;
      warehouseCount?: number;
      hasNegativeInventory?: boolean;
      truncated?: boolean;
    }
  | {
      event: "n4_customer_inventory_preview";
      service: "api";
      requestId: string;
      status: "reply_ready" | "clarification_required" | "human_required";
      replyLanguage: "zh" | "en" | "ms";
      productCount: number;
      elapsedMs: number;
    }
  | {
      event: "n4_customer_preview_status";
      service: "api";
      status: "disabled" | "ready" | "unready";
    }
  | {
      event: "n5_review_status";
      service: "api";
      status: "disabled" | "ready" | "unready";
    }
  | {
      event: "n5_internal_inventory_evidence";
      service: "api";
      status: "succeeded";
      itemCount: number;
      inventoryCount: number;
      candidateCount: number;
      warehouseCount: number;
      hasNegativeInventory: boolean;
    };

export type SafeServiceLogger = (event: SafeServiceEvent) => void;

export async function readBoundedBody(
  request: IncomingMessage,
  maximumBytes = 65_536,
): Promise<string> {
  return (await readBoundedBytes(request, maximumBytes)).toString("utf8");
}

export async function readBoundedBytes(request: IncomingMessage, maximumBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    request.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.byteLength;
      if (totalBytes > maximumBytes) {
        settled = true;
        request.resume();
        reject(new BodyTooLargeError());
        return;
      }
      chunks.push(buffer);
    });
    request.once("end", () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
    request.once("aborted", () => {
      if (!settled) {
        settled = true;
        reject(new Error("request aborted"));
      }
    });
    request.once("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

function header(request: IncomingMessage, name: string): string {
  const value = request.headers[name];
  return typeof value === "string" ? value : "";
}
function boundBody(method:string,target:string,body:string):string {
  return `${method}\n${target}\n${createHash("sha256").update(body,"utf8").digest("hex")}`;
}

export function verifySignedJsonRequest(
  request: IncomingMessage,
  rawBody: string,
  options: { secret: string; nonceStore: NonceStore; nowMs?: number; bindRequest?: boolean },
): Promise<WebhookVerificationResult> {
  return verifyWebhookRequest(
    {
      secret: options.secret,
      timestamp: header(request, SIGNED_JSON_HEADERS.timestamp),
      nonce: header(request, SIGNED_JSON_HEADERS.nonce),
      signature: header(request, SIGNED_JSON_HEADERS.signature),
      body: options.bindRequest ? boundBody(request.method??"",request.url??"",rawBody) : rawBody,
    },
    {
      nowMs: options.nowMs ?? Date.now(),
      nonceStore: options.nonceStore,
    },
  );
}

export type SignedJsonPostResult =
  | { ok: true; status: number; data: unknown }
  | {
      ok: false;
      category: "timeout" | "network" | "http_error";
      status?: number;
      data?: unknown;
    };

export async function postSignedJson(
  url: string,
  value: unknown,
  options: { secret: string; timeoutMs: number; signal?: AbortSignal; bindRequest?: boolean },
): Promise<SignedJsonPostResult> {
  const body = JSON.stringify(value);
  const timestamp = String(Date.now());
  const nonce = randomBytes(16).toString("base64url");
  const signature = createWebhookSignature({
    secret: options.secret,
    timestamp,
    nonce,
    body: options.bindRequest ? boundBody("POST",new URL(url).pathname+new URL(url).search,body) : body,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SIGNED_JSON_HEADERS.timestamp]: timestamp,
        [SIGNED_JSON_HEADERS.nonce]: nonce,
        [SIGNED_JSON_HEADERS.signature]: signature,
      },
      body,
      signal: options.signal ? AbortSignal.any([controller.signal,options.signal]) : controller.signal,
    });
    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = undefined;
    }
    return response.ok
      ? { ok: true, status: response.status, data }
      : { ok: false, category: "http_error", status: response.status, data };
  } catch (error) {
    return {
      ok: false,
      category:
        error instanceof Error && error.name === "AbortError"
          ? "timeout"
          : "network",
    };
  } finally {
    clearTimeout(timeout);
  }
}
