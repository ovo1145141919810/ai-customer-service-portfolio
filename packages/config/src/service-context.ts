import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";

export const productionServiceRoles = ["api", "whatsapp-connector", "outbound-worker", "review-ui-server"] as const;
export type ProductionServiceRole = typeof productionServiceRoles[number];
export const productionConfigDirectory = "./example-only/config";
export const productionAuthDirectory = "./example-only/whatsapp-auth";

export function serviceConfigDirectory(env: NodeJS.ProcessEnv, cwd: string): string {
  if (env.N7_PRODUCTION_SERVICE === undefined) return cwd;
  if (!productionServiceRoles.some(role => role === env.N7_PRODUCTION_SERVICE)) throw new Error("production_context_rejected");
  return productionConfigDirectory;
}

export function loadServiceEnvironment(role: ProductionServiceRole, env = process.env, cwd = process.cwd()): string {
  const directory = serviceConfigDirectory(env, cwd);
  if (env.N7_PRODUCTION_SERVICE === undefined) {
    loadDotenv({ path: cwd === process.cwd() ? ".env" : resolve(cwd, ".env"), quiet: true, ...(env === process.env ? {} : { processEnv: env }) });
    return directory;
  }
  if (env.N7_PRODUCTION_SERVICE !== role) throw new Error("production_context_rejected");
  const values: NodeJS.ProcessEnv = {};
  if (loadDotenv({ path: resolve(directory, ".env"), processEnv: values, quiet: true }).error) throw new Error("production_configuration_unavailable");
  if (Object.keys(values).some(key => ["N7_PRODUCTION_SERVICE", "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED"].includes(key.toUpperCase()))) throw new Error("production_configuration_rejected");
  const addresses = { API_HOST: "127.0.0.1", API_PORT: "7711", WHATSAPP_CONNECTOR_HOST: "127.0.0.1", WHATSAPP_CONNECTOR_PORT: "7712", REVIEW_UI_HOST: "127.0.0.1", REVIEW_UI_PORT: "7713" };
  if (Object.entries(addresses).some(([key, value]) => values[key] !== undefined && values[key] !== value)) throw new Error("production_configuration_rejected");
  Object.assign(env, values, addresses);
  return directory;
}
