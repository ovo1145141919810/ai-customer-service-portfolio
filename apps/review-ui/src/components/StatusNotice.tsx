import type { ReactNode } from "react";

export function StatusNotice(props: {
  readonly tone: "warning" | "error" | "neutral";
  readonly title: string;
  readonly detail?: string;
  readonly action?: ReactNode;
}) {
  return (
    <section className={`status-notice status-notice-${props.tone}`} role="status">
      <h2>{props.title}</h2>
      {props.detail ? <p>{props.detail}</p> : null}
      {props.action ? <div className="status-action">{props.action}</div> : null}
    </section>
  );
}
