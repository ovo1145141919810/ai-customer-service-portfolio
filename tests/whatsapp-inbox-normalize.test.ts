import { describe, expect, it } from "vitest";
import { normalizeDisplayMessages } from "../packages/whatsapp-connector/src/normalize-display-message.js";
const now=new Date("2026-10-15T01:00:00Z");
const options={accountId:"inbox_fixture",ownJids:["12025550104:3@s.whatsapp.net"],now};
function message(id:string,jid="12025550101@s.whatsapp.net",fromMe=false) {return {key:{id,remoteJid:jid,fromMe},message:{conversation:"Fictional text"},messageTimestamp:1792022400};}
describe("private conversation display normalization",()=>{
 it("uses SDK history mappings only for observed peers, not a whole contact book",()=>{
   const result=normalizeDisplayMessages({messages:[message("FICTIONAL_MAPPING","123@lid")],lidPnMappings:[
     {lid:"123@lid",pn:"12025550101@s.whatsapp.net"},{lid:"456@lid",pn:"12025550105@s.whatsapp.net"}]},"history",options);
   expect(result.messages[0]?.identity?.phone).toMatchObject({state:"available",e164:"+12025550101",origin:"whatsapp_mapping"});expect(result.chats).toHaveLength(0);
 });
 it("processes every item, excluding groups, broadcasts, status and self",()=>{
   const result=normalizeDisplayMessages({messages:[message("FICTIONAL_001"),message("FICTIONAL_002","123@lid"),
     message("FICTIONAL_003","123@g.us"),message("FICTIONAL_004","status@broadcast"),message("FICTIONAL_005","12025550104@s.whatsapp.net")]},"history",options);
   expect(result.messages).toHaveLength(2);expect(result.skipped).toBe(3);
 });
 it("marks phone outbound with the peer, never its own sender PN",()=>{
   const row=message("FICTIONAL_PHONE",undefined,true);Object.assign(row.key,{senderPn:"12025550104@s.whatsapp.net"});
   const result=normalizeDisplayMessages({messages:[row]},"live",options).messages[0]!;
   expect(result).toMatchObject({direction:"outbound",source:"phone",identity:{phone:{e164:"+12025550101"}}});
 });
 it("hides view-once and protocol content and never exposes media keys or URLs",()=>{
   const one=message("FICTIONAL_VIEW");one.message={viewOnceMessage:{message:{conversation:"Hidden text"}}} as never;
   const two=message("FICTIONAL_IMAGE");two.message={imageMessage:{url:"https://fictional.invalid/private",mediaKey:"not-a-key"}} as never;
   const result=normalizeDisplayMessages({messages:[one,two]},"history",options);
   expect(result.messages.map(row=>[row.kind,row.bodyText])).toEqual([["unsupported",null],["image",null]]);
   expect(JSON.stringify(result)).not.toMatch(/Hidden text|fictional.invalid|mediaKey/);
 });
 it("does not invent dates or copy whole contacts, and marks conflicting PN evidence",()=>{
   const row=message("FICTIONAL_LID","123@lid");Object.assign(row.key,{senderPn:"12025550101@s.whatsapp.net",remoteJidAlt:"12025550105@s.whatsapp.net"});
   const result=normalizeDisplayMessages({messages:[row,{...message("FICTIONAL_BAD"),messageTimestamp:undefined}],
     chats:[{id:"123@lid",name:"Fictional peer",conversationTimestamp:1792022400},{id:"2@g.us",name:"Not a private chat"}]},"history",options);
   expect(result.messages).toHaveLength(1);expect(result.messages[0]?.identity?.phone).toEqual({state:"pending",reason:"conflicting_evidence"});
   expect(result.chats).toHaveLength(1);expect(result.chats[0]?.displayName).toBe("Fictional peer");
 });
});
