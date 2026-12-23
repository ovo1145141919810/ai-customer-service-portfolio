import type { SourceSystem } from "../../contracts/src/query-request.js";
import type { QueryErrorCategory } from "./errors.js";

export const SOURCE_DATABASES = {
  autocount: "SAMPLE_SANDBOXMSB",
  sourceset: "SOURCESET",
} as const;

export type SourceDatabase = (typeof SOURCE_DATABASES)[SourceSystem];

export type NormalizedColumnType =
  | "text"
  | "integer"
  | "decimal"
  | "boolean"
  | "date"
  | "datetime"
  | "uuid"
  | "binary"
  | "unsupported";

export interface CatalogColumn {
  readonly name: string;
  readonly ordinal: number;
  readonly type: NormalizedColumnType;
  readonly nativeType?: string;
  readonly precision?: number;
  readonly scale?: number;
  readonly nullable: boolean;
}

export interface CatalogKey {
  readonly id: string;
  readonly kind: "primary" | "unique";
  readonly columns: readonly string[];
}

export interface CatalogObject {
  readonly schema: string;
  readonly name: string;
  readonly kind: "table" | "view";
  readonly columns: readonly CatalogColumn[];
  readonly keys: readonly CatalogKey[];
  readonly queryable: boolean;
  readonly unavailableReason?: Extract<
    QueryErrorCategory,
    "cross_database_dependency" | "unsupported_operation"
  >;
}

export interface CatalogRelationshipSide {
  readonly schema: string;
  readonly object: string;
  readonly columns: readonly string[];
}

export interface CatalogRelationship {
  readonly id: string;
  readonly name: string;
  readonly source: SourceSystem;
  readonly origin: "foreign_key" | "approved";
  readonly left: CatalogRelationshipSide;
  readonly right: CatalogRelationshipSide;
  readonly operatorNote?: string;
}

export interface CatalogSnapshot {
  readonly source: SourceSystem;
  readonly database: SourceDatabase;
  readonly discoveredAtMs: number;
  readonly objects: readonly CatalogObject[];
  readonly relationships: readonly CatalogRelationship[];
  readonly dependencyCount?: number;
}

export interface DiscoveryObjectRow {
  objectId: number;
  schema: string;
  name: string;
  kind: "table" | "view" | "system" | "procedure" | "function" | "synonym";
}

export interface DiscoveryColumnRow {
  objectId: number;
  name: string;
  ordinal: number;
  sqlType: string;
  precision?: number;
  scale?: number;
  nullable: boolean;
}

export interface DiscoveryKeyRow {
  keyId: number;
  objectId: number;
  name: string;
  kind: "primary" | "unique";
  column: string;
  ordinal: number;
}

export interface DiscoveryForeignKeyRow {
  relationshipId: string;
  name: string;
  leftObjectId: number;
  rightObjectId: number;
  leftColumn: string;
  rightColumn: string;
  ordinal: number;
}

export interface DiscoveryDependencyRow {
  objectId: number;
  referencedServer: string | null;
  referencedDatabase: string | null;
  referencedSchema: string | null;
  referencedObject: string | null;
  unresolved: boolean;
  synonym: boolean;
}

export interface CatalogDiscoveryRows {
  objects: DiscoveryObjectRow[];
  columns: DiscoveryColumnRow[];
  keys: DiscoveryKeyRow[];
  foreignKeys: DiscoveryForeignKeyRow[];
  dependencies: DiscoveryDependencyRow[];
}
