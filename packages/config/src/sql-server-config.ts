export interface SqlServerConfig<Database extends string> {
  readonly server: string;
  readonly instanceName?: string;
  readonly port?: number;
  readonly database: Database;
  readonly user: string;
  readonly password: string;
  readonly encrypt: boolean;
  readonly trustServerCertificate: boolean;
  readonly connectionTimeoutMs: number;
  readonly requestTimeoutMs: number;
}

function requireValue(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`Missing required configuration: ${key}`);
  return value;
}

function parseBoolean(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: boolean,
): boolean {
  const value = env[key]?.trim().toLowerCase();
  if (value === undefined || value === "") return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`Invalid ${key}: expected true or false`);
}

function validName(value: string): boolean {
  return /^[a-z0-9._$-]+$/i.test(value);
}

function parseEndpoint(value: string, key: string): {
  server: string;
  instanceName?: string;
  port?: number;
} {
  if (/[;\r\n]/.test(value)) throw new Error(`Invalid ${key}`);

  const instanceParts = value.split("\\");
  if (instanceParts.length === 2) {
    const [server, instanceName] = instanceParts;
    if (
      server !== undefined &&
      instanceName !== undefined &&
      validName(server) &&
      validName(instanceName) &&
      !server.includes(",") &&
      !instanceName.includes(",")
    ) {
      return { server, instanceName };
    }
    throw new Error(`Invalid ${key}`);
  }
  if (instanceParts.length !== 1) throw new Error(`Invalid ${key}`);

  const portParts = value.split(",");
  if (portParts.length === 2) {
    const [server, rawPort] = portParts;
    const port = Number(rawPort);
    if (
      server !== undefined &&
      rawPort !== undefined &&
      validName(server) &&
      /^\d+$/.test(rawPort) &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65_535
    ) {
      return { server, port };
    }
    throw new Error(`Invalid ${key}`);
  }
  if (portParts.length !== 1 || !validName(value)) {
    throw new Error(`Invalid ${key}`);
  }
  return { server: value };
}

export function loadFixedSqlServerConfig<Database extends string>(
  env: NodeJS.ProcessEnv,
  prefix: "AUTOCOUNT" | "SOURCESET",
  expectedDatabase: Database,
): SqlServerConfig<Database> {
  const databaseKey = `${prefix}_SQL_DATABASE`;
  const database = requireValue(env, databaseKey);
  if (database !== expectedDatabase) {
    throw new Error(`Invalid ${databaseKey}: must be ${expectedDatabase}`);
  }
  const serverKey = `${prefix}_SQL_SERVER`;

  return {
    ...parseEndpoint(requireValue(env, serverKey), serverKey),
    database: expectedDatabase,
    user: requireValue(env, `${prefix}_SQL_USER`),
    password: requireValue(env, `${prefix}_SQL_PASSWORD`),
    encrypt: parseBoolean(env, `${prefix}_SQL_ENCRYPT`, true),
    trustServerCertificate: parseBoolean(
      env,
      `${prefix}_SQL_TRUST_SERVER_CERTIFICATE`,
      false,
    ),
    connectionTimeoutMs: 8_000,
    requestTimeoutMs: 10_000,
  };
}
