import { describe, expect, it } from "vitest";
import { normalizeDisplayMessages } from "../packages/whatsapp-connector/src/normalize-display-message.js";

const own="12025550104@s.whatsapp.net",peer="12025550101@s.whatsapp.net";
const row=()=>({key:{id:"FICTIONAL_PRIVATE_MESSAGE_ID",remoteJid:peer,fromMe:false},
  messageTimestamp:1792022400,message:{conversation:"FICTIONAL_PRIVATE_BODY"}});
const base={accountId:"fixture",ownJids:[own],now:new Date("2026-11-16T09:00:00Z")};
const cases:Array<[string,(value:ReturnType<typeof row>)=>unknown,string]>=[
  ["missing chat",v=>({...v,key:{...v.key,remoteJid:undefined}}),"normalization_reject_missing_chat"],
  ["group",v=>({...v,key:{...v.key,remoteJid:"123@g.us"}}),"normalization_reject_group"],
  ["broadcast",v=>({...v,key:{...v.key,remoteJid:"status@broadcast"}}),"normalization_reject_broadcast"],
  ["device address",v=>({...v,key:{...v.key,remoteJid:"123:4@lid"}}),"normalization_reject_device_chat"],
  ["other chat",v=>({...v,key:{...v.key,remoteJid:"FICTIONAL_PRIVATE_JID"}}),"normalization_reject_other_chat"],
  ["self chat",v=>({...v,key:{...v.key,remoteJid:own}}),"normalization_reject_self_chat"],
  ["self alternate",v=>({...v,key:{...v.key,remoteJidAlt:own}}),"normalization_reject_self_alternate"],
  ["invalid id",v=>({...v,key:{...v.key,id:"bad"}}),"normalization_reject_id"],
  ["invalid time",v=>({...v,messageTimestamp:null}),"normalization_reject_timestamp"],
  ["missing content",v=>({...v,message:undefined}),"normalization_reject_content"],
  ["missing direction",v=>({...v,key:{...v.key,fromMe:undefined}}),"normalization_reject_direction"],
];

describe("fixed content-free normalization rejection reasons",()=>{
  it.each(cases)("explains %s while preserving rejection",(_name,change,reason)=>{
    const events:string[]=[],messages=[change(row())];
    const observed=normalizeDisplayMessages({messages},"live",{...base,observeRejection:(value:string)=>events.push(value)});
    expect(observed).toEqual(normalizeDisplayMessages({messages},"live",base));
    expect(observed.messages).toHaveLength(0);expect(observed.skipped).toBe(1);expect(events).toEqual([reason]);
    for(const privateValue of [own,peer,"FICTIONAL_PRIVATE_MESSAGE_ID","FICTIONAL_PRIVATE_BODY","FICTIONAL_PRIVATE_JID"])
      expect(JSON.stringify(events)).not.toContain(privateValue);
  });
  it("explains duplicate items without removing the first valid item",()=>{
    const events:string[]=[],input=row();
    const result=normalizeDisplayMessages({messages:[input,input]},"live",{...base,observeRejection:(value:string)=>events.push(value)});
    expect(result.messages).toHaveLength(1);expect(events).toEqual(["normalization_reject_duplicate"]);
  });
  it("leaves valid private messages unchanged",()=>{
    const events:string[]=[],payload={messages:[row()]};
    expect(normalizeDisplayMessages(payload,"live",{...base,observeRejection:(value:string)=>events.push(value)}))
      .toEqual(normalizeDisplayMessages(payload,"live",base));expect(events).toEqual([]);
  });
  it("isolates observer exceptions from the original rejection result",()=>{
    const payload={messages:[{...row(),message:undefined}]};
    expect(normalizeDisplayMessages(payload,"live",{...base,observeRejection:()=>{throw new Error("FICTIONAL_PRIVATE_ERROR");}}))
      .toEqual(normalizeDisplayMessages(payload,"live",base));
  });
});
