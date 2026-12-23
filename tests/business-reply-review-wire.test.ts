import {it,expect} from 'vitest';
import {parseReplyReviewWire,makeReplyReviewQuotes} from '../packages/inventory-agent/src/business-reply-review.js';

const reply='baik, saya boleh bantu. Untuk pelembap siap, jenis kulit anda bagaimana?';
const customers=[{id:'current',text:'Saya cuma nak pelembap siap untuk kegunaan sendiri.'}];

it('copies a denial quote from the actual reply by source id without changing its case or wording',()=>{
 const actual=parseReplyReviewWire({approved:false,issues:[{code:'unclear_reply',replyQuoteId:'reply_0',explanation:'The question needs clearer wording.'}]},reply,customers);
 expect(actual.approved).toBe(false);expect(actual.issues[0]?.replyQuote).toBe(reply);
 expect(actual.issues[0]?.explanation).toBe('The question needs clearer wording.');
});
it('copies an actual unhandled customer question by id while preserving the negative decision',()=>{
 const actual=parseReplyReviewWire({approved:false,issues:[{code:'missing_requested_detail',customerQuoteId:'current'}]},reply,customers);
 expect(actual.issues[0]?.customerQuote).toEqual({utteranceId:'current',text:customers[0]!.text});
 expect(actual.approved).toBe(false);
});
it.each([
 {approved:false,issues:[{code:'unclear_reply',replyQuoteId:'reply_999'}]},
 {approved:false,issues:[{code:'missing_requested_detail',customerQuoteId:'assistant_0'}]},
 {approved:false,issues:[{code:'unclear_reply',replyQuote:'Baik, saya boleh bantu.'}]},
 {approved:false,issues:[{code:'unclear_reply'}]},
 {approved:true,issues:[{code:'unclear_reply',replyQuoteId:'reply_0'}]},
 {approved:false,issues:[]},
 {approved:true,issues:[],sourceApproved:true},
])('does not turn an unknown source, invented quotation or contradictory review into approval',review=>{
 expect(()=>parseReplyReviewWire(review,reply,customers)).toThrow();
});
it('keeps exact long-text slices and maps a customer slice back to the actual customer utterance',()=>{
 const longReply='a'.repeat(310)+'bad wording here';
 const quotes=makeReplyReviewQuotes(longReply);
 expect(quotes.map(quote=>quote.text).join('')).toBe(longReply);expect(quotes.every(quote=>quote.text.length<=350)).toBe(true);
 const user=[{id:'current',text:'x'.repeat(360)+' the actual question'}];
 const review=parseReplyReviewWire({approved:false,issues:[{code:'missing_requested_detail',customerQuoteId:'current_part_1'}]},longReply,user);
 expect(review.issues[0]?.customerQuote?.utteranceId).toBe('current');
 expect(user[0]!.text).toContain(review.issues[0]!.customerQuote!.text);
});
