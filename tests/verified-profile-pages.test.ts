import {it,expect,vi} from 'vitest';
import {createCustomerReplyContextLoader,customerReplyContextForModel,extractCustomerReplyContext} from '../packages/customer-profiles/src/reply-context.js';
import {createSourceOwnedBusinessDialogue} from '../packages/inventory-agent/src/source-owned-business-dialogue.js';
import {type MiniMaxProvider} from '../packages/agent/src/minimax-provider.js';
const id='91e00000-0000-4000-8000-000000000003',stamp='2026-12-16T00:00:00+08:00';
const snap={classification:'historical',association:'confirmed',contactId:id,identityVersion:2,lookupRevision:3,debtorKey:'17',phoneE164:'+12025550118',accountActive:false,preferredLanguage:null,publicProductInterests:[],followUp:null,summaries:[],disclosureProof:'a'.repeat(64)};
const rows=Array.from({length:385},(_,i)=>({documentType:i===4?'credit_note' as const:'invoice' as const,documentNumber:'DOC-'+i,occurredAt:stamp,itemCode:'SKU-'+i,description:'Product '+i,unit:'Btl',quantity:i===4?null:'3'}));
function fixture(before:unknown=snap,after:unknown=before){
 const readPurchases=vi.fn(async(_key:string,page:number)=>({status:'ready' as const,items:rows.slice((page-1)*25,page*25),page,nextPage:page*25<rows.length?page+1:null,queriedAt:stamp}));
 const load=createCustomerReplyContextLoader({accountId:'test',call:vi.fn().mockResolvedValueOnce(before).mockResolvedValue(after),readDetails:async()=>({accountCode:'300-PRIVATE',companyName:'Fixture Co',phones:['+12025550118'],active:false,email:null,contacts:[{name:'MS LIN',phones:[],email:null}],contactsComplete:true,queriedAt:stamp}),readPurchases});
 return {load,readPurchases};
}
const [profile,history]=["请帮我查一下我的完整客户资料，包括登记公司名称、客户账号、账户状态、联系人姓名、联系电话和电子邮箱。没有登记的项目请注明。","请按日期从新到旧列出我的采购历史，每一项都写明日期、单据类型和编号、产品名称和货号、数量及单位。如果还有更多记录请说明。"] as const;
function provider(kind:string,approved=true){
 return {complete:vi.fn<MiniMaxProvider['complete']>(async req=>{
  const content=JSON.stringify(req.companyReviewRetry?(approved?{approved,issues:[]}:{approved,issues:[{code:'unclear_reply',replyQuoteId:'reply_0',explanation:'reject'}]}):{locale:'zh',kind});
  return {id:'test',model:'MiniMax-M3',content,toolCalls:[],continuationMessage:{role:'assistant',content},usage:{promptTokens:1,completionTokens:1,totalTokens:2}};
 })};
}
async function respond(message:string,page=1,p=provider('history'),prior=''){
 const raw=await fixture().load(id,page);
 const out=await createSourceOwnedBusinessDialogue(p,undefined)({message,context:[...(prior?['Sent reply: '+prior]:[]),customerReplyContextForModel(raw!)!]},{requestId:id,conversationVersion:1});
 return out.exactFinalText;
}
it('returns all profile fields after independent review only',async()=>{
 const p=provider('profile'),s=await respond(profile,1,p);
 for(const v of ['300-PRIVATE','Fixture Co','MS LIN','停用','未登记','+12025550118'])expect(s).toContain(v);
 expect(s).not.toContain('SKU');expect(p.complete.mock.calls.at(-1)![0].companyReviewRetry).toBe(true);
 expect(JSON.stringify(p.complete.mock.calls)).not.toContain(snap.disclosureProof);
});
it('loads the requested database page instead of repeating the first page',async()=>{
 const f=fixture(),s=await f.load(id,2);
 expect(extractCustomerReplyContext([s!])?.fullProfile?.purchases?.items[0]?.itemCode).toBe('SKU-25');
});
it('keeps credit notes separate and sends only a verified reviewed page',async()=>{
 const p=provider('history'),s=await respond(history,1,p);
 expect(s).toContain('贷项');expect(s).toContain('SKU-4');expect(s).not.toContain('SKU-5');
 expect(s).toContain('下一页');expect(p.complete.mock.calls.at(-1)![0].companyReviewRetry).toBe(true);
 expect(JSON.stringify(p.complete.mock.calls.at(-1))).not.toContain('SKU-6');
});
it('refuses a rejected page',async()=>{await expect(respond(history,1,provider('history',false))).rejects.toThrow('dialogue_review_rejected')});
it('does not release a page on revocation or changed proof during lookup',async()=>{
 for(const after of [{...snap,association:'unconfirmed',disclosureProof:null},{...snap,disclosureProof:'b'.repeat(64)}])expect(await fixture(snap,after).load(id,2)).toBeNull();
});


import {profileMarker,pageRequest,sourcePage,historyReply} from '../packages/customer-profiles/src/profile-page.js';
it('walks all 385 lines in order including the source page boundary and the last page',async()=>{
 let prior='',seen:string[]=[];
 for(let n=1;n<=77;n++){
  const page=pageRequest(n===1?'我的采购历史':'下一页',prior)!;
  expect(page).toBe(n);
  const f=fixture(),raw=await f.load(id,sourcePage(page));
  const p=extractCustomerReplyContext([raw!])!.fullProfile!.purchases!;
  const result=historyReply(p,page,'zh');
  expect(result.facts.hasMore).toBe(n<77);
  expect(result.text.includes('下一页')).toBe(n<77);
  seen.push(...result.text.match(/SKU-\d+/gu)!);
  prior=profileMarker(result.text)!;
  expect(prior).toBe('[Purchase history page '+n+']');
 }
 expect(seen).toEqual(rows.map(r=>r.itemCode));
});
it('supports explicit pages and keeps follow-ups scoped to the last reviewed page',async()=>{
 expect(pageRequest('下一页')).toBeUndefined();
 expect(pageRequest('下一页','[Profile reply sent]')).toBeUndefined();
 expect(pageRequest('purchase history page 6')).toBe(6);
 expect(pageRequest('sejarah pembelian halaman 77')).toBe(77);
 expect(pageRequest('采购记录第６页')).toBe(6);
 expect(pageRequest('next page','[Purchase history page 5]')).toBe(6);
 for(const locale of ['zh','en','ms'] as const){
  const actual=historyReply(await fixture().readPurchases('17',2),6,locale);
  expect(actual.text).toContain('SKU-25');expect(profileMarker(actual.text)).toBe('[Purchase history page 6]');
 }
 const s=await respond('下一页',2,provider('history'),'[Purchase history page 5]');
 expect(s).toContain('第 6 页');expect(s).toContain('SKU-25');
 expect(await respond('采购记录第78页',16)).toContain('本页没有记录');
});
it('will not present a missing, wrong or unverified page as a real list',async()=>{
 const p=await fixture().readPurchases('17',1);
 expect(()=>historyReply(p,0,'zh')).toThrow();
 expect(()=>historyReply(p,6,'zh')).toThrow();
 expect(()=>historyReply({...p,status:'unavailable'},1,'en')).toThrow();
 const f=fixture({...snap,association:'phone_matched',disclosureProof:null});
 const raw=await f.load(id,2);
 expect(f.readPurchases.mock.calls[0]![1]).toBe(1);
 expect(customerReplyContextForModel(raw!)).not.toMatch(/fullProfile|SKU-|300-PRIVATE|disclosureProof/);
});
it('does not take the page route for a mixed request or a file request',async()=>{
 const p=provider('other');
 for(const message of ['我的采购历史，另外请安排新品报价','我的采购历史和发票PDF','我的采购记录和银行余额']){
  await expect(respond(message,1,p)).rejects.toThrow();
 }
 expect(p.complete.mock.calls.some(([req])=>req.companyReviewRetry)).toBe(false);
});
