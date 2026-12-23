import sql from "mssql";

import type { AutoCountSqlConfig } from "../../config/src/autocount-sql-config.js";
import type { SqlServerConfig } from "../../config/src/sql-server-config.js";

export type AutoCountSqlProbeErrorCategory =
  | "authentication_failed"
  | "malformed_probe_result"
  | "permission_denied"
  | "query_timeout"
  | "read_only_gate_failed"
  | "source_unavailable"
  | "tls_or_certificate_failure";

export class AutoCountSqlProbeError extends Error {
  constructor(readonly category: AutoCountSqlProbeErrorCategory) {
    super(`AutoCount SQL probe failed: ${category}`);
    this.name = "AutoCountSqlProbeError";
  }
}

export interface AutoCountSqlProbeResult {
  readonly databaseBound: true;
  readonly readOnlyGate: true;
  readonly otherUserDatabasesIsolated: true;
  readonly catalog: {
    readonly userTables: number;
    readonly userViews: number;
    readonly visibleColumns: number;
    readonly primaryKeys: number;
    readonly foreignKeys: number;
    readonly crossDatabaseDependencies: number;
    readonly linkedServerDependencies: number;
  };
}

export type SqlProbeRunner = (
  config: SqlServerConfig<string>,
) => Promise<unknown>;

const BIT_FIELDS = [
  "loginBound",
  "databaseBound",
  "sysadmin",
  "canSelect",
  "canInsert",
  "canUpdate",
  "canDelete",
  "canCreateTable",
  "canExecute",
  "canControl",
  "dbOwner",
  "dbDatawriter",
  "dbDdladmin",
  "serverDatabaseListVisible",
  "otherUserDatabasesIsolated",
] as const;

const COUNT_FIELDS = [
  "unsafeServerPermissionCount",
  "privilegedServerRoleCount",
  "unsafeDatabasePermissionCount",
  "unsafeSchemaPermissionCount",
  "unsafeObjectPermissionCount",
  "unsafeColumnPermissionCount",
  "unsafeDatabaseRoleCount",
  "ownedSchemaCount",
  "ownedObjectCount",
  "userTables",
  "userViews",
  "visibleColumns",
  "primaryKeys",
  "foreignKeys",
  "crossDatabaseDependencies",
  "linkedServerDependencies",
] as const;

const PROBE_SQL = `
SET NOCOUNT ON;
SELECT
  CASE WHEN ORIGINAL_LOGIN() = @expectedLogin THEN 1 ELSE 0 END AS loginBound,
  CASE WHEN DB_NAME() COLLATE Latin1_General_100_BIN2 = @expectedDatabase COLLATE Latin1_General_100_BIN2 THEN 1 ELSE 0 END AS databaseBound,
  COALESCE(IS_SRVROLEMEMBER(N'sysadmin'), 0) AS sysadmin,
  COALESCE(HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'SELECT'), 0) AS canSelect,
  COALESCE(HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'INSERT'), 0) AS canInsert,
  COALESCE(HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'UPDATE'), 0) AS canUpdate,
  COALESCE(HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'DELETE'), 0) AS canDelete,
  COALESCE(HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'CREATE TABLE'), 0) AS canCreateTable,
  COALESCE(HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'EXECUTE'), 0) AS canExecute,
  COALESCE(HAS_PERMS_BY_NAME(DB_NAME(), N'DATABASE', N'CONTROL'), 0) AS canControl,
  COALESCE(IS_ROLEMEMBER(N'db_owner'), 0) AS dbOwner,
  COALESCE(IS_ROLEMEMBER(N'db_datawriter'), 0) AS dbDatawriter,
  COALESCE(IS_ROLEMEMBER(N'db_ddladmin'), 0) AS dbDdladmin,
  CASE WHEN EXISTS (
    SELECT 1
    FROM sys.fn_my_permissions(NULL, N'SERVER') AS permission
    WHERE permission.permission_name = N'VIEW ANY DATABASE'
  ) THEN 1 ELSE 0 END AS serverDatabaseListVisible,
  (SELECT COUNT(*)
    FROM sys.fn_my_permissions(NULL, N'SERVER') AS permission
    WHERE permission.permission_name NOT IN (N'CONNECT SQL', N'VIEW ANY DATABASE')) AS unsafeServerPermissionCount,
  (SELECT COUNT(*)
    FROM sys.login_token
    WHERE type = N'SERVER ROLE' AND name <> N'public') AS privilegedServerRoleCount,
  (SELECT COUNT(*)
    FROM sys.fn_my_permissions(NULL, N'DATABASE') AS permission
    WHERE permission.permission_name NOT IN (
      N'CONNECT',
      N'SELECT',
      N'VIEW ANY COLUMN ENCRYPTION KEY DEFINITION',
      N'VIEW ANY COLUMN MASTER KEY DEFINITION'
    )) AS unsafeDatabasePermissionCount,
  (SELECT COUNT(*)
    FROM sys.schemas AS schema_entry
    CROSS APPLY sys.fn_my_permissions(QUOTENAME(schema_entry.name), N'SCHEMA') AS permission
    WHERE schema_entry.name NOT IN (N'sys', N'INFORMATION_SCHEMA')
      AND permission.permission_name NOT IN (N'SELECT', N'VIEW DEFINITION')) AS unsafeSchemaPermissionCount,
  object_permissions.unsafeObjectPermissionCount,
  object_permissions.unsafeColumnPermissionCount,
  (SELECT COUNT(*)
    FROM sys.user_token
    WHERE type = N'ROLE'
      AND name NOT IN (N'public', N'db_datareader', N'db_denydatawriter')) AS unsafeDatabaseRoleCount,
  (SELECT COUNT(*)
    FROM sys.schemas AS schema_entry
    INNER JOIN sys.user_token AS token
      ON token.principal_id = schema_entry.principal_id
    WHERE schema_entry.name NOT IN (N'sys', N'INFORMATION_SCHEMA')) AS ownedSchemaCount,
  (SELECT COUNT(*)
    FROM sys.objects AS object_entry
    INNER JOIN sys.user_token AS token
      ON token.principal_id = object_entry.principal_id
    WHERE object_entry.is_ms_shipped = 0) AS ownedObjectCount,
  CASE WHEN COALESCE((SELECT SUM(CASE
    WHEN name NOT IN (N'master', N'tempdb', N'model', N'msdb', @expectedDatabase)
      AND HAS_DBACCESS(name) = 1 THEN 1 ELSE 0 END)
    FROM master.sys.databases), 0) = 0 THEN 1 ELSE 0 END AS otherUserDatabasesIsolated,
  (SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped = 0) AS userTables,
  (SELECT COUNT(*) FROM sys.views WHERE is_ms_shipped = 0) AS userViews,
  (SELECT COUNT(*) FROM sys.columns AS c
    INNER JOIN sys.objects AS o ON o.object_id = c.object_id
    WHERE o.is_ms_shipped = 0 AND o.type IN (N'U', N'V')) AS visibleColumns,
  (SELECT COUNT(*) FROM sys.key_constraints WHERE type = N'PK') AS primaryKeys,
  (SELECT COUNT(*) FROM sys.foreign_keys WHERE is_ms_shipped = 0) AS foreignKeys,
  (SELECT COUNT(*) FROM sys.sql_expression_dependencies
    WHERE referenced_database_name IS NOT NULL
      AND referenced_database_name <> DB_NAME()) AS crossDatabaseDependencies,
  (SELECT COUNT(*) FROM sys.sql_expression_dependencies
    WHERE referenced_server_name IS NOT NULL) AS linkedServerDependencies
FROM (
  SELECT COUNT(CASE WHEN permission.subentity_name IS NULL
      AND permission.permission_name NOT IN (N'SELECT', N'VIEW DEFINITION') THEN 1 END) AS unsafeObjectPermissionCount,
    COUNT(CASE WHEN permission.subentity_name IS NOT NULL
      AND permission.permission_name <> N'SELECT' THEN 1 END) AS unsafeColumnPermissionCount
  FROM sys.objects AS object_entry
  INNER JOIN sys.schemas AS schema_entry ON schema_entry.schema_id = object_entry.schema_id
  CROSS APPLY sys.fn_my_permissions(
    QUOTENAME(schema_entry.name) + N'.' + QUOTENAME(object_entry.name),
    N'OBJECT'
  ) AS permission
  WHERE object_entry.is_ms_shipped = 0
) AS object_permissions;
`;

function malformed(): never {
  throw new AutoCountSqlProbeError("malformed_probe_result");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function evaluateAutoCountSqlProbeRow(
  value: unknown,
): AutoCountSqlProbeResult {
  if (!isRecord(value)) return malformed();
  for (const field of BIT_FIELDS) {
    if (value[field] !== 0 && value[field] !== 1) return malformed();
  }
  for (const field of COUNT_FIELDS) {
    const count = value[field];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      return malformed();
    }
  }

  if (diagnoseAutoCountSqlProbeRow(value).length > 0) {
    throw new AutoCountSqlProbeError("read_only_gate_failed");
  }

  return {
    databaseBound: true,
    readOnlyGate: true,
    otherUserDatabasesIsolated: true,
    catalog: {
      userTables: value.userTables as number,
      userViews: value.userViews as number,
      visibleColumns: value.visibleColumns as number,
      primaryKeys: value.primaryKeys as number,
      foreignKeys: value.foreignKeys as number,
      crossDatabaseDependencies: value.crossDatabaseDependencies as number,
      linkedServerDependencies: value.linkedServerDependencies as number,
    },
  };
}

export function diagnoseAutoCountSqlProbeRow(value: unknown): readonly string[] {
  if (!isRecord(value)) return malformed();
  for (const field of BIT_FIELDS) {
    if (value[field] !== 0 && value[field] !== 1) return malformed();
  }
  for (const field of COUNT_FIELDS) {
    const count = value[field];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      return malformed();
    }
  }
  const checks = [
    [value.loginBound !== 1, "login_mismatch"],
    [value.databaseBound !== 1, "database_mismatch"],
    [value.sysadmin !== 0, "sysadmin_allowed"],
    [value.canSelect !== 1, "select_missing"],
    [value.canInsert !== 0, "insert_allowed"],
    [value.canUpdate !== 0, "update_allowed"],
    [value.canDelete !== 0, "delete_allowed"],
    [value.canCreateTable !== 0, "create_table_allowed"],
    [value.canExecute !== 0, "execute_allowed"],
    [value.canControl !== 0, "control_allowed"],
    [value.dbOwner !== 0, "db_owner_membership"],
    [value.dbDatawriter !== 0, "db_datawriter_membership"],
    [value.dbDdladmin !== 0, "db_ddladmin_membership"],
    [value.serverDatabaseListVisible !== 1, "database_visibility_missing"],
    [value.otherUserDatabasesIsolated !== 1, "other_database_access"],
    [value.unsafeServerPermissionCount !== 0, "unsafe_server_permissions"],
    [value.privilegedServerRoleCount !== 0, "privileged_server_roles"],
    [value.unsafeDatabasePermissionCount !== 0, "unsafe_database_permissions"],
    [value.unsafeSchemaPermissionCount !== 0, "unsafe_schema_permissions"],
    [value.unsafeObjectPermissionCount !== 0, "unsafe_object_permissions"],
    [value.unsafeColumnPermissionCount !== 0, "unsafe_column_permissions"],
    [value.unsafeDatabaseRoleCount !== 0, "unsafe_database_roles"],
    [value.ownedSchemaCount !== 0, "owned_schemas"],
    [value.ownedObjectCount !== 0, "owned_objects"],
  ] as const;
  return Object.freeze(
    checks.filter(([failed]) => failed).map(([, name]) => name),
  );
}

function collectCodes(error: unknown): Set<string> {
  const codes = new Set<string>();
  const visited = new Set<object>();
  const visit = (candidate: unknown): void => {
    if (!isRecord(candidate) || visited.has(candidate)) return;
    visited.add(candidate);
    if (typeof candidate.code === "string") codes.add(candidate.code);
    visit(candidate.originalError);
    visit(candidate.cause);
  };
  visit(error);
  return codes;
}

function collectNumbers(error: unknown): Set<number> {
  const numbers = new Set<number>();
  const visited = new Set<object>();
  const visit = (candidate: unknown): void => {
    if (!isRecord(candidate) || visited.has(candidate)) return;
    visited.add(candidate);
    if (typeof candidate.number === "number") numbers.add(candidate.number);
    visit(candidate.originalError);
    visit(candidate.cause);
  };
  visit(error);
  return numbers;
}

function classify(error: unknown): AutoCountSqlProbeErrorCategory {
  const codes = collectCodes(error);
  if (
    [
      "CERT_HAS_EXPIRED",
      "CERT_NOT_YET_VALID",
      "DEPTH_ZERO_SELF_SIGNED_CERT",
      "SELF_SIGNED_CERT_IN_CHAIN",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "ERR_TLS_CERT_ALTNAME_INVALID",
      "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
    ].some((code) => codes.has(code))
  ) {
    return "tls_or_certificate_failure";
  }
  if (codes.has("ELOGIN")) return "authentication_failed";
  if (codes.has("ETIMEOUT") || codes.has("ECANCEL")) return "query_timeout";
  if (codes.has("EREQUEST") && collectNumbers(error).has(229)) {
    return "permission_denied";
  }
  return "source_unavailable";
}

async function runMssqlProbe(
  config: SqlServerConfig<string>,
): Promise<unknown> {
  const poolConfig: sql.config = {
    server: config.server,
    database: config.database,
    user: config.user,
    password: config.password,
    connectionTimeout: config.connectionTimeoutMs,
    requestTimeout: config.requestTimeoutMs,
    pool: { min: 0, max: 2, idleTimeoutMillis: 5_000 },
    options: {
      encrypt: config.encrypt,
      trustServerCertificate: config.trustServerCertificate,
      appName: "WhatsAppAiCsReadOnlyProbe",
      ...(config.instanceName === undefined
        ? {}
        : { instanceName: config.instanceName }),
    },
    ...(config.port === undefined ? {} : { port: config.port }),
  };
  const pool = new sql.ConnectionPool(poolConfig);
  pool.on("error", () => undefined);
  try {
    await pool.connect();
    const request = pool.request();
    request.input("expectedLogin", sql.NVarChar(128), config.user);
    request.input("expectedDatabase", sql.NVarChar(128), config.database);
    const result = await request.query<Record<string, unknown>>(PROBE_SQL);
    return result.recordset[0];
  } finally {
    await pool.close().catch(() => undefined);
  }
}

export async function probeReadOnlySql(
  config: SqlServerConfig<string>,
  runner: SqlProbeRunner = runMssqlProbe,
): Promise<AutoCountSqlProbeResult> {
  try {
    return evaluateAutoCountSqlProbeRow(await runner(config));
  } catch (error) {
    if (error instanceof AutoCountSqlProbeError) throw error;
    throw new AutoCountSqlProbeError(classify(error));
  }
}

export async function diagnoseReadOnlySql(
  config: SqlServerConfig<string>,
  runner: SqlProbeRunner = runMssqlProbe,
): Promise<readonly string[]> {
  try {
    return diagnoseAutoCountSqlProbeRow(await runner(config));
  } catch (error) {
    if (error instanceof AutoCountSqlProbeError) throw error;
    throw new AutoCountSqlProbeError(classify(error));
  }
}

export async function probeAutoCountSql(
  config: AutoCountSqlConfig,
  runner: SqlProbeRunner = runMssqlProbe,
): Promise<AutoCountSqlProbeResult> {
  return probeReadOnlySql(config, runner);
}
