import { useState } from "react";
import type { KnowledgeEvidencePreview, MissingKind } from "../../../../packages/product-knowledge/src/contracts.js";

const missingLabels: Record<MissingKind, string> = {
  product_selection: "Product selection needed", public_fact: "Public facts incomplete",
  approved_translation: "Approved translation missing", inventory_mapping: "Inventory mapping not confirmed",
  source_unavailable: "Current source unavailable",
};
export function PublicKnowledgeEvidencePanel(props: { readonly evidence: KnowledgeEvidencePreview }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="public-evidence-panel" aria-label="Public reply evidence">
      <div className="detail-heading-row">
        <div><p className="eyebrow">Employee only</p><h3>Public reply evidence</h3></div>
        <button type="button" className="secondary-button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide public reply evidence" : "View public reply evidence"}
        </button>
      </div>
      {open ? (
        <div>
          <p>Reply kind: {props.evidence.replyKind}</p>
          {props.evidence.templateFallback ? <p role="status">Template fallback used</p> : null}
          {props.evidence.missing.map((missing) => <p key={missing} role="status">{missingLabels[missing]}</p>)}
          {props.evidence.products?.map(product => <p key={product.publicName}>
            {product.publicName} · Source: {product.source.toUpperCase()} · <time dateTime={product.queriedAt}>{product.queriedAt}</time>
          </p>)}
          <ul>{props.evidence.publicFacts.map((fact, index) => (
            <li key={`${index}:${fact.factId}`}><span>{fact.kind}{fact.required ? " · Required" : ""}</span><p className="literal-text">{fact.text}</p></li>
          ))}</ul>
          <p>Original query time: {props.evidence.queriedAt ?? "Not available"}</p>
          <p>Last validated: {props.evidence.validatedAt ?? "Not yet validated"}</p>
        </div>
      ) : null}
    </section>
  );
}
