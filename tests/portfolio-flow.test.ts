import { describe, expect, it } from "vitest";
import { runCase } from "../demo/engine.js";
import { languages } from "../demo/cases.js";
import { loadWorkbookCatalogue, validateWorkbookCatalogueEvidence } from "../packages/product-knowledge/src/workbook-catalogue.js";

describe.each(languages)("review sandbox (%s)", locale => {
  it("keeps the same source for a follow-up and ignores replayed IDs", async () => {
    const first = await runCase("mask", locale, []);
    expect(first.source?.name).toBe("Rainfall Sheet Mask");
    expect(first.draft).toContain(first.source!.name);
    const follow = await runCase("mask", locale, ["replay", "approve", "followup"]);
    expect(follow.source).toMatchObject({name: first.source!.name, context: true, fields: ["usage"]});
    expect(follow.draft).toContain(({en: "ten minutes", zh: "十分钟", ms: "sepuluh minit"})[locale]);
    expect(follow.deliveries).toBe(1);
    const finish = await runCase("mask", locale, ["approve", "replay", "followup", "approve", "replay"]);
    expect(finish.deliveries).toBe(2);
    expect(finish.trace.filter(entry => entry.title === "Duplicate ignored")).toHaveLength(2);
    expect(finish.allowed).toEqual([]);
  });

  it("withholds financial documents on conflicting identity signals", async () => {
    const result = await runCase("invoice", locale, []);
    expect(result.status).toBe("blocked");
    expect(result).not.toHaveProperty("source");
    expect(result.trace[1]?.detail).toBe("identity_conflict");
    expect(result.allowed).toEqual(["handoff"]);
    await expect(runCase("invoice", locale, ["approve"])).rejects.toThrow("Invalid transition");
    expect((await runCase("invoice", locale, ["handoff"])).deliveries).toBe(0);
  });

  it("requires a fresh source check before dispatch", async () => {
    const result = await runCase("wash", locale, []);
    expect(result.status).toBe("expired");
    expect(result.source?.row).toBe(8);
    await expect(runCase("wash", locale, ["approve"])).rejects.toThrow();
    const renewed = await runCase("wash", locale, ["refresh", "approve"]);
    expect(renewed.deliveries).toBe(1);
    expect(renewed.transcript[1]?.body).toBe(result.draft);
    await expect(runCase("mask", locale, ["expire","approve"])).rejects.toThrow();
  });

  it("does not fabricate directions for a product without them", async () => {
    const result = await runCase("cream", locale, []);
    expect(result.source?.row).toBe(9);
    expect(result.status).toBe("review");
    expect(result.draft).toBe("");
    expect(result.deliveries).toBe(0);
    expect(result.allowed).toEqual(["handoff"]);
  });
});

it("rejects tampered evidence and applies the 120-second cut-off", () => {
  const catalogue = loadWorkbookCatalogue("")!;
  const checkedAt = "2025-01-01T10:00:00.000Z";
  const document = catalogue.getDocument(7)!;
  const reply = catalogue.renderReply({locale: "en", selections: [{document, requested: ["usage"]}]})!;
  const proof = catalogue.evidence({row: 7, locale: "en", conversationVersion: 1, checkedAt, text: reply.text, requested: ["usage"]});
  const validate = (value: unknown, elapsed: number) =>
    validateWorkbookCatalogueEvidence(value, "", new Date(Date.parse(checkedAt) + elapsed)).status;
  expect(validate(proof, 120_000)).toBe("valid");
  expect(validate(proof, 120_001)).toBe("stale");
  expect(validate({...proof, text: "Unverified claim"}, 10)).toBe("stale");
  expect(validate({...proof, document: {...document, publicName: "Another item"}}, 10)).toBe("stale");
});
