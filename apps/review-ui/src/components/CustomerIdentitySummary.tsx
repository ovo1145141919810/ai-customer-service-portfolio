import {useEffect,useRef,useState} from "react";
import type {ConfirmBindingInput,CustomerIdentitySummary as Summary} from "../../../../packages/customer-identity/src/contracts.js";
import type {ConversationConfirmInput} from "../../../../packages/customer-insights/src/contracts.js";
import type {WorkspaceLocale} from "../workspace-locale.js";
type ConfirmResult=Promise<"confirmed"|"stale"|"binding_conflict">;
type IdentityProps={identity:Summary;locale?:WorkspaceLocale}&({draftId:string;target?:never;onConfirm?:(input:ConfirmBindingInput)=>ConfirmResult;onConfirmConversation?:never}
  |{target:{kind:"conversation";conversationId:string};draftId?:never;onConfirm?:never;onConfirmConversation?:(input:ConversationConfirmInput)=>ConfirmResult});
const labels:Record<Summary["status"],string>={registered_match:"Registered customer match",confirmation_required:"Customer match needs confirmation",unmatched:"Unmatched · potential new customer",conflict:"Conflicting customer identity",phone_pending:"Phone number pending",lookup_unavailable:"Customer lookup unavailable"};
const translations={
 en:{title:"AutoCount customer matches · Internal only",pending:"Customer lookup pending",match:"Phone match only, not verified identity",hide:"Hide contact number",show:"Show authorized contact number",source:"Number source",checked:"Last checked",reason:"Reason",association:"Staff association",internal:"A phone match alone cannot authorize disclosure.",noAccess:"Matching does not grant order access.",candidates:"Candidate accounts · independently check in AutoCount",active:"ERP active",cash:"Cash-sale account; not personal identity",confirm:"Confirm customer association",confirmed:"Customer association confirmed.",stale:"Identity details changed. Refresh the match before confirming.",conflict:"An existing customer association cannot be overwritten.",failed:"Unable to confirm customer association. No confirmation is claimed.",suggestion:"Internal suggestion · not sent",heading:"Confirm customer association?",disclaimer:"After confirmation, this WhatsApp number may receive its own customer profile and purchase history on request, subject to a fresh match, independent review and pre-send checks. Confirmation sends no message. Financial documents require separate authorization.",verify:"I independently verified this customer in AutoCount.",cancel:"Cancel",saving:"Confirming…",save:"Confirm association"},
 zh:{title:"AutoCount 客户匹配 · 仅内部使用",pending:"客户匹配待查询",match:"仅为号码匹配，身份尚未核实",hide:"隐藏联系电话",show:"显示有权查看的联系电话",source:"号码来源",checked:"最近查询",reason:"原因",association:"员工关联状态",internal:"仅凭号码匹配不能披露客户资料或采购明细。",noAccess:"匹配不会授予订单访问权限。",candidates:"候选账号 · 请独立在 AutoCount 核对",active:"ERP 启用状态",cash:"现金销售账号，不代表个人身份",confirm:"确认客户关联",confirmed:"客户关联已确认。",stale:"身份资料已变更，请刷新匹配后再确认。",conflict:"不能覆盖已有客户关联。",failed:"无法确认客户关联，未宣称确认成功。",suggestion:"内部建议 · 未发送",heading:"确认客户关联？",disclaimer:"确认关联后，此 WhatsApp 号码可查询本账户的客户资料与采购记录。每次回复须通过最新匹配、独立审核和发送前复核。确认操作不会发送消息，财务文件仍需单独授权。",verify:"我已独立在 AutoCount 核实此客户。",cancel:"取消",saving:"正在确认…",save:"确认关联"},
 ms:{title:"Padanan pelanggan AutoCount · Dalaman sahaja",pending:"Carian pelanggan belum selesai",match:"Padanan telefon sahaja, bukan identiti disahkan",hide:"Sembunyikan nombor",show:"Tunjukkan nombor yang dibenarkan",source:"Sumber nombor",checked:"Semakan terakhir",reason:"Sebab",association:"Status hubungan kakitangan",internal:"Padanan telefon sahaja tidak membenarkan pendedahan maklumat.",noAccess:"Padanan tidak memberikan akses pesanan.",candidates:"Akaun calon · semak sendiri dalam AutoCount",active:"ERP aktif",cash:"Akaun jualan tunai; bukan identiti peribadi",confirm:"Sahkan hubungan pelanggan",confirmed:"Hubungan pelanggan disahkan.",stale:"Butiran identiti berubah. Segarkan padanan sebelum mengesahkan.",conflict:"Hubungan pelanggan sedia ada tidak boleh ditulis ganti.",failed:"Hubungan pelanggan gagal disahkan. Tiada pengesahan didakwa.",suggestion:"Cadangan dalaman · Belum dihantar",heading:"Sahkan hubungan pelanggan?",disclaimer:"Selepas pengesahan, nombor WhatsApp ini boleh meminta profil dan sejarah pembelian akaun sendiri. Padanan terkini, semakan bebas dan semakan sebelum penghantaran diperlukan. Pengesahan tidak menghantar mesej. Dokumen kewangan memerlukan kebenaran berasingan.",verify:"Saya telah mengesahkan pelanggan ini sendiri dalam AutoCount.",cancel:"Batal",saving:"Mengesahkan…",save:"Sahkan hubungan"}
};
const statusTranslations={ms:{registered_match:"Padanan pelanggan berdaftar",confirmation_required:"Padanan memerlukan pengesahan",unmatched:"Tiada padanan · mungkin pelanggan baharu",conflict:"Identiti pelanggan bercanggah",phone_pending:"Nombor telefon belum tersedia",lookup_unavailable:"Carian pelanggan tidak tersedia"},zh:{registered_match:"已匹配登记客户",confirmation_required:"客户匹配需要确认",unmatched:"无匹配 · 潜在新客户",conflict:"客户身份冲突",phone_pending:"电话号码待取得",lookup_unavailable:"客户查询暂不可用"}};
export function CustomerIdentitySummary(props:IdentityProps){
  const locale=props.locale??"en",t=translations[locale],statusLabels=locale==="en"?labels:locale==="zh"?statusTranslations.zh:statusTranslations.ms;
  const [candidate,setCandidate]=useState<string>(),[open,setOpen]=useState(false),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState<string>(),[error,setError]=useState<string>();
  const trigger=useRef<HTMLButtonElement>(null),heading=useRef<HTMLHeadingElement>(null),active=useRef(true);
  const [showPhone,setShowPhone]=useState(false);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  useEffect(()=>{if(open)heading.current?.focus();},[open]);
  const identity=props.identity,knownPhonePending=identity.status==="phone_pending"&&!!identity.phoneE164,canConfirm=identity.canConfirm&&identity.bindingStatus!=="verified"&&!!(props.target?props.onConfirmConversation:props.onConfirm);
  function close(){if(busy)return;setOpen(false);setChecked(false);queueMicrotask(()=>trigger.current?.focus());}
  async function confirm(){
    if(!checked||!candidate||!canConfirm||busy)return;
    setBusy(true);setError(undefined);
    try{const versions={expectedIdentityVersion:identity.identityVersion,expectedLookupRevision:identity.lookupRevision,debtorKey:candidate};
      const result=props.target?await props.onConfirmConversation!({...versions,conversationId:props.target.conversationId}):await props.onConfirm!({...versions,draftId:props.draftId});
      if(!active.current)return;
      if(result==="confirmed"){setNotice(t.confirmed);setOpen(false);}
      else setError(result==="stale"?t.stale:t.conflict);
    }catch{if(active.current)setError(t.failed);}
    finally{if(active.current)setBusy(false);}
  }
  return <section className="customer-identity-summary" data-state={identity.status} aria-label="Employee customer identity">
    <h3>{t.title}</h3>
    <p className="status-pill">{knownPhonePending?t.pending:statusLabels[identity.status]}</p>
    <p>{identity.bindingStatus==="verified"?t.confirmed:t.match}</p>
    {identity.maskedPhone?<p>{identity.maskedPhone}</p>:null}
    {identity.phoneE164?<><button type="button" className="secondary-button" onClick={()=>setShowPhone(value=>!value)}>{showPhone?t.hide:t.show}</button>{showPhone?<p>{identity.phoneE164}</p>:null}</>:null}
    {identity.phoneOrigin?<p>{t.source}: {identity.phoneOrigin.replaceAll("_"," ")}</p>:null}
    {identity.queriedAt?<p>{t.checked}: <time dateTime={identity.queriedAt}>{new Intl.DateTimeFormat(`${locale}-MY`,{timeZone:"Asia/Kuala_Lumpur",dateStyle:"medium",timeStyle:"short"}).format(new Date(identity.queriedAt))}</time></p>:null}
    {identity.reason&&!(knownPhonePending&&identity.reason==="phone_missing")?<p>{t.reason}: {identity.reason.replaceAll("_"," ")}</p>:null}
    <p>{t.association}: {identity.bindingStatus}. {identity.bindingStatus==="verified"?t.disclaimer:props.target?t.internal:t.noAccess}</p>
    {identity.candidates.length?<fieldset className="customer-identity-candidates"><legend>{t.candidates}</legend>{identity.candidates.map(item=><label key={item.debtorKey}>
      {canConfirm?<input type="radio" name={`customer-${props.target?.conversationId??props.draftId}`} checked={candidate===item.debtorKey} onChange={()=>setCandidate(item.debtorKey)} disabled={busy||item.isCashSale}/>:null}
      {item.accNo} · {item.strength.replaceAll("_"," ")} · {t.active}: {item.isActive}{item.isCashSale?` · ${t.cash}`:""}
    </label>)}</fieldset>:null}
    {canConfirm?<button ref={trigger} type="button" className="secondary-button" disabled={!candidate||busy} onClick={()=>{setError(undefined);setChecked(false);setOpen(true);}}>{t.confirm}</button>:null}
    {notice?<p role="status">{notice}</p>:null}
    {identity.status==="phone_pending"&&!knownPhonePending?<details><summary>{t.suggestion}</summary><p>请确认你的联系电话（包括国家区号），方便客服核对。</p><p>Please confirm your contact number, including the country code, so our staff can check.</p><p>Sila sahkan nombor telefon anda, termasuk kod negara, untuk semakan kakitangan kami.</p></details>:null}
    {open?<div className="dialog-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="identity-confirm-heading" aria-busy={busy} className="reject-dialog" onKeyDown={event=>{
      if(event.key==="Escape"){event.preventDefault();close();}
      if(event.key!=="Tab")return;
      const controls=Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)")),first=controls[0],last=controls.at(-1);
      if(event.shiftKey&&(document.activeElement===first||document.activeElement===heading.current)){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===heading.current)){event.preventDefault();first?.focus();}
    }}><h2 id="identity-confirm-heading" ref={heading} tabIndex={-1}>{t.heading}</h2>
      <p>{props.target?`${t.internal} ${t.disclaimer}`:t.disclaimer}</p>
      <label><input type="checkbox" checked={checked} disabled={busy} onChange={event=>setChecked(event.target.checked)}/>{t.verify}</label>
      {error?<p className="form-error" role="alert">{error}</p>:null}
      <div className="dialog-actions"><button type="button" className="secondary-button" disabled={busy} onClick={close}>{t.cancel}</button><button type="button" className="primary-outline-button" disabled={!checked||busy} onClick={()=>void confirm()}>{busy?t.saving:t.save}</button></div>
    </section></div>:null}
  </section>;
}
