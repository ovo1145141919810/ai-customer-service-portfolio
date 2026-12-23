import { useEffect, useState } from "react";
import type { InboxDetail } from "../../../../packages/conversation-inbox/src/contracts.js";
import type { InsightView } from "../../../../packages/customer-insights/src/contracts.js";
import type { WorkspaceLocale } from "../workspace-locale.js";

const words = {
  en: {
    title: "Customer brief", facts: "Current need", expand: "Expand brief",
    empty: "No saved summary in English.",
    pending: "Customer lookup pending", unavailable: "Customer lookup unavailable",
    unmatched: "No AutoCount match · New contact (provisional)",
    matched: "Phone match · not verified", confirmed: "Staff-confirmed association",
    unconfirmed: "Customer association not confirmed", conflict: "Customer association needs confirmation",
  },
  zh: {
    title: "客户需求概览", facts: "当前需求", expand: "展开资料",
    empty: "尚无保存的中文概况。",
    pending: "客户匹配待查询", unavailable: "暂时无法查询客户匹配",
    unmatched: "AutoCount 无匹配 · 暂判为新客户",
    matched: "号码匹配 · 身份尚未核实", confirmed: "员工已确认关联",
    unconfirmed: "客户关联尚未确定", conflict: "客户关联需要确认",
  },
  ms: {
    title: "Ringkasan pelanggan", facts: "Keperluan semasa", expand: "Lihat butiran",
    empty: "Tiada ringkasan Bahasa Melayu tersimpan.",
    pending: "Padanan pelanggan belum disemak", unavailable: "Carian pelanggan tidak tersedia",
    unmatched: "Tiada padanan AutoCount · Kenalan baharu (sementara)",
    matched: "Padanan telefon · identiti belum disahkan", confirmed: "Hubungan disahkan kakitangan",
    unconfirmed: "Hubungan pelanggan belum disahkan", conflict: "Hubungan pelanggan perlu disahkan",
  },
};

export function CustomerBrief(props: {
  conversation: InboxDetail; insight: InsightView | null; locale: WorkspaceLocale; expanded?: boolean; onExpand(): void;
}) {
  const text = words[props.locale], identity = props.conversation.identity, view = props.insight;
  const [clock, setClock] = useState(0);
  useEffect(() => {
    const expires = view?.expiresAt ? Date.parse(view.expiresAt) : NaN;
    if (!Number.isFinite(expires) || expires <= Date.now()) return;
    const timer = window.setTimeout(() => setClock(value => value + 1), Math.min(2_147_483_647, expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [view?.expiresAt, clock]);
  const current = view?.conversationId === props.conversation.conversationId &&
    view.historyRevision === props.conversation.historyRevision && view.locale === props.locale &&
    view.summary?.locale === props.locale && view.expiresAt !== null && Date.parse(view.expiresAt) > Date.now()
    ? view.summary : null;
  const trusted = identity?.phoneOrigin && ["whatsapp_pn", "whatsapp_payload", "whatsapp_mapping"].includes(identity.phoneOrigin);
  const association = !identity ? text.pending : !trusted ? text.unconfirmed :
    identity.status === "lookup_unavailable" ? text.unavailable :
    identity.status === "phone_pending" ? text.pending :
    identity.status === "unmatched" ? identity.queriedAt ? text.unmatched : text.pending :
    identity.status === "registered_match" && identity.bindingStatus !== "revoked"
      ? identity.bindingStatus === "verified" ? text.confirmed : text.matched : text.conflict;
  const facts = current?.facts.filter(fact => fact.kind === "customer_statement") ?? [];
  return <section className="customer-brief" aria-label={text.title}>
    <header className="customer-brief-heading"><h3>{text.facts}</h3>
      <p className="customer-brief-association" title={association}>{association}</p>
      <button type="button" className="secondary-button" aria-expanded={props.expanded} onClick={props.onExpand}>
        {props.expanded ? ({zh:"收起资料",en:"Close brief",ms:"Tutup butiran"})[props.locale] : text.expand}
      </button></header>
    <p className="customer-brief-peek" role={facts.length ? undefined : "status"}>
      {facts.length ? facts.map(fact => fact.text).join(" · ") : text.empty}
    </p>
  </section>;
}
