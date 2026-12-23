import { useEffect, useRef, useState } from "react";

import {
  ReviewApiError,
  type ConversationMessage,
  type PreviewStatus,
  type ReviewApi,
  type ReviewDetail as ReviewDetailValue,
} from "../api/review-api.js";
import { PublicKnowledgeEvidencePanel } from "./PublicKnowledgeEvidencePanel.js";
import {InventoryReplyEvidencePanel} from "./InventoryReplyEvidencePanel.js";
import type {WorkspaceLocale} from "../workspace-locale.js";
import {CustomerIdentitySummary} from "./CustomerIdentitySummary.js";
import type {ConfirmBindingInput,CustomerIdentitySummary as IdentitySummary} from "../../../../packages/customer-identity/src/contracts.js";
import { isUnverifiedFactNoticeText } from "../../../../packages/auto-reply/src/unverified-fact-notice-text.js";

const previewLabels: Readonly<Record<PreviewStatus, string>> = {
  reply_ready: "Ready reply",
  clarification_required: "Needs clarification",
  human_required: "Human review required",
};

function formatMalaysiaTime(value: string): string {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function messageLabel(message: ConversationMessage): string {
  if (message.direction === "inbound") return "Customer";
  if (message.senderKind === "system" && isUnverifiedFactNoticeText(message.bodyText)) return "Verification notice sent";
  return message.senderKind === "staff" ? "Sent reply" : "Sent reply";
}

function latestCustomerMessage(detail: ReviewDetailValue): ConversationMessage {
  return {
    id: detail.draftId,
    direction: "inbound",
    senderKind: "customer",
    bodyText: detail.customerMessage,
    occurredAt: detail.createdAt,
  };
}

export function ReviewDetail(props: {
  readonly detail: ReviewDetailValue;
  readonly locale?:WorkspaceLocale;
  readonly api?: Partial<Pick<ReviewApi, "history">>;
  readonly refreshing?: boolean;
  readonly customerIdentity?:IdentitySummary|null;
  readonly onConfirmCustomer?:(input:ConfirmBindingInput)=>Promise<"confirmed"|"stale"|"binding_conflict">;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const previousScroll = useRef<{ height: number; top: number } | undefined>(undefined);
  const historyController = useRef<AbortController | undefined>(undefined);
  const olderInFlight = useRef(false);
  const retainedConversation = useRef<string | undefined>(undefined);
  const retainedHistory = useRef<{ messages: readonly ConversationMessage[]; nextOffset: number | null }>({ messages: [], nextOffset: null });
  const [messages, setMessages] = useState<readonly ConversationMessage[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [historyState, setHistoryState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  retainedHistory.current = { messages, nextOffset };
  useEffect(() => {
    heading.current?.focus();
  }, [props.detail.conversationId]);

  useEffect(() => {
    const controller = new AbortController();
    historyController.current = controller;
    olderInFlight.current = false;
    previousScroll.current = undefined;
    const continuing = retainedConversation.current === props.detail.conversationId;
    retainedConversation.current = props.detail.conversationId;
    const retained = continuing ? retainedHistory.current : { messages: [], nextOffset: null };
    const elementBefore = timeline.current;
    const wasAtBottom = !continuing || !elementBefore ||
      elementBefore.scrollHeight - elementBefore.scrollTop - elementBefore.clientHeight < 80;
    setHistoryState("loading");
    if (!continuing) { setMessages([]); setNextOffset(null); }
    const load = props.api?.history;
    if (!load) {
      setMessages([latestCustomerMessage(props.detail)]);
      setHistoryState("ready");
      return () => controller.abort();
    }
    void load(props.detail.draftId, 0, controller.signal).then((page) => {
      if (controller.signal.aborted) return;
      const fresh = page.items.length === 0 ? [latestCustomerMessage(props.detail)] : page.items;
      const merged = new Map(retained.messages.map((message) => [message.id, message]));
      const oldIds = new Set(merged.keys());
      fresh.forEach((message) => merged.set(message.id, message));
      setMessages([...merged.values()].sort((left, right) => Date.parse(left.occurredAt) - Date.parse(right.occurredAt)));
      setNextOffset(continuing && retained.messages.length > 0
        ? retained.nextOffset === null ? null : retained.nextOffset + fresh.filter((message) => !oldIds.has(message.id)).length
        : page.nextOffset);
      setHistoryState("ready");
      requestAnimationFrame(() => {
        const element = timeline.current;
        if (!controller.signal.aborted && element && wasAtBottom) element.scrollTop = element.scrollHeight;
      });
    }).catch((error: unknown) => {
      if (controller.signal.aborted ||
        (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError")) return;
      setMessages([latestCustomerMessage(props.detail)]);
      setHistoryState("error");
    });
    return () => controller.abort();
  }, [props.api, props.detail.customerMessage, props.detail.createdAt, props.detail.draftId, attempt]);

  useEffect(() => {
    const element = timeline.current;
    if (element && previousScroll.current !== undefined) {
      element.scrollTop = previousScroll.current.top + element.scrollHeight - previousScroll.current.height;
      previousScroll.current = undefined;
    }
  }, [messages]);

  async function loadOlder(): Promise<void> {
    const controller = historyController.current;
    if (!props.api?.history || !controller || controller.signal.aborted ||
        olderInFlight.current || nextOffset === null || historyState === "loading") return;
    olderInFlight.current = true;
    const element = timeline.current;
    previousScroll.current = element ? { height: element.scrollHeight, top: element.scrollTop } : undefined;
    setHistoryState("loading");
    try {
      const page = await props.api.history(props.detail.draftId, nextOffset, controller.signal);
      if (controller.signal.aborted) return;
      setMessages((current) => {
        const existingIds = new Set(current.map((message) => message.id));
        return Object.freeze([...page.items.filter((message) => !existingIds.has(message.id)), ...current]);
      });
      setNextOffset(page.nextOffset);
      setHistoryState("ready");
    } catch (error) {
      if (controller.signal.aborted) return;
      previousScroll.current = undefined;
      setHistoryState("error");
      if (error instanceof ReviewApiError && error.category === "unauthorized") return;
    } finally {
      if (historyController.current === controller) olderInFlight.current = false;
    }
  }

  return (
    <article className="review-detail" aria-labelledby="review-detail-heading">
      <div className="detail-heading-row">
        <div>
          <p className="eyebrow">Customer review</p>
          <h2 id="review-detail-heading" ref={heading} tabIndex={-1}>
            Review draft
          </h2>
        </div>
        <div className="draft-metadata" aria-label="Draft state">
          <span>Draft v{props.detail.conversationVersion}</span>
          <span className="status-pill">{previewLabels[props.detail.previewStatus]}</span>
        </div>
      </div>

      {props.customerIdentity?<CustomerIdentitySummary
        key={`${props.detail.draftId}:${props.detail.conversationVersion}:${props.refreshing}:${props.customerIdentity.identityVersion}:${props.customerIdentity.lookupRevision}:${props.customerIdentity.bindingStatus}`}
        draftId={props.detail.draftId} identity={props.customerIdentity}
        {...(props.onConfirmCustomer?{onConfirm:props.onConfirmCustomer}:{})}/>:null}
      <section className="conversation-section" aria-labelledby="conversation-heading">
        <div className="conversation-heading-row">
          <h3 id="conversation-heading">Conversation</h3>
          <span>Retained history</span>
        </div>
        <div
          ref={timeline}
          className="conversation-timeline"
          role="log"
          aria-label="Conversation"
          onScroll={(event) => {
            if (event.currentTarget.scrollTop <= 16) void loadOlder();
          }}
        >
          {nextOffset !== null ? (
            <button type="button" className="history-button" disabled={historyState === "loading"} onClick={() => void loadOlder()}>
              Load older messages
            </button>
          ) : null}
          {historyState === "loading" && messages.length === 0 ? <p role="status">Loading conversation…</p> : null}
          {historyState === "error" ? (
            <div className="history-error" role="status">
              <span>Unable to load conversation history.</span>
              <button type="button" className="history-button" onClick={() => setAttempt((value) => value + 1)}>
                Retry
              </button>
            </div>
          ) : null}
          {messages.map((message) => (
            <article
              key={message.id}
              className={message.direction === "inbound" ? "message-row message-row-inbound" : "message-row message-row-outbound"}
            >
              <div className="message-bubble">
                <span className="message-label">{messageLabel(message)}</span>
                <p className="literal-text">{message.bodyText}</p>
                <time dateTime={message.occurredAt}>{formatMalaysiaTime(message.occurredAt)}</time>
              </div>
            </article>
          ))}
          <article className="message-row message-row-draft">
            <div className="message-bubble draft-bubble">
              <span className="message-label">{props.refreshing ? "Previous draft · Refreshing · Not sendable" : "Pending approval · Not sent"}</span>
              <p className="literal-text">{props.detail.customerText}</p>
              {props.detail.queriedAt ? (
                <time dateTime={props.detail.queriedAt}>Queried at {formatMalaysiaTime(props.detail.queriedAt)}</time>
              ) : null}
            </div>
          </article>
        </div>
      </section>
      {props.detail.knowledgeEvidence ? (
        <PublicKnowledgeEvidencePanel key={props.detail.draftId + props.detail.factFingerprint} evidence={props.detail.knowledgeEvidence} />
      ) : null}
      {props.detail.evidence?.schemaVersion===3||props.detail.evidence?.schemaVersion===8?
        <InventoryReplyEvidencePanel key={"inventory-"+props.detail.draftId+props.detail.factFingerprint}
          evidence={props.detail.evidence.schemaVersion===8?props.detail.evidence.inventory:props.detail.evidence} locale={props.locale??"en"}/>:null}
    </article>
  );
}
