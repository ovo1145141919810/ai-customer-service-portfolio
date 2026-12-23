import {createHash} from "node:crypto";
import {fingerprintReplyFacts,fingerprintInventoryEvidence} from "./reply-facts.js";
import {isIngredientBenefitIntent,NIACINAMIDE_ROLE_REFERENCE,publicFactCustomerText,legacyPublicFactCustomerText,publicFactGapText} from "./partial-public-reply.js";
import {renderAuthoritativeInventoryEvidence} from "../../inventory-agent/src/authoritative-inventory-consultation.js";
import {renderInventoryItems} from "../../inventory-agent/src/authoritative-inventory-display.js";
import {parseMixedSourceEvidence,type MixedSourceEvidence} from "./mixed-source-contracts.js";
import {sanitizePublicRequestText} from "./public-reply-organizer.js";
export * from "./mixed-source-contracts.js";

export function mixedSourceStatus(value:MixedSourceEvidence):"reply_ready"|"clarification_required"|"human_required" {
  const evidence=parseMixedSourceEvidence(value);
  if(evidence.missing.includes("source_unavailable"))return "human_required";
  if(evidence.missing.includes("product_selection"))return "clarification_required";
  return evidence.knowledge.products.some(product=>product.facts.length>0)?"reply_ready":"human_required";
}

// Paraphrase only recognized public sentences. Revised or unfamiliar facts keep their approved text.
const ingredientCopy = {
  zh: {
    major: "本品的主要成分包括烟酰胺。",
    namedMajor: (name:string) => `${name} 的主要成分之一是烟酰胺。`,
    confirmedIngredient: (name:string) => `${name} 的成分资料里有列出烟酰胺。`,
    ingredientGap: (name:string) => `${name} 的成分我暂时没法确认，我请同事核实一下。`,
    ingredientFollowup: (name:string) => `如需了解 ${name} 的成分，欢迎联系我们。`,
    stockGap: (name:string) => `${name} 的库存数量也需要同事帮忙确认。`,
    publicRole: "烟酰胺这种原料可用于皮肤调理和提亮。这款产品本身是否有这些功效，还需要单独确认。",
    identified: /^已识别的成分包括：(.+)。这不是完整成分表，也不表示主要成分排序。$/u,
    namedList: (name:string, names:string) => `${name} 目前能确认的成分有${names}。这份清单只列出部分成分，也没有按主次排序。`,
  },
  en: {
    major: "The main ingredients of this product include niacinamide.",
    namedMajor: (name:string) => `Niacinamide is one of the main ingredients in ${name}.`,
    confirmedIngredient: (name:string) => `The product information for ${name} lists niacinamide as an ingredient.`,
    ingredientGap: (name:string) => `I can’t confirm the ingredients for ${name} yet. I’ll ask our team to check.`,
    ingredientFollowup: (name:string) => `Please contact us for more details about the ingredients in ${name}.`,
    stockGap: (name:string) => `I’ll also ask them to check the stock for ${name}.`,
    publicRole: "Niacinamide is used for skin conditioning and brightening. We haven’t confirmed those effects for the finished product.",
    identified: /^Identified ingredients include: (.+)\. This is not a complete ingredient list or a ranking of main ingredients\.$/u,
    namedList: (name:string, names:string) => `For ${name}, the ingredients we can confirm include ${names}. This is a partial list, in no particular order.`,
  },
  ms: {
    major: "Ramuan utama produk ini termasuk niasinamida.",
    namedMajor: (name:string) => `Niasinamida ialah salah satu ramuan utama dalam ${name}.`,
    confirmedIngredient: (name:string) => `Maklumat produk ${name} menyenaraikan niasinamida sebagai salah satu ramuan.`,
    ingredientGap: (name:string) => `Saya belum dapat sahkan ramuan ${name}. Saya akan minta pasukan kami semak.`,
    ingredientFollowup: (name:string) => `Hubungi kami untuk mengetahui lebih lanjut tentang ramuan ${name}.`,
    stockGap: (name:string) => `Saya juga akan minta mereka semak jumlah stok ${name}.`,
    publicRole: "Niasinamida digunakan sebagai bahan untuk penjagaan dan pencerahan kulit. Kesan tersebut belum disahkan untuk produk ini.",
    identified: /^Ramuan yang dikenal pasti termasuk: (.+)\. Ini bukan senarai ramuan lengkap atau susunan ramuan utama\.$/u,
    namedList: (name:string, names:string) => `Antara ramuan ${name} yang dapat kami sahkan ialah ${names}. Senarai ini belum lengkap dan tidak disusun mengikut keutamaan.`,
  },
} as const;

function ingredientHandoffName(evidence:MixedSourceEvidence):string|undefined {
  const {knowledge}=evidence;
  const request=knowledge.request.action==="product_consultation" && knowledge.request.products.length===1
    ? knowledge.request.products[0] : undefined;
  if(request?.intents.length!==1 || request.intents[0]!=="ingredients")return undefined;
  if(knowledge.products.length===1 && !knowledge.products[0]!.facts.length && knowledge.missing.includes("public_fact"))
    return evidence.knowledgeNames[0]?.publicName;
  const keyword=request.keyword;
  if(mixedSourceStatus(evidence)==="human_required" && !knowledge.products.length && !knowledge.candidates.length &&
    keyword && sanitizePublicRequestText(keyword,[])===keyword)return keyword;
  return undefined;
}

export function renderMixedKnowledge(value:MixedSourceEvidence, wording:"original"|"previous"|"current"|"customer"|"legacy_customer" = "original"):string {
  const evidence=parseMixedSourceEvidence(value),knowledge=evidence.knowledge,locale=evidence.locale;
  const customer=wording==="customer" || wording==="legacy_customer";
  const conversational=wording==="current" || wording==="previous" ||
    (customer && evidence.request.products.some(product=>product.intents.includes("ingredients")));
  const namedIngredients=conversational && wording!=="previous";
  const copy=ingredientCopy[locale], role=NIACINAMIDE_ROLE_REFERENCE[locale];
  const handoff=namedIngredients ? ingredientHandoffName(evidence) : undefined;
  if(handoff)return customer ? copy.ingredientFollowup(handoff) : copy.ingredientGap(handoff);
  let offset=0;
  const sections=knowledge.products.map((product,index)=>{
    const selected=product.facts.filter((_,local)=>knowledge.selection.includes(`f${offset+local+1}`));
    offset+=product.facts.length;
    const name=evidence.knowledgeNames[index]!.publicName;
    let named=false;
    const hasListedIngredient=selected.some(fact=>fact.kind==="ingredients" &&
      (fact.factId==="sourceset-niacinamide" && fact.text===copy.major || fact.factId==="sourceset-public-ingredients" && copy.identified.test(fact.text)));
    const lines=selected.filter(fact=>!(namedIngredients && hasListedIngredient && !fact.required &&
      fact.kind==="ingredients" && fact.factId==="sourceset-niacinamide-role" && fact.text===role)).map(fact=>{
      const text=customer ? wording==="legacy_customer" ? legacyPublicFactCustomerText(locale,fact) : publicFactCustomerText(locale,fact) : fact.text;
      if (!conversational || fact.kind!=="ingredients" || text!==fact.text) return text;
      if (fact.factId==="sourceset-niacinamide-role" && fact.text===role) return copy.publicRole;
      if (fact.factId==="sourceset-niacinamide" && fact.text===copy.major) {
        named=true;
        return namedIngredients ? copy.confirmedIngredient(name) : copy.namedMajor(name);
      }
      const list=fact.factId==="sourceset-public-ingredients" && copy.identified.exec(fact.text);
      if (list) {
        named=true;
        return copy.namedList(name,list[1]!);
      }
      return fact.text;
    });
    if(knowledge.missing.includes("public_fact"))lines.push(publicFactGapText(locale,product.intents,product.facts,customer ? "current" : "legacy"));
    return named ? lines.join(locale==="zh"?"":" ") : [name,...lines].join("\n");
  });
  if(!sections.length){
    const scoped=customer && knowledge.request.action==="product_consultation" && knowledge.request.products.length>0 &&
      knowledge.request.products.every(product=>product.intents.every(isIngredientBenefitIntent));
    sections.push(scoped
      ? {zh:"请提供完整产品名称或规格。",en:"Please provide the full product name or specification.",ms:"Sila berikan nama atau spesifikasi penuh produk."}[locale]
      : {zh:"产品资料尚需确认，请提供完整产品名称或规格。",en:"Please confirm the full product name or specification for the product information.",ms:"Sila sahkan nama atau spesifikasi penuh untuk maklumat produk."}[locale]);
  }
  return sections.join("\n\n");
}

function renderMixedSourceBody(evidence:MixedSourceEvidence, wording:"customer"|"legacy"|"legacy_customer"):string {
  const conversational=evidence.request.products.some(product=>product.intents.includes("ingredients"));
  const stock=renderInventoryItems(evidence.locale,evidence.inventory.results,conversational);
  const result=evidence.inventory.results[0];
  const stockName=evidence.inventory.request.products[0]?.keyword;
  const namedStockGap=evidence.inventory.results.length===1 && result?.kind==="unavailable" &&
    stockName && stockName===result.keyword && ingredientHandoffName(evidence) &&
    sanitizePublicRequestText(stockName,evidence.knowledge.products.map(product=>product.source.sourceId))===stockName;
  return [renderMixedKnowledge(evidence,wording==="legacy" ? conversational ? "current" : "original" : wording),
    namedStockGap ? ingredientCopy[evidence.locale].stockGap(stockName) : stock.customerText].join("\n\n");
}

export function renderMixedSourceReply(value:MixedSourceEvidence):string {
  const text=renderMixedSourceBody(parseMixedSourceEvidence(value),"customer");
  if([...text].length>4096)throw Error("mixed_reply_too_large");
  return text;
}

/** Pending deliveries keep the exact wording that staff approved before the copy change. */
export function matchesStoredMixedSourceReply(evidence:MixedSourceEvidence, text:string):boolean {
  if ([...text].length>4096) return false;
  if (text===renderMixedSourceReply(evidence) || text===renderMixedSourceBody(evidence,"legacy") ||
      text===renderMixedSourceBody(evidence,"legacy_customer")) return true;
  const original=[renderMixedKnowledge(evidence),renderAuthoritativeInventoryEvidence(evidence.inventory).customerText].join("\n\n");
  if (text===original) return true;
  const conversational=evidence.request.products.some(product=>product.intents.includes("ingredients"));
  return conversational && text===[renderMixedKnowledge(evidence,"previous"),
    renderInventoryItems(evidence.locale,evidence.inventory.results,true).customerText].join("\n\n");
}

export function fingerprintMixedSourceEvidence(value:MixedSourceEvidence):string {
  const parsed=parseMixedSourceEvidence(value);
  const material={schemaVersion:8,replyKind:"mixed",locale:parsed.locale,request:parsed.request,
    knowledgeFingerprint:fingerprintReplyFacts(parsed.knowledge),inventoryFingerprint:fingerprintInventoryEvidence(parsed.inventory),
    knowledgeNames:parsed.knowledgeNames,missing:parsed.missing};
  const canonical=(item:unknown):unknown=>Array.isArray(item)?item.map(canonical):item&&typeof item==="object"
    ?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b,"en")).map(([key,v])=>[key,canonical(v)])):item;
  return createHash("sha256").update(JSON.stringify(canonical(material)),"utf8").digest("hex");
}
