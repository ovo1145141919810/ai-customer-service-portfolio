import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { N5ReviewRuntimeConfig } from "../../config/src/runtime-config.js";

export type SupabaseClientFactory = (
  url: string,
  key: string,
  options: Record<string, unknown>,
) => SupabaseClient;

export interface SupabaseReviewClients {
  readonly publicClient: SupabaseClient;
  readonly serviceClient: SupabaseClient;
  forUser(accessToken: string): SupabaseClient;
}

const serverAuth = Object.freeze({
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
});

const defaultFactory: SupabaseClientFactory = (url, key, options) =>
  createClient(url, key, options as never);

export function createSupabaseReviewClients(
  config: N5ReviewRuntimeConfig,
  factory: SupabaseClientFactory = defaultFactory,
): SupabaseReviewClients {
  const publicClient = factory(config.supabase.url, config.supabase.publishableKey, {
    auth: serverAuth,
  });
  const serviceClient = factory(config.supabase.url, config.supabase.secretKey, {
    auth: serverAuth,
  });

  return Object.freeze({
    publicClient,
    serviceClient,
    forUser(accessToken: string): SupabaseClient {
      if (!accessToken || accessToken.length > 4_096 || /\p{C}/u.test(accessToken)) {
        throw new Error("invalid_access_token");
      }
      return factory(config.supabase.url, config.supabase.publishableKey, {
        auth: serverAuth,
        global: { headers: { Authorization: `Bearer ${accessToken}` } },
      });
    },
  });
}
