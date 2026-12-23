import { useEffect, useRef, useState } from "react";

import {
  ReviewApiError,
  type ReviewApi,
  type ReviewDetail,
} from "../api/review-api.js";
import { RejectDialog } from "./RejectDialog.js";

type ActionApi = Pick<ReviewApi, "requery" | "reject"> &
  Partial<Pick<ReviewApi, "approve" | "get">>;
type Operation = "idle" | "requery" | "reject" | "approve" | "locked";

function operationError(error: unknown, operation: "requery" | "reject" | "approve"): string {
  if (error instanceof ReviewApiError && error.category === "network") {
    return "You are offline. Check your connection and try again.";
  }
  if (operation === "requery") return "Reply could not be refreshed.";
  if (operation === "approve") {
    return "Approval was not queued. No WhatsApp message was sent.";
  }
  return "Unable to switch to human handling.";
}

export function ReviewActions(props: {
  readonly api: ActionApi;
  readonly approvedSendReady?: boolean;
  readonly detail: ReviewDetail;
  readonly onBeforeMutation: () => void;
  readonly onRequery: (
    detail: ReviewDetail,
    changed: boolean,
    sourceDraftId: string,
    sourceVersion: number,
  ) => void;
  readonly onConflict: (sourceDraftId: string, sourceVersion: number) => void;
  readonly onForbidden: (sourceDraftId: string, sourceVersion: number) => void;
  readonly onRejected: (sourceDraftId: string, sourceVersion: number) => void;
  readonly onApproved?: (
    sourceDraftId: string,
    sourceVersion: number,
    deliveryId: string,
  ) => void;
}) {
  const [operation, setOperation] = useState<Operation>("idle");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const inFlight = useRef(false);
  const rejectTrigger = useRef<HTMLButtonElement>(null);
  const approveTrigger = useRef<HTMLButtonElement>(null);
  const approveHeading = useRef<HTMLHeadingElement>(null);
  const approvalIdentity = useRef<string | undefined>(undefined);
  const identity = JSON.stringify([props.detail.conversationId, props.detail.draftId,
    props.detail.conversationVersion, props.detail.factFingerprint, props.detail.customerText, props.detail.queriedAt]);
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;

  useEffect(() => {
    generation.current += 1;
    inFlight.current = false;
    setOperation("idle");
    setDialogOpen(false);
    setApproveDialogOpen(false);
    approvalIdentity.current = undefined;
    setNotice(undefined);
    setError(undefined);
    return () => {
      generation.current += 1;
      inFlight.current = false;
    };
  }, [identity, props.approvedSendReady]);

  useEffect(() => {
    if (approveDialogOpen) approveHeading.current?.focus();
  }, [approveDialogOpen]);

  function begin(nextOperation: "requery" | "reject" | "approve"): number | undefined {
    if (inFlight.current || operation === "locked") return undefined;
    inFlight.current = true;
    setOperation(nextOperation);
    setNotice(undefined);
    setError(undefined);
    props.onBeforeMutation();
    return generation.current;
  }

  function isCurrent(token: number): boolean {
    return token === generation.current;
  }

  function finish(token: number): void {
    if (!isCurrent(token)) return;
    inFlight.current = false;
    setOperation("idle");
  }

  function handleKnownError(
    caught: unknown,
    token: number,
    action: "requery" | "reject" | "approve",
  ): void {
    if (!isCurrent(token)) return;
    if (caught instanceof ReviewApiError && caught.category === "conflict") {
      inFlight.current = false;
      setOperation("locked");
      setDialogOpen(false);
      setApproveDialogOpen(false);
      setError(undefined);
      setNotice("This review is no longer current. Refreshing the queue…");
      props.onConflict(props.detail.draftId, props.detail.conversationVersion);
      return;
    }
    if (caught instanceof ReviewApiError &&
        (caught.category === "forbidden" || caught.category === "unauthorized")) {
      inFlight.current = false;
      setOperation("locked");
      setDialogOpen(false);
      setApproveDialogOpen(false);
      setError(undefined);
      props.onForbidden(props.detail.draftId, props.detail.conversationVersion);
      return;
    }
    setError(operationError(caught, action));
    finish(token);
  }

  async function requery(): Promise<void> {
    const token = begin("requery");
    if (token === undefined) return;
    try {
      const refreshed = await props.api.requery(
        props.detail.draftId,
        props.detail.conversationVersion,
      );
      if (!isCurrent(token)) return;
      const changed = refreshed.draftId !== props.detail.draftId;
      props.onRequery(
        refreshed,
        changed,
        props.detail.draftId,
        props.detail.conversationVersion,
      );
      finish(token);
    } catch (caught) {
      handleKnownError(caught, token, "requery");
    }
  }

  async function reject(comment?: string): Promise<void> {
    const token = begin("reject");
    if (token === undefined) return;
    try {
      await props.api.reject(
        props.detail.draftId,
        props.detail.conversationVersion,
        comment,
      );
      if (!isCurrent(token)) return;
      inFlight.current = false;
      setDialogOpen(false);
      setOperation("idle");
      props.onRejected(props.detail.draftId, props.detail.conversationVersion);
    } catch (caught) {
      handleKnownError(caught, token, "reject");
    }
  }

  async function approve(): Promise<void> {
    if (!props.approvedSendReady || !props.api.approve || !props.api.get ||
        approvalIdentity.current !== currentIdentity.current) return;
    const token = begin("approve");
    if (token === undefined) return;
    try {
      const result = await props.api.approve(
        props.detail.draftId,
        props.detail.conversationVersion,
      );
      if (!isCurrent(token)) return;
      if (result.status === "stale") {
        const replacement = await props.api.get(result.replacementDraftId);
        if (!isCurrent(token)) return;
        setApproveDialogOpen(false);
        props.onRequery(
          replacement,
          true,
          props.detail.draftId,
          props.detail.conversationVersion,
        );
        finish(token);
        return;
      }
      inFlight.current = false;
      setApproveDialogOpen(false);
      setOperation("locked");
      props.onApproved?.(
        props.detail.draftId,
        props.detail.conversationVersion,
        result.deliveryId,
      );
    } catch (caught) {
      handleKnownError(caught, token, "approve");
    }
  }

  function closeDialog(): void {
    if (operation === "reject") return;
    setDialogOpen(false);
    setError(undefined);
    queueMicrotask(() => rejectTrigger.current?.focus());
  }

  const pending = operation === "requery" || operation === "reject" || operation === "approve";
  const disabled = pending || operation === "locked";
  const replyKind = props.detail.knowledgeEvidence?.replyKind ?? props.detail.evidence?.replyKind;
  const inventoryReply = replyKind === "inventory" ||
    (replyKind === undefined && props.detail.route.action === "inventory_search");
  const productReply = replyKind === "knowledge" || replyKind === "mixed" ||
    (replyKind === undefined && props.detail.route.action === "product_consultation");
  function closeApproval(): void {
    if (operation === "approve") return;
    setApproveDialogOpen(false);
    approvalIdentity.current = undefined;
    queueMicrotask(() => approveTrigger.current?.focus());
  }

  return (
    <section className="review-actions" aria-label="Review actions" aria-busy={pending}>
      <div className="review-action-buttons">
        <button type="button" className="primary-outline-button" disabled={disabled} onClick={() => void requery()}>
          {inventoryReply
            ? (operation === "requery" ? "Re-querying current stock…" : "Re-query current stock")
            : (operation === "requery" ? "Refreshing reply…" : productReply ? "Refresh product reply" : "Refresh reply")}
        </button>
        <button
          ref={rejectTrigger}
          type="button"
          className="secondary-button"
          disabled={disabled}
          onClick={() => {
            setError(undefined);
            setDialogOpen(true);
          }}
        >
          Reject &amp; switch to human
        </button>
        {props.approvedSendReady && props.api.approve && props.api.get ? (
          <button
            ref={approveTrigger}
            type="button"
            className="primary-outline-button"
            disabled={disabled}
            onClick={() => {
              setError(undefined);
              approvalIdentity.current = currentIdentity.current;
              setApproveDialogOpen(true);
            }}
          >
            Approve &amp; send
          </button>
        ) : null}
      </div>
      {notice ? <p className="action-notice" role="status">{notice}</p> : null}
      {error && !dialogOpen && !approveDialogOpen
        ? <p className="form-error" role="alert">{error}</p>
        : null}
      {dialogOpen ? (
        <RejectDialog
          version={props.detail.conversationVersion}
          pending={operation === "reject"}
          {...(error === undefined ? {} : { error })}
          onCancel={closeDialog}
          onConfirm={(comment) => void reject(comment)}
        />
      ) : null}
      {approveDialogOpen ? (
        <div className="dialog-backdrop">
          <section
            className="reject-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="approve-dialog-heading"
            aria-busy={operation === "approve"}
            onKeyDown={(event) => {
              if (event.key === "Escape") { event.preventDefault(); closeApproval(); }
              if (event.key !== "Tab") return;
              const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
              const first = buttons[0], last = buttons.at(-1);
              if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
              else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
            }}
          >
            <div className="dialog-heading-row">
              <h2 id="approve-dialog-heading" ref={approveHeading} tabIndex={-1}>
                Approve and queue WhatsApp reply?
              </h2>
              <button
                type="button"
                className="dialog-close"
                disabled={operation === "approve"}
                onClick={closeApproval}
              >
                Close
              </button>
            </div>
            <p>{productReply
              ? "Published facts, source mappings and any requested stock will be checked before queuing. The reviewed wording and original query time are preserved."
              : inventoryReply
              ? "A fresh inventory check will run before this reply can enter the send queue."
              : "A fresh reply check will run before this reply can enter the send queue."}</p>
            <blockquote aria-label="Customer-safe reply">{props.detail.customerText}</blockquote>
            {props.detail.queriedAt ? <p>Original query time: {props.detail.queriedAt}</p> : null}
            {error ? <p className="form-error" role="alert">{error}</p> : null}
            <div className="dialog-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={operation === "approve"}
                onClick={closeApproval}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-outline-button"
                disabled={operation === "approve" || approvalIdentity.current !== identity || !props.approvedSendReady}
                onClick={() => void approve()}
              >
                Confirm &amp; queue for WhatsApp
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
