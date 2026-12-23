import { createHash } from "node:crypto";
import { parseEvidenceSnapshot, parseInventoryEvidenceSnapshot,
  type EvidenceSnapshot, type EvidenceSnapshotV3, type PublicFact } from "./contracts.js";

export function fingerprintPublicFacts(facts: readonly PublicFact[]): string {
  // Match the evidence contract and private.n7_fact_hash, independently of object insertion order.
  return createHash("sha256").update(JSON.stringify(facts.map(({factId, kind, text, required}) =>
    ({factId, kind, text, required}))), "utf8").digest("hex");
}

export function fingerprintReplyFacts(value: EvidenceSnapshot): string {
  const parsed = parseEvidenceSnapshot(value);
  const { queriedAt: _queryTime, conversationVersion: _generation, ...facts } = parsed;
  if (parsed.schemaVersion === 2) {
    const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b, "en")).map(([key, item]) => [key, canonical(item)])) : value;
    return createHash("sha256").update(JSON.stringify(canonical({...facts, products: parsed.products.map(p => {
      const {queriedAt: _sourceTime, ...source} = p.source;
      return {...p, source};
    })})), "utf8").digest("hex");
  }
  return createHash("sha256").update(JSON.stringify(facts), "utf8").digest("hex");
}

export function fingerprintInventoryEvidence(value: EvidenceSnapshotV3): string {
  const parsed = parseInventoryEvidenceSnapshot(value);
  const {conversationVersion: _version, queriedAt: _time, ...fixed} = parsed;
  const results = parsed.results.map(result => {
    const {observedAt: _observed, ...rest} = result;
    if (rest.kind !== "resolved") return rest;
    const {queriedAt: _stockTime, ...stock} = rest;
    return stock;
  });
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b, "en"))
      .map(([key, item]) => [key, canonical(item)])) : value;
  return createHash("sha256").update(JSON.stringify(canonical({...fixed, results})), "utf8").digest("hex");
}
