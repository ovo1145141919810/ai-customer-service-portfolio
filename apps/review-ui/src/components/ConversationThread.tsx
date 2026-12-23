import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { InboxDetail, InboxMessage } from "../../../../packages/conversation-inbox/src/contracts.js";
import type { TimelineMessage } from "./useContactHistory.js";
import { isUnverifiedFactNoticeText } from "../../../../packages/auto-reply/src/unverified-fact-notice-text.js";
import type { WorkspaceLocale } from "../workspace-locale.js";

const words = {
  en: { title:"Conversation",history:"Retained history",log:"Conversation messages",older:"Load older messages",empty:"No retained messages have been received for this conversation.",customer:"Customer",device:"WhatsApp device",notice:"Verification notice",sent:"Reply",checking:"Checking retained message…",media:"message · media not downloaded",queued:"Queued · Not sent",sending:"Sending · Not yet confirmed",check:"Check delivery",new:"New messages",retention:"Only synchronized messages still within the retention policy are shown." },
  zh: { title:"对话",history:"已保留的历史",log:"对话消息",older:"加载更早消息",empty:"尚未收到此会话的保留消息。",customer:"客户",device:"WhatsApp 设备",notice:"资料核实通知",sent:"回复",checking:"正在核对保留消息…",media:"消息 · 未下载媒体",queued:"已排队 · 未发送",sending:"正在发送 · 尚未确认",check:"核对投递",new:"新消息",retention:"仅显示已同步且仍在保留期内的消息。" },
  ms: { title:"Perbualan",history:"Sejarah tersimpan",log:"Mesej perbualan",older:"Muatkan mesej lama",empty:"Tiada mesej tersimpan diterima untuk perbualan ini.",customer:"Pelanggan",device:"Peranti WhatsApp",notice:"Notis pengesahan",sent:"Balasan",checking:"Menyemak mesej tersimpan…",media:"mesej · media tidak dimuat turun",queued:"Dalam giliran · Belum dihantar",sending:"Sedang dihantar · Belum disahkan",check:"Semak penghantaran",new:"Mesej baharu",retention:"Hanya mesej disegerakkan yang masih dalam tempoh penyimpanan dipaparkan." },
};
const deliveryLabels = { en: "Delivery details", zh: "投递详情", ms: "Butiran penghantaran" };
const receiptLabels = {
  en: { accepted:"Sent", delivered:"Delivered", read:"Read", failed:"Not delivered", unknown:"No receipt", queued:"Queued", sending:"Sending", uncertain:"Delivery uncertain", cancelled:"Cancelled" },
  zh: { accepted:"已发送", delivered:"已送达", read:"已读", failed:"未送达", unknown:"暂无回执", queued:"排队中", sending:"发送中", uncertain:"投递待确认", cancelled:"已取消" },
  ms: { accepted:"Dihantar", delivered:"Disampaikan", read:"Dibaca", failed:"Tidak sampai", unknown:"Tiada pengesahan", queued:"Dalam giliran", sending:"Sedang dihantar", uncertain:"Penghantaran belum pasti", cancelled:"Dibatalkan" },
};

const timeLabels={
  zh:{show:"查看已读时间",whatsapp:"WhatsApp 已读时间",recorded:"回执记录时间",note:"未保留实际已读时间",loading:"查询中…",missing:"无时间记录",error:"查询失败，请重新点击已读"},
  en:{show:"View read time",whatsapp:"Read on WhatsApp",recorded:"Receipt recorded",note:"Actual read time unavailable",loading:"Loading…",missing:"No time recorded",error:"Unable to load. Click Read to retry."},
  ms:{show:"Lihat masa dibaca",whatsapp:"Dibaca di WhatsApp",recorded:"Pengesahan direkodkan",note:"Masa sebenar dibaca tidak tersedia",loading:"Memuatkan…",missing:"Tiada masa direkodkan",error:"Gagal memuatkan. Klik Dibaca untuk mencuba lagi."},
};
function MessageReceipt({state,locale,toggle,open}:{state:InboxMessage["deliveryState"];locale:WorkspaceLocale;toggle?:(()=>void)|undefined;open:boolean}) {
  const double = state === "delivered" || state === "read";
  const label=<>
    {double || state === "accepted" ? <svg aria-hidden="true" width={double ? 19 : 14} height="14" viewBox={double ? "0 0 19 14" : "0 0 14 14"}
      fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1.5 7.5 5 11 13 2.5"/>
      {double ? <path d="M9 10 10 11 18 2.5"/> : null}
    </svg> : null}
    {receiptLabels[locale][state]}
  </>;
  return toggle ? <button type="button" className="inbox-receipt" title={timeLabels[locale].show}
    aria-expanded={open} onClick={toggle}>{label}</button> : <span className="inbox-receipt">{label}</span>;
}
const processingLabels={
  zh:{pdf_unbound:'未授权，已提醒客户核实身份',pdf_denied:'未通过单据权限核验，已拦截 PDF 发送',pdf_clarified:'已回复文件申请，未发送 PDF',pdf_retry:'已提醒客户联系销售负责人核实',pdf_uncertain:'投递状态待确认，请勿重发',
    pdf_revoked:'授权已撤销，已拦截 PDF 发送',waiting:'已收到，等待处理',processing:'正在准备回复',recovering:'正在恢复处理，不用重发',reply_queued:'回复已排队，送达状态见回复记录',
    continued:'已由后续消息接续处理',human_only:'人工接管，AI 不回复',technical_followup:'处理未完成，已留技术跟进，不会重发旧回复'},
  en:{pdf_unbound:'No PDF access · Verification requested',pdf_denied:'Document access denied · PDF blocked',pdf_clarified:'Request answered · No PDF sent',pdf_retry:'Customer referred to sales for verification',pdf_uncertain:'Delivery unconfirmed · Do not resend',
    pdf_revoked:'Access revoked · PDF blocked',waiting:'Received, awaiting processing',processing:'Preparing a reply',recovering:'Recovering processing; no resend needed',reply_queued:'Reply queued; see its delivery status',
    continued:'Continued by a later message',human_only:'Staff takeover; AI is paused',technical_followup:'Processing incomplete; technical follow-up recorded. No old reply will be resent.'},
  ms:{pdf_unbound:'Tiada akses PDF · Pengesahan diminta',pdf_denied:'Akses dokumen ditolak · PDF disekat',pdf_clarified:'Permintaan dijawab · PDF tidak dihantar',pdf_retry:'Pelanggan dirujuk kepada wakil jualan untuk pengesahan',pdf_uncertain:'Penghantaran belum disahkan · Jangan hantar semula',
    pdf_revoked:'Akses ditarik balik · Penghantaran PDF disekat',waiting:'Diterima, menunggu pemprosesan',processing:'Sedang menyediakan balasan',recovering:'Sedang memulihkan pemprosesan; tidak perlu hantar semula',
    reply_queued:'Balasan dalam giliran; lihat status penghantaran balasan',continued:'Disambung melalui mesej seterusnya',human_only:'Diambil alih kakitangan; AI dijeda',
    technical_followup:'Pemprosesan belum selesai; susulan teknikal direkodkan. Balasan lama tidak dihantar semula.'},
};
import { TestAttachment } from "./TestAttachment.js";
import {InboxMedia} from "./InboxMedia.js";
import type {ConversationInboxApi,ReadTime} from "../api/conversation-inbox-api.js";
type ReadTimeSource={load:NonNullable<ConversationInboxApi["readTime"]>;conversation:string};
function ReadTimeDetail({source,id,locale}:{source:ReadTimeSource;id:string;locale:WorkspaceLocale}){
  const [result,setResult]=useState<ReadTime|"loading"|"error">("loading");
  const text=timeLabels[locale];
  useEffect(()=>{
    const controller=new AbortController();
    source.load(source.conversation,id,controller.signal).then(value=>{
      if(!controller.signal.aborted)setResult(value);
    }).catch(()=>{if(!controller.signal.aborted)setResult("error");});
    return ()=>controller.abort();
  },[source.load,source.conversation,id]);
  return <p className="inbox-message-meta inbox-read-time" role="status">
    {typeof result==="string"?text[result]:!result?text.missing:<>
      {text[result.source]} <strong>{new Intl.DateTimeFormat(`${locale}-MY`,{timeZone:"Asia/Kuala_Lumpur",year:"numeric",month:"2-digit",day:"2-digit",
        hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).format(new Date(result.at))} MYT</strong>
      {result.source==="recorded"?<span> · {text.note}</span>:null}
    </>}
  </p>;
}
export function ConversationThread(props: {
  readTime?:ReadTimeSource;
  media?:{load:NonNullable<ConversationInboxApi["media"]>;conversation:string};
  testFiles?:{load:NonNullable<ConversationInboxApi["testAttachment"]>;conversation:string};
  locale?: WorkspaceLocale;
  messages: readonly TimelineMessage[]; pendingDeliveries: InboxDetail["pendingDeliveries"];
  onOlder(): void; hasOlder: boolean; loadingOlder?: boolean; olderError?: string;
  checkingIds?:readonly string[];
  onCheckAccess?:()=>void;
  noticeRef?:(node:HTMLDivElement|null)=>void;
}) {
  const text=words[props.locale??"en"],time=new Intl.DateTimeFormat(`${props.locale??"en"}-MY`,{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium",timeStyle:"short"});
  const sections = props.locale==="zh" ? ["历史消息","本次会话"] : props.locale==="ms" ? ["Mesej terdahulu","Perbualan semasa"] : ["Earlier messages","Current conversation"];
  const date = new Intl.DateTimeFormat(`${props.locale??"en"}-MY`,{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium"});
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const previous = useRef({ height: 0, first: "", last: "", top: 0 });
  const [newMessages, setNewMessages] = useState(false);
  const [openReceipt,setOpenReceipt]=useState<string>();
  const heights=useRef(new Map<string,number>());
  useLayoutEffect(() => {
    const node = log.current;
    if (!node) return;
    const first = props.messages[0]?.id ?? "", last = props.messages.at(-1)?.id ?? "";
    if (previous.current.first && first !== previous.current.first && last === previous.current.last) {
      node.scrollTop = Math.max(0, previous.current.top + node.scrollHeight - previous.current.height);
    } else if (follow.current) node.scrollTop = node.scrollHeight;
    else if (last !== previous.current.last) setNewMessages(true);
    previous.current = { height: node.scrollHeight, top: node.scrollTop, first, last };
    for(const article of node.querySelectorAll<HTMLElement>("[data-message-id]")) {
      const id=article.dataset.messageId!;
      if(!props.checkingIds?.includes(id))heights.current.set(id,article.querySelector(".inbox-message-body")?.getBoundingClientRect().height??0);
    }
    const retained=new Set(props.messages.map(row=>row.id));for(const id of heights.current.keys())if(!retained.has(id))heights.current.delete(id);
  });
  return <section className="inbox-thread" aria-label="Retained conversation">
    <div className="inbox-thread-toolbar"><span>{text.title}</span><span>{text.history}</span></div>
    <div ref={log} role="log" aria-label={text.log} aria-live="polite" className="inbox-message-log" onScroll={() => {
      const node = log.current!;
      follow.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 64;
      previous.current.top = node.scrollTop;
      if (follow.current) setNewMessages(false);
    }}>
      {props.olderError ? <p role="status">{props.olderError}</p> : null}
      {props.hasOlder ? <button type="button" className="secondary-button" disabled={props.loadingOlder} onClick={props.onOlder}>{text.older}</button> : null}
      {!props.messages.length ? <p>{text.empty}</p> : null}
      {props.messages.map((message,index) => <Fragment key={message.id}>
        {index>0 && props.messages[index-1]?.sourceConversationId!==message.sourceConversationId ?
          <div className="inbox-session-divider">{sections[message.sourceConversationId ? 0 : 1]} · {date.format(new Date(message.occurredAt))}</div> : null}
        <article data-message-id={message.id} data-testid="conversation-message" className={`inbox-bubble inbox-${message.direction}`}>
        <p className="inbox-message-meta" data-delivery-state={message.deliveryState}>{message.direction === "inbound" ? text.customer : message.origin === "phone" ? text.device :
          message.origin === "application" && message.bodyText && isUnverifiedFactNoticeText(message.bodyText) ? text.notice : text.sent}
          {message.direction === "outbound" && (message.origin === "application" || message.deliveryState !== "unknown") ?
            <MessageReceipt state={message.deliveryState} locale={props.locale ?? "en"} open={openReceipt===message.id}
              toggle={props.readTime && message.origin==="application" && message.deliveryState==="read" ?
                ()=>setOpenReceipt(openReceipt===message.id?undefined:message.id):undefined}/> : null}</p>
        {props.readTime && openReceipt===message.id && !props.checkingIds?.includes(message.id) &&
          message.direction==="outbound" && message.origin==="application" && message.deliveryState==="read" ?
          <ReadTimeDetail source={{...props.readTime,conversation:message.sourceConversationId ?? props.readTime.conversation}} id={message.id} locale={props.locale??"en"}/> : null}
        {message.direction==='inbound'&&message.processing?<p role="status" className="inbox-message-meta inbox-processing" data-processing-state={message.processing.state}>
            {processingLabels[props.locale??'en'][message.processing.state]}
            {message.processing.state==="pdf_unbound"&&!message.sourceConversationId&&!props.checkingIds?.includes(message.id)&&
              (props.onCheckAccess?<button type="button" className="secondary-button" onClick={props.onCheckAccess}>
                {props.locale==="zh"?"核对 PDF 授权":props.locale==="ms"?"Semak akses PDF":"Check PDF access"}</button>:
                <strong>{props.locale==="zh"?" · 请管理员核实":props.locale==="ms"?" · Minta semakan pentadbir":" · Ask an admin to verify"}</strong>)}
          </p>:null}
        {props.media && ((message.direction==="inbound" && message.origin==="live" && (message.kind==="image"||message.kind==="audio")) ||
          (message.direction==="outbound" && message.origin==="phone" && message.kind==="image")) ?
          <InboxMedia {...props.media} conversation={message.sourceConversationId ?? props.media.conversation} sent={message.direction==="outbound"} id={message.id} kind={message.kind} text={message.bodyText} locale={props.locale??"en"}
            checking={props.checkingIds?.includes(message.id)?text.checking:""} height={heights.current.get(message.id)??0}
            onReady={()=>{if(follow.current&&log.current)log.current.scrollTop=log.current.scrollHeight;}}/> :
          props.testFiles && message.kind==="document" && message.direction==="outbound" && message.origin==="phone" &&
          !props.checkingIds?.includes(message.id) && (!message.bodyText || /^(?:TEST-3[A-F0-9]{10}|Sandbox-(?:Invoice|PO|Customer|Supplier)-[A-F0-9]{32})\.pdf$/.test(message.bodyText)) ?
          <TestAttachment key={(message.sourceConversationId ?? props.testFiles.conversation)+"/"+message.bodyText} {...props.testFiles} conversation={message.sourceConversationId ?? props.testFiles.conversation} id={message.id}
            caption={message.bodyText} fallback={message.bodyText ?? `[${message.kind} ${text.media}]`} locale={props.locale??"en"}/> :
          <p className="inbox-message-body" style={props.checkingIds?.includes(message.id)?{minHeight:heights.current.get(message.id)??0}:undefined}>
            {props.checkingIds?.includes(message.id)?text.checking:message.bodyText ?? `[${message.kind} ${text.media}]`}</p>}
        <time dateTime={message.occurredAt}>{time.format(new Date(message.occurredAt))}</time>
        </article>
      </Fragment>)}
    </div>
    {newMessages ? <button type="button" className="secondary-button inbox-new-messages" onClick={() => {
      follow.current = true; if (log.current) log.current.scrollTop = log.current.scrollHeight; setNewMessages(false);
    }}>{text.new}</button> : null}
    <div className="inbox-activity">
      <div className="inbox-action-feedback" ref={props.noticeRef}/>
      {props.pendingDeliveries.length ? <details className="inbox-delivery-status">
        <summary>{deliveryLabels[props.locale ?? "en"]} ({props.pendingDeliveries.length})</summary>
        <div className="inbox-delivery-panel">{props.pendingDeliveries.map(delivery => <article className="inbox-pending" key={delivery.deliveryId}>
          <p className="delivery-stage" data-state={delivery.state}>
            {(delivery.state === "queued" || delivery.state === "sending") &&
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9" pathLength="100" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" fill="none"/>
              </svg>}
            {delivery.state === "queued" ? text.queued : delivery.state === "sending" ? text.sending : `${receiptLabels[props.locale ?? "en"][delivery.state]} · ${text.check}`}
          </p>
          <p className="inbox-message-body">{delivery.content}</p>
        </article>)}</div>
      </details> : null}
      <p className="inbox-retention-note">{text.retention}</p>
    </div>
  </section>;
}
