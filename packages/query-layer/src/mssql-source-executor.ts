import sql from "mssql";

import type { SqlServerConfig } from "../../config/src/sql-server-config.js";
import type { SourceSystem } from "../../contracts/src/query-request.js";
import { SOURCE_DATABASES } from "./catalog-types.js";
import { QueryLayerError } from "./errors.js";
import type { DriverRow, DriverValue, SourceExecutor } from "./source-executor.js";
import {
  isCompiledQuery,
  type CompiledOutput,
  type CompiledParameter,
  type CompiledQuery,
} from "./sql-compiler.js";

type SourceDatabaseFor<Source extends SourceSystem> =
  (typeof SOURCE_DATABASES)[Source];

export interface MssqlSourceExecutor<Source extends SourceSystem>
  extends SourceExecutor {
  readonly source: Source;
  readonly database: SourceDatabaseFor<Source>;
  connect(): Promise<void>;
  close(): Promise<void>;
}

export interface MssqlDriverBoundary {
  createPool(config: sql.config): {
    connect(): Promise<unknown>;
    close(): Promise<unknown>;
    request(): {
      input(
        name: string,
        type: (() => sql.ISqlType) | sql.ISqlType,
        value: unknown,
      ): unknown;
      query(statement: string): Promise<{ recordset: unknown }>;
      cancel(): void;
    };
  };
}

const defaultBoundary: MssqlDriverBoundary = {
  createPool(config) {
    const pool = new sql.ConnectionPool(config);
    pool.on("error", () => undefined);
    return pool;
  },
};

const INTEGER = /^-?(0|[1-9]\d*)$/;
const DECIMAL = /^-?(0|[1-9]\d*)(\.\d+)?$/;

function malformed(): never {
  throw new QueryLayerError("malformed_source_result", "rows");
}

function parameterType(
  type: CompiledParameter["type"],
): (() => sql.ISqlType) | sql.ISqlType {
  switch (type) {
    case "text": return sql.NVarChar(sql.MAX);
    case "integer": return sql.BigInt;
    case "decimal": return sql.Decimal(38, 18);
    case "boolean": return sql.Bit;
    case "date": return sql.Date;
    case "datetime": return sql.DateTime2;
    case "uuid": return sql.UniqueIdentifier;
  }
}

function outputValue(value: unknown, output: CompiledOutput): DriverValue {
  if (value === null) return null;
  if (output.type === "integer" || output.type === "decimal") {
    if (
      typeof value !== "string" ||
      !(output.type === "integer" ? INTEGER : DECIMAL).test(value)
    ) {
      return malformed();
    }
    return {
      kind: output.type === "integer" ? "bigint" : "decimal",
      value,
    };
  }
  if (output.type === "text" || output.type === "uuid") {
    if (typeof value !== "string") return malformed();
    return value;
  }
  if (output.type === "boolean") {
    if (typeof value !== "boolean") return malformed();
    return value;
  }
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    return malformed();
  }
  return value;
}

function rowsFromResult(
  value: unknown,
  outputs: readonly CompiledOutput[],
): DriverRow[] {
  if (
    typeof value !== "object" ||
    value === null ||
    !("recordset" in value)
  ) {
    return malformed();
  }
  const rows = value.recordset;
  if (!Array.isArray(rows)) return malformed();
  const expected = new Set(outputs.map((output) => output.alias));
  return rows.map((candidate) => {
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      Array.isArray(candidate) ||
      candidate instanceof Date
    ) {
      return malformed();
    }
    const row = candidate as Record<string, unknown>;
    const fields = Object.keys(row);
    if (
      fields.length !== expected.size ||
      fields.some((field) => !expected.has(field))
    ) {
      return malformed();
    }
    return Object.fromEntries(outputs.map((output) => {
      if (!Object.hasOwn(row, output.alias)) return malformed();
      return [output.alias, outputValue(row[output.alias], output)];
    }));
  });
}

function classify(
  error: unknown,
): "query_timeout" | "permission_denied" | "source_unavailable" {
  const seen = new Set<object>();
  const visit = (
    candidate: unknown,
  ): "query_timeout" | "permission_denied" | undefined => {
    if (
      typeof candidate !== "object" ||
      candidate === null ||
      seen.has(candidate)
    ) {
      return undefined;
    }
    seen.add(candidate);
    const data = candidate as Record<string, unknown>;
    if (data.code === "ETIMEOUT" || data.code === "ECANCEL") {
      return "query_timeout";
    }
    if (data.number === 229) return "permission_denied";
    return visit(data.originalError) ?? visit(data.cause);
  };
  return visit(error) ?? "source_unavailable";
}

function stableError(error: unknown): QueryLayerError {
  if (error instanceof QueryLayerError) {
    const category = error.category;
    if (category === "malformed_source_result") {
      return new QueryLayerError(category, "rows");
    }
    if (
      category === "query_timeout" ||
      category === "permission_denied" ||
      category === "source_unavailable"
    ) {
      return new QueryLayerError(category, "source");
    }
  }
  return new QueryLayerError(classify(error), "source");
}

export function createMssqlSourceExecutor<Source extends SourceSystem>(
  source: Source,
  config: SqlServerConfig<SourceDatabaseFor<Source>>,
  appName: string,
  boundary: MssqlDriverBoundary = defaultBoundary,
): MssqlSourceExecutor<Source> {
  const database = SOURCE_DATABASES[source];
  if (config.database !== database) {
    throw new QueryLayerError("invalid_request", "database");
  }
  let pool: ReturnType<MssqlDriverBoundary["createPool"]> | undefined;
  let connecting: Promise<void> | undefined;
  let closed = false;

  const connect = async (): Promise<void> => {
    if (closed) throw new QueryLayerError("source_unavailable", "source");
    try {
      if (!connecting) {
        const candidate = boundary.createPool({
          server: config.server,
          database,
          user: config.user,
          password: config.password,
          connectionTimeout: config.connectionTimeoutMs,
          requestTimeout: Math.max(config.requestTimeoutMs, 30_000),
          pool: { min: 0, max: 2, idleTimeoutMillis: 5_000 },
          options: {
            encrypt: config.encrypt,
            trustServerCertificate: config.trustServerCertificate,
            appName,
            ...(config.instanceName === undefined
              ? {}
              : { instanceName: config.instanceName }),
          },
          ...(config.port === undefined ? {} : { port: config.port }),
        });
        pool = candidate;
        connecting = Promise.resolve().then(() => candidate.connect()).then(
          () => undefined,
          async (error: unknown) => {
            try { await candidate.close(); } catch { /* pool cleanup failed */ }
            if (pool === candidate) pool = undefined;
            connecting = undefined;
            throw error;
          },
        );
      }
      await connecting;
    } catch (error) {
      throw stableError(error);
    }
  };

  return {
    source,
    database,
    readOnly: true,
    poolIdentity: {},
    connect,
    async close() {
      if (closed) return;
      closed = true;
      await connecting?.catch(() => undefined);
      await pool?.close().catch(() => undefined);
    },
    async execute(compiled: CompiledQuery): Promise<readonly DriverRow[]> {
      if (
        !isCompiledQuery(compiled) ||
        compiled.source !== source ||
        compiled.database !== database
      ) {
        throw new QueryLayerError("invalid_request", "compiledQuery");
      }
      await connect();
      try {
        const request = pool!.request();
        for (const parameter of compiled.parameters) {
          request.input(
            parameter.name,
            parameterType(parameter.type),
            parameter.value,
          );
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            try { request.cancel(); } catch { /* deadline cancellation failed */ }
            reject(new QueryLayerError("query_timeout", "source"));
          }, compiled.timeoutMs);
        });
        try {
          return rowsFromResult(
            await Promise.race([request.query(compiled.sql), timeout]),
            compiled.outputs,
          );
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
      } catch (error) {
        throw stableError(error);
      }
    },
  };
}
