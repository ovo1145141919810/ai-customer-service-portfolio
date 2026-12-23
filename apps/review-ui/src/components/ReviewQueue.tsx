import { useCallback, useEffect, useRef, useState } from "react";

import {
  ReviewApiError,
  type ReviewApi,
  type ReviewDetail as ReviewDetailValue,
  type ReviewQueueItem,
  type ReplyLanguage,
} from "../api/review-api.js";
import { ReviewDetail } from "./ReviewDetail.js";
import { InternalEvidencePanel } from "./InternalEvidencePanel.js";
import { ReviewActions } from "./ReviewActions.js";
import { StatusNotice } from "./StatusNotice.js";
import type {ConfirmBindingInput,CustomerIdentitySummary} from "../../../../packages/customer-identity/src/contracts.js";
import type {WorkspaceLocale} from "../workspace-locale.js";

type QueueApi = Pick<ReviewApi, "list" | "get" | "getEvidence" | "requery" | "reject"> &
  Partial<Pick<ReviewApi, "history">> &
  Partial<Pick<ReviewApi,"customerIdentity"|"confirmCustomerBinding">> &
  Partial<Pick<ReviewApi, "approve">>;
type LoadState = "loading" | "ready" | "forbidden" | "offline" | "error";
type DetailState = "idle" | "loading" | "ready" | "forbidden" | "offline" | "error";
const QUEUE_REFRESH_INTERVAL_MS = 5_000;

const languageLabels: Readonly<Record<ReplyLanguage, string>> = {
  zh: "Chinese",
  en: "English",
  ms: "Malay",
};

function formatMalaysiaTime(value: string): string {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function loadState(error: unknown): Exclude<LoadState, "loading" | "ready"> | "unauthorized" {
  if (error instanceof ReviewApiError) {
    if (error.category === "unauthorized") return "unauthorized";
    if (error.category === "forbidden") return "forbidden";
    if (error.category === "network") return "offline";
  }
  return "error";
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}

function useNarrowLayout(): boolean {
  const query = "(max-width: 767px)";
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return narrow;
}

function queueItemFromDetail(detail: ReviewDetailValue): ReviewQueueItem {
  return Object.freeze({
    draftId: detail.draftId,
    conversationId: detail.conversationId,
    conversationVersion: detail.conversationVersion,
    customerText: detail.customerText,
    replyLanguage: detail.replyLanguage,
    previewStatus: detail.previewStatus,
    status: detail.status,
    ...(detail.queriedAt === undefined ? {} : { queriedAt: detail.queriedAt }),
    assignedTo: detail.assignedTo,
    ...(detail.legalHoldActive === undefined ? {} : { legalHoldActive: detail.legalHoldActive }),
    createdAt: detail.createdAt,
  });
}

export function ReviewQueue(props: {
  readonly locale?:WorkspaceLocale;
  readonly api: QueueApi;
  readonly approvedSendReady?: boolean;
  readonly initialDraftId?: string;
  readonly onBackToConversation?: () => void;
  readonly onUseDifferentAccount: () => void;
}) {
  const [queueState, setQueueState] = useState<LoadState>("loading");
  const [items, setItems] = useState<readonly ReviewQueueItem[]>([]);
  const [selectedDraftId, setSelectedDraftId] = useState<string>();
  const [detailState, setDetailState] = useState<DetailState>("idle");
  const [detail, setDetail] = useState<ReviewDetailValue>();
  const [targetMissing, setTargetMissing] = useState(false);
  const [queueAttempt, setQueueAttempt] = useState(0);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [evidenceResetKey, setEvidenceResetKey] = useState(0);
  const [actionNotice, setActionNotice] = useState<string>();
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const acceptedDetail = useRef<ReviewDetailValue | undefined>(undefined);
  const activeDetailIdentity = useRef<{ draftId: string; version: number } | undefined>(undefined);
  const selectedDraftIdRef = useRef<string | undefined>(undefined);
  const selectedItemRef = useRef<ReviewQueueItem | undefined>(undefined);
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const narrow = useNarrowLayout();
  const [customerIdentity,setCustomerIdentity]=useState<CustomerIdentitySummary|null>(null);
  const [identityError,setIdentityError]=useState(false);
  const identityController=useRef<AbortController|undefined>(undefined),identitySequence=useRef(0);
  const forbiddenIdentity=useRef<string|undefined>(undefined);
  const refreshIdentity=useCallback(async(id:string)=>{
    if(!props.api.customerIdentity)return;
    identityController.current?.abort();const controller=new AbortController();identityController.current=controller;
    const sequence=++identitySequence.current;
    try{const value=await props.api.customerIdentity(id,controller.signal);
      if(!controller.signal.aborted&&identitySequence.current===sequence&&selectedDraftIdRef.current===id){setCustomerIdentity(value);setIdentityError(false);}
    }catch(error){if(controller.signal.aborted||isAbort(error)||identitySequence.current!==sequence||selectedDraftIdRef.current!==id)return;
      setCustomerIdentity(null);setIdentityError(true);
      const state=loadState(error);if(state==="forbidden"||state==="unauthorized"){forbiddenIdentity.current=id;setDetailState("forbidden");}
    }
  },[props.api]);
  useEffect(()=>{forbiddenIdentity.current=undefined;setCustomerIdentity(null);setIdentityError(false);if(selectedDraftId)void refreshIdentity(selectedDraftId);return()=>{identityController.current?.abort();identitySequence.current++;};},[selectedDraftId,refreshIdentity]);

  selectedDraftIdRef.current = selectedDraftId;
  selectedItemRef.current = items.find((item) => item.draftId === selectedDraftId);
  activeDetailIdentity.current = detailState === "ready" && detail
    ? { draftId: detail.draftId, version: detail.conversationVersion }
    : undefined;

  const retryQueue = useCallback(() => setQueueAttempt((attempt) => attempt + 1), []);
  const retryDetail = useCallback(() => setDetailAttempt((attempt) => attempt + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setQueueState("loading");
    setItems([]);
    setSelectedDraftId(undefined);
    setDetail(undefined);
    setTargetMissing(false);
    setDetailState("idle");
    setActionNotice(undefined);
    setMobileDetailOpen(false);
    setEvidenceResetKey((value) => value + 1);
    acceptedDetail.current = undefined;
    void props.api.list(controller.signal).then((nextItems) => {
      if (controller.signal.aborted) return;
      const sorted = [...nextItems].sort(
        (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
      );
      setItems(sorted);
      setQueueState("ready");
      setSelectedDraftId(props.initialDraftId ?? sorted[0]?.draftId);
    }).catch((error: unknown) => {
      if (controller.signal.aborted || isAbort(error)) return;
      const nextState = loadState(error);
      if (nextState !== "unauthorized") setQueueState(nextState);
    });
    return () => controller.abort();
  }, [props.api, queueAttempt, props.initialDraftId]);

  useEffect(() => {
    if (queueState !== "ready") return;
    const controller = new AbortController();
    let refreshing = false;

    const refreshQueue = async (): Promise<void> => {
      if (refreshing || controller.signal.aborted) return;
      refreshing = true;
      try {
        const nextItems = await props.api.list(controller.signal);
        if (controller.signal.aborted) return;
        const sorted = [...nextItems].sort(
          (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
        );
        setItems(sorted);
        const currentDraftId = selectedDraftIdRef.current;
        const previousItem = selectedItemRef.current;
        const currentItem = sorted.find((item) => item.draftId === currentDraftId);
        if (currentDraftId && currentDraftId === props.initialDraftId && !currentItem) {
          activeDetailIdentity.current = undefined;
          setDetailState("loading");
          setDetailAttempt((value) => value + 1);
        } else if (!currentDraftId || !sorted.some((item) => item.draftId === currentDraftId)) {
          activeDetailIdentity.current = undefined;
          acceptedDetail.current = undefined;
          setActionNotice(undefined);
          setEvidenceResetKey((value) => value + 1);
          const replacement = sorted.find((item) => item.conversationId === previousItem?.conversationId) ?? sorted[0];
          if (replacement?.conversationId !== previousItem?.conversationId) setDetail(undefined);
          setDetailState("loading");
          setSelectedDraftId(replacement?.draftId);
        } else if (currentItem && previousItem &&
            (currentItem.conversationVersion !== previousItem.conversationVersion ||
             currentItem.customerText !== previousItem.customerText ||
             currentItem.assignedTo !== previousItem.assignedTo)) {
          activeDetailIdentity.current = undefined;
          acceptedDetail.current = undefined;
          setDetailState("loading");
          setEvidenceResetKey((value) => value + 1);
          setDetailAttempt((value) => value + 1);
        }
        if(currentDraftId&&currentItem)void refreshIdentity(currentDraftId);
      } catch (error) {
        if (controller.signal.aborted || isAbort(error)) return;
        if (loadState(error) === "forbidden") setQueueState("forbidden");
      } finally {
        refreshing = false;
      }
    };

    const interval = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void refreshQueue();
    }, QUEUE_REFRESH_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshQueue();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller.abort();
    };
  }, [props.api, queueState,refreshIdentity,props.initialDraftId]);

  useEffect(() => {
    if (!selectedDraftId) {
      setDetail(undefined);
      setDetailState("idle");
      return;
    }
    if (acceptedDetail.current?.draftId === selectedDraftId) {
      setDetail(acceptedDetail.current);
      acceptedDetail.current = undefined;
      setDetailState("ready");
      return;
    }
    const controller = new AbortController();
    setDetail((current) => current?.conversationId === selectedItemRef.current?.conversationId ? current : undefined);
    setDetailState("loading");
    void props.api.get(selectedDraftId, controller.signal).then((nextDetail) => {
      if (controller.signal.aborted||forbiddenIdentity.current===selectedDraftId) return;
      setDetail(nextDetail);
      setTargetMissing(false);
      setDetailState("ready");
    }).catch((error: unknown) => {
      if (controller.signal.aborted || isAbort(error)) return;
      if (selectedDraftId === props.initialDraftId && error instanceof ReviewApiError && error.category === "not_found") {
        setDetail(undefined);
        setTargetMissing(true);
        setDetailState("idle");
        return;
      }
      const nextState = loadState(error);
      if (nextState !== "unauthorized") setDetailState(nextState);
    });
    return () => controller.abort();
  }, [props.api, selectedDraftId, detailAttempt, props.initialDraftId]);

  const retryButton = (
    <button type="button" className="secondary-button" onClick={retryQueue}>
      Retry
    </button>
  );

  function selectDraft(draftId: string): void {
    setTargetMissing(false);
    setMobileDetailOpen(true);
    if (draftId === selectedDraftId) return;
    identityController.current?.abort();identitySequence.current++;setCustomerIdentity(null);
    activeDetailIdentity.current = undefined;
    acceptedDetail.current = undefined;
    setActionNotice(undefined);
    setEvidenceResetKey((value) => value + 1);
    setDetail(undefined);
    setDetailState("loading");
    setSelectedDraftId(draftId);
  }

  function isActiveDetail(draftId: string, version: number): boolean {
    return activeDetailIdentity.current?.draftId === draftId &&
      activeDetailIdentity.current.version === version;
  }

  function acceptRequery(
    nextDetail: ReviewDetailValue,
    changed: boolean,
    sourceDraftId: string,
    sourceVersion: number,
  ): void {
    if (!isActiveDetail(sourceDraftId, sourceVersion)) return;
    const nextItem = queueItemFromDetail(nextDetail);
    setItems((current) => current.map((item) => item.draftId === sourceDraftId ? nextItem : item));
    setActionNotice(changed
      ? "Reply changed. Review the refreshed draft."
      : "Reply refreshed.");
    if (changed) {
      acceptedDetail.current = nextDetail;
      setSelectedDraftId(nextDetail.draftId);
    } else {
      setDetail(nextDetail);
    }
  }

  function refreshAfterConflict(sourceDraftId: string, sourceVersion: number): void {
    if (!isActiveDetail(sourceDraftId, sourceVersion)) return;
    activeDetailIdentity.current = undefined;
    acceptedDetail.current = undefined;
    setQueueState("loading");
    setItems([]);
    setSelectedDraftId(undefined);
    setDetail(undefined);
    setDetailState("idle");
    setActionNotice(undefined);
    setMobileDetailOpen(false);
    setEvidenceResetKey((value) => value + 1);
    setQueueAttempt((attempt) => attempt + 1);
  }

  function forbidCurrentView(sourceDraftId: string, sourceVersion: number): void {
    if (!isActiveDetail(sourceDraftId, sourceVersion)) return;
    activeDetailIdentity.current = undefined;
    setEvidenceResetKey((value) => value + 1);
    setItems([]);
    setSelectedDraftId(undefined);
    setDetail(undefined);
    setDetailState("idle");
    setQueueState("forbidden");
    setMobileDetailOpen(false);
  }

  function removeRejected(sourceDraftId: string, sourceVersion: number): void {
    if (!isActiveDetail(sourceDraftId, sourceVersion)) return;
    if (props.initialDraftId && props.onBackToConversation) { props.onBackToConversation(); return; }
    const index = items.findIndex((item) => item.draftId === sourceDraftId);
    const remaining = items.filter((item) => item.draftId !== sourceDraftId);
    const next = remaining[index] ?? remaining[index - 1] ?? remaining[0];
    acceptedDetail.current = undefined;
    setActionNotice(undefined);
    setEvidenceResetKey((value) => value + 1);
    setItems(remaining);
    setDetail(undefined);
    setSelectedDraftId(next?.draftId);
    setMobileDetailOpen(false);
    if (!next) setDetailState("idle");
    requestAnimationFrame(() => queueHeading.current?.focus());
  }

  function removeApproved(
    sourceDraftId: string,
    sourceVersion: number,
    deliveryId: string,
  ): void {
    if (!isActiveDetail(sourceDraftId, sourceVersion)) return;
    if (props.initialDraftId && props.onBackToConversation) { props.onBackToConversation(); return; }
    const index = items.findIndex((item) => item.draftId === sourceDraftId);
    const remaining = items.filter((item) => item.draftId !== sourceDraftId);
    const next = remaining[index] ?? remaining[index - 1] ?? remaining[0];
    acceptedDetail.current = undefined;
    setActionNotice(`Queued for WhatsApp delivery. Delivery ID: ${deliveryId}`);
    setEvidenceResetKey((value) => value + 1);
    setItems(remaining);
    setDetail(undefined);
    setSelectedDraftId(next?.draftId);
    setMobileDetailOpen(false);
    if (!next) setDetailState("idle");
    requestAnimationFrame(() => queueHeading.current?.focus());
  }

  function returnToQueue(): void {
    setMobileDetailOpen(false);
    setEvidenceResetKey((value) => value + 1);
    requestAnimationFrame(() => queueHeading.current?.focus());
  }

  if (queueState === "loading") {
    return (
      <main id="review-workspace" className="review-loading" aria-busy="true" tabIndex={-1}>
        <h2>Pending review</h2>
        <p role="status">Loading reviews…</p>
      </main>
    );
  }

  if (queueState === "forbidden") {
    return (
      <main id="review-workspace" className="review-status-page" tabIndex={-1}>
        <StatusNotice
          tone="error"
          title="You do not have access to this review."
          action={(
            <button type="button" className="secondary-button" onClick={props.onUseDifferentAccount}>
              Use a different account
            </button>
          )}
        />
      </main>
    );
  }

  if (queueState === "offline") {
    return (
      <main id="review-workspace" className="review-status-page" tabIndex={-1}>
        <StatusNotice
          tone="warning"
          title="You are offline. Check your connection and try again."
          action={retryButton}
        />
      </main>
    );
  }

  if (queueState === "error") {
    return (
      <main id="review-workspace" className="review-status-page" tabIndex={-1}>
        <StatusNotice tone="error" title="Unable to load this review." action={retryButton} />
      </main>
    );
  }

  if (targetMissing) {
    return <main id="review-workspace" className="review-status-page" tabIndex={-1}>
      <StatusNotice tone="neutral" title="This review is no longer pending." />
    </main>;
  }

  if (items.length === 0 && !props.initialDraftId) {
    return (
      <main id="review-workspace" className="review-status-page" tabIndex={-1}>
        <StatusNotice
          tone="neutral"
          title="No pending reviews"
          detail={actionNotice ?? "You’re all caught up."}
        />
      </main>
    );
  }

  const showQueue = !narrow || !mobileDetailOpen;
  const showDetail = !narrow || mobileDetailOpen;
  const evidencePanel = detailState === "ready" && detail?.route.action === "inventory_search" && !detail.evidence ? (
    <InternalEvidencePanel
      api={props.api}
      draftId={detail.draftId}
      expectedVersion={detail.conversationVersion}
      resetKey={evidenceResetKey}
      onConflict={() => refreshAfterConflict(detail.draftId, detail.conversationVersion)}
      onForbidden={() => forbidCurrentView(detail.draftId, detail.conversationVersion)}
    />
  ) : null;
  const actionsRegion = detailState === "ready" && detail ? (
    <div className="review-actions-region">
      <ReviewActions
        api={props.api}
        {...(props.approvedSendReady === undefined
          ? {}
          : { approvedSendReady: props.approvedSendReady })}
        detail={detail}
        onBeforeMutation={() => setEvidenceResetKey((value) => value + 1)}
        onRequery={acceptRequery}
        onConflict={refreshAfterConflict}
        onForbidden={forbidCurrentView}
        onRejected={removeRejected}
        onApproved={removeApproved}
      />
      {actionNotice ? <p className="action-notice" role="status">{actionNotice}</p> : null}
    </div>
  ) : null;

  return (
    <main id="review-workspace" className="review-workspace" tabIndex={-1}>
      {showQueue ? <nav className="queue-panel" aria-label="Pending review queue">
        <div className="queue-heading-row">
          <div>
            <h2 ref={queueHeading} tabIndex={-1}>Pending review <span className="queue-count">{items.length}</span></h2>
            <p>Oldest first</p>
          </div>
        </div>
        <ol className="queue-list">
          {items.map((item) => (
            <li key={item.draftId}>
              <button
                type="button"
                className={item.draftId === selectedDraftId ? "queue-item queue-item-selected" : "queue-item"}
                aria-pressed={item.draftId === selectedDraftId}
                onClick={() => selectDraft(item.draftId)}
              >
                <span className="queue-item-topline">
                  <span>{languageLabels[item.replyLanguage]}</span>
                  <time dateTime={item.createdAt}>{formatMalaysiaTime(item.createdAt)}</time>
                </span>
                <span className="queue-excerpt">{item.customerText}</span>
                <span className="queue-item-bottomline">
                  <span>{item.assignedTo ? "Assigned" : "Unassigned"}</span>
                  <span className="status-pill">Pending</span>
                  {item.legalHoldActive === true ? <span className="status-pill">Legal hold</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </nav> : null}

      {showDetail ? <section className="detail-panel" aria-live="polite" aria-busy={detailState === "loading"}>
        {detailState === "ready" && detail?.legalHoldActive === true ? <p className="status-pill">Legal hold</p> : null}
        {narrow ? (
          <button type="button" className="secondary-button mobile-back-button" onClick={returnToQueue}>
            Back to pending reviews
          </button>
        ) : null}
        {detailState === "loading" ? <p role="status">Loading review…</p> : null}
        {(detailState === "ready" || detailState === "loading") && detail
          ? <ReviewDetail detail={detail} locale={props.locale??"en"} api={props.api} refreshing={detailState === "loading"} customerIdentity={customerIdentity}
            {...(detailState==="ready"&&props.api.confirmCustomerBinding?{onConfirmCustomer:async(input:ConfirmBindingInput)=>{
              try{const result=await props.api.confirmCustomerBinding!(input);if(selectedDraftIdRef.current===input.draftId)await refreshIdentity(input.draftId);return result;}
              catch(error){if(selectedDraftIdRef.current===input.draftId&&(loadState(error)==="forbidden"||loadState(error)==="unauthorized")){forbiddenIdentity.current=input.draftId;setCustomerIdentity(null);setDetailState("forbidden");}throw error;}
            }}:{})}/> : null}
        {identityError&&detailState==="ready"?<p role="alert">Customer identity unavailable. Existing associations have not been changed.</p>:null}
        {detailState === "forbidden" ? (
          <StatusNotice tone="error" title="You do not have access to this review." />
        ) : null}
        {detailState === "offline" ? (
          <StatusNotice
            tone="warning"
            title="You are offline. Check your connection and try again."
            action={<button type="button" className="secondary-button" onClick={retryDetail}>Retry</button>}
          />
        ) : null}
        {detailState === "error" ? (
          <StatusNotice
            tone="error"
            title="Unable to load this review."
            action={<button type="button" className="secondary-button" onClick={retryDetail}>Retry</button>}
          />
        ) : null}
      </section> : null}
      {showDetail && !narrow ? evidencePanel : null}
      {showDetail ? actionsRegion : null}
      {showDetail && narrow ? evidencePanel : null}
    </main>
  );
}
