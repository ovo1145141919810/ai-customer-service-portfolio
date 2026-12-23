import {
  loadFixedSqlServerConfig,
  type SqlServerConfig,
} from "./sql-server-config.js";

const AUTOCOUNT_DATABASE = "SAMPLE_SANDBOXMSB" as const;

export interface AutoCountSqlConfig
  extends SqlServerConfig<typeof AUTOCOUNT_DATABASE> {}

export function loadAutoCountSqlConfig(
  env: NodeJS.ProcessEnv,
): AutoCountSqlConfig {
  return loadFixedSqlServerConfig(env, "AUTOCOUNT", AUTOCOUNT_DATABASE);
}
