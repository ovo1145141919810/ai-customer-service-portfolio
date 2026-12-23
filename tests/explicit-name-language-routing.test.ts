import {describe,expect,it,vi} from "vitest";
import {createCustomerInventoryRouter} from "../packages/inventory-agent/src/minimax-inventory-router.js";

function harness(keyword:string,replyLanguage:"zh"|"en"|"ms"="en") {
  const complete=vi.fn(async()=>({id:"fictional-route",model:"MiniMax-M3",toolCalls:[],content:JSON.stringify({action:"product_consultation",
    products:[{keyword,reference:null,intents:["ingredients"]}],needs:[],replyLanguage}),
    continuationMessage:{role:"assistant" as const,content:""},usage:{promptTokens:1,completionTokens:1,totalTokens:2}}));
  return {complete,router:createCustomerInventoryRouter({provider:{complete},expectedModel:"MiniMax-M3",onDemand:true,consultationEnabled:true,nowMs:()=>0})};
}

describe("customer supplied complete names and requested reply language",()=>{
  it.each([
    ["What are the ingredients of First Care Lotion 30ml?","First Care Lotion 30ml","en"],
    ["Apakah bahan utama Second Care Lotion 30ml?","Second Care Lotion 30ml","ms"],
    ["What are the ingredients of First Care Lotion?","First Care Lotion","en"],
  ] as const)("does not replace the supplied name with an ordinal: %s",async(message,keyword,locale)=>{
    const {router,complete}=harness(keyword,locale);
    expect((await router.route(message)).route).toEqual({action:"product_consultation",products:[{keyword,reference:null,intents:["ingredients"]}],needs:[],replyLanguage:locale});
    expect(complete).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["请用马来文介绍“Fictional Care 20gm”的主要成分。","ms"],
    ["请用马来语介绍“Fictional Care 20gm”的主要成分。","ms"],
    ["请用英语介绍“Fictional Care 20gm”的主要成分。","en"],
    ['Sila jawab dalam bahasa Inggeris: bahan "Fictional Care 20gm"?','en'],
    ['Sila jawab dalam bahasa Cina: bahan "Fictional Care 20gm"?','zh'],
    ['Please explain ingredients of "Fictional Care 20gm" in Bahasa Malaysia.','ms'],
  ] as const)("follows the explicitly requested language: %s",async(message,locale)=>{
    const {router,complete}=harness("must not be used");
    expect((await router.route(message)).route).toMatchObject({replyLanguage:locale,products:[{keyword:"Fictional Care 20gm",reference:null,intents:["ingredients"]}]});
    expect(complete).not.toHaveBeenCalled();
  });
  it("enforces an explicit language on a model-routed literal name too",async()=>{
    const {router}=harness("First Care Lotion 30ml","ms");
    expect((await router.route("Sila jawab dalam bahasa Inggeris: apakah bahan utama First Care Lotion 30ml?")).route)
      .toMatchObject({replyLanguage:"en",products:[{keyword:"First Care Lotion 30ml",reference:null}]});
  });
  it.each([
    ["Tell me ingredients of the second product.",2],
    ["Tell me the second product ingredients briefly.",2],
    ["第二款的主要成分是什么？",2],
  ] as const)("does not accept a reference phrase as a supplied name: %s",async(message,reference)=>{
    const {router}=harness("second product");
    expect((await router.route(message)).route).toMatchObject({products:[{keyword:null,reference,intents:["ingredients"]}]});
  });
  it("does not accept an invented name instead of the requested ordinal",async()=>{
    const {router}=harness("First Care Lotion 30ml");
    expect((await router.route("Tell me the second product ingredients briefly.")).route)
      .toMatchObject({products:[{keyword:null,reference:2,intents:["ingredients"]}]});
  });
  it("ignores language words inside a product name",async()=>{
    const {router,complete}=harness("must not be used");
    expect((await router.route('请介绍“Fictional in English Care 20gm”的主要成分。')).route)
      .toMatchObject({replyLanguage:"zh",products:[{keyword:"Fictional in English Care 20gm"}]});
    expect(complete).not.toHaveBeenCalled();
  });
  it("keeps a modified candidate reference as an ordinal",async()=>{
    const {router}=harness("second product ingredients briefly");
    expect((await router.route("Tell me the second product ingredients briefly.")).route)
      .toMatchObject({products:[{keyword:null,reference:2,intents:["ingredients"]}]});
  });
  it("corrects another ordinal even when the first literal name contains an ordinal word",async()=>{
    const complete=vi.fn(async()=>({id:"fictional-mixed",model:"MiniMax-M3",toolCalls:[],
      content:JSON.stringify({action:"product_consultation",products:[
        {keyword:"First Care Lotion",reference:null,intents:["ingredients"]},
        {keyword:null,reference:7,intents:["ingredients"]}],needs:[],replyLanguage:"en"}),
      continuationMessage:{role:"assistant" as const,content:""},usage:{promptTokens:1,completionTokens:1,totalTokens:2}}));
    const router=createCustomerInventoryRouter({provider:{complete},expectedModel:"MiniMax-M3",onDemand:true,consultationEnabled:true,nowMs:()=>0});
    expect((await router.route("Tell me the ingredients of First Care Lotion and the second product briefly.")).route)
      .toMatchObject({products:[{keyword:"First Care Lotion",reference:null,intents:["ingredients"]},{keyword:null,reference:2,intents:["ingredients"]}]});
  });
  it("does not treat part of an unquoted name as a language instruction",async()=>{
    const {router}=harness("Chinese Herbal Balm","en");
    expect((await router.route("What are the ingredients in Chinese Herbal Balm?")).route)
      .toMatchObject({replyLanguage:"en",products:[{keyword:"Chinese Herbal Balm",reference:null}]});
  });
  it.each([
    ['不要用英语，请用中文介绍“Fictional Care 20gm”的主要成分。','zh'],
    ['Do not reply in Chinese. Explain ingredients of "Fictional Care 20gm" in English.','en'],
    ['Jangan jawab dalam bahasa Inggeris. Bahan "Fictional Care 20gm", dalam Bahasa Melayu.','ms'],
  ] as const)("ignores a rejected language request: %s",async(message,locale)=>{
    const {router}=harness("must not be used");
    expect((await router.route(message)).route).toMatchObject({replyLanguage:locale});
  });
  it.each([
    ['Please explain ingredients of "Mandarin" in Mandarin.','Mandarin','zh'],
    ['请用英语介绍“English”的主要成分。','English','en'],
    ['Bahan "Bahasa Melayu", dalam Bahasa Melayu.','Bahasa Melayu','ms'],
  ] as const)("keeps a language request when a product has the same name: %s",async(message,keyword,locale)=>{
    const {router}=harness("must not be used");
    expect((await router.route(message)).route).toMatchObject({replyLanguage:locale,products:[{keyword,reference:null,intents:["ingredients"]}]});
  });
  it("keeps a longer supplied name separate from its shorter shared prefix",async()=>{
    const complete=vi.fn(async()=>({id:"fictional-prefix",model:"MiniMax-M3",toolCalls:[],content:JSON.stringify({action:"product_consultation",
      products:[{keyword:"First Care Lotion",reference:null,intents:["ingredients"]},{keyword:"First Care Lotion 50ml",reference:null,intents:["inventory"]}],
      needs:[],replyLanguage:"en"}),continuationMessage:{role:"assistant" as const,content:""},usage:{promptTokens:1,completionTokens:1,totalTokens:2}}));
    const router=createCustomerInventoryRouter({provider:{complete},expectedModel:"MiniMax-M3",onDemand:true,consultationEnabled:true,nowMs:()=>0});
    expect((await router.route("Please explain ingredients of First Care Lotion and stock of First Care Lotion 50ml.")).route)
      .toMatchObject({products:[{keyword:"First Care Lotion",reference:null,intents:["ingredients"]},{keyword:"First Care Lotion 50ml",reference:null,intents:["inventory"]}]});
  });
});
