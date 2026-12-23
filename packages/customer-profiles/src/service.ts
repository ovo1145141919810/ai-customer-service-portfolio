import type { ReviewAuthenticator } from "../../review-auth/src/supabase-review-auth.js";
import type { CustomerAccountDetails, CustomerPurchasePage } from "./autocount-contracts.js";
import { customerProfileArchiveResultSchema, customerProfileJobSchema, customerProfileSchema, customerProfileSnapshotSchema,
  customerProfileSummarySchema, type CustomerProfileMessage, type CustomerProfileSummary } from "./contracts.js";

export type CustomerProfileRpc = (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
type ProfileSource = {
  readDetails(key: string, signal?: AbortSignal): Promise<CustomerAccountDetails | null>;
  readPurchases(key: string, page: number, signal?: AbortSignal): Promise<CustomerPurchasePage>;
};

export class CustomerProfileError extends Error {
  constructor(readonly category: "not_found" | "read_only") { super(category); }
}

function deadline(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(5000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function createCustomerProfileService(options: { authenticate: ReviewAuthenticator["authenticate"]; call: CustomerProfileRpc;
  source: ProfileSource; writesEnabled: boolean; now: () => Date; refreshMatch?: (contactId: string, version: number) => Promise<void> }) {
  async function readSnapshot(actorId: string, conversationId: string, signal?: AbortSignal) {
    const snapshot = await options.call("customer_profiles_read", { p_actor_id: actorId, p_conversation_id: conversationId }, deadline(signal));
    if (snapshot === null) throw new CustomerProfileError("not_found");
    return customerProfileSnapshotSchema.parse(snapshot);
  }

  return {
    async read(token: string, conversationId: string, page: number, signal?: AbortSignal) {
      const actor = await options.authenticate(token);
      let snapshot = await readSnapshot(actor.id, conversationId, signal);
      if (options.refreshMatch && snapshot.refreshMatch && snapshot.identityVersion !== null) {
        void options.refreshMatch(snapshot.contactId, snapshot.identityVersion).catch(() => undefined);
      }
      let account: CustomerAccountDetails | null = null;
      let accountUnavailable = false;
      let purchases: CustomerPurchasePage | null = null;
      if (snapshot.classification === "historical" && snapshot.debtorKey !== null) {
        const { contactId, debtorKey, identityVersion } = snapshot;
        const [details, purchasePage] = await Promise.allSettled([
          options.source.readDetails(debtorKey, signal), options.source.readPurchases(debtorKey, page, signal),
        ]);
        snapshot = await readSnapshot(actor.id, conversationId, signal);
        if (snapshot.classification === "historical" && snapshot.contactId === contactId &&
          snapshot.debtorKey === debtorKey && snapshot.identityVersion === identityVersion) {
          account = details.status === "fulfilled" ? details.value : null;
          accountUnavailable = account === null;
          purchases = purchasePage.status === "fulfilled" ? purchasePage.value : {
            status: "unavailable", items: [], page, nextPage: null, queriedAt: options.now().toISOString(),
          };
        }
      }
      const { contactId: _contactId, identityVersion: _version, debtorKey: _key, refreshMatch: _refresh, ...profile } = snapshot;
      return customerProfileSchema.parse({ ...profile, canArchive: profile.canArchive && options.writesEnabled, account, accountUnavailable, purchases });
    },
    async archive(token: string, conversationId: string, expectedVersion: number, expectedHistoryRevision: string, signal?: AbortSignal) {
      const actor = await options.authenticate(token);
      if (!options.writesEnabled) throw new CustomerProfileError("read_only");
      const status = await options.call("customer_profiles_archive", { p_actor_id: actor.id, p_conversation_id: conversationId,
        p_expected_version: expectedVersion, p_expected_history_revision: expectedHistoryRevision }, deadline(signal));
      if (status === "forbidden") throw new CustomerProfileError("not_found");
      return customerProfileArchiveResultSchema.parse({ status });
    },
  };
}

export type CustomerProfileService = ReturnType<typeof createCustomerProfileService>;

export function createCustomerProfileWorker(options: { call: CustomerProfileRpc; accountId: string;
  organize: (messages: CustomerProfileMessage[], forbiddenText: string[]) => Promise<CustomerProfileSummary>;
  refreshMatch: (contactId: string, version: number) => Promise<void>; now: () => Date }) {
  const lifetime = new AbortController();
  const scope = { p_channel_account_id: options.accountId };
  let nextSweep = -Infinity;
  let active: Promise<void> | undefined;

  async function run() {
    const now = options.now().getTime();
    if (now >= nextSweep) {
      await options.call("customer_profiles_sweep", scope, deadline(lifetime.signal));
      nextSweep = now + 60_000;
    }
    const raw = await options.call("customer_profiles_claim", scope, deadline(lifetime.signal));
    if (raw === null) return;
    const job = customerProfileJobSchema.parse(raw);
    let summary = null;
    try {
      if (job.refreshMatch) {
        if (job.identityVersion !== null) await options.refreshMatch(job.contactId, job.identityVersion);
      } else {
        lifetime.signal.throwIfAborted();
        summary = customerProfileSummarySchema.parse(await options.organize(job.messages, job.forbiddenText));
      }
    } catch {
      // A null result leaves the current job eligible for retry.
    }
    if (!lifetime.signal.aborted) await options.call("customer_profiles_finish", {
      p_conversation_id: job.conversationId, p_lease_token: job.leaseToken, p_summary: summary,
    }, deadline(lifetime.signal));
  }

  return {
    tick() {
      if (lifetime.signal.aborted) return Promise.resolve();
      active ??= run().finally(() => { active = undefined; });
      return active;
    },
    async close() { lifetime.abort(); await active?.catch(() => undefined); },
  };
}
