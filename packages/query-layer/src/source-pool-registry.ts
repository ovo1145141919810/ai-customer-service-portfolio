import type { SourceSystem } from "../../contracts/src/query-request.js";
import { SOURCE_DATABASES } from "./catalog-types.js";
import { QueryLayerError } from "./errors.js";
import type { SourceExecutor } from "./source-executor.js";

export interface SourcePoolEntries {
  readonly autocount?: SourceExecutor;
  readonly sourceset?: SourceExecutor;
}

export class SourcePoolRegistry {
  private readonly entries: SourcePoolEntries;

  constructor(entries: SourcePoolEntries) {
    if (entries.autocount !== undefined && entries.autocount === entries.sourceset) {
      throw new QueryLayerError("invalid_request", "pool");
    }
    for (const source of ["autocount", "sourceset"] as const) {
      const executor = entries[source];
      if (!Object.hasOwn(entries, source)) continue;
      if (executor === undefined || executor === null) {
        throw new QueryLayerError("invalid_request", "source");
      }
      if (executor.source !== source) {
        throw new QueryLayerError("invalid_request", "source");
      }
      if (executor.database !== SOURCE_DATABASES[source]) {
        throw new QueryLayerError("invalid_request", "database");
      }
      if (executor.readOnly !== true) {
        throw new QueryLayerError("invalid_request", "readOnly");
      }
      if (typeof executor.poolIdentity !== "object" || executor.poolIdentity === null) {
        throw new QueryLayerError("invalid_request", "pool");
      }
    }
    if (entries.autocount && entries.sourceset &&
      entries.autocount.poolIdentity === entries.sourceset.poolIdentity) {
      throw new QueryLayerError("invalid_request", "pool");
    }
    this.entries = { ...entries };
  }

  require(source: SourceSystem): SourceExecutor {
    const executor = this.entries[source];
    if (!executor) throw new QueryLayerError("source_unavailable", "source");
    return executor;
  }
}
