import {describe,expect,it} from "vitest";
import {applyProductKnowledgeRoutingPolicy,requestsProductNameCandidates} from "../packages/inventory-agent/src/product-knowledge-intent.js";

describe("explicit product-name selection",()=>{
  it.each([
    "那有哪些保湿护肤成品可选？请先列出产品名称，我选好后再了解成分。",
    "请提供成品名称，我选好后再问用法。",
    "请先列出痘痘产品名称候选，我选第一款再问成分。",
    "请列出名称候选。",
    "Please list product names first; I will ask about ingredients after choosing.",
    "Sila senaraikan nama produk dahulu.",
  ])("recognizes names requested before choosing: %s",text=>{
    expect(requestsProductNameCandidates(text)).toBe(true);
  });
  it.each([
    "这款产品适合保湿吗？请提供产品名称和主要成分。",
    "请列出产品名称，以及主要成分。",
    "Please list product names and their ingredients.",
  ])("keeps a current factual question attached to the selected product: %s",text=>{
    const route={action:"product_consultation" as const,replyLanguage:"zh" as const,products:[{
      keyword:null,reference:"current" as const,intents:["recommendation" as const,"ingredients" as const],
    }],needs:["保湿"]};
    expect(requestsProductNameCandidates(text)).toBe(false);
    expect(applyProductKnowledgeRoutingPolicy(route,text,true)).toEqual(route);
  });
  it.each(["什么是保湿产品？","第一个产品的主要成分是什么？","请介绍 Fictional Lotion 的成分。"])("does not turn facts or category questions into a list: %s",text=>{
    expect(requestsProductNameCandidates(text)).toBe(false);
  });
});
