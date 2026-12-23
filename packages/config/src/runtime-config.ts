import { isAbsolute, relative, resolve } from "node:path";
import { productionAuthDirectory, serviceConfigDirectory } from "./service-context.js";

import { z } from "zod";

import { channelAccountIdSchema, oneToOneJidSchema, type AllPrivateReplyScope } from "../../channel-contracts/src/whatsapp-contracts.js";

export function loadCustomerInsightsConfig(env: NodeJS.ProcessEnv): { enabled: boolean } {
  const flag = env.CUSTOMER_INSIGHTS_ENABLED?.trim();
  if (!flag || flag === "false") return { enabled: false };
  try {
    if (flag !== "true") throw new Error();
    if (!loadDailyDraftEnabled(env)) {
      const allowed = (env.WHATSAPP_TEST_ALLOWED_JIDS ?? "").split(",").map(value => value.trim()).filter(Boolean);
      if ((env.N7_AUTO_REPLY_SCOPE?.trim()!=="all_private"&&(allowed.length < 1 || allowed.length > 100 || new Set(allowed).size !== allowed.length ||
        allowed.some(jid => !/^\d+@(s\.whatsapp\.net|lid)$/.test(jid)))) ||
        loadGroundedAutoReplyConfig(env, new Set(allowed)) === null) throw new Error();
      const inbox = loadConversationInboxConfig(env), identity = loadCustomerIdentityConfig(env);
      if (!inbox.captureEnabled || !identity.enabled || inbox.accountId !== identity.accountId ||
        ["N5_REVIEW_ENABLED", "N4_MINIMAX_ROUTING_ENABLED", "PUBLIC_PRODUCT_KNOWLEDGE_ENABLED"].some(key => env[key]?.trim() !== "true")) throw new Error();
    }
    return { enabled: true };
  } catch { throw new Error("invalid_customer_insights_config"); }
}

export function loadDailyDraftEnabled(env:NodeJS.ProcessEnv):boolean {
  const flag=env.WHATSAPP_DAILY_DRAFT_ENABLED?.trim();
  if(!flag||flag==="false")return false;
  if(flag!=="true")throw new Error("Invalid WHATSAPP_DAILY_DRAFT_ENABLED");
  const inbox=loadConversationInboxConfig(env),identity=loadCustomerIdentityConfig(env);
  if(!inbox.captureEnabled||!identity.enabled||inbox.accountId!==identity.accountId||
    ["N5_REVIEW_ENABLED","N4_MINIMAX_ROUTING_ENABLED","PUBLIC_PRODUCT_KNOWLEDGE_ENABLED"].some(key=>env[key]?.trim()!=="true"))
    throw new Error("Daily drafts require capture, identity and on-demand public facts");
  return true;
}

export function loadConversationInboxConfig(env:NodeJS.ProcessEnv):
  {captureEnabled:false;historyEnabled:false}|{captureEnabled:true;historyEnabled:boolean;accountId:string} {
  const flag=(key:string)=>{const value=env[key]?.trim();if(!value||value==="false")return false;if(value==="true")return true;throw new Error(`Invalid ${key}`);};
  const captureEnabled=flag("WHATSAPP_CONVERSATION_CAPTURE_ENABLED"),historyEnabled=flag("WHATSAPP_HISTORY_SYNC_ENABLED");
  if(!captureEnabled){if(historyEnabled)throw new Error("History requires capture");return {captureEnabled:false,historyEnabled:false};}
  const account=channelAccountIdSchema.safeParse(env.WHATSAPP_CONVERSATION_ACCOUNT_ID);
  if(!account.success)throw new Error("Invalid WHATSAPP_CONVERSATION_ACCOUNT_ID");
  const identity=loadCustomerIdentityConfig(env);
  if(identity.enabled&&identity.accountId!==account.data)throw new Error("Inbox account mismatch");
  return {captureEnabled:true,historyEnabled,accountId:account.data};
}

export function loadCustomerIdentityConfig(env:NodeJS.ProcessEnv):{enabled:false}|{enabled:true;accountId:string;defaultRegion:"MY"}{
  const flag=env.WHATSAPP_CUSTOMER_IDENTITY_ENABLED?.trim();
  if(flag===undefined||flag===""||flag==="false") return {enabled:false};
  if(flag!=="true") throw new Error("Invalid WHATSAPP_CUSTOMER_IDENTITY_ENABLED");
  const parsed=channelAccountIdSchema.safeParse(env.WHATSAPP_CUSTOMER_IDENTITY_ACCOUNT_ID);
  if(!parsed.success) throw new Error("Invalid WHATSAPP_CUSTOMER_IDENTITY_ACCOUNT_ID");
  return {enabled:true,accountId:parsed.data,defaultRegion:"MY"};
}

export function loadPrivateInboundScope(env: NodeJS.ProcessEnv): "allowlist" | "all_private" {
  const scope = env.WHATSAPP_INBOUND_SCOPE?.trim() || "allowlist";
  if (scope === "allowlist") return scope;
  if (scope !== "all_private") throw new Error("Invalid WHATSAPP_INBOUND_SCOPE");
  const inbox = loadConversationInboxConfig(env), identity = loadCustomerIdentityConfig(env);
  if (!inbox.captureEnabled || !identity.enabled || inbox.accountId !== identity.accountId ||
      env.N5_REVIEW_ENABLED?.trim().toLowerCase() !== "true") {
    throw new Error("All-private inbound requires same-account capture, identity and review");
  }
  return scope;
}

const loopbackHost = z.literal("127.0.0.1", {
  error: "internal service host must be 127.0.0.1",
});

const port = z.coerce.number().int().min(1).max(65_535);

function requireValue(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`Missing required configuration: ${key}`);
  }
  return value;
}

function parseUrl(value: string, key: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid URL in configuration: ${key}`);
  }

  if (url.protocol !== "https:") {
    throw new Error(`${key} must use HTTPS`);
  }

  return url.toString().replace(/\/$/, "");
}

export interface RuntimeConfig {
  nodeEnv: "development" | "test" | "production";
  api: { host: "127.0.0.1"; port: number };
  whatsappConnector: { host: "127.0.0.1"; port: number };
  webhookSecret: string;
  minimax: {
    baseUrl: string;
    model: string;
    apiKey: string;
  };
  storage: {
    driver: "supabase";
    supabase: {
      url: string;
      publishableKey: string;
      secretKey: string;
    };
  };
}

export interface ServiceAddresses {
  api: { host: "127.0.0.1"; port: number };
  whatsappConnector: { host: "127.0.0.1"; port: number };
}

export interface N2RuntimeConfig extends ServiceAddresses {
  webhookSecret: string;
  authDirectory: string;
  allowedJids: ReadonlySet<string>;
  inboundScope?: "all_private";
}

export interface ApiShutdownRuntimeConfig {
  readonly api: ServiceAddresses["api"];
  readonly webhookSecret: string;
}

export interface N4RuntimeConfig {
  readonly enabled: true;
  readonly localTestToken: string;
}

export type N4RuntimeGateConfig = Pick<
  N4RuntimeConfig,
  "enabled" | "localTestToken"
>;

export interface N4MiniMaxRoutingConfig {
  readonly baseUrl: string;
  readonly model: "MiniMax-M3";
  readonly apiKey: string;
}

export interface N5ReviewRuntimeConfig {
  readonly enabled: true;
  readonly supabase: {
    readonly url: string;
    readonly publishableKey: string;
    readonly secretKey: string;
  };
}

export interface ConnectorShutdownRuntimeConfig {
  readonly whatsappConnector: ServiceAddresses["whatsappConnector"];
  readonly webhookSecret: string;
}

export interface ReviewUiServerConfig {
  readonly host: "127.0.0.1";
  readonly port: number;
  readonly apiOrigin: string;
  readonly supabaseOrigin: string;
}

export function loadReviewUiServerConfig(
  env: NodeJS.ProcessEnv,
): ReviewUiServerConfig {
  const rawEnabled = env.N5_REVIEW_ENABLED?.trim().toLowerCase();
  if (
    rawEnabled !== undefined &&
    rawEnabled !== "" &&
    rawEnabled !== "true" &&
    rawEnabled !== "false"
  ) {
    throw new Error("Invalid N5_REVIEW_ENABLED: expected true or false");
  }

  let supabaseOrigin = "";
  if (rawEnabled === "true") {
    const rawUrl = requireValue(env, "SUPABASE_URL");
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error("Invalid URL in configuration: SUPABASE_URL");
    }
    if (parsed.protocol !== "https:" && !isolatedMetaLoopback(env,parsed)) {
      throw new Error("SUPABASE_URL must use HTTPS");
    }
    supabaseOrigin = parsed.origin;
  }

  let host: "127.0.0.1";
  try {
    host = loopbackHost.parse(env.REVIEW_UI_HOST ?? "127.0.0.1");
  } catch {
    throw new Error("Invalid REVIEW_UI_HOST: must be 127.0.0.1");
  }
  return {
    host,
    port: port.parse(env.REVIEW_UI_PORT ?? "7713"),
    apiOrigin: "http://127.0.0.1:" + port.parse(env.API_PORT ?? "7711"),
    supabaseOrigin,
  };
}

export interface N5ApprovedSendConfig {
  readonly enabled: true;
  readonly allowedJids: ReadonlySet<string>;
  readonly pollIntervalMs: 1_000;
  readonly abandonedSendingAfterMs: 120_000;
}

export interface N5AutoReplyConfig {
  readonly enabled: true;
  readonly allowedJids: ReadonlySet<string>;
  readonly armFilePath: "./example-only/controls/auto-reply.armed";
  readonly freshnessMs: 120_000;
  readonly recipientScope?: AllPrivateReplyScope;
}

export function loadN5ReviewRuntimeConfig(
  env: NodeJS.ProcessEnv,
): N5ReviewRuntimeConfig | null {
  const rawEnabled = env.N5_REVIEW_ENABLED;
  if (rawEnabled === undefined) return null;

  const enabled = rawEnabled.trim().toLowerCase();
  if (enabled === "false") return null;
  if (enabled !== "true") {
    throw new Error("Invalid N5_REVIEW_ENABLED: expected true or false");
  }

  const publishableKey = requireValue(env, "SUPABASE_PUBLISHABLE_KEY");
  const secretKey = requireValue(env, "SUPABASE_SECRET_KEY");
  if (publishableKey === secretKey) {
    throw new Error("Invalid Supabase configuration: keys must be independent");
  }

  return {
    enabled: true,
    supabase: {
      url: reviewDatabaseUrl(env),
      publishableKey,
      secretKey,
    },
  };
}

function isolatedMetaLoopback(env:NodeJS.ProcessEnv,url:URL):boolean {
  return env.WHATSAPP_CHANNEL==="meta" && env.META_ISOLATED_MODE==="true" && url.protocol==="http:" &&
    url.hostname==="127.0.0.1" && Boolean(url.port) && url.pathname==="/" && !url.username && !url.password && !url.search && !url.hash;
}
function reviewDatabaseUrl(env:NodeJS.ProcessEnv):string {
  const value=requireValue(env,"SUPABASE_URL");
  const url=new URL(value);
  return isolatedMetaLoopback(env,url)?value:parseUrl(value,"SUPABASE_URL");
}

export function loadN5ApprovedSendConfig(
  env: NodeJS.ProcessEnv,
  connectorAllowedJids: ReadonlySet<string>,
): N5ApprovedSendConfig | null {
  const autoSend = env.N5_WHATSAPP_AUTO_SEND_ENABLED?.trim().toLowerCase();
  if (
    autoSend !== undefined &&
    autoSend !== "" &&
    autoSend !== "false" &&
    autoSend !== "true"
  ) {
    throw new Error(
      "Invalid N5_WHATSAPP_AUTO_SEND_ENABLED: expected true or false",
    );
  }

  const approvedSend = env.N5_WHATSAPP_APPROVED_SEND_ENABLED
    ?.trim()
    .toLowerCase();
  if (
    approvedSend === undefined ||
    approvedSend === "" ||
    approvedSend === "false"
  ) {
    return null;
  }
  if (approvedSend !== "true") {
    throw new Error(
      "Invalid N5_WHATSAPP_APPROVED_SEND_ENABLED: expected true or false",
    );
  }

  if (env.N5_REVIEW_ENABLED?.trim().toLowerCase() !== "true") {
    throw new Error(
      "N5_WHATSAPP_APPROVED_SEND_ENABLED requires N5_REVIEW_ENABLED=true",
    );
  }

  const allowlist = requireValue(env, "N5_APPROVED_SEND_ALLOWED_JIDS")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowlist.length === 0 || new Set(allowlist).size !== allowlist.length) {
    throw new Error("Invalid N5_APPROVED_SEND_ALLOWED_JIDS");
  }
  for (const jid of allowlist) {
    if (
      !oneToOneJidSchema.safeParse(jid).success ||
      !connectorAllowedJids.has(jid)
    ) {
      throw new Error("Invalid N5_APPROVED_SEND_ALLOWED_JIDS");
    }
  }

  return {
    enabled: true,
    allowedJids: new Set(allowlist),
    pollIntervalMs: 1_000,
    abandonedSendingAfterMs: 120_000,
  };
}

export function loadN5AutoReplyConfig(
  env: NodeJS.ProcessEnv,
  connectorAllowedJids: ReadonlySet<string>,
): N5AutoReplyConfig | null {
  const autoSend = env.N5_WHATSAPP_AUTO_SEND_ENABLED?.trim().toLowerCase();
  if (autoSend === undefined || autoSend === "" || autoSend === "false") {
    return null;
  }
  if (autoSend !== "true") {
    throw new Error(
      "Invalid N5_WHATSAPP_AUTO_SEND_ENABLED: expected true or false",
    );
  }

  if (env.N5_REVIEW_ENABLED?.trim().toLowerCase() !== "true") {
    throw new Error(
      "N5_WHATSAPP_AUTO_SEND_ENABLED requires N5_REVIEW_ENABLED=true",
    );
  }

  const scope=env.N7_AUTO_REPLY_SCOPE?.trim()||"allowlist";
  if(scope!=="allowlist"&&scope!=="all_private")throw new Error("Invalid N7_AUTO_REPLY_SCOPE");
  if(scope==="all_private"){
    const inbox=loadConversationInboxConfig(env);
    if(loadPrivateInboundScope(env)!=="all_private"||!inbox.captureEnabled||env.N5_AUTO_SEND_ALLOWED_JIDS?.trim()||
      env.N7_GROUNDED_AUTO_REPLY_ENABLED?.trim().toLowerCase()!=="true"||env.N7_AUTO_REPLY_DAILY_LIMIT?.trim().toLowerCase()!=="unlimited"||
      ["N4_MINIMAX_ROUTING_ENABLED","PUBLIC_PRODUCT_KNOWLEDGE_ENABLED"].some(key=>env[key]?.trim()!=="true"))
      throw new Error("All-private sending requires explicit grounded unlimited scope and public sources");
    return {enabled:true,allowedJids:new Set(),recipientScope:{mode:"all_private",accountId:inbox.accountId},
      armFilePath:"./example-only/controls/auto-reply.armed",freshnessMs:120_000};
  }
  const allowlist = requireValue(env, "N5_AUTO_SEND_ALLOWED_JIDS")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowlist.length === 0 || new Set(allowlist).size !== allowlist.length) {
    throw new Error("Invalid N5_AUTO_SEND_ALLOWED_JIDS");
  }
  for (const jid of allowlist) {
    if (
      !oneToOneJidSchema.safeParse(jid).success ||
      !connectorAllowedJids.has(jid)
    ) {
      throw new Error("Invalid N5_AUTO_SEND_ALLOWED_JIDS");
    }
  }

  return {
    enabled: true,
    allowedJids: new Set(allowlist),
    armFilePath:
      "./example-only/controls/auto-reply.armed",
    freshnessMs: 120_000,
  };
}

export interface GroundedAutoReplyConfig {
  readonly enabled: true;
  readonly dailyLimit: number | "unlimited";
  readonly recipientScope?: AllPrivateReplyScope;
}

export function loadGroundedAutoReplyConfig(
  env: NodeJS.ProcessEnv,
  connectorAllowedJids: ReadonlySet<string>,
): GroundedAutoReplyConfig | null {
  const enabled = env.N7_GROUNDED_AUTO_REPLY_ENABLED?.trim().toLowerCase();
  if (enabled === undefined || enabled === "" || enabled === "false") return null;
  if (enabled !== "true") throw new Error("Invalid N7_GROUNDED_AUTO_REPLY_ENABLED: expected true or false");
  const automatic=loadN5AutoReplyConfig(env, connectorAllowedJids);
  if (automatic === null) {
    throw new Error("N7_GROUNDED_AUTO_REPLY_ENABLED requires N5_WHATSAPP_AUTO_SEND_ENABLED=true");
  }
  const rawLimit = env.N7_AUTO_REPLY_DAILY_LIMIT?.trim() ?? "";
  if (rawLimit.toLowerCase() === "unlimited") return { enabled: true, dailyLimit: "unlimited",
    ...(automatic.recipientScope?{recipientScope:automatic.recipientScope}:{}) };
  if (!/^[1-9]\d{0,3}$/.test(rawLimit) || Number(rawLimit) > 1000) throw new Error("Invalid N7_AUTO_REPLY_DAILY_LIMIT: expected integer 1..1000 or unlimited");
  return { enabled: true, dailyLimit: Number(rawLimit) };
}

export function loadN4RuntimeGateConfig(
  env: NodeJS.ProcessEnv,
): N4RuntimeGateConfig | null {
  const enabled = env.N4_LOCAL_TEST_ENABLED?.trim().toLowerCase();
  if (enabled === undefined || enabled === "" || enabled === "false") return null;
  if (enabled !== "true") throw new Error("Invalid N4_LOCAL_TEST_ENABLED: expected true or false");

  const localTestToken = requireValue(env, "N4_LOCAL_TEST_TOKEN");
  if (localTestToken.length < 32 || localTestToken === env.WHATSAPP_WEBHOOK_SECRET?.trim()) {
    throw new Error("Invalid N4_LOCAL_TEST_TOKEN: must be independent and at least 32 characters");
  }

  return { enabled: true, localTestToken };
}

export function loadN4MiniMaxRoutingConfig(
  env: NodeJS.ProcessEnv,
): N4MiniMaxRoutingConfig | undefined {
  const enabled = env.N4_MINIMAX_ROUTING_ENABLED?.trim().toLowerCase();
  if (enabled === undefined || enabled === "" || enabled === "false") {
    return undefined;
  }
  if (enabled !== "true") {
    throw new Error("Invalid N4_MINIMAX_ROUTING_ENABLED: expected true or false");
  }
  const apiKey = requireValue(env, "MINIMAX_API_KEY");
  const model = env.MINIMAX_MODEL?.trim() || "MiniMax-M3";
  if (model !== "MiniMax-M3") {
    throw new Error("Invalid MINIMAX_MODEL: N4 requires MiniMax-M3");
  }
  return {
    baseUrl: parseUrl(env.MINIMAX_BASE_URL ?? "https://api.minimaxi.com/v1", "MINIMAX_BASE_URL"),
    model,
    apiKey,
  };
}

export function loadN4RuntimeConfig(env: NodeJS.ProcessEnv): N4RuntimeConfig | null {
  const gate = loadN4RuntimeGateConfig(env);
  if (gate === null) return null;
  return gate;
}

function loadLoopbackHost(
  env: NodeJS.ProcessEnv,
  key: "API_HOST" | "WHATSAPP_CONNECTOR_HOST",
): "127.0.0.1" {
  try {
    return loopbackHost.parse(env[key] ?? "127.0.0.1");
  } catch {
    throw new Error(`Invalid ${key}: must be 127.0.0.1`);
  }
}

export function loadServiceAddresses(
  env: NodeJS.ProcessEnv,
): ServiceAddresses {
  return {
    api: {
      host: loadLoopbackHost(env, "API_HOST"),
      port: port.parse(env.API_PORT ?? "7711"),
    },
    whatsappConnector: {
      host: loadLoopbackHost(env, "WHATSAPP_CONNECTOR_HOST"),
      port: port.parse(env.WHATSAPP_CONNECTOR_PORT ?? "7712"),
    },
  };
}

export function loadApiShutdownRuntimeConfig(
  env: NodeJS.ProcessEnv,
): ApiShutdownRuntimeConfig {
  const webhookSecret = requireValue(env, "WHATSAPP_WEBHOOK_SECRET");
  if (webhookSecret.length < 32) {
    throw new Error("WHATSAPP_WEBHOOK_SECRET must contain at least 32 characters");
  }
  return {
    api: loadServiceAddresses(env).api,
    webhookSecret,
  };
}

export function loadConnectorShutdownRuntimeConfig(
  env: NodeJS.ProcessEnv,
): ConnectorShutdownRuntimeConfig {
  const webhookSecret = requireValue(env, "WHATSAPP_WEBHOOK_SECRET");
  if (webhookSecret.length < 32) {
    throw new Error("WHATSAPP_WEBHOOK_SECRET must contain at least 32 characters");
  }
  return {
    whatsappConnector: loadServiceAddresses(env).whatsappConnector,
    webhookSecret,
  };
}

export function loadN2RuntimeConfig(
  env: NodeJS.ProcessEnv,
  cwd = process.cwd(),
): N2RuntimeConfig {
  const webhookSecret = requireValue(env, "WHATSAPP_WEBHOOK_SECRET");
  if (webhookSecret.length < 32) {
    throw new Error("WHATSAPP_WEBHOOK_SECRET must contain at least 32 characters");
  }

  const inboundScope = loadPrivateInboundScope(env);
  const allowlist = (inboundScope === "all_private" ? env.WHATSAPP_TEST_ALLOWED_JIDS ?? "" : requireValue(env, "WHATSAPP_TEST_ALLOWED_JIDS"))
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (allowlist.length === 0 && inboundScope !== "all_private") {
    throw new Error("Missing required configuration: WHATSAPP_TEST_ALLOWED_JIDS");
  }
  for (const jid of allowlist) {
    if (!oneToOneJidSchema.safeParse(jid).success) {
      throw new Error("Invalid WHATSAPP_TEST_ALLOWED_JIDS");
    }
  }

  const runtimeRoot = resolve(cwd, "runtime");
  serviceConfigDirectory(env, cwd);
  const production = env.N7_PRODUCTION_SERVICE !== undefined;
  if (production && env.WHATSAPP_AUTH_DIRECTORY?.trim() && env.WHATSAPP_AUTH_DIRECTORY.trim() !== productionAuthDirectory) throw new Error("production_context_rejected");
  const authDirectory = production ? productionAuthDirectory : resolve(
    cwd,
    env.WHATSAPP_AUTH_DIRECTORY?.trim() || "runtime/whatsapp-auth",
  );
  const relativeAuthPath = relative(runtimeRoot, authDirectory);
  if (
    !production && (relativeAuthPath === "" ||
    relativeAuthPath.startsWith("..") ||
    isAbsolute(relativeAuthPath))
  ) {
    throw new Error(
      "Invalid WHATSAPP_AUTH_DIRECTORY: must be inside runtime",
    );
  }

  return {
    ...loadServiceAddresses(env),
    webhookSecret,
    authDirectory,
    allowedJids: new Set(allowlist),
    ...(inboundScope === "all_private" ? { inboundScope } : {}),
  };
}

export function loadPublicProductKnowledgeConfig(env: NodeJS.ProcessEnv): { readonly enabled: boolean } {
  const value = env.PUBLIC_PRODUCT_KNOWLEDGE_ENABLED;
  if (value === undefined || value === "false") return { enabled: false };
  if (value === "true") return { enabled: true };
  throw new Error("invalid_product_knowledge_config");
}

export interface MarketingRuntimeConfig {
  readonly enabled: boolean;
  readonly sendEnabled: boolean;
  readonly accountId?: string;
  readonly mediaDirectory?: string;
  readonly stopFilePath?: string;
}

export function loadMarketingConfig(env: NodeJS.ProcessEnv): MarketingRuntimeConfig {
  const parseFlag = (key: string): boolean => {
    const raw = env[key]?.trim();
    if (!raw || raw === "false") return false;
    if (raw === "true") return true;
    throw new Error(`Invalid ${key}`);
  };
  const enabled = parseFlag("MARKETING_CENTER_ENABLED");
  const sendEnabled = parseFlag("MARKETING_SEND_ENABLED");
  if (!enabled && sendEnabled) {
    throw new Error("MARKETING_SEND_ENABLED requires MARKETING_CENTER_ENABLED=true");
  }
  const mediaRaw = env.MARKETING_MEDIA_DIR?.trim();
  if (mediaRaw && !isAbsolute(mediaRaw)) {
    throw new Error("Invalid MARKETING_MEDIA_DIR: must be an absolute path");
  }
  const stopRaw = env.MARKETING_STOP_FILE?.trim();
  if (stopRaw && !isAbsolute(stopRaw)) {
    throw new Error("Invalid MARKETING_STOP_FILE: must be an absolute path");
  }
  if (!enabled) {
    return Object.freeze({
      enabled: false,
      sendEnabled: false,
      ...(mediaRaw ? { mediaDirectory: resolve(mediaRaw) } : {}),
      ...(stopRaw ? { stopFilePath: resolve(stopRaw) } : {}),
    });
  }

  const accountCandidates = [
    env.MARKETING_CHANNEL_ACCOUNT_ID?.trim(),
    env.WHATSAPP_CONVERSATION_ACCOUNT_ID?.trim(),
    env.WHATSAPP_CUSTOMER_IDENTITY_ACCOUNT_ID?.trim(),
  ].filter((value): value is string => Boolean(value));
  const distinctAccounts = [...new Set(accountCandidates)];
  if (distinctAccounts.length > 1) {
    throw new Error("Marketing account mismatch across MARKETING_CHANNEL_ACCOUNT_ID, WHATSAPP_CONVERSATION_ACCOUNT_ID, and WHATSAPP_CUSTOMER_IDENTITY_ACCOUNT_ID");
  }
  const resolvedAccountRaw = distinctAccounts[0];
  let accountId: string | undefined;
  if (resolvedAccountRaw !== undefined) {
    const parsedAccount = channelAccountIdSchema.safeParse(resolvedAccountRaw);
    if (!parsedAccount.success) {
      throw new Error("Invalid MARKETING_CHANNEL_ACCOUNT_ID");
    }
    accountId = parsedAccount.data;
  }
  if (sendEnabled && !mediaRaw) {
    throw new Error("MARKETING_MEDIA_DIR is required when MARKETING_SEND_ENABLED=true");
  }
  return Object.freeze({
    enabled,
    sendEnabled,
    ...(accountId ? { accountId } : {}),
    ...(mediaRaw ? { mediaDirectory: resolve(mediaRaw) } : {}),
    ...(stopRaw ? { stopFilePath: resolve(stopRaw) } : {}),
  });
}

export function loadRuntimeConfig(env: NodeJS.ProcessEnv): RuntimeConfig {
  const nodeEnv = z
    .enum(["development", "test", "production"])
    .default("development")
    .parse(env.NODE_ENV);

  const serviceAddresses = loadServiceAddresses(env);

  const storageDriver = env.APP_STORAGE_DRIVER ?? "supabase";
  if (storageDriver !== "supabase") {
    throw new Error("APP_STORAGE_DRIVER must be supabase during the pilot");
  }

  const webhookSecret = requireValue(env, "WHATSAPP_WEBHOOK_SECRET");
  if (webhookSecret.length < 32) {
    throw new Error("WHATSAPP_WEBHOOK_SECRET must contain at least 32 characters");
  }

  return {
    nodeEnv,
    api: serviceAddresses.api,
    whatsappConnector: serviceAddresses.whatsappConnector,
    webhookSecret,
    minimax: {
      baseUrl: parseUrl(
        env.MINIMAX_BASE_URL ?? "https://api.minimaxi.com/v1",
        "MINIMAX_BASE_URL",
      ),
      model: env.MINIMAX_MODEL?.trim() || "MiniMax-M3",
      apiKey: requireValue(env, "MINIMAX_API_KEY"),
    },
    storage: {
      driver: "supabase",
      supabase: {
        url: parseUrl(requireValue(env, "SUPABASE_URL"), "SUPABASE_URL"),
        publishableKey: requireValue(env, "SUPABASE_PUBLISHABLE_KEY"),
        secretKey: requireValue(env, "SUPABASE_SECRET_KEY"),
      },
    },
  };
}
