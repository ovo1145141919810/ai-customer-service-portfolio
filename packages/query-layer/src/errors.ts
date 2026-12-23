export type QueryErrorCategory =
  | "invalid_request"
  | "invalid_scope"
  | "scope_expired"
  | "source_not_allowed"
  | "object_not_found"
  | "object_not_allowed"
  | "column_not_found"
  | "column_not_allowed"
  | "relationship_not_approved"
  | "cross_database_dependency"
  | "unsupported_operation"
  | "permission_denied"
  | "query_timeout"
  | "source_unavailable"
  | "catalog_unavailable"
  | "malformed_source_result";

export class QueryLayerError extends Error {
  constructor(
    readonly category: QueryErrorCategory,
    readonly field: string,
  ) {
    super(`${category}: ${field}`);
    this.name = "QueryLayerError";
  }
}
