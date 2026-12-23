import { useEffect, useRef, useState } from "react";

import {
  ReviewApiError,
  type InternalEvidence,
  type ReviewApi,
} from "../api/review-api.js";

type EvidenceApi = Pick<ReviewApi, "getEvidence">;
type EvidenceState = "closed" | "loading" | "ready" | "error";

function formatMalaysiaTime(value: string): string {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function errorMessage(error: unknown): string {
  if (error instanceof ReviewApiError) {
    if (error.category === "unauthorized") return "Your session expired. Sign in again.";
    if (error.category === "forbidden") return "You do not have access to this evidence.";
    if (error.category === "conflict") return "This review is no longer current.";
  }
  return "Current inventory evidence could not be loaded.";
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

export function InternalEvidencePanel(props: {
  readonly api: EvidenceApi;
  readonly draftId: string;
  readonly expectedVersion: number;
  readonly resetKey?: number;
  readonly onConflict?: () => void;
  readonly onForbidden?: () => void;
}) {
  const [state, setState] = useState<EvidenceState>("closed");
  const [evidence, setEvidence] = useState<InternalEvidence>();
  const [failure, setFailure] = useState<string>();
  const controller = useRef<AbortController | undefined>(undefined);

  function clear(): void {
    controller.current?.abort();
    controller.current = undefined;
    setEvidence(undefined);
    setFailure(undefined);
    setState("closed");
  }

  useEffect(() => {
    clear();
    return () => {
      controller.current?.abort();
      controller.current = undefined;
    };
  }, [props.draftId, props.expectedVersion, props.resetKey]);

  async function load(): Promise<void> {
    controller.current?.abort();
    const nextController = new AbortController();
    controller.current = nextController;
    setEvidence(undefined);
    setFailure(undefined);
    setState("loading");
    try {
      const nextEvidence = await props.api.getEvidence(
        props.draftId,
        props.expectedVersion,
        nextController.signal,
      );
      if (controller.current !== nextController || nextController.signal.aborted) return;
      if (!("source" in nextEvidence)) throw new ReviewApiError("service_unavailable");
      setEvidence(nextEvidence);
      setState("ready");
    } catch (error) {
      if (controller.current !== nextController || nextController.signal.aborted || isAbort(error)) return;
      setEvidence(undefined);
      if (error instanceof ReviewApiError && error.category === "conflict" && props.onConflict) {
        props.onConflict();
        return;
      }
      if (error instanceof ReviewApiError &&
          (error.category === "forbidden" || error.category === "unauthorized") &&
          props.onForbidden) {
        props.onForbidden();
        return;
      }
      setFailure(errorMessage(error));
      setState("error");
    }
  }

  if (state === "closed") {
    return (
      <aside className="internal-evidence" aria-labelledby="internal-evidence-heading">
        <div>
          <span className="internal-label">Internal only</span>
          <h2 id="internal-evidence-heading">Internal inventory evidence</h2>
        </div>
        <p>Do not share warehouse quantities or product codes with the customer.</p>
        <button type="button" className="secondary-button" onClick={() => void load()}>
          View current internal evidence
        </button>
      </aside>
    );
  }

  return (
    <aside
      className="internal-evidence"
      aria-labelledby="internal-evidence-heading"
      aria-busy={state === "loading"}
      aria-live="polite"
    >
      <div className="internal-evidence-heading-row">
        <div>
          <span className="internal-label">Internal only</span>
          <h2 id="internal-evidence-heading">Internal inventory evidence</h2>
        </div>
        <button type="button" className="secondary-button" onClick={clear}>
          Close internal evidence
        </button>
      </div>
      <p>Do not share warehouse quantities or product codes with the customer.</p>

      {state === "loading" ? <p role="status">Loading current evidence…</p> : null}
      {state === "error" ? (
        <div className="evidence-error" role="alert">
          <p>{failure}</p>
          <button type="button" className="secondary-button" onClick={() => void load()}>
            Retry
          </button>
        </div>
      ) : null}
      {state === "ready" && evidence ? (
        <div className="evidence-items">
          {evidence.items.map((item, index) => (
            <article className="evidence-item" key={`${item.keyword}:${index}`}>
              <p className="evidence-keyword">Search: {item.keyword}</p>
              {item.kind === "product_not_found" ? <p>No product found.</p> : null}
              {item.kind === "candidates" || item.kind === "too_many_matches" ? (
                <div>
                  <p>{item.kind === "too_many_matches" ? "Too many matches." : "Confirm one product:"}</p>
                  <ul>
                    {item.candidates.map((candidate) => (
                      <li key={candidate.productCode}>
                        <strong>{candidate.productName}</strong>{" "}
                        <span>{candidate.productCode}</span>{" "}
                        <span>{candidate.unit}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {item.kind === "inventory" ? (
                <div className="inventory-evidence-detail">
                  <table className="inventory-table" aria-label={`Inventory for ${item.productName}`}>
                    <thead>
                      <tr>
                        <th scope="col">Product</th>
                        <th scope="col">Location</th>
                        <th scope="col">UOM</th>
                        <th scope="col">Quantity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {item.warehouses.map((warehouse, index) => (
                        <tr key={warehouse.warehouseCode}>
                          {index === 0 ? (
                            <th scope="rowgroup" rowSpan={item.warehouses.length}>
                              <strong>{item.productName}</strong>
                              <span>{item.productCode}</span>
                            </th>
                          ) : null}
                          <td>{warehouse.warehouseName} ({warehouse.warehouseCode})</td>
                          {index === 0 ? <td rowSpan={item.warehouses.length}>{item.unit}</td> : null}
                          <td>{warehouse.bookQuantity}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <dl className="inventory-mobile-list" aria-label={`Inventory for ${item.productName}`}>
                    <div>
                      <dt>Product</dt>
                      <dd><strong>{item.productName}</strong> ({item.productCode})</dd>
                    </div>
                    <div>
                      <dt>UOM</dt>
                      <dd>{item.unit}</dd>
                    </div>
                    {item.warehouses.map((warehouse) => (
                      <div className="inventory-mobile-location" key={warehouse.warehouseCode}>
                        <dt>Location</dt>
                        <dd>{warehouse.warehouseName} ({warehouse.warehouseCode})</dd>
                        <dt>Quantity</dt>
                        <dd>{warehouse.bookQuantity}</dd>
                      </div>
                    ))}
                  </dl>
                  <p>Total: <strong>{item.totalBookQuantity} {item.unit}</strong></p>
                  {item.hasNegativeInventory ? (
                    <p className="negative-warning">Negative book inventory requires internal verification.</p>
                  ) : null}
                  <p className="query-time">Queried at {formatMalaysiaTime(item.queriedAt)}</p>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
    </aside>
  );
}
