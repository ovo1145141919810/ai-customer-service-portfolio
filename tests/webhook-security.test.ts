import { describe, expect, it } from "vitest";

import {
  InMemoryNonceStore,
  createWebhookSignature,
  verifyWebhookRequest,
} from "../packages/webhook-security/src/webhook-security.js";

const secret = "test-webhook-secret-at-least-32-chars";
const timestamp = "1735689600000";
const nonce = "nonce-123";
const body = '{"message":"hello"}';

describe("webhook signing", () => {
  it("uses the canonical timestamp.nonce.body HMAC-SHA256 payload", () => {
    expect(createWebhookSignature({ secret, timestamp, nonce, body })).toBe(
      "873c00c391037fa52cc562f8a3848024b1b1aace92ac40d7d20dcb540da255f8",
    );
  });

  it("accepts a fresh, correctly signed request once", async () => {
    const signature = createWebhookSignature({ secret, timestamp, nonce, body });

    await expect(
      verifyWebhookRequest(
        { secret, timestamp, nonce, body, signature },
        {
          nowMs: Number(timestamp) + 60_000,
          nonceStore: new InMemoryNonceStore(),
        },
      ),
    ).resolves.toEqual({ ok: true });
  });

  it("rejects a body changed after signing", async () => {
    const signature = createWebhookSignature({ secret, timestamp, nonce, body });

    await expect(
      verifyWebhookRequest(
        { secret, timestamp, nonce, body: `${body} `, signature },
        { nowMs: Number(timestamp), nonceStore: new InMemoryNonceStore() },
      ),
    ).resolves.toEqual({ ok: false, reason: "invalid_signature" });
  });

  it("rejects timestamps outside the five-minute window", async () => {
    const signature = createWebhookSignature({ secret, timestamp, nonce, body });

    await expect(
      verifyWebhookRequest(
        { secret, timestamp, nonce, body, signature },
        {
          nowMs: Number(timestamp) + 300_001,
          nonceStore: new InMemoryNonceStore(),
        },
      ),
    ).resolves.toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it.each([
    { timestamp: "not-a-number", nonce, signature: "a".repeat(64) },
    { timestamp, nonce: "", signature: "a".repeat(64) },
    { timestamp, nonce, signature: "not-hex" },
  ])("rejects malformed authentication fields", async (overrides) => {
    await expect(
      verifyWebhookRequest(
        { secret, body, ...overrides },
        { nowMs: Number(timestamp), nonceStore: new InMemoryNonceStore() },
      ),
    ).resolves.toEqual({ ok: false, reason: "invalid_request" });
  });

  it("rejects replay of a previously consumed nonce", async () => {
    const nonceStore = new InMemoryNonceStore();
    const signature = createWebhookSignature({ secret, timestamp, nonce, body });
    const request = { secret, timestamp, nonce, body, signature };
    const options = { nowMs: Number(timestamp), nonceStore };

    await expect(verifyWebhookRequest(request, options)).resolves.toEqual({
      ok: true,
    });
    await expect(verifyWebhookRequest(request, options)).resolves.toEqual({
      ok: false,
      reason: "replayed_nonce",
    });
  });

  it("retains future-dated nonces through the inclusive freshness boundary", async () => {
    const firstReceivedAt = Number(timestamp);
    const futureTimestamp = String(firstReceivedAt + 240_000);
    const nonceStore = new InMemoryNonceStore();
    const signature = createWebhookSignature({
      secret,
      timestamp: futureTimestamp,
      nonce,
      body,
    });
    const request = {
      secret,
      timestamp: futureTimestamp,
      nonce,
      body,
      signature,
    };

    await expect(
      verifyWebhookRequest(request, { nowMs: firstReceivedAt, nonceStore }),
    ).resolves.toEqual({ ok: true });
    await expect(
      verifyWebhookRequest(request, {
        nowMs: Number(futureTimestamp) + 300_000,
        nonceStore,
      }),
    ).resolves.toEqual({ ok: false, reason: "replayed_nonce" });
  });
});
