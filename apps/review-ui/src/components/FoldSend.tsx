import { useEffect, useState } from "react";
import type { ManualDelivery } from "../../../../packages/sales-workspace/src/manual-replies.js";
import type { WorkspaceLocale } from "../workspace-locale.js";
import "./FoldSend.css";

type Feedback = ManualDelivery["state"] | "ready" | "pending" | "error" | "unknown";
const sent = { en: "Sent", zh: "已发送", ms: "Dihantar" };

// React Bits FoldSend. The composer owns submission and reconciliation. Timers only animate the icon.
export function FoldSend({ disabled, onSend, feedback, locale, label, pendingLabel, status }: {
  disabled: boolean; onSend(): void; feedback: Feedback; locale: WorkspaceLocale;
  label: string; pendingLabel: string; status: string | undefined;
}) {
  const [step, setStep] = useState<"fold" | "wait" | "done" | "ready">("fold");
  const confirmed = feedback === "accepted" || feedback === "delivered" || feedback === "read";
  const active = confirmed || feedback === "pending" || feedback === "queued" || feedback === "sending";
  const stage = active ? (step === "wait" && confirmed ? "fly" : step)
    : feedback === "uncertain" ? "unknown" : feedback === "failed" || feedback === "cancelled" ? "error" : feedback;
  useEffect(() => {
    if (!active) { setStep("fold"); return; }
    if (stage !== "fold" && stage !== "fly" && stage !== "done") return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const delay = stage === "done" ? 1700 : reduce ? 0 : stage === "fold" ? 480 : 570;
    const timer = setTimeout(() => setStep(stage === "fold" ? "wait" : stage === "fly" ? "done" : "ready"), delay);
    return () => clearTimeout(timer);
  }, [active, stage]);

  const pending = stage === "fold" || stage === "wait" || stage === "fly";
  const caption = stage === "done" ? sent[locale] : pending ? status ?? pendingLabel : label;
  return <button type="button" className="primary-button fold-send" data-state={stage}
    disabled={disabled} aria-busy={pending} aria-label={caption} onClick={onSend}>
    <span className="fold-send__surface" aria-hidden="true"/>
    <span className="fold-send__tile" aria-hidden="true">
      {stage === "fly" && <svg className="fold-send__trail" viewBox="0 0 32 32">
        <path pathLength="1" d="M2 23 Q32 20 59 -25 M-6 17 Q30 14 67 -55"/>
      </svg>}
      <svg className="fold-send__paper" viewBox="0 0 32 32" strokeWidth="2.15">
        {stage === "done" ? <path pathLength="1" d="M5.5 16 L12.5 23 L26.5 9"/> :
          stage === "unknown" ? <path d="M16 4 A12 12 0 1 1 15.99 4 M16 10 V17 M16 22 v.1"/> :
          stage === "error" ? <path d="M5 11 A12 12 0 1 1 5 21 M5 4 V12 H13"/> : <>
            <path className="fold-send__wing" d="M4 12 Q2 11 4 10.4 L26 3.8 Q29 3 28 6 L21 28 Q20.4 30 19.3 28 L14 18 Q13.8 17.5 13.2 17.2 Z"/>
            <path className="fold-send__crease" d="M14 18 L27.5 4.5"/>
            <path className="fold-send__tail" d="M14 18 L14 18 L14 18" fill="currentColor" fillOpacity=".29" strokeWidth="1.45"/>
          </>}
      </svg>
    </span>
    {!pending && <span className="fold-send__label" aria-hidden="true">{caption}</span>}
  </button>;
}
