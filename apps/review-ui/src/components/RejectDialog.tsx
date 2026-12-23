import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

const COMMENT_LIMIT = 1_000;

export function RejectDialog(props: {
  readonly version: number;
  readonly pending: boolean;
  readonly error?: string;
  readonly onCancel: () => void;
  readonly onConfirm: (comment?: string) => void;
}) {
  const [comment, setComment] = useState("");
  const dialog = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  function submit(event: FormEvent): void {
    event.preventDefault();
    if (props.pending) return;
    const value = comment.trim();
    props.onConfirm(value.length === 0 ? undefined : value);
  }

  function keyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.key === "Escape" && !props.pending) {
      event.preventDefault();
      props.onCancel();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled), textarea:not(:disabled)") ?? [],
    );
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="dialog-backdrop">
      <section
        ref={dialog}
        className="reject-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reject-dialog-heading"
        aria-describedby="reject-dialog-copy"
        aria-busy={props.pending}
        onKeyDown={keyDown}
      >
        <div className="dialog-heading-row">
          <h2 id="reject-dialog-heading" ref={heading} tabIndex={-1}>
            Switch to human handling?
          </h2>
          <button
            type="button"
            className="dialog-close"
            onClick={props.onCancel}
            disabled={props.pending}
            aria-label="Close reject dialog"
          >
            Close
          </button>
        </div>
        <p id="reject-dialog-copy">
          This will reject draft v{props.version} and move the conversation to human handling. The customer will not receive this draft.
        </p>
        <form onSubmit={submit}>
          <div className="comment-label-row">
            <label htmlFor="reject-comment">Internal comment (optional)</label>
            <span>{comment.length} / {COMMENT_LIMIT}</span>
          </div>
          <textarea
            id="reject-comment"
            value={comment}
            maxLength={COMMENT_LIMIT}
            disabled={props.pending}
            aria-describedby={props.error ? "reject-dialog-error" : undefined}
            onChange={(event) => setComment(event.currentTarget.value)}
          />
          {props.error ? <p id="reject-dialog-error" className="form-error" role="alert">{props.error}</p> : null}
          <div className="dialog-actions">
            <button type="button" className="secondary-button" onClick={props.onCancel} disabled={props.pending}>
              Cancel
            </button>
            <button type="submit" className="danger-button" disabled={props.pending}>
              Reject draft &amp; switch to human
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
