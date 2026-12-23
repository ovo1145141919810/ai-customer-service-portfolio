import {parseMixedSourceEvidence,renderMixedSourceReply,renderMixedKnowledge,mixedSourceStatus,fingerprintMixedSourceEvidence,
  type MixedSourceEvidence} from "../../product-knowledge/src/mixed-source-evidence.js";
import {fingerprintReplyFacts,fingerprintInventoryEvidence} from "../../product-knowledge/src/reply-facts.js";
import {renderAuthoritativeInventoryEvidence} from "../../inventory-agent/src/authoritative-inventory-consultation.js";
import {decideGroundedAutoReply,type GroundedAutoReplyContext} from "./grounded-auto-reply-policy.js";
import {decideAuthoritativeInventoryAutoReply} from "./authoritative-inventory-auto-policy.js";
import type {AutoReplyDecision} from "./auto-reply-policy.js";

export interface MixedSourceAutoReplyContext extends Omit<GroundedAutoReplyContext,"evidence"> {
  readonly evidence:MixedSourceEvidence;
}

export function decideMixedSourceAutoReply(context:MixedSourceAutoReplyContext):AutoReplyDecision {
  try {
    const evidence=parseMixedSourceEvidence(context.evidence),fingerprint=fingerprintMixedSourceEvidence(evidence);
    if(JSON.stringify(context.route)!==JSON.stringify(evidence.request)||context.preview.replyLanguage!==evidence.locale)
      return {kind:"human_review",reason:"route_not_eligible"};
    if(context.preview.customerText!==renderMixedSourceReply(evidence))return {kind:"human_review",reason:"invalid_customer_text"};
    if(context.preview.status!==mixedSourceStatus(evidence)||context.preview.requiresHumanApproval!==true||context.preview.delivery!=="local_only")
      return {kind:"human_review",reason:"preview_not_eligible"};
    if(context.draftFactFingerprint!==fingerprint||context.currentFactFingerprint!==fingerprint)return {kind:"human_review",reason:"stale_fingerprint"};
    if((context.preview.queriedAt??null)!==evidence.queriedAt)return {kind:"human_review",reason:"query_time_missing"};
    const knowledgeFingerprint=fingerprintReplyFacts(evidence.knowledge);
    const knowledgeStatus=evidence.knowledge.missing.includes("source_unavailable")?"human_required":
      evidence.knowledge.missing.includes("product_selection")?"clarification_required":"reply_ready";
    const knowledge=decideGroundedAutoReply({...context,evidence:evidence.knowledge,route:evidence.knowledge.request,
      preview:{status:knowledgeStatus,customerText:renderMixedKnowledge(evidence),replyLanguage:evidence.locale,requiresHumanApproval:true,delivery:"local_only"},
      draftFactFingerprint:knowledgeFingerprint,currentFactFingerprint:knowledgeFingerprint});
    if(knowledge.kind!=="automatic")return knowledge;
    const inventoryFingerprint=fingerprintInventoryEvidence(evidence.inventory);
    return decideAuthoritativeInventoryAutoReply({...context,evidence:evidence.inventory,route:evidence.inventory.request,
      preview:renderAuthoritativeInventoryEvidence(evidence.inventory),draftFactFingerprint:inventoryFingerprint,currentFactFingerprint:inventoryFingerprint});
  }catch{return {kind:"human_review",reason:"route_not_eligible"};}
}
