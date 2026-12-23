import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1_000;
const HEX_SHA256 = /^[a-f0-9]{64}$/i;
const NONCE = /^[A-Za-z0-9_-]{8,128}$/;
const MILLIS_TIMESTAMP = /^\d{13}$/;

export interface NonceStore {
  consume(nonce: string, expiresAtMs: number, nowMs: number): Promise<boolean>;
}

export class InMemoryNonceStore implements NonceStore {
  readonly #expirations = new Map<string, number>();

  async consume(
    nonce: string,
    expiresAtMs: number,
    nowMs: number,
  ): Promise<boolean> {
    for (const [storedNonce, expiration] of this.#expirations) {
      if (expiration <= nowMs) {
        this.#expirations.delete(storedNonce);
      }
    }

    if (this.#expirations.has(nonce)) {
      return false;
    }

    this.#expirations.set(nonce, expiresAtMs);
    return true;
  }
}

export interface WebhookSignatureInput {
  secret: string;
  timestamp: string;
  nonce: string;
  body: string;
}

export function createWebhookSignature(input: WebhookSignatureInput): string {
  return createHmac("sha256", input.secret)
    .update(`${input.timestamp}.${input.nonce}.${input.body}`, "utf8")
    .digest("hex");
}

export type WebhookVerificationResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "invalid_request"
        | "stale_timestamp"
        | "invalid_signature"
        | "replayed_nonce";
    };

export async function verifyWebhookRequest(
  input: WebhookSignatureInput & { signature: string },
  options: { nowMs: number; nonceStore: NonceStore },
): Promise<WebhookVerificationResult> {
  if (
    typeof input.body !== "string" ||
    !MILLIS_TIMESTAMP.test(input.timestamp) ||
    !NONCE.test(input.nonce) ||
    !HEX_SHA256.test(input.signature)
  ) {
    return { ok: false, reason: "invalid_request" };
  }

  const timestampMs = Number(input.timestamp);
  if (Math.abs(options.nowMs - timestampMs) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, reason: "stale_timestamp" };
  }

  const expected = Buffer.from(createWebhookSignature(input), "hex");
  const actual = Buffer.from(input.signature, "hex");
  if (!timingSafeEqual(expected, actual)) {
    return { ok: false, reason: "invalid_signature" };
  }

  const consumed = await options.nonceStore.consume(
    input.nonce,
    timestampMs + MAX_CLOCK_SKEW_MS + 1,
    options.nowMs,
  );
  if (!consumed) {
    return { ok: false, reason: "replayed_nonce" };
  }

  return { ok: true };
}
