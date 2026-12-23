import {describe,expect,it,vi} from "vitest";
import {createCustomerInventoryRouter} from "../packages/inventory-agent/src/minimax-inventory-router.js";

const care="Fictional Care 20gm",sun="Fictional Sun 30ml";
const p=(keyword:string,intents:string[])=>({keyword,reference:null,intents});
const stockFirst=[p(sun,["inventory"]),p(care,["ingredients"])];
const careFirst=[p(care,["ingredients"]),p(sun,["inventory"])];
const ms='Semak stok Fictional Sun 30ml dan terangkan bahan utama "Fictional Care 20gm".';
const en='Please introduce the ingredients of Fictional Care 20gm and check stock of "Fictional Sun 30ml".';
const cases=[
  [ms,stockFirst,"en","ms"],
  [ms,stockFirst,"zh","ms"],
  ['请问 Ingredients of Fictional Care 20gm，“Fictional Sun 30ml”的库存？',careFirst,"en","zh"],
  [en,careFirst,"ms","en"],
  ['Sila jawab dalam bahasa Inggeris: '+ms,stockFirst,"ms","en"],
  ['请用马来文回答：Ingredients of Fictional Care 20gm，“Fictional Sun 30ml”的库存？',careFirst,"en","ms"],
  [ms+' Jangan jawab dalam Bahasa Melayu.',stockFirst,"en","en"],
  [en+' Do not reply in English.',careFirst,"ms","ms"],
  ['What are the ingredients of 中文?',[p("中文",["ingredients"])],"en","en"],
  ['What are the ingredients of Bahan Care 20gm?',[p("Bahan Care 20gm",["ingredients"])],"en","en"],
  ['Fictional Care 20gm?',[p(care,["ingredients"])],"ms","ms"],
  ['Please use Malay: '+en,careFirst,"ms","ms"],
  ['请说马来语：Ingredients of Fictional Care 20gm，“Fictional Sun 30ml”的库存？',careFirst,"ms","ms"],
  ['What are the ingredients of Mandarin?',[p("Mandarin",["ingredients"])],"en","en"],
  ['What are the ingredients of English? Do not reply in English.',[p("English",["ingredients"])],"ms","ms"],
  ['Please answer in French: ingredients of Fictional Care 20gm?',[p(care,["ingredients"])],"ms","ms"],
  ['请用法语回答：Ingredients of Fictional Care 20gm，“Fictional Sun 30ml”的库存？',careFirst,"ms","ms"],
  ['Stock ada untuk Fictional Care 20gm?',[p(care,["inventory"])],"ms","ms"],
  ['Please semak stok Fictional Sun 30ml dan bahan "Fictional Care 20gm".',stockFirst,"ms","ms"],
  ['Please check stok Fictional Sun 30ml dan bahan "Fictional Care 20gm".',stockFirst,"ms","ms"],
  ['What are the ingredients of French? Do not reply in French.',[p("French",["ingredients"])],"ms","ms"],
] as const;

describe("clear current-request language after the existing classifier",()=>{
  it.each(cases)("uses the current request without letting names or rejected language requests interfere: %s",async(message,products,modelLocale,expectedLocale)=>{
    const complete=vi.fn(async()=>({id:"fictional-language",model:"MiniMax-M3",toolCalls:[],
      content:JSON.stringify({action:"product_consultation",products,needs:[],replyLanguage:modelLocale}),
      continuationMessage:{role:"assistant" as const,content:""},usage:{promptTokens:1,completionTokens:1,totalTokens:2}}));
    const router=createCustomerInventoryRouter({provider:{complete},expectedModel:"MiniMax-M3",onDemand:true,consultationEnabled:true,nowMs:()=>0});
    expect((await router.route(message)).route).toEqual({action:"product_consultation",products,needs:[],replyLanguage:expectedLocale});
    expect(complete).toHaveBeenCalledOnce();
  });
});
