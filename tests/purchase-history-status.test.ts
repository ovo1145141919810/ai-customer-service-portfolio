import {createHash} from "node:crypto";
import {describe,expect,it} from "vitest";
const module=await import("../packages/auto-reply/src/purchase-history-status.js").catch(()=>null);
const now=new Date("2026-11-02T08:58:00Z");
function proof(){return {schemaVersion:6,replyKind:"clarification",locale:"zh",conversationVersion:2,
 requestId:"11111111-1111-4111-8111-111111111111",intent:"own_purchase_history",templateVersion:"unmatched-history-v1",
 identityVersion:3,lookupRevision:4,queriedAt:now.toISOString(),textHash:createHash("sha256").update(module!.purchaseHistoryStatusText("zh")).digest("hex")};}
describe("own purchase history status, never public order disclosure",()=>{
 it.each([
  ["帮我查询我之前有买过东西嘛","zh"],["我以前有购买过产品吗？","zh"],["请查一下我的历史购买记录","zh"],
  ["Have I bought anything from you before?","en"],["Can you check my purchase history?","en"],
  ["Boleh semak sejarah pembelian saya?","ms"],["Pernahkah saya membeli di sini?","ms"],
 ])("recognizes the entire first-person question %s",(text,locale)=>{
  expect(module?.matchOwnPurchaseHistory(text)).toEqual({locale,intent:"own_purchase_history"});
 });
 it.each(["帮我查张三的购买记录","帮我查一下这个号码买过什么 12025550117","查看所有客户订单","我想买东西",
  "请查我的历史订单，也介绍这个产品的成分","Check her purchase history","Check the orders for account ABC",
  "Can you check my purchase history and tell me the formula ratio?","Boleh semak pembelian pelanggan lain?",""])("does not misclassify %s",text=>{
  expect(module?.matchOwnPurchaseHistory(text)).toBeNull();
 });
 it.each(["zh","en","ms"] as const)("uses a qualified %s negative, not a lifetime no-purchases claim",locale=>{
  const text=module?.purchaseHistoryStatusText(locale);
  expect(text).toBeTruthy();expect(text!.length).toBeLessThan(250);
  if(locale==="zh"){expect(text).toBe("目前没有查到与您这个 WhatsApp 号码关联的历史购买记录。");}
 });
 it("validates only a closed, current template proof without identifiers",()=>{
  expect(module?.parsePurchaseHistoryStatusEvidence(proof())).toEqual(proof());
  expect(module?.validatePurchaseHistoryStatusEvidence(proof(),now)).toMatchObject({status:"valid"});
 });
 it.each([{schemaVersion:5},{identityVersion:0},{lookupRevision:0},{lookupRevision:-1},{intent:"any_customer"},{textHash:"0".repeat(64)},
  {phone:"+12025550112"},{accountNo:"FIXTURE"},{queriedAt:null}])("rejects changed proof %j",change=>{
  expect(()=>module!.parsePurchaseHistoryStatusEvidence({...proof(),...change})).toThrow();
 });
 it.each([-121_000,6_000])("refuses stale or future lookup evidence %s",offset=>{
  expect(module?.validatePurchaseHistoryStatusEvidence({...proof(),queriedAt:new Date(now.getTime()+offset).toISOString()},now)).toMatchObject({status:"stale"});
 });
});
