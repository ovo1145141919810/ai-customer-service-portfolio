import type { ScalarInput } from "../../contracts/src/query-request.js";
import type { NormalizedColumnType } from "./catalog-types.js";
import type {
  AuthorizedQuery,
  ResolvedColumn,
  ResolvedFilter,
  ResolvedSelection,
} from "./policy-guard.js";
import { isAuthorizedQuery } from "./policy-guard.js";
import { QueryLayerError } from "./errors.js";

export type NormalizedParameterType = Exclude<
  NormalizedColumnType,
  "binary" | "unsupported"
>;

export interface CompiledParameter {
  readonly name: string;
  readonly type: NormalizedParameterType;
  readonly value: ScalarInput;
}

export interface CompiledOutput {
  readonly alias: string;
  readonly type: "text" | "integer" | "decimal" | "boolean" | "date" | "datetime" | "uuid";
}

export interface CompiledQuery {
  readonly source: AuthorizedQuery["source"];
  readonly database: AuthorizedQuery["database"];
  readonly sql: string;
  readonly parameters: readonly CompiledParameter[];
  readonly outputs: readonly CompiledOutput[];
  readonly timeoutMs: number;
  readonly limit: number;
  readonly objectsUsed: readonly string[];
  readonly accessReason?: string;
}

const compiledQueries = new WeakSet<object>();
const MAX_SQL_SERVER_PARAMETERS = 2_100;

export function isCompiledQuery(value: unknown): value is CompiledQuery {
  return (
    typeof value === "object" &&
    value !== null &&
    compiledQueries.has(value)
  );
}

function quoteIdentifier(value: string): string {
  return `[${value.replaceAll("]", "]]")}]`;
}

function renderColumn(column: ResolvedColumn): string {
  return `${quoteIdentifier(column.object.alias)}.${quoteIdentifier(column.column.name)}`;
}

function parameterType(column: ResolvedColumn): NormalizedParameterType {
  return column.column.type as NormalizedParameterType;
}

function freezeCompiledQuery(query: CompiledQuery): CompiledQuery {
  for (const parameter of query.parameters) Object.freeze(parameter);
  Object.freeze(query.parameters);
  for (const output of query.outputs) Object.freeze(output);
  Object.freeze(query.outputs);
  Object.freeze(query.objectsUsed);
  return Object.freeze(query);
}

function escapeLike(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_")
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]");
}

function compileSelection(selection: ResolvedSelection): string {
  const expression =
    selection.request.kind === "aggregate"
      ? `${selection.request.fn.toUpperCase()}(${renderColumn(selection.column)})`
      : renderColumn(selection.column);
  const type = selectionType(selection);
  const output = type === "integer" || type === "decimal"
    ? `CONVERT(nvarchar(100), ${expression})`
    : expression;
  return `${output} AS ${quoteIdentifier(selection.request.alias)}`;
}

function selectionType(selection: ResolvedSelection): CompiledOutput["type"] {
  if (selection.request.kind === "aggregate" && selection.request.fn === "count") {
    return "integer";
  }
  return selection.column.column.type as CompiledOutput["type"];
}

export function compileQuery(authorized: AuthorizedQuery): CompiledQuery {
  if (!isAuthorizedQuery(authorized)) {
    throw new QueryLayerError("invalid_request", "authorizedQuery");
  }
  const parameters: CompiledParameter[] = [];
  const addParameter = (
    type: NormalizedParameterType,
    value: ScalarInput,
  ): string => {
    if (parameters.length >= MAX_SQL_SERVER_PARAMETERS) {
      throw new QueryLayerError("unsupported_operation", "parameters");
    }
    const name = `p${parameters.length}`;
    parameters.push({ name, type, value });
    return `@${name}`;
  };

  const lines: string[] = [];
  if (authorized.request.offset === 0) {
    const limit = addParameter("integer", authorized.request.limit);
    lines.push(`SELECT TOP (${limit})`);
  } else {
    lines.push("SELECT");
  }
  lines.push(
    authorized.selections
      .map((selection) => `  ${compileSelection(selection)}`)
      .join(",\n"),
  );

  const root = authorized.objects[0]!;
  lines.push(
    `FROM ${quoteIdentifier(root.catalog.schema)}.${quoteIdentifier(root.catalog.name)} AS ${quoteIdentifier(root.alias)}`,
  );
  for (const join of authorized.joins) {
    const joinKeyword = join.request.type === "inner" ? "INNER JOIN" : "LEFT JOIN";
    lines.push(
      `${joinKeyword} ${quoteIdentifier(join.target.catalog.schema)}.${quoteIdentifier(join.target.catalog.name)} AS ${quoteIdentifier(join.target.alias)}`,
    );
    join.pairs.forEach((pair, index) => {
      lines.push(
        `${index === 0 ? "  ON" : " AND"} ${renderColumn(pair.left)} = ${renderColumn(pair.right)}`,
      );
    });
  }

  const compileFilter = (filter: ResolvedFilter): string => {
    const column = renderColumn(filter.column);
    const type = parameterType(filter.column);
    const { operator } = filter.request;
    if (operator === "isNull") return `${column} IS NULL`;
    if (operator === "isNotNull") return `${column} IS NOT NULL`;
    if (operator === "in") {
      const names = filter.request.value.map((value) => addParameter(type, value));
      return `${column} IN (${names.join(", ")})`;
    }
    if (operator === "between") {
      const lower = addParameter(type, filter.request.value[0]);
      const upper = addParameter(type, filter.request.value[1]);
      return `${column} BETWEEN ${lower} AND ${upper}`;
    }
    if (operator === "contains" || operator === "startsWith") {
      const escaped = escapeLike(filter.request.value as string);
      const value = operator === "contains" ? `%${escaped}%` : `${escaped}%`;
      const name = addParameter("text", value);
      return `${column} LIKE ${name} ESCAPE '\\'`;
    }
    const operators = {
      eq: "=",
      neq: "<>",
      gt: ">",
      gte: ">=",
      lt: "<",
      lte: "<=",
    } as const;
    const value = "value" in filter.request ? filter.request.value : null;
    const name = addParameter(type, value);
    return `${column} ${operators[operator]} ${name}`;
  };

  if (authorized.filters.length > 0) {
    const filters = authorized.filters.map(compileFilter);
    lines.push(`WHERE ${filters[0]}`);
    for (const filter of filters.slice(1)) lines.push(`  AND ${filter}`);
  }
  if (authorized.groupBy.length > 0) {
    lines.push(`GROUP BY ${authorized.groupBy.map(renderColumn).join(", ")}`);
  }
  if (authorized.orderBy.length > 0) {
    lines.push(
      `ORDER BY ${authorized.orderBy
        .map((order) => `${renderColumn(order.column)} ${order.request.direction.toUpperCase()}`)
        .join(", ")}`,
    );
  }
  if (authorized.request.offset > 0) {
    const offset = addParameter("integer", authorized.request.offset);
    const limit = addParameter("integer", authorized.request.limit);
    lines.push(`OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`);
  }

  const accessReason = authorized.request.accessReason;
  const compiled = freezeCompiledQuery({
    source: authorized.source,
    database: authorized.database,
    sql: lines.join("\n"),
    parameters,
    outputs: authorized.selections.map((selection) => ({
      alias: selection.request.alias,
      type: selectionType(selection),
    })),
    timeoutMs: authorized.request.timeoutMs,
    limit: authorized.request.limit,
    objectsUsed: authorized.objects.map(
      (object) => `${object.catalog.schema}.${object.catalog.name}`,
    ),
    ...(accessReason === undefined ? {} : { accessReason }),
  });
  compiledQueries.add(compiled);
  return compiled;
}
