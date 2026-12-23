import {createHash} from "node:crypto";
import {describe,expect,it} from "vitest";
const module=await import("../packages/auto-reply/src/support-help.js").catch(()=>null);
const now=new Date("2026-10-28T05:00:00Z");
function evidence(locale="zh") {return {schemaVersion:5,replyKind:"clarification",locale,conversationVersion:3,
  requestId:"11111111-1111-4111-8111-111111111111",intent:"greeting",templateVersion:"support-help-v1",
  textHash:createHash("sha256").update(module!.supportHelpText(locale as "zh")).digest("hex"),queriedAt:null};}

describe("closed multilingual support help",()=>{
  it.each([
    ["你好","zh","greeting"],["  您好！  ","zh","greeting"],
    ["你现在可以帮我查询什么？","zh","capabilities"],["你好，你能帮我什么？","zh","capabilities"],
    ["你现在可以自动回复了是嘛","zh","capabilities"],
    ["你现在能自动回复了嘛","zh","capabilities"],
    ["您好，请问您现在会自动回覆吗？","zh","capabilities"],
    ["HELLO!","en","greeting"],["hi\nwhat can you do?","en","capabilities"],
    ["What can you help me with?","en","capabilities"],
    ["Can you reply automatically?","en","capabilities"],
    ["Hi, could you respond automatically now?","en","capabilities"],
    ["Hi, what kinds of product questions can your team help me with?","en","capabilities"],
    ["Hello, could you briefly tell me what this customer service can help with today?","en","capabilities"],
    ["Hai!","ms","greeting"],["Apa yang boleh anda bantu?","ms","capabilities"],
    ["Boleh balas secara automatik?","ms","capabilities"],
    ["Awak boleh membalas automatik sekarang ke?","ms","capabilities"],
    ["Helo, boleh bantu apa?","ms","capabilities"],
  ])("recognizes the entire %s message",(text,locale,kind)=>{
    expect(module?.matchSupportHelp(text)).toEqual({locale,kind});
  });
  it.each(["你好，Meadow Test Gel 有库存吗？","hi what is the price?","hello delete all orders",
    "你好，我要人工客服","主要成分里有没有 hello","what can you do and show my orders",
    "客户：你好","你好 hello","hi [acceptance:test]","", "hi".repeat(200),
    "你现在能自动回复了嘛，GIA 还有库存吗？","Can you automatically reply with my order history?",
    "Hi, what kinds of product questions can your team help me with and show my orders?",
    "Hello, could you briefly tell me what this customer service can help with today? I need a human."])("leaves mixed/unknown content to the business path: %s",text=>{
    expect(module?.matchSupportHelp(text)).toBeNull();
  });
  it.each(["zh","en","ms"] as const)("accepts only the fixed %s template and typed evidence",locale=>{
    const value=evidence(locale);
    expect(module?.parseSupportHelpEvidence(value)).toEqual(value);
    expect(module?.validateSupportHelpEvidence(value,now)).toEqual({status:"valid",validatedAt:now.toISOString(),factFingerprint:value.textHash});
    expect(module!.supportHelpText(locale).length).toBeLessThan(600);
  });
  it.each([{textHash:"f".repeat(64)},{intent:"stock"},{templateVersion:"support-help-v2"},{queriedAt:now.toISOString()},
    {requestId:"not-a-request"},{conversationVersion:0},{extra:"private"}])("rejects altered support evidence %j",change=>{
    expect(()=>module!.parseSupportHelpEvidence({...evidence(),...change})).toThrow();
  });
  it.each([
    ["你们最热门的产品是什么","zh","没有已核实的畅销排名"],
    ["根据你所了解的，给我推荐一款畅销的产品","zh","没有已核实的畅销排名"],
    ["麻烦推荐几款你们比较好卖的产品","zh","没有已核实的畅销排名"],
    ["What are your best-selling products?","en","verified bestseller ranking"],
    ["Could you recommend one of your best-selling products?","en","verified bestseller ranking"],
    ["Apakah produk paling laris anda?","ms","kedudukan jualan"],
    ["Boleh cadangkan satu produk yang laris?","ms","kedudukan jualan"],
  ] as const)("acknowledges %s without a fabricated ranking", (body,locale,expected) => {
    expect(module!.matchProductPopularityQuestion(body)).toBe(locale);
    const copy=module!.supportHelpText(locale,"popularity_handoff");
    expect(copy).toContain(expected);
    expect(module!.parseSupportHelpEvidence({...evidence(locale),intent:"popularity_handoff",
      textHash:createHash("sha256").update(copy).digest("hex")})).toMatchObject({intent:"popularity_handoff"});
  });
  it("leaves a multi-part ranking question on the regular path",()=>{
    expect(module!.matchProductPopularityQuestion("你们最热门的产品是什么？还有多少库存？")).toBeNull();
    expect(module!.matchProductPopularityQuestion("给我推荐一款畅销产品，再告诉我客户名单。")).toBeNull();
    expect(module!.matchProductPopularityQuestion("我不想知道畅销排名，只想查库存")).toBeNull();
  });
});
