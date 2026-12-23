import {useEffect, useRef, useState} from "react";
import type {ContactThread, ConversationInboxApi, InboxThreads} from "../api/conversation-inbox-api.js";
import {ReviewApiError} from "../api/review-api.js";
import type {InboxMessage} from "../../../../packages/conversation-inbox/src/contracts.js";

export function indexContacts(index?: InboxThreads) {
  const current = new Map<string, ContactThread>();
  const aliases = new Map<string, string>();
  const hidden = new Set(index?.suppressed);
  for (const thread of index?.threads ?? []) {
    current.set(thread.current, thread);
    for (const row of thread.history) {
      aliases.set(row.id, thread.current);
      hidden.add(row.id);
    }
  }
  return {current, aliases, hidden};
}

export type TimelineMessage = InboxMessage & {sourceConversationId?: string};
type History = {
  key: string;
  messages: TimelineMessage[];
  position: number;
  before: string | null;
  loading?: boolean;
  failed?: boolean;
};

function historyKey(thread?: ContactThread) {
  return thread?.history.length ? JSON.stringify([thread.key, thread.current, thread.history]) : "";
}

// Each archive has its own signed cursors. Keep its pages out of the active
// conversation's polling, receipt verification and reply state.
export function useContactHistory(api: ConversationInboxApi, thread?: ContactThread) {
  const key = historyKey(thread);
  const [state, setState] = useState<History>();
  const request = useRef<AbortController | null>(null);
  const page = key && state?.key === key ? state : undefined;
  async function load(previous?: History) {
    if (!api.threads || !thread || !key || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const {signal} = controller;
    const base = previous ?? {key, messages: [], position: 0, before: null};
    setState({...base, loading:true, failed:false});
    try {
      let {position, before} = base;
      const messages: TimelineMessage[] = [];
      // Short sessions share one page, so staff need not click once per archive.
      while (thread.history[position] && messages.length < 50) {
        const sourceConversationId = thread.history[position]!.id;
        const result = await api.messages(sourceConversationId, {limit:50-messages.length, ...(before ? {before} : {})}, signal);
        if (signal.aborted) return;
        messages.push(...result.items.map(row=>({...row,sourceConversationId})));
        before = result.olderCursor;
        if (before) break;
        position++;
      }
      // Ownership, retention or identity may have changed while the page was loading.
      const fresh = await api.threads(signal);
      if (signal.aborted) return;
      if (historyKey(fresh.threads.find(row=>row.current===thread.current)) !== key) {
        setState(undefined);
        return;
      }
      setState({key, messages:[...messages,...base.messages], position, before});
    } catch (error) {
      if (signal.aborted) return;
      const denied = error instanceof ReviewApiError && ["unauthorized","forbidden","not_found"].includes(error.category);
      setState(denied ? {key, messages:[], position:0, before:null, failed:true} : {...base, loading:false, failed:true});
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  useEffect(()=>{
    setState(undefined);
    if (key) void load();
    return ()=>{ request.current?.abort(); request.current = null; };
  },[api,key]);
  const cutoff = Date.now() - 60 * 86400000;
  return {
    messages: page?.messages.filter(row=>Date.parse(row.occurredAt)>cutoff) ?? [],
    more: Boolean(key && thread && (page?.position ?? 0)<thread.history.length),
    loading: page?.loading === true, failed: page?.failed === true,
    load: ()=>void load(page),
  };
}
