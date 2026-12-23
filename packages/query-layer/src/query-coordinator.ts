import {
  parseQueryRequest,
  type SourceSystem,
} from "../../contracts/src/query-request.js";
import { parseAccessScope } from "./access-scope.js";
import type { RelationshipRegistry } from "./approved-relationships.js";
import type { CatalogProvider } from "./catalog-provider.js";
import type { SourceDatabase } from "./catalog-types.js";
import { QueryLayerError } from "./errors.js";
import {
  authorizeQuery,
  type AuthorizedQuery,
  type ResolvedSelection,
} from "./policy-guard.js";
import type { DriverValue, QueryScalar } from "./source-executor.js";
import type { SourcePoolRegistry } from "./source-pool-registry.js";
import { compileQuery } from "./sql-compiler.js";

export interface QueryProvenance {
  readonly sourceSystem: SourceSystem;
  readonly database: SourceDatabase;
  readonly readOnly: true;
  readonly queriedAt: string;
  readonly accessReason?: string;
  readonly objectsUsed: readonly string[];
  readonly rowCount: number;
  readonly truncated: boolean;
}

export interface QueryResult {
  readonly rows: readonly Readonly<Record<string, QueryScalar>>[];
  readonly provenance: QueryProvenance;
}

export interface QueryCoordinatorOptions {
  readonly catalogs: Readonly<Partial<Record<SourceSystem, CatalogProvider>>>;
  readonly relationships: Readonly<Partial<Record<SourceSystem, RelationshipRegistry>>>;
  readonly pools: SourcePoolRegistry;
  readonly nowMs: () => number;
}

type OutputType =
  | "text"
  | "integer"
  | "decimal"
  | "boolean"
  | "date"
  | "datetime"
  | "uuid";

const DECIMAL_PATTERN = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const INTEGER_PATTERN = /^-?(0|[1-9]\d*)$/;

function malformed(): never {
  throw new QueryLayerError("malformed_source_result", "rows");
}

function outputType(selection: ResolvedSelection): OutputType {
  if (selection.request.kind === "aggregate") {
    if (selection.request.fn === "count") return "integer";
  }
  const type = selection.column.column.type;
  if (type === "binary" || type === "unsupported") return malformed();
  return type;
}

function isNumericWrapper(
  value: DriverValue,
): value is { readonly kind: "decimal" | "bigint"; readonly value: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof Date) &&
    Object.keys(value).length === 2 &&
    "kind" in value &&
    "value" in value &&
    (value.kind === "decimal" || value.kind === "bigint") &&
    typeof value.value === "string"
  );
}

function normalizeValue(value: DriverValue, type: OutputType): QueryScalar {
  if (value === null) return null;
  if (type === "text" || type === "uuid") {
    if (typeof value !== "string") return malformed();
    return value;
  }
  if (type === "boolean") {
    if (typeof value !== "boolean") return malformed();
    return value;
  }
  if (type === "integer") {
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value)) return malformed();
      return value;
    }
    if (
      isNumericWrapper(value) &&
      value.kind === "bigint" &&
      INTEGER_PATTERN.test(value.value)
    ) {
      return value.value;
    }
    return malformed();
  }
  if (type === "decimal") {
    if (
      isNumericWrapper(value) &&
      value.kind === "decimal" &&
      DECIMAL_PATTERN.test(value.value)
    ) {
      return value.value;
    }
    return malformed();
  }
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    return malformed();
  }
  return value.toISOString();
}

function normalizeRows(
  authorized: AuthorizedQuery,
  value: unknown,
): Readonly<Record<string, QueryScalar>>[] {
  if (
    !Array.isArray(value) ||
    value.length > authorized.request.limit ||
    value.length > 200 ||
    Array.from({ length: value.length }, (_, index) => index).some(
      (index) => !Object.hasOwn(value, index),
    )
  ) {
    return malformed();
  }
  const outputs = authorized.selections.map((selection) => ({
    alias: selection.request.alias,
    type: outputType(selection),
  }));
  const expected = new Set(outputs.map((output) => output.alias));
  return value.map((candidate) => {
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      Array.isArray(candidate) ||
      candidate instanceof Date
    ) {
      return malformed();
    }
    const row = candidate as Record<string, DriverValue>;
    const fields = Object.keys(row);
    if (
      fields.length !== expected.size ||
      fields.some((field) => !expected.has(field)) ||
      outputs.some((output) => !Object.hasOwn(row, output.alias))
    ) {
      return malformed();
    }
    return Object.fromEntries(
      outputs.map((output) => [
        output.alias,
        normalizeValue(row[output.alias]!, output.type),
      ]),
    );
  });
}

export class QueryCoordinator {
  private readonly catalogs: QueryCoordinatorOptions["catalogs"];
  private readonly relationships: Partial<Record<SourceSystem, RelationshipRegistry>>;
  private readonly pools: SourcePoolRegistry;
  private readonly nowMs: () => number;

  constructor(options: QueryCoordinatorOptions) {
    this.catalogs = options.catalogs;
    this.relationships = { ...options.relationships };
    this.pools = options.pools;
    this.nowMs = options.nowMs;
  }

  async execute(requestInput: unknown, scopeInput: unknown): Promise<QueryResult> {
    const request = parseQueryRequest(requestInput);
    const scope = parseAccessScope(scopeInput, this.nowMs());
    const executor = this.pools.require(request.source);
    const provider = this.catalogs[request.source];
    const registry = this.relationships[request.source];
    if (!provider || !registry) {
      throw new QueryLayerError("catalog_unavailable", "catalog");
    }
    const catalog = await provider.getSnapshot();
    const relationships = registry.forCatalog(catalog);
    this.relationships[request.source] = relationships;
    const authorized = authorizeQuery(
      request,
      scope,
      catalog,
      relationships,
      this.nowMs(),
    );
    const compiled = compileQuery(authorized);
    let driverRows: unknown;
    try {
      driverRows = await executor.execute(compiled);
    } catch (error) {
      if (error instanceof QueryLayerError) {
        if (error.category === "malformed_source_result") {
          throw new QueryLayerError("malformed_source_result", "rows");
        }
        if (
          error.category === "query_timeout" ||
          error.category === "permission_denied" ||
          error.category === "source_unavailable"
        ) {
          throw new QueryLayerError(error.category, "source");
        }
      }
      throw new QueryLayerError("source_unavailable", "source");
    }
    const rows = normalizeRows(authorized, driverRows);
    const queriedAt = new Date(this.nowMs()).toISOString();
    const accessReason = compiled.accessReason;
    return {
      rows: structuredClone(rows),
      provenance: {
        sourceSystem: compiled.source,
        database: compiled.database,
        readOnly: true,
        queriedAt,
        objectsUsed: [...compiled.objectsUsed],
        rowCount: rows.length,
        truncated: rows.length === compiled.limit,
        ...(accessReason === undefined ? {} : { accessReason }),
      },
    };
  }
}
