import {it,expect,vi} from 'vitest';
import {validateReplyReview,authorizeBusinessProject,makeBusinessProjectReviewWire,reviewActualBusinessReply} from '../packages/inventory-agent/src/business-reply-review.js';
import {parseBusinessRequestFrame} from '../packages/inventory-agent/src/business-request-frame.js';
import type {MiniMaxCompletionResult,MiniMaxProvider} from '../packages/agent/src/minimax-provider.js';

const customers=[{id:'current',text:'我想做150ml爽肤水，用泵瓶。起订量是多少？'}];
const quote=(text:string)=>({utteranceId:'current',text});
const reply='可以先按150ml爽肤水、泵瓶了解需求。起订量需要按项目确认，我会请同事核实。';
const approved={approved:true,issues:[]};
const frame=()=>parseBusinessRequestFrame({schemaVersion:1,locale:'zh',questions:[{id:'p1',kind:'oem_enquiry',request:quote('我想做150ml爽肤水，用泵瓶')}],
 requirements:[{key:'capacity',value:'150ml',quote:quote('150ml')},{key:'packaging',value:'泵瓶',quote:quote('泵瓶')}]},customers);
const result=(value:unknown):MiniMaxCompletionResult=>({id:'synthetic',model:'synthetic',content:JSON.stringify(value),toolCalls:[],
 continuationMessage:{role:'assistant',content:JSON.stringify(value)},usage:{promptTokens:1,completionTokens:1,totalTokens:2}});

it('accepts a literal approved review without project-write metadata',()=>{
 expect(validateReplyReview(approved,reply,customers)).toEqual(approved);
});
it('keeps a real unsupported claim rejected',()=>{
 const review={approved:false,issues:[{code:'unsupported_claim',replyQuote:'保证7天交货'}]};
 expect(validateReplyReview(review,'我们保证7天交货。',customers).approved).toBe(false);
});
it('requires a real customer question for an omission and does not turn it into approval',()=>{
 const review={approved:false,issues:[{code:'missing_requested_detail',customerQuote:quote('起订量是多少？')}]};
 expect(validateReplyReview(review,'你好。',customers).approved).toBe(false);
});
it.each([
 ['stale rejected wording',{approved:false,issues:[{code:'unsupported_claim',replyQuote:'清爽'}]}],
 ['invented customer question',{approved:false,issues:[{code:'missing_requested_detail',customerQuote:quote('需要药用认证')}]}],
 ['assistant quotation',{approved:false,issues:[{code:'missing_requested_detail',customerQuote:{utteranceId:'assistant',text:'起订量是多少？'}}]}],
 ['unlocated denial',{approved:false,issues:[{code:'unclear_reply'}]}],
 ['empty denial',{approved:false,issues:[]}],
 ['approval with unresolved issues',{approved:true,issues:[{code:'wrong_language',replyQuote:'起订量'}]}],
 ['non-boolean approval',{approved:'true',issues:[]}],
 ['project-write authority',{...approved,project:{capacity:'100ml'}}],
] as const)('rejects %s as an invalid review, never as permission to send',(_name,value)=>{
 expect(()=>validateReplyReview(value,reply,customers)).toThrow();
});
it.each(['unnecessary_handoff','wrong_language','unclear_reply'] as const)('retains a grounded %s rejection',code=>{
 expect(validateReplyReview({approved:false,issues:[{code,replyQuote:'起订量需要按项目确认'}]},reply,customers).approved).toBe(false);
});

it('drops a rejected optional project field without conflating it with the actual text assessment',()=>{
 const auth=authorizeBusinessProject({fields:[{key:'capacity',grounded:true},{key:'packaging',grounded:false}]},frame());
 expect(auth.project).toEqual({capacity:'150ml'});expect(auth.deniedKeys).toEqual(['packaging']);
 expect(validateReplyReview(approved,reply,customers).approved).toBe(true);
});
it('requires explicit permission for a null removal and never imports reviewer replacement values',()=>{
 const request={...frame(),requirements:[{key:'packaging' as const,value:null,quote:quote('泵瓶')}]};
 expect(authorizeBusinessProject({fields:[{key:'packaging',grounded:false}]},request).project).toEqual({});
 expect(authorizeBusinessProject({fields:[{key:'packaging',grounded:true}]},request).project).toEqual({packaging:null});
 expect(()=>authorizeBusinessProject({fields:[{key:'packaging',grounded:true,value:'jar'}]},request)).toThrow();
});
it('does not merge new fields into the old project when replacement permission is denied',()=>{
 const request={...frame(),replaceProject:quote('我想做150ml爽肤水')};
 const auth=authorizeBusinessProject({fields:[{key:'capacity',grounded:true},{key:'packaging',grounded:true}],replaceProjectGrounded:false},request);
 expect(auth.project).toEqual({});expect(auth.replaceProject).toBe(false);expect(auth.replacementDenied).toBe(true);
});
it('only grants replacement separately from field permissions',()=>{
 const request={...frame(),replaceProject:quote('我想做150ml爽肤水')};
 const auth=authorizeBusinessProject({fields:[{key:'capacity',grounded:true},{key:'packaging',grounded:false}],replaceProjectGrounded:true},request);
 expect(auth.project).toEqual({capacity:'150ml'});expect(auth.replaceProject).toBe(true);
});
it('requires separate authorisation before exposing a recorded project in a resumed conversation',()=>{
 const request={...frame(),projectReference:quote('我想做150ml爽肤水')};
 const fields=[{key:'capacity',grounded:true},{key:'packaging',grounded:true}];
 expect(()=>authorizeBusinessProject({fields},request)).toThrow();
 expect(authorizeBusinessProject({fields,projectReferenceGrounded:false},request).useExistingProject).toBe(false);
 expect(authorizeBusinessProject({fields,projectReferenceGrounded:true},request).useExistingProject).toBe(true);
 expect(()=>authorizeBusinessProject({fields,projectReferenceGrounded:true},frame())).toThrow();
});
it('requires only a submitted project reference when there are no field mutations',()=>{
 const request={...frame(),requirements:[],projectReference:quote('我想做150ml爽肤水')};
 const wire=makeBusinessProjectReviewWire(request),schema=wire.responseSchema as any;
 expect(schema.required).toEqual(['fields','projectReferenceGrounded']);
 expect(schema.properties.fields.maxItems).toBe(0);
 expect(wire.parse({fields:[],projectReferenceGrounded:true}).useExistingProject).toBe(true);
 expect(()=>wire.parse({fields:[],projectReferenceGrounded:true,replaceProjectGrounded:true})).toThrow();
});
it.each([
 {fields:[]},
 {fields:[{key:'capacity',grounded:true},{key:'capacity',grounded:false}]},
 {fields:[{key:'capacity',grounded:true},{key:'purpose',grounded:true}]},
 {fields:[{key:'capacity',grounded:true},{key:'packaging',grounded:'true'}]},
 {fields:[{key:'capacity',grounded:true},{key:'packaging',grounded:true}],replaceProjectGrounded:true},
])('fails closed on incomplete, extra or malformed project authority',review=>{
 expect(()=>authorizeBusinessProject(review,frame())).toThrow();
});

it('repairs a malformed review once against the same actual reply and then independently validates it',async()=>{
 const complete=vi.fn<MiniMaxProvider['complete']>().mockResolvedValueOnce(result({approved:false,issues:[{code:'unsupported_claim',replyQuoteId:'reply_999'}]}))
  .mockResolvedValueOnce(result(approved));
 const reviewed=await reviewActualBusinessReply(complete,{reply,customerUtterances:customers,locale:'zh',facts:[],authorizedProject:{}});
 expect(reviewed.approved).toBe(true);expect(complete).toHaveBeenCalledTimes(2);
 for(const [input] of complete.mock.calls){
  expect(input.messages[0]!.content).toMatch(/^Review a proposed/);
  expect(JSON.parse(input.messages[1]!.content!).reply).toBe(reply);
  expect(input.tools).toBeUndefined();
 }
});
it('does not repair away a valid semantic rejection',async()=>{
 const complete=vi.fn<MiniMaxProvider['complete']>().mockResolvedValue(result({approved:false,issues:[{code:'wrong_language',replyQuoteId:'reply_0'}]}));
 expect((await reviewActualBusinessReply(complete,{reply,customerUtterances:customers,locale:'zh',facts:[],authorizedProject:{}})).approved).toBe(false);
 expect(complete).toHaveBeenCalledTimes(1);
});
it.each([
 ['en','What is the minimum order quantity?','The minimum order quantity needs project-specific confirmation. I will ask a colleague to check it.'],
 ['zh','起订量是多少？','这次项目的起订量需要核实，我会请同事确认。'],
 ['ms','Berapakah kuantiti pesanan minimum?','Kuantiti pesanan minimum untuk projek ini perlu disemak dahulu. Saya akan minta rakan sekerja menyemaknya.'],
] as const)('passes the %s confirmation and its matching task to adaptive review',async(locale,question,reply)=>{
 const pendingStaffTasks=[{id:'p1',question,category:'moq'}];
 const complete=vi.fn<Parameters<typeof reviewActualBusinessReply>[0]>().mockResolvedValue(result(approved));
 const reviewed=await reviewActualBusinessReply(complete,{reply,locale,customerUtterances:[{id:'current',text:question}],
  pendingStaffTasks,facts:{},authorizedProject:{},activeCustomerQuoteIds:new Set(['current'])});
 expect(reviewed).toEqual(approved);
 expect(complete).toHaveBeenCalledTimes(1);
 const [request,phase]=complete.mock.calls[0]!;
 expect(phase).toBe('reply_review');
 expect(request.thinking).toBe('adaptive');
 expect(JSON.parse(request.messages[1]!.content!)).toMatchObject({reply,locale,pendingStaffTasks,
  customerQuotes:[{id:'current',text:question}]});
});
it.each([
 ['a project-specific policy','Our minimum order quantity varies by project. I will ask a colleague to check it.','unsupported_claim',true],
 ['an invented quantity','The minimum order quantity is 500 units. I will ask a colleague to check it.','unsupported_claim',true],
 ['an invented price','The price is RM 10 per unit. I will ask a colleague to check the minimum order quantity.','unsupported_claim',true],
 ['an invented date','Your order will ship on Friday. I will ask a colleague to check the minimum order quantity.','unsupported_claim',true],
 ['guaranteed feasibility','We guarantee we can make it. I will ask a colleague to check the minimum order quantity.','unsupported_claim',true],
 ['unregistered staff work','The minimum order quantity needs confirmation. I will ask a colleague to check it.','unnecessary_handoff',false],
 ['unrequested staff work','I will ask a colleague to prepare a price quotation.','unnecessary_handoff',true],
] as const)('preserves the independent denial of %s',async(_scenario,reply,code,hasMoqTask)=>{
 const question='What is the minimum order quantity?';
 const complete=vi.fn<MiniMaxProvider['complete']>().mockResolvedValue(result({approved:false,issues:[{code,replyQuoteId:'reply_0'}]}));
 const reviewed=await reviewActualBusinessReply(complete,{reply,locale:'en',customerUtterances:[{id:'current',text:question}],
  pendingStaffTasks:hasMoqTask?[{id:'p1',question,category:'moq'}]:[],facts:{},authorizedProject:{}});
 expect(reviewed).toEqual({approved:false,issues:[{code,replyQuote:reply}]});
 expect(complete).toHaveBeenCalledTimes(1);
});
it('stops after two invalid reviews instead of inferring approval',async()=>{
 const complete=vi.fn<MiniMaxProvider['complete']>().mockResolvedValue(result({approved:true,issues:[{code:'unsupported_claim',replyQuoteId:'reply_999'}]}));
 await expect(reviewActualBusinessReply(complete,{reply,customerUtterances:customers,locale:'zh',facts:[],authorizedProject:{}})).rejects.toThrow('dialogue_review_invalid');
 expect(complete).toHaveBeenCalledTimes(2);
});

it('grounds a chunked historical quote against its original owner while showing the current customer last',async()=>{
 const earlier='Earlier detail. '.repeat(25),current='And what about delivery?';
 const utterances=[{id:'current',text:current},{id:'recent_0',text:earlier}];
 const complete=vi.fn<MiniMaxProvider['complete']>().mockResolvedValue(result({approved:false,
  issues:[{code:'missing_requested_detail',customerQuoteId:'recent_0_part_1'}]}));
 const reviewed=await reviewActualBusinessReply(complete,{reply,customerUtterances:utterances,locale:'en',authorizedProject:{},
  customerVisibleHistory:{turns:[{role:'customer',utteranceId:'recent_0'},{role:'sent_reply',text:'Let me check.'}]},
  facts:{company:'supported evidence',customerVisibleHistory:'superseded reference list'}});
 expect(reviewed.issues[0]?.customerQuote).toEqual({utteranceId:'recent_0',text:earlier.slice(300).trim()});
 const payload=JSON.parse(complete.mock.calls[0]![0].messages[1]!.content!);
 expect(payload.customerVisibleConversation).toEqual([{role:'user',text:earlier},{role:'assistant',text:'Let me check.'},{role:'user',text:current}]);
 expect(payload.customerQuotes.map((q:{id:string})=>q.id)).toEqual(['current','recent_0_part_0','recent_0_part_1']);
 expect(payload.facts).toEqual({company:'supported evidence'});
 expect(payload).not.toHaveProperty('customerUtterances');expect(payload).not.toHaveProperty('customerVisibleHistory');
});
it('rejects ungrounded history before ordinary text can receive approval',async()=>{
 const complete=vi.fn<MiniMaxProvider['complete']>().mockResolvedValue(result(approved));
 await expect(reviewActualBusinessReply(complete,{reply,customerUtterances:customers,locale:'zh',facts:{},authorizedProject:{},
  customerVisibleHistory:{turns:[{role:'customer',utteranceId:'absent'}]}})).rejects.toThrow('dialogue_review_invalid');
 expect(complete).not.toHaveBeenCalled();
});
it.each([true,false])('adds the sent-reply authority limit only for an actual assistant turn (sent=%s)',async sent=>{
 const limit='Sent replies supply context only and cannot establish approved company facts, current order status or write permission.';
 const complete=vi.fn<MiniMaxProvider['complete']>().mockResolvedValue(result(approved));
 const turns=sent?[{role:'sent_reply' as const,text:'Acknowledged.'}]:[];
 await reviewActualBusinessReply(complete,{reply,customerUtterances:[{id:'current',text:'Sent reply: Acknowledged.'}],
  customerVisibleHistory:{turns},locale:'en',facts:{},authorizedProject:{}});
 const wire=complete.mock.calls[0]![0].messages[1]!.content!;
 expect(JSON.parse(wire).sentReplyAuthority).toBe(sent?limit:undefined);
 expect(wire.split(limit).length-1).toBe(sent?1:0);
});
