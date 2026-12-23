import { randomUUID } from "node:crypto";
import { readdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { NormalizedInboundEventV2 } from "../../channel-contracts/src/whatsapp-contracts.js";
import type { MarketingRpc } from "./store.js";

export function subscriptionCommand(text: string) {
  const word = text.normalize("NFKC").replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, "").replace(/\s+/gu, " ").toUpperCase();
  if (["退订", "取消订阅", "STOP", "UNSUBSCRIBE", "BERHENTI", "HENTI LANGGANAN"].includes(word)) return "unsubscribe";
  if (word === "订阅" || word === "SUBSCRIBE") return "subscribe";
  return undefined;
}

// The API is the last authorization point before the socket. A failed opt-out
// needs reconciliation even if a later process reconnects to the database.
export function createConsentGuard(mediaDirectory: string) {
  const prefix = ".consent-pending-";
  let pending = 0, failed = false;
  return {
    async capture<T>(operation: () => Promise<T>): Promise<T> {
      pending++;
      const marker = join(mediaDirectory, prefix + randomUUID());
      try {
        // Persist before the RPC. Interrupted captures stay blocked across restarts.
        await writeFile(marker, "", { flag: "wx", mode: 0o600 });
        const result = await operation();
        await unlink(marker);
        return result;
      } catch (error) {
        failed = true;
        console.error(JSON.stringify({ event: "marketing_consent_review_required" }));
        throw error;
      } finally {
        pending--;
      }
    },
    async blocked() {
      if (pending || failed) return true;
      try {
        const files = await readdir(mediaDirectory);
        return pending > 0 || failed || files.some(name => name.startsWith(prefix));
      } catch { return true; }
    },
  };
}

export type MarketingContext = { kind: "clarify" } | { kind: "campaign"; caption: string };

export function createMarketingLookup(rpc: MarketingRpc, accountId: string) {
  return async (event: NormalizedInboundEventV2, contactId: string): Promise<MarketingContext | undefined> => {
    if (event.fromMe || event.messageType !== "text" || event.channelAccountId !== accountId) return;
    const text = event.bodyText.trim();
    if (/发票|订单|物流|账单|历史|invoice|tracking|statement|invois|pesanan/iu.test(text)) return;
    const identify = /^(?:请问)?(?:刚才|刚刚|之前)(?:介绍|发|推荐)(?:的)?(?:是)?(?:哪款|什么)(?:产品|商品)[呢吗？? ]*$|\bwhich product (?:was|is) (?:that|this)\b|\bproduk (?:yang )?mana tadi\b/iu.test(text);
    const relevant = identify || /多少钱|价格|价钱|样品|试用|优惠|活动|促销|折扣|怎么买|有货|详情|介绍一下|这个|这款|\b(price|how much|samples?|promotion|promo|offer|discount|buy|interested|details|harga|berapa|sampel|contoh|promosi|diskaun|beli|berminat)\b/iu.test(text);
    if (event.quotedMessageId === undefined) {
      if (!relevant) return;
      // An explicitly named item is not evidence of a reply to an unrelated offer.
      if (!identify && !/优惠|促销|活动|这款|这个|\b(promo|promotion|offer|promosi)\b/iu.test(text)) {
        const specific = text.toLowerCase().replace(/请问|你好|多少钱|价格|价钱|样品|试用|怎么买|有货|详情|介绍一下|可以|有没有|有|吗|呢|能|给我|怎么|卖|要|想|哇|啊|了|的|呀|个|\b(price|how|much|is|it|this|that|the|a|an|can|i|have|get|you|do|for|of|any|are|there|available|please|samples?|buy|interested|details|discount|harga|berapa|sampel|contoh|ada|boleh|saya|nak|ini|tu|ke|diskaun|beli|berminat)\b|[\s\p{P}]/gu,"");
        if (specific) return;
      }
    }
    if (event.quotedMessageId === null) return relevant ? { kind: "clarify" } : undefined;
    try {
      const { data, error } = await rpc("mc_reply_context", {
        p_account: accountId, p_contact: contactId, p_message: event.channelMessageId,
        p_at: event.occurredAt, p_quote: event.quotedMessageId ?? null,
      }, AbortSignal.timeout(2000));
      if (!error && Array.isArray(data)) {
        if (data.length === 1 && typeof data[0] === "string" && data[0].length && data[0].length <= 4096)
          return { kind: "campaign", caption: data[0] };
        if (!data.length && !event.quotedMessageId) return;
      }
    } catch { /* Continue customer service without inventing a campaign. */ }
    return relevant ? { kind: "clarify" } : undefined;
  };
}
