import type {CustomerAccountDetails,CustomerPurchasePage} from './autocount-contracts.js';

type Locale='zh'|'en'|'ms';
const size=5,perSourcePage=25/size;
export const sourcePage=(page:number)=>Math.ceil(page/perSourcePage);

// Only the position of an already delivered, protected reply survives history filtering.
export function profileMarker(text:string){
 const page=/^(?:采购记录 · 第 |Purchase history · Page |Sejarah pembelian · Halaman )([1-9]\d{0,7})(?: 页)?\r?\n/u.exec(text);
 if(page)return '[Purchase history page '+page[1]+']';
 if(/^(?:客户资料|Customer profile|Profil pelanggan)\r?\n/u.test(text))return '[Profile reply sent]';
}
export function pageRequest(message:string,prior=''){
 const previous=/^\[Purchase history page ([1-9]\d{0,7})\]$/u.exec(prior)?.[1];
 const s=message.normalize('NFKC').trim();
 const history=/采购历史|采购记录|购买记录|购买历史|買過|購買紀錄|买过|买了|\b(?:purchase history|past purchases|sejarah pembelian|rekod pembelian)\b/iu.test(s);
 const page=/(?:第\s*([0-9]{1,8})\s*[页頁]|(?:page|halaman)\s+([0-9]{1,8})\b)/iu.exec(s);
 if(page&&(history||previous))return Number(page[1]??page[2]);
 if(/^(?:请|查看|请看|继续|采购记录|采购历史|show |please |lihat )*(?:下一[页頁]|next page|halaman seterusnya)[。.!！?？]*$/iu.test(s))return previous?Number(previous)+1:undefined;
 if(history)return 1;
}

const copy={
 zh:{account:'客户资料',company:'公司',code:'客户账号',status:'账户状态',on:'启用',off:'停用',phone:'电话',email:'邮箱',name:'联系人',missing:'未登记',
  heading:(n:number)=>'采购记录 · 第 '+n+' 页',invoice:'发票',credit_note:'冲减调整（贷项通知单）',cash_sale:'现金销售',empty:'本页没有记录。',end:'已到最后一页。',next:'回复“下一页”继续，或指定“采购记录第 N 页”。'},
 en:{account:'Customer profile',company:'Company',code:'Account code',status:'Status',on:'Active',off:'Inactive',phone:'Phone',email:'Email',name:'Contact',missing:'Not listed',
  heading:(n:number)=>'Purchase history · Page '+n,invoice:'Invoice',credit_note:'Adjustment (credit note)',cash_sale:'Cash sale',empty:'No records on this page.',end:'Last page.',next:'Reply “next page” or request “purchase history page N”.'},
 ms:{account:'Profil pelanggan',company:'Syarikat',code:'Kod akaun',status:'Status',on:'Aktif',off:'Tidak aktif',phone:'Telefon',email:'E-mel',name:'Nama perhubungan',missing:'Tidak didaftarkan',
  heading:(n:number)=>'Sejarah pembelian · Halaman '+n,invoice:'Invois',credit_note:'Pelarasan (nota kredit)',cash_sale:'Jualan tunai',empty:'Tiada rekod pada halaman ini.',end:'Halaman terakhir.',next:'Balas “halaman seterusnya” atau minta “sejarah pembelian halaman N”.'}
};
export function accountReply(a:CustomerAccountDetails,locale:Locale){
 if(!a.contactsComplete)throw Error('profile_incomplete');
 const t=copy[locale];
 const lines=[t.account,t.company+': '+(a.companyName||t.missing),t.code+': '+a.accountCode,t.status+': '+(a.active?t.on:t.off),
  t.phone+': '+(a.phones.join(', ')||t.missing),t.email+': '+(a.email||t.missing)];
 if(!a.contacts.length)lines.push(t.name+': '+t.missing);
 for(const c of a.contacts)lines.push([t.name+': '+(c.name||t.missing),...c.phones,c.email].filter(Boolean).join(' · '));
 return {text:lines.join('\n'),facts:{account:a}};
}
export function historyReply(p:CustomerPurchasePage,page:number,locale:Locale){
 if(!Number.isSafeInteger(page)||page<1||p.status!=='ready'||p.page!==sourcePage(page))throw Error('purchase_page_unavailable');
 const t=copy[locale],start=((page-1)%perSourcePage)*size;
 const items=p.items.slice(start,start+size),hasMore=start+size<p.items.length||p.nextPage!==null;
 const lines=[t.heading(page)];
 for(const i of items){
  const date=new Date(i.occurredAt).toLocaleDateString('sv-SE',{timeZone:'Asia/Kuala_Lumpur'});
  lines.push([date,t[i.documentType]+' '+i.documentNumber,i.description,i.itemCode,i.quantity===null?'—':[i.quantity,i.unit].filter(Boolean).join(' ')].filter(Boolean).join(' · '));
 }
 lines.push(!items.length?t.empty:hasMore?t.next:t.end);
 return {text:lines.join('\n'),facts:{page,items,hasMore}};
}
