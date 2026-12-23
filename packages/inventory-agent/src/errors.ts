export type InventoryAgentErrorCategory =
  | "invalid_request"
  | "product_not_found"
  | "too_many_matches"
  | "inventory_unit_mismatch"
  | "inventory_mapping_incomplete"
  | "inventory_changed_during_query"
  | "query_timeout"
  | "permission_denied"
  | "source_unavailable"
  | "malformed_source_result";

const categories: readonly InventoryAgentErrorCategory[] = [
  "invalid_request",
  "product_not_found",
  "too_many_matches",
  "inventory_unit_mismatch",
  "inventory_mapping_incomplete",
  "inventory_changed_during_query",
  "query_timeout",
  "permission_denied",
  "source_unavailable",
  "malformed_source_result",
];

export class InventoryAgentError extends Error {
  readonly category: InventoryAgentErrorCategory;

  constructor(category: InventoryAgentErrorCategory) {
    const safeCategory = categories.includes(category) ? category : "invalid_request";
    super(safeCategory);
    this.category = safeCategory;
    this.name = "InventoryAgentError";
  }
}
