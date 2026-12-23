import type { SourceSystem } from "../../contracts/src/query-request.js";
import {
  SOURCE_DATABASES,
  type CatalogSnapshot,
} from "./catalog-types.js";
import { QueryLayerError } from "./errors.js";

export type CatalogLoader = () => Promise<CatalogSnapshot>;

export interface CatalogProvider {
  readonly source: SourceSystem;
  getSnapshot(): Promise<CatalogSnapshot>;
  invalidate(): void;
}

export interface CachedCatalogProviderOptions {
  source: SourceSystem;
  ttlMs: number;
  nowMs: () => number;
  load: CatalogLoader;
}

export class CachedCatalogProvider implements CatalogProvider {
  readonly source: SourceSystem;

  private snapshot: CatalogSnapshot | undefined;
  private inFlight: Promise<CatalogSnapshot> | undefined;
  private generation = 0;
  private readonly ttlMs: number;
  private readonly nowMs: () => number;
  private readonly load: CatalogLoader;

  constructor(options: CachedCatalogProviderOptions) {
    if (!Number.isFinite(options.ttlMs) || options.ttlMs <= 0) {
      throw new QueryLayerError("catalog_unavailable", "ttlMs");
    }
    this.source = options.source;
    this.ttlMs = options.ttlMs;
    this.nowMs = options.nowMs;
    this.load = options.load;
  }

  getSnapshot(): Promise<CatalogSnapshot> {
    const snapshotAge = this.snapshot
      ? this.nowMs() - this.snapshot.discoveredAtMs
      : undefined;
    if (this.snapshot && snapshotAge !== undefined && snapshotAge >= 0 && snapshotAge < this.ttlMs) {
      return Promise.resolve(this.snapshot);
    }
    if (this.inFlight) return this.inFlight;

    const generation = this.generation;
    let resolveRefresh: (snapshot: CatalogSnapshot) => void = () => {};
    let rejectRefresh: (reason?: unknown) => void = () => {};
    const refresh = new Promise<CatalogSnapshot>((resolve, reject) => {
      resolveRefresh = resolve;
      rejectRefresh = reject;
    });
    let operation: Promise<CatalogSnapshot>;
    operation = refresh
      .catch(() => {
        throw new QueryLayerError("catalog_unavailable", "catalog");
      })
      .finally(() => {
        if (this.inFlight === operation) this.inFlight = undefined;
      });
    this.inFlight = operation;
    try {
      this.load().then(
        (snapshot) => {
          const ageAtPublication = this.nowMs() - snapshot.discoveredAtMs;
          if (
            snapshot.source !== this.source ||
            snapshot.database !== SOURCE_DATABASES[this.source] ||
            ageAtPublication < 0 ||
            ageAtPublication >= this.ttlMs ||
            generation !== this.generation
          ) {
            rejectRefresh(new QueryLayerError("catalog_unavailable", "catalog"));
            return;
          }
          this.snapshot = snapshot;
          resolveRefresh(snapshot);
        },
        rejectRefresh,
      );
    } catch (error) {
      rejectRefresh(error);
    }
    return operation;
  }

  invalidate(): void {
    this.generation += 1;
    this.snapshot = undefined;
    this.inFlight = undefined;
  }
}
