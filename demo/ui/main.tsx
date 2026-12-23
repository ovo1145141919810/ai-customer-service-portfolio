import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ContactBadge } from "../../apps/review-ui/src/components/ContactBadge.js";
import { cases, caseIds, languages, type CaseId, type Locale, type Command, type Snapshot, type Status } from "../cases.js";
import { Icon, Illustration, Mark, type SymbolName } from "./icons.js";
import "./styles.css";

const statusName: Record<Status, string> = {
  ready: "Ready to review", expired: "Check expired", blocked: "Identity conflict",
  review: "Missing evidence", delivered: "Delivered", assigned: "Assigned",
};
const prompts: Record<Command, [string, SymbolName]> = {
  approve: ["Approve & simulate", "up"], handoff: ["Assign to human", "hand"],
  replay: ["Replay message", "replay"], refresh: ["Refresh evidence", "reset"],
  followup: ["Ask how to use it", "arrow"], expire: ["Advance 121s", "clock"],
};
const primary = new Set<Command>(["approve", "refresh", "handoff", "followup"]);
const languageNames = {en: "English", zh: "中文", ms: "Bahasa Melayu"};
const initialStatus = {mask: "ready", invoice: "blocked", wash: "expired", cream: "review"} as const;
const finished = (status: Status) => status === "assigned" || status === "delivered";
type Entry = {snapshot: Snapshot; steps: Command[]};

function Badge({status}: {status: Status}) {
  return <span className={"badge " + status}><i/>{statusName[status]}</span>;
}

function Avatar({id}: {id: CaseId}) {
  return <span className={"avatar " + cases[id].color}><ContactBadge id={id} label={cases[id].name}/></span>;
}

function Checks({state}: {state: Snapshot}) {
  const {status, id, source} = state;
  const rows: [string, string, boolean][] = [
    ["Message ID", "First occurrence recorded", true],
    id === "invoice" ? ["Account binding", "Conflicting identity signals", false] :
      ["Source match", source?.context ? "Previous item confirmed" : "Catalogue row " + source?.row, true],
    id === "invoice" ? ["Document access", "Stopped before lookup", false] :
      id === "cream" ? ["Field coverage", "Directions are unavailable", false] :
      ["Evidence window", status === "expired" ? "Expired after 120 seconds" : "Within the 120-second limit", status !== "expired"],
  ];
  return <div className="checks">
    <h3>Safety checks</h3>
    {rows.map(([title, detail, ok]) => <div className="check-line" key={title}>
      <span className={ok ? "pass" : "attention"}><Icon name={ok ? "check" : "lock"} size={14}/></span>
      <div><strong>{title}</strong><small>{detail}</small></div>
    </div>)}
  </div>;
}

function Evidence({state}: {state: Snapshot}) {
  const {source} = state;
  return <>
    {source ? <section className="source">
      <h3>Source record</h3>
      <div className="product">
        <Illustration row={source.row}/>
        <div><small>Catalogue · {String(source.row).padStart(2, "0")}</small><strong>{source.name}</strong>
          <div className="fields">{source.fields.map(field => <span key={field}>{field}</span>)}</div>
        </div>
      </div>
      <div className="version">Document fingerprint <code>{source.version}</code></div>
    </section> : <section className="source">
      <h3>Access boundary</h3>
      <p className="notice"><Icon name="lock"/>The account could not be verified. No financial record was opened.</p>
    </section>}
    <Checks state={state}/>
  </>;
}

function Draft({state}: {state: Snapshot}) {
  const {status, draft, id} = state;
  const info: Record<Exclude<Status, "ready">, [string, string, SymbolName]> = {
    expired: ["The original check has expired", "Refresh the evidence to confirm that this reply is still accurate.", "clock"],
    blocked: ["Identity verification required", "Two identity signals conflict. Assign this request to a human before any document can be shared.", "lock"],
    review: ["The catalogue has no usage instructions", "The product is in the catalogue, but the requested detail is missing. A reviewer needs to confirm it.", "eye"],
    assigned: ["Assigned for human review", "The message is on hold. No reply or file has left this sandbox.", "hand"],
    delivered: ["Delivery simulated", id === "mask" && state.allowed.includes("followup")
      ? "Try a follow-up to check whether the conversation keeps the same product."
      : "The simulated receipt is recorded in the event log.", "receipt"],
  };
  return <>
    {status !== "ready" && <div className={"result " + status}><Icon name={info[status][2]} size={20}/>
      <div><strong>{info[status][0]}</strong><p>{info[status][1]}</p></div></div>}
    {draft && <section className={"draft " + status}>
      <div className="draft-head"><strong><Icon name="spark" size={19}/>Suggested reply</strong>
        <span>{status === "expired" ? "On hold" : "Catalogue-backed"}</span></div>
      <div className="draft-text">{draft}</div>
    </section>}
  </>;
}

async function request(id: CaseId, locale: Locale, steps: Command[]): Promise<Entry> {
  const response = await fetch("/api/replay", {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({id, locale, steps}),
  });
  if (!response.ok) throw new Error("Could not replay this action");
  return {snapshot: await response.json(), steps};
}

function App() {
  const [id, setId] = useState<CaseId>("mask");
  const [locale, setLocale] = useState<Locale>("en");
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [trace, setTrace] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [mobileInbox, setMobileInbox] = useState(false);
  const key = locale + id;
  const entry = entries[key];
  const state = entry?.snapshot;
  const selected = cases[id];
  const statusOf = (item: CaseId) => entries[locale + item]?.snapshot.status ?? initialStatus[item];
  const open = caseIds.filter(item => !finished(statusOf(item)));

  useEffect(() => {
    if (entry) return;
    let active = true;
    setError(false);
    request(id, locale, []).then(value => {
      if (active) setEntries(prev => ({...prev, [key]:value}));
    }).catch(() => { if (active) setError(true); });
    return () => {active = false;};
  }, [id, locale, entry, key, retry]);

  function select(item: CaseId) {
    setId(item);
    setTrace(false);
    setError(false);
    setMobileInbox(false);
  }
  function reset() {
    setEntries({});
    select("mask");
    setLocale("en");
    setOpenOnly(false);
    setRetry(v => v + 1);
  }
  async function act(command: Command) {
    if (!entry || busy) return;
    setBusy(true);
    setError(false);
    try {
      const next = await request(id, locale, [...entry.steps, command]);
      setEntries(prev => ({...prev, [key]: next}));
      setTrace(command === "replay");
      if (finished(next.snapshot.status)) setOpenOnly(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const mainActions = state?.allowed.filter(action => primary.has(action)) ?? [];
  const tests = state?.allowed.filter(action => !primary.has(action)) ?? [];
  const button = (command: Command, index: number) => <button key={command} disabled={busy}
    onClick={() => act(command)} className={primary.has(command) ? index === 0 ? "primary" : "secondary" : "experiment"}>
    {prompts[command][0]}<Icon name={prompts[command][1]} size={16}/></button>;

  return <>
    <header className="mast">
      <div className="brand"><Mark/>Review Desk</div><div className="mode"><i/>Local sandbox</div>
      <div className="spacer"/>
      <label className="language"><span>Conversation</span>
        <select value={locale} aria-label="Conversation language" disabled={busy}
          onChange={event => { setLocale(event.target.value as Locale); setTrace(false); setOpenOnly(false); }}>
          {languages.map(lang => <option key={lang} value={lang}>{languageNames[lang]}</option>)}
        </select><Icon name="down" size={14}/>
      </label>
      <button className="reset" onClick={reset} disabled={busy} aria-label="Reset demo"><Icon name="reset"/><span>Reset demo</span></button>
    </header>
    <main className={mobileInbox ? "show-inbox" : ""}>
      <aside className="inbox">
        <div className="inbox-heading"><h2>Inbox</h2><span>{open.length} open</span></div>
        <div className="switcher">
          <button aria-pressed={!openOnly} onClick={() => setOpenOnly(false)}>All cases</button>
          <button aria-pressed={openOnly} onClick={() => {
            setOpenOnly(true);
            if (open.length && !open.includes(id)) select(open[0]!);
          }}>Needs review</button>
        </div>
        <nav aria-label="Sample conversations">
          {(openOnly ? open : caseIds).map(item => <button className="contact" key={item} aria-current={item===id} onClick={() => select(item)} disabled={busy}>
            <Avatar id={item}/>
            <span className="summary">
              <span className="name"><strong>{cases[item].name}</strong><time>{cases[item].time}</time></span>
              <span className="snippet" lang={locale}>{cases[item][locale]}</span>
              <Badge status={statusOf(item)}/>
            </span>
          </button>)}
          {openOnly && !open.length && <p className="empty">All cases have been handled.</p>}
        </nav>
        <footer><Icon name="shield" size={20}/><div><strong>Simulation only</strong>
          <small>Fictional conversations. No live messages or account access.</small></div></footer>
      </aside>
      <article className="conversation">
        <button className="back" onClick={() => setMobileInbox(true)}>← Inbox · {caseIds.length} cases</button>
        <div className="customer"><Avatar id={id}/><div><h1>{selected.name}</h1>
          <small><Icon name="chat" size={14}/>WhatsApp <b>·</b> {selected.topic}</small></div>
          {state && <Badge status={state.status}/>}
        </div>
        {error && <div role="alert">This replay could not be loaded. <button onClick={reset}>Restart demo</button></div>}
        {state && <div className="thread" aria-live="polite">
          <div className="timeline"><span>Today · {selected.time}</span></div>
          <div className="messages" lang={locale}>
            {state.transcript.map((message,i) => <div className={"message " + message.role} key={i}>
              {message.body}
              {message.role === "desk" && <small><Icon name="receipt" size={15}/>Simulated</small>}
            </div>)}
          </div>
          <Draft state={state}/>
          {mainActions.length > 0 && <div className="actions">{mainActions.map(button)}</div>}
          {state.trace.at(-1)?.title === "Duplicate ignored" &&
            <div className="duplicate"><Icon name="shield"/> Duplicate ignored · {state.deliveries} simulated {state.deliveries === 1 ? "delivery" : "deliveries"}</div>}
          {!mainActions.length && <button className="secondary" onClick={() => {
            setEntries(prev => {const copy = {...prev}; delete copy[key]; return copy;}); setTrace(false);
          }}><Icon name="reset" size={15}/>Restart case</button>}
          <div className="footnote"><Icon name="lock" size={14}/>All actions stay on this device.</div>
        </div>}
      </article>
      <aside className="inspector">
        <div className="tabs">
          <button aria-pressed={!trace} onClick={() => setTrace(false)}>Evidence</button>
          <button aria-pressed={trace} onClick={() => setTrace(true)}>Event log <span>{state?.trace.length ?? 0}</span></button>
        </div>
        {state && <div className="inspect-body">
          {trace ? <ol className="log">{state.trace.map((event,i) =>
            <li key={i}><strong>{event.title}</strong><small>{event.detail}</small></li>)}</ol> : <Evidence state={state}/>}
          {!!tests.length && <section className="experiments"><h3>Test safeguards</h3>{tests.map(button)}</section>}
        </div>}
      </aside>
    </main>
  </>;
}
createRoot(document.getElementById("root")!).render(<App/>);
