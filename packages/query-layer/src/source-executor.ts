import type { SourceSystem } from "../../contracts/src/query-request.js";
import type { SourceDatabase } from "./catalog-types.js";
import type { CompiledQuery } from "./sql-compiler.js";

export type QueryScalar = string | number | boolean | null;

export type DriverValue =
  | QueryScalar
  | Date
  | {
      readonly kind: "decimal" | "bigint";
      readonly value: string;
    };

export type DriverRow = Record<string, DriverValue>;

export interface SourceExecutor {
  readonly source: SourceSystem;
  readonly database: SourceDatabase;
  readonly readOnly: true;
  readonly poolIdentity: object;
  execute(query: CompiledQuery): Promise<readonly DriverRow[]>;
}
