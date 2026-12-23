import { useEffect, useState } from "react";
import type { GovernanceApi } from "../api/governance-api.js";

export function ConversationHoldIndicator(props: { api: Pick<GovernanceApi, "conversationHold">; conversationId: string }) {
  const [value, setValue] = useState<{ api: typeof props.api; id: string; held: boolean }>();
  useEffect(() => {
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined, running = false;
    setValue(undefined);
    const read = async () => {
      if (running || controller.signal.aborted || document.visibilityState === "hidden") return;
      running = true;
      try {
        const result = await props.api.conversationHold(props.conversationId, controller.signal);
        if (!controller.signal.aborted) setValue(result.conversationId === props.conversationId
          ? { api: props.api, id: result.conversationId, held: result.legalHoldActive } : undefined);
      } catch { if (!controller.signal.aborted) setValue(undefined); }
      finally { running = false; if (!controller.signal.aborted) timer = setTimeout(() => void read(), 30_000); }
    };
    const wake = () => { clearTimeout(timer); void read(); };
    void read(); document.addEventListener("visibilitychange", wake); window.addEventListener("online", wake);
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake); };
  }, [props.api, props.conversationId]);
  return value?.id !== props.conversationId || value.api !== props.api ? <p className="inbox-message-meta">Hold status unavailable</p>
    : value.held ? <p className="status-pill">Legal hold</p> : null;
}
