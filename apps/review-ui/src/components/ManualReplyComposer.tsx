import { useEffect, useRef, useState } from "react";
import type { ManualReplyApi } from "../api/manual-reply-api.js";
import type { ManualDelivery, ManualRequest, ManualState } from "../../../../packages/sales-workspace/src/manual-replies.js";
import type { WorkspaceLocale } from "../workspace-locale.js";
import { ReviewApiError } from "../api/review-api.js";
import { FoldSend } from "./FoldSend.js";

const copy = {
  en: { label: "Reply to customer", placeholder: "Write a message…", send: "Send", sending: "Submitting…", hint: "Enter for a new line · Ctrl+Enter to send", locked: "Take over this conversation to reply. AI assist is still running.", unavailable: "Sending is unavailable. Check ownership, connection and conversation state.", pending: "Wait for the previous delivery to finish before sending.", check: "Check submission", retry: "Submit the same message", unknown: "Submission not confirmed. Check its status before sending again.", changed: "Conversation changed. Your text is kept; check the latest state before sending.", queued: "Queued", sendingState: "Sending", accepted: "Accepted by WhatsApp", delivered: "Delivered", read: "Read", failed: "Not sent. Copy your text into a new message if needed.", uncertain: "Delivery uncertain. Do not resend until checked.", cancelled: "Cancelled before sending. Your text is kept." },
  zh: { label: "回复顾客", placeholder: "输入回复内容…", send: "发送", sending: "正在提交…", hint: "Enter 换行 · Ctrl+Enter 发送", locked: "请先人工接管此会话；目前 AI 仍在回复。", unavailable: "暂时无法发送，请核对负责人、连接和会话状态。", pending: "请等待上一条消息投递完成。", check: "核对提交状态", retry: "提交同一条消息", unknown: "尚未确认是否入队，请先核对状态，不要重复发送。", changed: "会话状态已变化，文字已保留，请核对后再发送。", queued: "排队中", sendingState: "发送中", accepted: "WhatsApp 已接受", delivered: "已送达", read: "已读", failed: "未发送。如需重新发送，请先核对并复制文字。", uncertain: "投递结果不确定，核实前请勿重发。", cancelled: "发送前已取消，文字已保留。" },
  ms: { label: "Balas pelanggan", placeholder: "Tulis mesej…", send: "Hantar", sending: "Menghantar…", hint: "Enter untuk baris baharu · Ctrl+Enter untuk hantar", locked: "Ambil alih perbualan untuk membalas. AI masih aktif.", unavailable: "Penghantaran tidak tersedia. Semak pemilik, sambungan dan status perbualan.", pending: "Tunggu penghantaran sebelumnya selesai.", check: "Semak penyerahan", retry: "Serahkan mesej yang sama", unknown: "Penyerahan belum disahkan. Semak status sebelum menghantar semula.", changed: "Status perbualan berubah. Teks anda disimpan; semak sebelum menghantar.", queued: "Dalam giliran", sendingState: "Sedang dihantar", accepted: "Diterima WhatsApp", delivered: "Dihantar", read: "Dibaca", failed: "Tidak dihantar. Semak sebelum menyalin teks ke mesej baharu.", uncertain: "Penghantaran tidak pasti. Jangan hantar semula sebelum disemak.", cancelled: "Dibatalkan sebelum dihantar. Teks dikekalkan." },
};
const windowNotice = {
  zh: {open:"24 小时客服窗口内，可以发送普通回复。", closed:"24 小时客服窗口已关闭，普通回复无法发送。请等待客户发来新消息，或使用已获批的模板。"},
  en: {open:"The 24-hour service window is open. You can send a reply.", closed:"The 24-hour service window has closed. Wait for a new customer message or use an approved template."},
  ms: {open:"Tempoh 24 jam untuk khidmat pelanggan masih dibuka. Anda boleh membalas mesej ini.", closed:"Tempoh 24 jam untuk khidmat pelanggan telah tamat. Tunggu mesej baharu daripada pelanggan atau gunakan templat yang diluluskan."},
};
const templateCopy = {
  zh: { label: "已获批模板", choose: "请选择模板", send: "发送模板", preview: "客户将收到", status: "模板投递", failed:"未送达。系统不会自动重发。", code:"Meta 错误码" },
  en: { label: "Approved templates", choose: "Select a template", send: "Send template", preview: "Customer will receive", status: "Template delivery", failed:"Not delivered. The system won’t resend this template automatically.", code:"Meta error code" },
  ms: { label: "Templat yang diluluskan", choose: "Pilih templat", send: "Hantar templat", preview: "Mesej untuk pelanggan", status: "Penghantaran templat", failed:"Mesej tidak sampai. Sistem tidak akan menghantar semula templat ini secara automatik.", code:"Kod ralat Meta" },
};
export function ManualReplyComposer(props: { api: ManualReplyApi; conversationId: string; mode: "human_only" | "ai_assist"; writesEnabled: boolean;
  locale: WorkspaceLocale; onQueued(): void; onReview?(): void; reviewLabel?: string }) {
  const t = copy[props.locale], [text, setText] = useState(""), [state, setState] = useState<ManualState>();
  const [submission, setSubmission] = useState<ManualRequest>(), [delivery, setDelivery] = useState<ManualDelivery>();
  const [templateId, setTemplateId] = useState("");
  const [problem, setProblem] = useState<"unknown" | "changed" | "unavailable">(), [busy, setBusy] = useState(false), [missing, setMissing] = useState(false);
  const inFlight = useRef(false), alive = useRef(true), requestRef = useRef<ManualRequest | undefined>(undefined);
  const queued = useRef(false), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    alive.current = true; const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await props.api.state(props.conversationId, controller.signal);
        if (controller.signal.aborted) return;
        setState(next);
        const request = requestRef.current;
        if (request && queued.current) {
          const result = await props.api.status(props.conversationId, request.requestId, controller.signal);
          if (!controller.signal.aborted && requestRef.current?.requestId === request.requestId) {
            setDelivery(result);
            if ("text" in request && ["failed", "cancelled"].includes(result.state)) setText(value => value === "" ? request.text : value);
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) { setState(undefined);
          if (error instanceof ReviewApiError && ["unauthorized", "forbidden", "not_found"].includes(error.category)) {
            setText(""); requestRef.current = undefined; setSubmission(undefined); setDelivery(undefined); queued.current = false;
          }
        }
      } finally { if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 5000); }
    };
    void poll(); return () => { alive.current = false; controller.abort(); clearTimeout(timer); };
  }, [props.api, props.conversationId, props.mode, refresh]);
  const closesAt = state?.windowClosesAt, remainingMs = state?.windowRemainingMs;
  useEffect(() => {
    if (!closesAt || remainingMs === undefined || !state?.canSend) return;
    const timer = setTimeout(() => setState(current => current?.windowClosesAt === closesAt && current.canSend
      ? { ...current, canSend: false, reason: "service_window_closed" } : current), remainingMs);
    return () => clearTimeout(timer);
  }, [closesAt, state?.canSend, remainingMs]);
  const unresolved = Boolean(submission && !queued.current);
  const terminal = delivery && ["accepted", "delivered", "read", "failed", "cancelled"].includes(delivery.state);
  const windowClosed = state?.reason === "service_window_closed";
  const allowed = props.writesEnabled && props.mode === "human_only" && state?.canSend === true && !windowClosed;
  const templateLabels = templateCopy[props.locale];
  const choices = windowClosed && props.writesEnabled && props.mode === "human_only" ? state?.approvedTemplates : undefined;
  const selected = choices?.find(item => item.id === templateId);
  async function submit(same = false, template = false) {
    if (inFlight.current || !state || (unresolved && !same)) return;
    const request = same && submission ? submission : { requestId: crypto.randomUUID(), ...(template ? { templateId,
      ...(selected?.retryOfDeliveryId ? {retryOfDeliveryId:selected.retryOfDeliveryId} : {}) } : { text }), locale: props.locale,
      expectedConversationVersion: state.conversationVersion, expectedWorkspaceVersion: state.workspaceVersion };
    if ("templateId" in request ? !choices?.some(item => item.id === request.templateId)
      : !allowed || !request.text.trim() || request.text.length > 4096) return;
    inFlight.current = true; setBusy(true); setProblem(undefined); setDelivery(undefined);
    requestRef.current = request; setSubmission(request); queued.current = false;
    try {
      const result = await props.api.send(props.conversationId, request);
      if (!alive.current) return;
      queued.current = true; setDelivery(result);
      if ("templateId" in request) setTemplateId(""); else setText("");
      setMissing(false); props.onQueued(); setRefresh(v => v + 1);
    } catch (error) { if (alive.current) {
      if (error instanceof ReviewApiError && error.category === "service_window_closed") {
        requestRef.current=undefined; setSubmission(undefined);
        setState(current=>current ? {...current,canSend:false,reason:"service_window_closed"} : current);
        setRefresh(v=>v+1);
      } else if (error instanceof ReviewApiError && error.category === "conflict") {
        requestRef.current = undefined; setSubmission(undefined); setProblem("changed"); setRefresh(v => v + 1);
      } else if (error instanceof ReviewApiError && ["unauthorized", "forbidden", "not_found"].includes(error.category)) {
        setText(""); requestRef.current = undefined; setSubmission(undefined); setProblem("unavailable");
      } else setProblem("unknown");
    } } finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  async function check() {
    if (!submission || inFlight.current) return;
    inFlight.current = true; setBusy(true);
    try { const result = await props.api.status(props.conversationId, submission.requestId);
      if (!alive.current) return;
      queued.current = true; setDelivery(result);
      if ("templateId" in submission) setTemplateId(""); else setText("");
      setProblem(undefined); setMissing(false); props.onQueued(); setRefresh(v => v + 1);
    } catch (error) { if (alive.current) { setMissing(error instanceof ReviewApiError && error.category === "not_found"); setProblem("unknown"); } }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }
  const reason = props.mode !== "human_only" ? t.locked : windowClosed ? windowNotice[props.locale].closed :
    state?.reason === "in_flight" ? t.pending : !allowed ? t.unavailable : undefined;
  const reasonInField = reason && !text && !windowClosed && !closesAt;
  const templateFailed = delivery?.state === "failed" && submission && "templateId" in submission;
  const status = templateFailed ? [templateLabels.failed, delivery.metaFailureCode !== undefined ? templateLabels.code + " " + delivery.metaFailureCode : ""].filter(Boolean).join(" ")
    : delivery ? delivery.state === "sending" ? t.sendingState : t[delivery.state] : undefined;
  return <section className="manual-composer" data-mode={props.mode} aria-label={t.label}>
    <label className="visually-hidden" htmlFor="manual-reply-text">{t.label}</label>
    <textarea id="manual-reply-text" rows={2} maxLength={4096} placeholder={reasonInField || props.mode === "ai_assist" ? reason : t.placeholder} value={text}
      disabled={!allowed || busy || unresolved} onChange={event => { setText(event.target.value); if (terminal) { setDelivery(undefined); setSubmission(undefined); requestRef.current = undefined; queued.current = false; } }}
      onKeyDown={event => { if (event.key === "Enter" && event.ctrlKey && !event.nativeEvent.isComposing && !event.repeat) { event.preventDefault(); void submit(); } }}/>
    <div className="manual-composer-footer"><span>{text.length}/4096 · {t.hint}</span>
      {props.onReview ? <button type="button" className="secondary-button" onClick={props.onReview}>{props.reviewLabel}</button> : null}
      <FoldSend disabled={!allowed || busy || unresolved || !text.trim()} onSend={() => void submit()}
        locale={props.locale} label={t.send} pendingLabel={t.sending} status={status}
        feedback={props.mode !== "human_only" || !props.writesEnabled || !submission || !("text" in submission) ? "ready"
          : problem === "unknown" ? "unknown" : busy ? "pending"
          : delivery?.state === "failed" && text === submission.text ? "error"
          : text || !delivery ? "ready" : delivery.state}/></div>
    {!reasonInField && (reason || closesAt) ? <p role={props.mode === "human_only" && (windowClosed || closesAt) ? "status" : undefined} className="manual-composer-notice">{reason ?? windowNotice[props.locale].open}</p> : null}
    {choices?.length ? <div className="manual-template-panel">
      <label htmlFor="manual-template">{templateLabels.label}</label>
      <select id="manual-template" value={selected?.id ?? ""} disabled={busy || unresolved} onChange={event => setTemplateId(event.target.value)}>
        <option value="">{templateLabels.choose}</option>
        {choices.map(item => <option key={item.id} value={item.id}>{item.label} · {new Intl.DisplayNames([props.locale], {type:"language"}).of(item.language.replace("_","-"))}</option>)}
      </select>
      {selected && <div className="manual-template-preview"><span>{templateLabels.preview}</span><p>{selected.body}</p></div>}
      <button type="button" className="primary-button" disabled={!selected || busy || unresolved} onClick={() => void submit(false, true)}>{templateLabels.send}</button>
    </div> : null}
    {problem || status ? <p role="status" data-delivery-state={delivery?.state} className="manual-composer-notice">{submission && "templateId" in submission ? templateLabels.status + " · " : ""}{problem ? t[problem] : status}</p> : null}
    {unresolved ? <div><button type="button" disabled={busy} onClick={() => void check()}>{t.check}</button>
      {missing ? <button type="button" disabled={busy || (submission && "templateId" in submission ? !choices?.some(item => item.id === submission.templateId) : !allowed)} onClick={() => void submit(true)}>{t.retry}</button> : null}</div> : null}
  </section>;
}
