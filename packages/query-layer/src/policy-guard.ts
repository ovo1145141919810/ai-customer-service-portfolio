import {
  parseQueryRequest,
  type Filter,
  type JoinRef,
  type OrderBy,
  type QueryRequest,
  type Selection,
  type SourceSystem,
} from "../../contracts/src/query-request.js";
import {
  parseAccessScope,
  type AccessScope,
  type ObjectGrant,
  type ScopeOperation,
} from "./access-scope.js";
import type { RelationshipRegistry } from "./approved-relationships.js";
import type {
  CatalogColumn,
  CatalogObject,
  CatalogRelationship,
  CatalogSnapshot,
  SourceDatabase,
} from "./catalog-types.js";
import { SOURCE_DATABASES } from "./catalog-types.js";
import { QueryLayerError, type QueryErrorCategory } from "./errors.js";

export interface ResolvedObject {
  readonly alias: string;
  readonly catalog: CatalogObject;
}

export interface ResolvedColumn {
  readonly object: ResolvedObject;
  readonly column: CatalogColumn;
}

export interface ResolvedJoinColumnPair {
  readonly left: ResolvedColumn;
  readonly right: ResolvedColumn;
}

export interface ResolvedJoin {
  readonly request: JoinRef;
  readonly relationship: CatalogRelationship;
  readonly target: ResolvedObject;
  readonly pairs: readonly ResolvedJoinColumnPair[];
}

export interface ResolvedSelection {
  readonly request: Selection;
  readonly column: ResolvedColumn;
}

export interface ResolvedFilter {
  readonly request: Filter;
  readonly column: ResolvedColumn;
}

export interface ResolvedOrderBy {
  readonly request: OrderBy;
  readonly column: ResolvedColumn;
}

export interface AuthorizedQuery {
  readonly request: QueryRequest;
  readonly scopeId: string;
  readonly source: SourceSystem;
  readonly database: SourceDatabase;
  readonly objects: readonly ResolvedObject[];
  readonly joins: readonly ResolvedJoin[];
  readonly selections: readonly ResolvedSelection[];
  readonly filters: readonly ResolvedFilter[];
  readonly groupBy: readonly ResolvedColumn[];
  readonly orderBy: readonly ResolvedOrderBy[];
}

const authorizedQueries = new WeakSet<object>();

export function isAuthorizedQuery(value: unknown): value is AuthorizedQuery {
  return typeof value === "object" && value !== null && authorizedQueries.has(value);
}

function folded(value: string): string {
  return value.toLocaleLowerCase("en-US");
}

function objectKey(schema: string, object: string): string {
  return `${folded(schema)}.${folded(object)}`;
}

function fail(category: QueryErrorCategory, field: string): never {
  throw new QueryLayerError(category, field);
}

function freezeClone<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (candidate: unknown): void => {
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      Object.isFrozen(candidate)
    ) {
      return;
    }
    for (const child of Object.values(candidate)) freeze(child);
    Object.freeze(candidate);
  };
  freeze(clone);
  return clone;
}

function buildCatalogIndex(catalog: CatalogSnapshot): Map<string, CatalogObject> {
  const index = new Map<string, CatalogObject>();
  for (const object of catalog.objects) {
    const key = objectKey(object.schema, object.name);
    if (index.has(key)) fail("catalog_unavailable", "catalog.objects");
    index.set(key, object);
  }
  return index;
}

function buildGrantIndex(scope: AccessScope): Map<string, ObjectGrant> {
  return new Map(
    scope.grants.map((grant) => [
      `${grant.source}.${objectKey(grant.schema, grant.object)}`,
      grant,
    ]),
  );
}

function findColumn(object: CatalogObject, name: string, field: string): CatalogColumn {
  const matches = object.columns.filter(
    (column) => folded(column.name) === folded(name),
  );
  if (matches.length === 0) fail("column_not_found", `${field}.column`);
  if (matches.length !== 1) fail("catalog_unavailable", "catalog.columns");
  return matches[0]!;
}

function requireGrant(
  grantIndex: ReadonlyMap<string, ObjectGrant>,
  source: SourceSystem,
  object: CatalogObject,
  field: string,
): ObjectGrant {
  const grant = grantIndex.get(`${source}.${objectKey(object.schema, object.name)}`);
  if (!grant) fail("object_not_allowed", field);
  return grant;
}

function requireColumnOperation(
  grant: ObjectGrant,
  column: CatalogColumn,
  operation: ScopeOperation,
  field: string,
): void {
  const columnGrant = grant.columns.find(
    (candidate) => folded(candidate.name) === folded(column.name),
  );
  if (!columnGrant || !columnGrant.operations.includes(operation)) {
    fail("column_not_allowed", field);
  }
}

function assertUsableColumn(column: CatalogColumn, field: string): void {
  if (column.type === "binary" || column.type === "unsupported") {
    fail("unsupported_operation", field);
  }
}

function isNumeric(type: CatalogColumn["type"]): boolean {
  return type === "integer" || type === "decimal";
}

function isTemporal(type: CatalogColumn["type"]): boolean {
  return type === "date" || type === "datetime";
}

function validScalarForType(
  type: CatalogColumn["type"],
  value: unknown,
): boolean {
  if (type === "text" || type === "uuid") return typeof value === "string";
  if (type === "integer") return typeof value === "number" && Number.isSafeInteger(value);
  if (type === "decimal") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (isTemporal(type)) {
    return typeof value === "string" && Number.isFinite(Date.parse(value));
  }
  return false;
}

function assertFilterCompatible(filter: Filter, column: CatalogColumn, field: string): void {
  assertUsableColumn(column, `${field}.column`);
  const { operator } = filter;
  if (operator === "isNull" || operator === "isNotNull") return;
  if (operator === "contains" || operator === "startsWith") {
    if (column.type !== "text" || typeof filter.value !== "string") {
      fail("unsupported_operation", field);
    }
    return;
  }
  if (operator === "gt" || operator === "gte" || operator === "lt" || operator === "lte") {
    if (!(isNumeric(column.type) || isTemporal(column.type)) || !validScalarForType(column.type, filter.value)) {
      fail("unsupported_operation", field);
    }
    return;
  }
  if (operator === "between") {
    if (
      !(isNumeric(column.type) || isTemporal(column.type)) ||
      !filter.value.every((value) => validScalarForType(column.type, value))
    ) {
      fail("unsupported_operation", field);
    }
    return;
  }
  if (operator === "in") {
    if (!filter.value.every((value) => validScalarForType(column.type, value))) {
      fail("unsupported_operation", field);
    }
    return;
  }
  if (!("value" in filter) || !validScalarForType(column.type, filter.value)) {
    fail("unsupported_operation", field);
  }
}

function assertAggregateCompatible(
  selection: Extract<Selection, { kind: "aggregate" }>,
  column: CatalogColumn,
  field: string,
): void {
  assertUsableColumn(column, `${field}.column`);
  if ((selection.fn === "sum" || selection.fn === "avg") && !isNumeric(column.type)) {
    fail("unsupported_operation", field);
  }
  if (
    (selection.fn === "min" || selection.fn === "max") &&
    !(isNumeric(column.type) || isTemporal(column.type))
  ) {
    fail("unsupported_operation", field);
  }
}

function sameObject(
  object: ResolvedObject,
  side: CatalogRelationship["left"],
): boolean {
  return objectKey(object.catalog.schema, object.catalog.name) === objectKey(side.schema, side.object);
}

function columnIdentity(column: ResolvedColumn): string {
  return `${folded(column.object.alias)}.${folded(column.column.name)}`;
}

export function authorizeQuery(
  input: QueryRequest,
  scopeInput: AccessScope,
  catalog: CatalogSnapshot,
  relationships: RelationshipRegistry,
  nowMs: number,
): AuthorizedQuery {
  const request = parseQueryRequest(input);
  const scope = parseAccessScope(scopeInput, nowMs);
  const expectedDatabase = SOURCE_DATABASES[request.source];
  if (!scope.sources.includes(request.source)) fail("source_not_allowed", "source");
  if (request.limit > scope.maxRows) fail("source_not_allowed", "limit");
  if (
    catalog.source !== request.source ||
    catalog.database !== expectedDatabase ||
    relationships.catalog !== catalog ||
    relationships.catalog.source !== request.source ||
    relationships.catalog.database !== expectedDatabase
  ) {
    fail("catalog_unavailable", "catalog");
  }

  const catalogIndex = buildCatalogIndex(catalog);
  const grantIndex = buildGrantIndex(scope);
  const aliases = new Map<string, ResolvedObject>();
  const objects: ResolvedObject[] = [];
  const joins: ResolvedJoin[] = [];

  const fromCatalog = catalogIndex.get(objectKey(request.from.schema, request.from.name));
  if (!fromCatalog) fail("object_not_found", "from");
  if (!fromCatalog.queryable) {
    fail(fromCatalog.unavailableReason ?? "unsupported_operation", "from");
  }
  requireGrant(grantIndex, request.source, fromCatalog, "from");
  const fromObject: ResolvedObject = { alias: request.from.alias, catalog: fromCatalog };
  aliases.set(folded(fromObject.alias), fromObject);
  objects.push(fromObject);

  request.joins.forEach((join, joinIndex) => {
    const field = `joins.${joinIndex}`;
    if (!scope.relationshipIds.some((id) => folded(id) === folded(join.relationshipId))) {
      fail("relationship_not_approved", `${field}.relationshipId`);
    }
    const relationship = relationships.require(join.relationshipId);
    if (relationship.source !== request.source) {
      fail("relationship_not_approved", `${field}.relationshipId`);
    }
    const leftMatches = objects.filter((object) => sameObject(object, relationship.left));
    const rightMatches = objects.filter((object) => sameObject(object, relationship.right));
    if ((leftMatches.length === 1) === (rightMatches.length === 1)) {
      fail("unsupported_operation", field);
    }
    const existing = leftMatches[0] ?? rightMatches[0]!;
    const targetSide = leftMatches.length === 1 ? relationship.right : relationship.left;
    const existingSide = leftMatches.length === 1 ? relationship.left : relationship.right;
    const targetCatalog = catalogIndex.get(objectKey(targetSide.schema, targetSide.object));
    if (!targetCatalog) fail("object_not_found", field);
    if (!targetCatalog.queryable) {
      fail(targetCatalog.unavailableReason ?? "unsupported_operation", field);
    }
    const targetGrant = requireGrant(grantIndex, request.source, targetCatalog, field);
    const existingGrant = requireGrant(grantIndex, request.source, existing.catalog, field);
    const target: ResolvedObject = { alias: join.alias, catalog: targetCatalog };
    const pairs: ResolvedJoinColumnPair[] = [];
    existingSide.columns.forEach((existingName, pairIndex) => {
      const targetName = targetSide.columns[pairIndex];
      if (targetName === undefined) fail("relationship_not_approved", `${field}.relationshipId`);
      const existingColumn = findColumn(existing.catalog, existingName, field);
      const targetColumn = findColumn(targetCatalog, targetName, field);
      assertUsableColumn(existingColumn, `${field}.relationshipId`);
      assertUsableColumn(targetColumn, `${field}.relationshipId`);
      requireColumnOperation(existingGrant, existingColumn, "join", `${field}.relationshipId`);
      requireColumnOperation(targetGrant, targetColumn, "join", `${field}.relationshipId`);
      pairs.push({
        left: { object: existing, column: existingColumn },
        right: { object: target, column: targetColumn },
      });
    });
    aliases.set(folded(target.alias), target);
    objects.push(target);
    joins.push({ request: join, relationship, target, pairs });
  });
  if (objects.length > 4) fail("unsupported_operation", "joins");

  const resolveColumn = (
    reference: { object: string; column: string },
    field: string,
    operation: ScopeOperation,
  ): ResolvedColumn => {
    const object = aliases.get(folded(reference.object));
    if (!object) fail("object_not_found", `${field}.object`);
    const column = findColumn(object.catalog, reference.column, field);
    assertUsableColumn(column, field);
    const grant = requireGrant(grantIndex, request.source, object.catalog, field);
    requireColumnOperation(grant, column, operation, field);
    return { object, column };
  };

  const selections = request.select.map((selection, index): ResolvedSelection => {
    const field = `select.${index}`;
    const operation = selection.kind === "aggregate" ? "aggregate" : "select";
    const column = resolveColumn(selection.column, `${field}.column`, operation);
    if (selection.kind === "aggregate") {
      assertAggregateCompatible(selection, column.column, field);
    }
    return { request: selection, column };
  });
  const filters = request.where.map((filter, index): ResolvedFilter => {
    const column = resolveColumn(filter.column, `where.${index}.column`, "filter");
    assertFilterCompatible(filter, column.column, `where.${index}`);
    return { request: filter, column };
  });
  const groupBy = request.groupBy.map((reference, index) =>
    resolveColumn(reference, `groupBy.${index}`, "group"),
  );
  const orderBy = request.orderBy.map((order, index): ResolvedOrderBy => ({
    request: order,
    column: resolveColumn(order.column, `orderBy.${index}.column`, "sort"),
  }));

  const hasAggregate = selections.some(
    (selection) => selection.request.kind === "aggregate",
  );
  if (hasAggregate || groupBy.length > 0) {
    const grouped = new Set(groupBy.map(columnIdentity));
    if (
      selections.some(
        (selection) =>
          selection.request.kind === "column" &&
          !grouped.has(columnIdentity(selection.column)),
      )
    ) {
      fail("unsupported_operation", "groupBy");
    }
    if (orderBy.some((order) => !grouped.has(columnIdentity(order.column)))) {
      fail("unsupported_operation", "orderBy");
    }
  }

  if (request.offset > 0) {
    if (joins.length > 0) fail("unsupported_operation", "orderBy");
    const orderedRootColumns = orderBy
      .filter((order) => folded(order.column.object.alias) === folded(fromObject.alias))
      .map((order) => folded(order.column.column.name));
    const hasStableKey = fromCatalog.keys.some((key) => {
      let searchFrom = 0;
      return key.columns.every((name) => {
        const found = orderedRootColumns.indexOf(folded(name), searchFrom);
        if (found < 0) return false;
        searchFrom = found + 1;
        return true;
      });
    });
    if (!hasStableKey) fail("unsupported_operation", "orderBy");
  }

  const authorized = freezeClone({
    request,
    scopeId: scope.scopeId,
    source: request.source,
    database: expectedDatabase,
    objects,
    joins,
    selections,
    filters,
    groupBy,
    orderBy,
  });
  authorizedQueries.add(authorized);
  return authorized;
}
