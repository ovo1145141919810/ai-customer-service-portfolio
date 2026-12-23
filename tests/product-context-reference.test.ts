import {describe, expect, it} from "vitest";
import {detectProductContextReference} from "../packages/inventory-agent/src/product-knowledge-intent.js";
import {PRODUCT_CANDIDATE_REPLY_PREFIXES, resolveProductConversationContext} from "../packages/inventory-agent/src/product-conversation-context.js";
import {renderConversationalStock} from "../packages/inventory-agent/src/customer-inventory-renderer.js";

const context={recentCustomerVisibleReplies:[`${PRODUCT_CANDIDATE_REPLY_PREFIXES.zh.recommendation}\n${Array.from({length:8},(_,index)=>`- Fictional Product ${index+1}`).join("\n")}`]};

describe("complete product ordinal references",()=>{
  it.each([["zh","这款有什么成分？"],["en","What are its ingredients?"],["ms","Apa ramuan produk ini?"]] as const)
    ("recovers the selected product from fresh %s stock wording",(locale,message)=>{
      const productName="Fictional Care - SPF50/PA+++ 30ml";
      const reply=renderConversationalStock(locale,productName,"12","Btl","2026-11-20T07:48:00Z");
      expect(resolveProductConversationContext(message,{recentCustomerVisibleReplies:[reply]})).toEqual({status:"resolved",productName});
    });
  it.each(["第2.5款成分","第-2款成分","第0款成分","product 2.5 ingredients","item -2 ingredients"])("does not truncate invalid ordinal %s",message=>{
    expect(detectProductContextReference(message)).toBeUndefined();
  });
  it("allows sentence punctuation after an English product number",()=>{
    expect(detectProductContextReference("Tell me the ingredients of product 2.")).toEqual({kind:"ordinal",index:1});
  });
  it.each([["十一",10],["二十",19],["二十一",20],["三十八",37],["九十九",98],["100",99],["二百",199],["两百",199],["一百零一",100],["九百九十九",998]] as const)
    ("reads the whole ordinal 第%s rather than a shorter candidate number",(value,index)=>{
      expect(detectProductContextReference(`第${value}款的主要成分是什么？`)).toEqual({kind:"ordinal",index});
      expect(resolveProductConversationContext(`第${value}款的主要成分是什么？`,context)).toEqual({status:"unresolved"});
    });
  it.each([["第二款",1],["第8个",7],["second product",1],["produk kedua",1]] as const)
    ("keeps supported references %s",(message,index)=>{
      expect(detectProductContextReference(message)).toEqual({kind:"ordinal",index});
      expect(resolveProductConversationContext(message,context)).toEqual({status:"resolved",productName:`Fictional Product ${index+1}`});
    });
  it.each(["第二千款","第二万款"])("does not truncate an unsupported numeral: %s",message=>{
    expect(detectProductContextReference(message)).toBeUndefined();
    expect(resolveProductConversationContext(message,context)).toBeUndefined();
  });
});
