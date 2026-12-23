import {z} from "zod";
import {parseConsultationRequest,parseEvidenceSnapshot,parseInventoryEvidenceSnapshot,
  type ConsultationRoute,type EvidenceSnapshotV2,type EvidenceSnapshotV3,type MissingKind} from "./contracts.js";
import {sanitizePublicRequestText} from "./public-text-safety.js";

export interface MixedSourceEvidence {
  readonly schemaVersion:8;
  readonly replyKind:"mixed";
  readonly locale:ConsultationRoute["replyLanguage"];
  readonly conversationVersion:number;
  readonly request:ConsultationRoute;
  readonly knowledge:EvidenceSnapshotV2;
  readonly inventory:EvidenceSnapshotV3;
  readonly knowledgeNames:readonly {readonly productId:string;readonly publicName:string}[];
  readonly missing:readonly MissingKind[];
  readonly queriedAt:string|null;
}
export type ConsultationEvidence=ReturnType<typeof parseEvidenceSnapshot>|EvidenceSnapshotV3|MixedSourceEvidence;
export function parseConsultationEvidence(value:unknown):ConsultationEvidence {
  const version=value!==null&&typeof value==="object"&&"schemaVersion" in value?value.schemaVersion:undefined;
  return version===8?parseMixedSourceEvidence(value):version===3?parseInventoryEvidenceSnapshot(value):parseEvidenceSnapshot(value);
}

export function partitionMixedRequest(value:ConsultationRoute) {
  const route=parseConsultationRequest(value);
  if(route.action!=="product_consultation"||route.needs.length!==0)throw Error("invalid_mixed_request");
  const knowledge=route.products.map(product=>({...product,intents:product.intents.filter(intent=>intent!=="inventory")})).filter(product=>product.intents.length>0);
  const inventory=route.products.filter(product=>product.intents.includes("inventory")).map(product=>({...product,intents:["inventory" as const]}));
  if(!knowledge.length||!inventory.length)throw Error("invalid_mixed_request");
  return {knowledge:parseConsultationRequest({...route,products:knowledge}) as ConsultationRoute,
    inventory:parseConsultationRequest({...route,products:inventory}) as ConsultationRoute};
}

function plain(value:unknown):boolean {
  if(value===null||typeof value!=="object")return true;
  if(!Array.isArray(value)&&Object.getPrototypeOf(value)!==Object.prototype)return false;
  if(Object.getOwnPropertySymbols(value).length)return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>!d.get&&!d.set&&plain(d.value));
}
const childKnowledge=z.unknown().transform(value=>{
  const parsed=parseEvidenceSnapshot(value);
  if(parsed.schemaVersion!==2||parsed.replyKind==="inventory"||parsed.replyKind==="mixed"||parsed.stockFingerprint!==null||parsed.queriedAt!==null)throw Error("invalid_knowledge_child");
  return parsed;
});
const childInventory=z.unknown().transform(value=>parseInventoryEvidenceSnapshot(value));
const schema=z.object({schemaVersion:z.literal(8),replyKind:z.literal("mixed"),locale:z.enum(["zh","en","ms"]),
  conversationVersion:z.number().int().positive(),request:z.unknown().transform(value=>parseConsultationRequest(value) as ConsultationRoute),
  knowledge:childKnowledge,inventory:childInventory,
  knowledgeNames:z.array(z.object({productId:z.uuid(),publicName:z.string().trim().min(1).max(300).refine(value=>!/\p{C}/u.test(value))}).strict()).max(5),
  missing:z.array(z.enum(["product_selection","public_fact","approved_translation","inventory_mapping","source_unavailable"])).max(5),
  queriedAt:z.string().datetime({offset:true}).nullable(),
}).strict();

export function parseMixedSourceEvidence(value:unknown):MixedSourceEvidence {
  if(!plain(value))throw Error("invalid_mixed_evidence");
  const parsed=schema.parse(value),parts=partitionMixedRequest(parsed.request);
  if(JSON.stringify(parts.knowledge)!==JSON.stringify(parsed.knowledge.request)||JSON.stringify(parts.inventory)!==JSON.stringify(parsed.inventory.request)||
    parsed.locale!==parsed.request.replyLanguage||parsed.locale!==parsed.knowledge.locale||parsed.locale!==parsed.inventory.locale||
    parsed.conversationVersion!==parsed.knowledge.conversationVersion||parsed.conversationVersion!==parsed.inventory.conversationVersion||
    parsed.queriedAt!==parsed.inventory.queriedAt||parsed.knowledge.products.some(product=>product.intents.includes("inventory")))throw Error("mixed_scope_mismatch");
  const missing=[...new Set([...parsed.knowledge.missing,...parsed.inventory.missing])];
  if(JSON.stringify(missing)!==JSON.stringify(parsed.missing)||parsed.knowledgeNames.length!==parsed.knowledge.products.length||
    parsed.knowledgeNames.some((name,index)=>name.productId!==parsed.knowledge.products[index]!.productId)||
    new Set(parsed.knowledgeNames.map(name=>name.productId)).size!==parsed.knowledgeNames.length)throw Error("mixed_identity_mismatch");
  const privateCodes=[...parsed.knowledge.products.map(product=>product.source.sourceId),
    ...parsed.inventory.results.flatMap(result=>result.kind==="resolved"?[result.product.productCode]:result.kind==="candidates"?result.candidates.map(candidate=>candidate.productCode):[])];
  if(parsed.knowledgeNames.some(name=>sanitizePublicRequestText(name.publicName,privateCodes)!==name.publicName)||
    [...JSON.stringify(parsed)].length>20000)throw Error("unsafe_mixed_evidence");
  return parsed;
}
