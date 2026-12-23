import {z} from "zod";

const version=z.number().int().min(1).max(2147483647),revision=z.number().int().min(0).max(2147483647);
const debtor=z.string().regex(/^[1-9]\d{0,18}$/);
const status=z.enum(["registered_match","confirmation_required","unmatched","conflict","phone_pending","lookup_unavailable"]);
const reason=z.enum(["query_timeout","permission_denied","source_unavailable","malformed_source_result","region_assumed","untrusted_phone_source","cash_sale_account","shared_number","identity_conflict","binding_conflict","phone_missing","phone_invalid","result_truncated"]).nullable();
const publicHit=z.object({debtorKey:debtor,accNo:z.string().min(1).max(128),strength:z.enum(["explicit","region_assumed"]),isActive:z.enum(["T","F"]),isCashSale:z.boolean(),modifiedAt:z.iso.datetime({offset:true})}).strict();
const hit=publicHit.extend({field:z.enum(["Phone1","Phone2","Mobile","MobilePhone","DirectPhone"])}).strict();
const matchSchema=z.object({status,reason,candidates:z.array(hit).max(50),queriedAt:z.iso.datetime({offset:true}).nullable()}).strict();
export {version as identityVersionSchema,revision as identityLookupRevisionSchema,matchSchema as customerMatchSchema};
export const confirmBindingInputSchema=z.object({draftId:z.uuid(),expectedIdentityVersion:version,expectedLookupRevision:revision,debtorKey:debtor}).strict();
export const confirmConversationBindingInputSchema=z.object({conversationId:z.uuid(),expectedIdentityVersion:version,expectedLookupRevision:revision,debtorKey:debtor}).strict();
export const customerIdentitySummarySchema=z.object({status,reason,identityVersion:version,lookupRevision:revision,
  phoneOrigin:z.enum(["whatsapp_pn","whatsapp_payload","whatsapp_mapping","customer_claim","legacy_unattributed"]).nullable(),
  maskedPhone:z.string().max(32).nullable(),phoneE164:z.string().regex(/^\+[1-9]\d{6,14}$/).nullable(),queriedAt:z.iso.datetime({offset:true}).nullable(),
  candidates:z.array(publicHit).max(50),bindingStatus:z.enum(["unverified","verified","revoked"]),canConfirm:z.boolean()}).strict();
