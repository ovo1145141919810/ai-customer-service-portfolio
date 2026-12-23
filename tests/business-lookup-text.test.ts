import {createHash} from 'node:crypto';
import {it,expect,vi} from 'vitest';
import {ApprovedDeliveryWorkerImpl,type ApprovedDeliveryStore,type ClaimedDelivery} from '../packages/delivery-worker/src/approved-delivery-worker.js';
import {parseInventoryEvidenceSnapshot,type EvidenceSnapshotV3} from '../packages/product-knowledge/src/contracts.js';
import {parseBusinessDialogueEvidence} from '../packages/auto-reply/src/business-dialogue.js';
import {companyBusinessSourceStamp} from '../packages/auto-reply/src/company-business-facts.js';
import {renderInventoryItems} from '../packages/inventory-agent/src/authoritative-inventory-display.js';

const stamp=new Date('2026-12-22T02:00:30Z'),accountId='synthetic-private';
function stock(locale:'zh'|'en'|'ms',name='Synthetic Cream'):EvidenceSnapshotV3{
 return parseInventoryEvidenceSnapshot({schemaVersion:3,replyKind:'inventory',locale,conversationVersion:4,
  request:{action:'product_consultation',replyLanguage:locale,products:[{keyword:name,reference:null,intents:['inventory']}],needs:[]},
  results:[{kind:'resolved',source:'autocount',keyword:name,observedAt:stamp.toISOString(),queriedAt:stamp.toISOString(),total:'12',
   stockFingerprint:'b'.repeat(64),product:{productCode:name,productName:name,unit:'Btl',active:true}}],missing:[],queriedAt:stamp.toISOString()});
}
function saved(proof:EvidenceSnapshotV3,text:string,bundled:boolean){
 const part={id:'p1',question:'How many bottles?',source:'AutoCount',status:'answered',productName:proof.results[0]!.keyword,
  lookupProductIndex:0,lookupIntent:'inventory',binding:{kind:'inventory',productCode:proof.results[0]!.keyword,stockFingerprint:'b'.repeat(64),...(bundled?{lookupId:'q1'}:{})}};
 return parseBusinessDialogueEvidence({schemaVersion:9,replyKind:'clarification',locale:proof.locale,conversationVersion:4,
  requestId:'91e00000-0000-4000-8000-000000000003',text,textHash:createHash('sha256').update(text).digest('hex'),
  sourceVersion:companyBusinessSourceStamp.sourceVersion,sourceHash:companyBusinessSourceStamp.sourceHash,expiresAt:companyBusinessSourceStamp.expiresAt,
  project:{},sourceTopics:[],humanQuestions:[],review:'approved',queriedAt:null,
  ...(bundled?{answerParts:{schemaVersion:1,parts:[part],lookups:[{id:'q1',text,evidence:proof}]}}:{lookup:{text,evidence:proof}})});
}
async function send(evidence:ReturnType<typeof saved>){
 const current:ClaimedDelivery={deliveryId:'44444444-4444-4444-8444-444444444444',draftId:'55555555-5555-4555-8555-555555555555',
  authorizationJid:'12025550112@s.whatsapp.net',chatJid:'12025550112@s.whatsapp.net',content:evidence.text,attemptCount:1,source:'automatic',
  replyKind:'clarification',evidence,queriedAt:null,automaticQueuedAt:stamp.toISOString(),privateAccountId:accountId};
 const gateway=vi.fn(async()=>({state:'accepted' as const,providerMessageId:'synthetic'}));
 const store:ApprovedDeliveryStore={claim:async()=>current,recoverAbandoned:async()=>0,cancelQueuedAutomatic:async()=>0,expireQueuedAutomatic:async()=>0,
  authorizeClaimed:async()=> 'authorized',release:async()=> 'cancelled',complete:async()=> 'accepted'};
 const worker=new ApprovedDeliveryWorkerImpl({workerId:'66666666-6666-4666-8666-666666666666',store,gateway:{send:gateway,isReady:async()=>true},allowedJids:[],
  validateEvidence:async()=>({status:'valid',validatedAt:stamp.toISOString(),factFingerprint:'b'.repeat(64)}),groundedAutomatic:true,
  automaticDelivery:{allowedJids:[],freshnessMs:120000,recipientScope:{mode:'all_private',accountId},readArmState:async()=>'armed'},
  now:()=>stamp.getTime(),pollIntervalMs:1000,abandonedSendingAfterMs:120000});
 await worker.pollOnce();return gateway;
}
for(const bundled of [false,true])for(const locale of ['zh','en','ms'] as const){
 it.each(['correct','wrong_quantity','wrong_product'] as const)(`checks source-bound stock wording before channel submission (${bundled?'parts':'legacy'}, ${locale}, %s)`,async kind=>{
  const proof=stock(locale),canonical=renderInventoryItems(locale,proof.results,true).customerText;
  const text=kind==='wrong_quantity'?canonical.replace('12 ','999 '):kind==='wrong_product'?canonical.replaceAll('Synthetic Cream','Unrelated Cleanser'):canonical;
  const sent=await send(saved(proof,text,bundled));expect(sent).toHaveBeenCalledTimes(kind==='correct'?1:0);
 });
}
