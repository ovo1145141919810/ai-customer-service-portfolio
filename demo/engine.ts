import { normalizeMessageUpsert } from "../packages/whatsapp-connector/src/normalize-message.js";
import { InMemoryAppRepository } from "../packages/messaging/src/in-memory-app-repository.js";
import { classifyCustomerMatch } from "../packages/customer-identity/src/match.js";
import { loadWorkbookCatalogue, validateWorkbookCatalogueEvidence } from "../packages/product-knowledge/src/workbook-catalogue.js";
import { type CatalogueIntent, type CatalogueEvidence } from "../packages/product-knowledge/src/workbook-catalogue-contracts.js";
import { cases, followup, type Locale, type CaseId, type Snapshot, type Command } from "./cases.js";

// Only the four fixtures in cases.ts are accepted. A request rebuilds a
// disposable trace from scratch, so replaying it cannot contact a recipient.
export async function runCase(id: CaseId, locale: Locale, steps: readonly Command[]): Promise<Snapshot> {
  const repo = new InMemoryAppRepository();
  const catalogue = loadWorkbookCatalogue("");
  if (!catalogue) throw new Error("Invalid sample catalogue");
  const state: Snapshot = {
    id, status: "ready", transcript: [], draft: "", trace: [], allowed: [], deliveries: 0,
  };
  function log(title: string, detail: string) { state.trace.push({title, detail}); }
  let now = Date.parse("2025-01-01T" + cases[id].time + ":00Z");
  let expiredOnce = false;
  let evidence: CatalogueEvidence | undefined;
  let deliveryId: string | undefined;
  let replayed = false;
  let turn = 0;

  function message() {
    const text = turn === 0 ? cases[id][locale] : followup[locale];
    const [event] = normalizeMessageUpsert({
      type: "notify", messages: [{
        key: {id: "fixture-" + id + "-" + turn, fromMe: false, remoteJid: "12025550100@s.whatsapp.net"},
        messageTimestamp: Math.floor(now / 1000), message: {conversation: text},
      }],
    });
    if (!event) throw new Error("Fixture did not pass the inbound contract");
    return event;
  }

  function check() {
    if (!evidence || evidence.text !== state.draft) throw new Error("Unbound draft");
    return validateWorkbookCatalogueEvidence(evidence, "", new Date(now)).status === "valid";
  }

  async function receive() {
    const event = message();
    replayed = false;
    expiredOnce = false;
    state.transcript.push({role: "customer", body: event.bodyText});
    log("Message normalised", "Private text event · turn " + (turn + 1));
    if (id === "invoice") {
      const match = classifyCustomerMatch({
        phone: {state: "pending", reason: "conflicting_evidence"}, hits: [],
        complete: true, failure: null, bindingConflict: false, queriedAt: new Date(now).toISOString(),
      });
      log("Identity check", match.reason ?? match.status);
      if (match.status !== "conflict") throw new Error("Expected conflicting fixture");
      state.status = "blocked";
      log("Attachment withheld", "No document lookup or delivery was attempted.");
      return;
    }

    const anchor = turn && evidence
      ? {row: evidence.document.row, sourceSha256: evidence.sourceSha256} : undefined;
    const found = await catalogue!.retrieve(event.bodyText, anchor);
    const document = anchor ? found.activeProduct : found.candidates[0];
    if (!document) throw new Error("Missing sample reference");
    const requested: CatalogueIntent[] = turn || id === "cream" ? ["usage"]
      : id === "wash" ? ["ingredients"] : ["recommendation", "ingredients"];
    const answer = catalogue!.renderReply({locale, selections: [{document, requested}]});
    if (!answer) throw new Error("Reply could not be verified");
    evidence = catalogue!.evidence({
      row: document.row, requested, text: answer.text, locale,
      conversationVersion: turn + 1, checkedAt: new Date(now).toISOString(),
    });
    state.source = {
      name: document.publicName, row: document.row, context: Boolean(anchor),
      fields: requested.map(field => field === "recommendation" ? "benefits" : field),
      version: evidence.documentHash.slice(0, 8),
    };
    log(anchor ? "Same product resolved" : "Catalogue matched", document.publicName + " · row " + document.row);
    if (evidence.missing.length) {
      state.status = "review";
      log("Evidence incomplete", "Missing " + evidence.missing.join(", ") + ". No sendable draft was queued.");
      return;
    }
    state.draft = answer.text;
    const saved = await repo.registerInbound(event, state.draft);
    if (saved.kind !== "queued") throw new Error("Unexpected duplicate");
    deliveryId = saved.delivery.id;
    state.status = "ready";
    log("Draft bound to source", "Content and source fingerprints recorded.");
  }

  function allowed(): Command[] {
    if (state.status === "assigned") return [];
    if (state.status === "blocked" || state.status === "review") return ["handoff"];
    const result: Command[] = [];
    if (state.status === "ready") {
      result.push("approve", "handoff");
      if (!expiredOnce) result.push("expire");
    }
    if (state.status === "expired") result.push("refresh", "handoff");
    if (state.status === "delivered" && id === "mask" && !turn) result.push("followup");
    if (!replayed) result.push("replay");
    return result;
  }

  function expire() {
    expiredOnce = true;
    now += 121_000;
    if (check()) throw new Error("An expired proof was accepted");
    state.status = "expired";
    log("Source check expired", "121 seconds elapsed. The send window is 120 seconds.");
  }

  await receive();
  if (id === "wash") expire();
  for (const step of steps) {
    if (!allowed().includes(step)) throw new Error("Invalid transition");
    switch (step) {
      case "handoff":
        state.status = "assigned";
        state.draft = "";
        log("Assigned to a reviewer", "Simulated handoff. No message or attachment was sent.");
        break;
      case "expire": expire(); break;
      case "refresh": {
        if (!evidence) throw new Error("Missing prior proof");
        const doc = catalogue.getDocument(evidence.document.row);
        if (!doc) throw new Error("Source removed");
        const reply = catalogue.renderReply({locale, selections: [{document: doc, requested: evidence.requested}]});
        if (!reply || reply.text !== state.draft) throw new Error("Draft requires a new review");
        evidence = catalogue.evidence({
          row: doc.row, requested: evidence.requested, text: reply.text, locale,
          conversationVersion: turn + 1, checkedAt: new Date(now).toISOString(),
        });
        if (!check()) throw new Error("New proof failed");
        state.status = "ready";
        log("Source refreshed", "The current facts still match the draft. A new check was recorded.");
        break;
      }
      case "replay": {
        const count = repo.snapshot().deliveries.length;
        const result = await repo.registerInbound(message(), state.draft);
        if (result.kind !== "duplicate" || count !== repo.snapshot().deliveries.length) throw new Error("Duplicate accepted");
        replayed = true;
        log("Duplicate ignored", "The repeated inbound ID did not create another delivery.");
        break;
      }
      case "followup":
        turn++;
        now += 15_000;
        await receive();
        break;
      case "approve": {
        if (!deliveryId || !check()) throw new Error("Delivery blocked");
        log("Pre-send check passed", "Revalidated the draft, document and age of the evidence.");
        await repo.markSending(deliveryId);
        const providerMessageId = "simulated-" + id + "-" + turn;
        await repo.applySendResult(deliveryId, {state: "accepted", providerMessageId});
        await repo.applyDeliveryUpdate({deliveryId, state: "delivered", providerMessageId});
        state.transcript.push({role: "desk", body: state.draft});
        state.status = "delivered";
        state.draft = "";
        log("Simulated delivery", "Queued → sending → accepted → delivered. No external request.");
        break;
      }
    }
  }
  state.deliveries = repo.snapshot().deliveries.filter(item => item.state === "delivered").length;
  state.allowed = allowed();
  return state;
}
