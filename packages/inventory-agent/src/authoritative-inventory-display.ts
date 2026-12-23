import type {ConsultationRoute, EvidenceSnapshotV3} from "../../product-knowledge/src/contracts.js";
import {normalizePublicProductName} from "../../product-knowledge/src/product-profile-resolver.js";
import {renderConversationalStock, renderCustomerInventoryReply} from "./customer-inventory-renderer.js";
import type {CustomerInventoryPreviewResponse} from "./customer-inventory-preview.js";
import type {AuthoritativeInventoryLookupResult} from "./authoritative-inventory-lookup.js";
import {PRODUCT_CANDIDATE_REPLY_PREFIXES} from "./product-conversation-context.js";

type ConsultationResult = EvidenceSnapshotV3["results"][number];

function render(result: AuthoritativeInventoryLookupResult, locale: ConsultationRoute["replyLanguage"]):
  {readonly status: CustomerInventoryPreviewResponse["status"]; readonly text: string} {
  if (result.kind === "resolved") {
    const answer = renderCustomerInventoryReply({replyLanguage: locale, queriedAt: result.queriedAt,
      items: [{kind: "resolved", productName: result.product.productName, total: result.total, uom: result.product.unit}]});
    return {status: answer.status, text: answer.customerText};
  }
  if (result.kind === "not_found") {
    const answer = renderCustomerInventoryReply({replyLanguage: locale,
      items: [{kind: "stock_record_not_found", keyword: result.keyword}]});
    return {status: answer.status, text: answer.customerText};
  }
  if (result.kind === "unavailable") {
    const answer = renderCustomerInventoryReply({replyLanguage: locale, items: [{kind: "human_required"}]});
    return {status: answer.status, text: answer.customerText};
  }
  const names = result.candidates.map(candidate => candidate.productName);
  if (names.length === 0 || names.length > 8 || new Set(names.map(normalizePublicProductName)).size !== names.length) {
    return {status: "clarification_required", text: {zh: "请提供完整产品名称和规格，以便确认具体产品。",
      en: "Please provide the full product name and specification so I can identify the product.",
      ms: "Sila berikan nama dan spesifikasi penuh supaya produk dapat dikenal pasti."}[locale]};
  }
  const more = {zh: "还有其他匹配产品，请提供更完整的产品名称或规格。",
    en: "More products matched. Please provide the full product name or specification.",
    ms: "Terdapat lagi produk sepadan. Sila berikan nama atau spesifikasi penuh."};
  return {status: "clarification_required", text: [PRODUCT_CANDIDATE_REPLY_PREFIXES[locale].candidates,
    ...names.map((name, index) => `${index + 1}. ${name}`), ...(result.hasMore ? [more[locale]] : [])].join("\n")};
}

export function renderInventoryItems(locale: ConsultationRoute["replyLanguage"], results: readonly ConsultationResult[], conversational = false) {
  const rendered = results.map(result => result.kind === "clarify"
    ? {status: "clarification_required" as const, text: {zh: "请提供完整产品名称或上一轮候选序号。",
      en: "Please provide the full product name or the number from the previous list.",
      ms: "Sila berikan nama produk penuh atau nombor daripada senarai sebelumnya."}[locale]}
    : result.kind === "resolved" && conversational
      ? {status: "reply_ready" as const, text: renderConversationalStock(locale, result.product.productName, result.total, result.product.unit, result.queriedAt)}
      : render(result, locale));
  const status: CustomerInventoryPreviewResponse["status"] = rendered.some(item => item.status === "human_required") ? "human_required" :
    rendered.some(item => item.status === "clarification_required") ? "clarification_required" : "reply_ready";
  const customerText = rendered.length === 1 ? rendered[0]!.text :
    rendered.map((item, index) => `${index + 1}. ${item.text}`).join("\n\n");
  if (customerText.length > 4096) throw new Error("unsafe_display_text");
  return {status, customerText};
}
