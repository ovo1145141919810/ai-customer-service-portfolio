import type {createProductConsultation,ProductConsultationContext} from "./product-consultation.js";
import type {ConsultationRoute,ModelAttemptObserver} from "./contracts.js";
import type {createAuthoritativeInventoryConsultation,AutoCountSentAnchor} from "../../inventory-agent/src/authoritative-inventory-consultation.js";
import {partitionMixedRequest,parseMixedSourceEvidence,mixedSourceStatus,renderMixedSourceReply,fingerprintMixedSourceEvidence} from "./mixed-source-evidence.js";

export function createMixedSourceConsultation(options:{
  readonly knowledge:ReturnType<typeof createProductConsultation>;
  readonly inventory:ReturnType<typeof createAuthoritativeInventoryConsultation>;
}) {
  return Object.freeze({
    async execute(route:ConsultationRoute,requestId:string,message:string,
      context:ProductConsultationContext&{readonly inventoryAnchors:readonly AutoCountSentAnchor[]},observer?:ModelAttemptObserver) {
      const parts=partitionMixedRequest(route);
      const knowledge=await options.knowledge.execute(parts.knowledge,`${requestId}:knowledge`,message,{...context,deterministicFacts:true},observer);
      const inventory=await options.inventory.execute(parts.inventory,`${requestId}:inventory`,message,{
        conversationId:context.conversationId,conversationVersion:context.conversationVersion,
        inventoryAnchors:context.inventoryAnchors,productAnchors:context.anchors,
      });
      const evidence=parseMixedSourceEvidence({schemaVersion:8,replyKind:"mixed",locale:route.replyLanguage,
        conversationVersion:context.conversationVersion,request:route,knowledge:knowledge.evidence,inventory:inventory.evidence,
        knowledgeNames:knowledge.publicProducts??[],missing:[...new Set([...knowledge.evidence.missing,...inventory.evidence.missing])],
        queriedAt:inventory.evidence.queriedAt});
      return {response:{status:mixedSourceStatus(evidence),customerText:renderMixedSourceReply(evidence),replyLanguage:evidence.locale,
        requiresHumanApproval:true as const,delivery:"local_only" as const,...(evidence.queriedAt===null?{}:{queriedAt:evidence.queriedAt})},
        evidence,factFingerprint:fingerprintMixedSourceEvidence(evidence),modelAttempts:[...knowledge.modelAttempts,...inventory.modelAttempts]};
    },
  });
}
