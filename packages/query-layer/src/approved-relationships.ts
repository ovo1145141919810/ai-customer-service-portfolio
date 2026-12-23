import type { SourceSystem } from "../../contracts/src/query-request.js";
import type {
  CatalogColumn,
  CatalogObject,
  CatalogRelationship,
  CatalogRelationshipSide,
  CatalogSnapshot,
} from "./catalog-types.js";
import { QueryLayerError } from "./errors.js";

export interface ApprovedRelationshipInput {
  readonly id: string;
  readonly source: SourceSystem;
  readonly left: CatalogRelationshipSide;
  readonly right: CatalogRelationshipSide;
  readonly operatorNote: string;
}

function folded(value: string): string {
  return value.toLocaleLowerCase("en-US");
}

function objectKey(schema: string, object: string): string {
  return `${folded(schema)}.${folded(object)}`;
}

function fail(): never {
  throw new QueryLayerError(
    "relationship_not_approved",
    "joins.relationshipId",
  );
}

function cloneAndFreeze<T>(value: T): T {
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

function buildObjectIndex(catalog: CatalogSnapshot): Map<string, CatalogObject> {
  const index = new Map<string, CatalogObject>();
  for (const object of catalog.objects) {
    const key = objectKey(object.schema, object.name);
    if (index.has(key)) fail();
    index.set(key, object);
  }
  return index;
}

function requireColumn(object: CatalogObject, name: string): CatalogColumn {
  const matches = object.columns.filter(
    (column) => folded(column.name) === folded(name),
  );
  if (matches.length !== 1) return fail();
  return matches[0]!;
}

function validateRelationship(
  catalog: CatalogSnapshot,
  objectIndex: ReadonlyMap<string, CatalogObject>,
  relationship: CatalogRelationship,
): void {
  if (relationship.source !== catalog.source) fail();
  if (
    relationship.left.columns.length === 0 ||
    relationship.left.columns.length !== relationship.right.columns.length
  ) {
    fail();
  }
  const left = objectIndex.get(
    objectKey(relationship.left.schema, relationship.left.object),
  );
  const right = objectIndex.get(
    objectKey(relationship.right.schema, relationship.right.object),
  );
  if (!left || !right || !left.queryable || !right.queryable) fail();

  relationship.left.columns.forEach((leftName, index) => {
    const leftColumn = requireColumn(left, leftName);
    const rightName = relationship.right.columns[index];
    if (rightName === undefined) fail();
    const rightColumn = requireColumn(right, rightName);
    if (
      leftColumn.type !== rightColumn.type ||
      leftColumn.type === "binary" ||
      leftColumn.type === "unsupported"
    ) {
      fail();
    }
  });
}

export class RelationshipRegistry {
  readonly catalog: CatalogSnapshot;

  private readonly relationships: readonly CatalogRelationship[];
  private readonly byId: ReadonlyMap<string, CatalogRelationship>;
  private readonly approved: readonly ApprovedRelationshipInput[];

  constructor(
    catalog: CatalogSnapshot,
    approved: readonly ApprovedRelationshipInput[],
  ) {
    this.catalog = catalog;
    this.approved = cloneAndFreeze([...approved]);
    const objectIndex = buildObjectIndex(catalog);
    const combined: CatalogRelationship[] = [
      ...catalog.relationships,
      ...this.approved.map((relationship) => ({
        id: relationship.id,
        name: relationship.id,
        source: relationship.source,
        origin: "approved" as const,
        left: relationship.left,
        right: relationship.right,
        operatorNote: relationship.operatorNote,
      })),
    ];
    const index = new Map<string, CatalogRelationship>();
    for (const relationship of combined) {
      const id = folded(relationship.id);
      if (index.has(id)) fail();
      validateRelationship(catalog, objectIndex, relationship);
      index.set(id, cloneAndFreeze(relationship));
    }
    this.relationships = cloneAndFreeze([...index.values()]);
    this.byId = index;
  }

  require(id: string): CatalogRelationship {
    const relationship = this.byId.get(folded(id));
    if (!relationship) fail();
    return relationship;
  }

  list(): readonly CatalogRelationship[] {
    return this.relationships;
  }

  forCatalog(catalog: CatalogSnapshot): RelationshipRegistry {
    if (catalog === this.catalog) return this;
    return new RelationshipRegistry(catalog, this.approved);
  }
}
