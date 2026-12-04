import { useEffect, useRef, useState } from "react";
import { Clock3 } from "lucide-react";
import type { ClientApi, CompletionTriggerItem } from "../../shared/clientTypes";
import { getLocale, t, type MessageKey } from "../../shared/i18n";
import { useLocale } from "../i18n";

type Trigger = CompletionTriggerItem;
type TriggerState = "pending" | "fired" | "cancelled" | "expired";

// A fired trigger becomes queued input; show where that callback is.
function stateLabel(item: Trigger, state: TriggerState): { key: MessageKey; tone: TriggerState } {
  if (state === "pending") return { key: "completionTriggers.waitingCallback", tone: "pending" };
  if (state !== "fired") return { key: `completionTriggers.${state}`, tone: state };
  switch (item.callback_state) {
    case "queued": return { key: "completionTriggers.callbackQueued", tone: "fired" };
    case "delivered": return { key: "completionTriggers.callbackDelivered", tone: "fired" };
    case "cancelled": return { key: "completionTriggers.cancelled", tone: "cancelled" };
    default: return { key: "completionTriggers.fired", tone: "fired" };
  }
}

export function CompletionTriggers({ client, sessionId, active, triggerId, focusRequest }: { client: Pick<ClientApi, "listCompletionTriggers" | "cancelCompletionTrigger">; sessionId: string; active: boolean; triggerId?: string; focusRequest?: object }) {
  useLocale();
  const [items, setItems] = useState<Trigger[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [supported, setSupported] = useState(true);
  const [revision, setRevision] = useState(0);
  const focused = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      if (inFlight || stopped) return;
      inFlight = true;
      if (timer) clearTimeout(timer);
      try {
        if (document.visibilityState === "hidden") return;
        const result = await client.listCompletionTriggers(sessionId, triggerId);
        if (!stopped) { setItems(result ?? []); setSupported(result !== null); setLoaded(true); setError(""); if (result === null) stopped = true; }
      } catch (err) { if (!stopped) { setLoaded(true); setError(err instanceof Error ? err.message : String(err)); } }
      finally { inFlight = false; if (!stopped) timer = setTimeout(() => void poll(), 5000); }
    }
    const visible = () => { if (document.visibilityState !== "hidden") void poll(); };
    void poll();
    document.addEventListener("visibilitychange", visible);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", visible); };
  }, [client, sessionId, active, revision, triggerId]);
  const focusedAvailable = items.some(item => item.id === triggerId);
  useEffect(() => {
    if (active && loaded) focused.current?.scrollIntoView?.({ block: "nearest" });
  }, [triggerId, loaded, active, focusedAvailable, focusRequest]);
  async function cancel(id: string) {
    setBusy(true); setError("");
    try { await client.cancelCompletionTrigger(sessionId, id); setItems(current => current.map(item => item.id === id ? { ...item, state: "cancelled" } : item)); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); setRevision(value => value + 1); }
  }
  return <section className="completion-panel" aria-label={t("completionTriggers.title")}>
    <h2>{t("completionTriggers.session")}<span>{items.length}</span></h2>
    {error && <p role="alert">{error}</p>}
    {!loaded ? <p role="status">{t("completionTriggers.loading")}</p> : !supported ? <p>{t("completionTriggers.unsupported")}</p> : <>
      {triggerId && !items.some(item => item.id === triggerId) && <p role="status">{t("completionTriggers.unavailable")}</p>}
      {!items.length && !triggerId && <p>{t("completionTriggers.empty")}</p>}
      {items.map(item => {
        const state: TriggerState = (item.state ?? "pending") === "pending" && Date.parse(item.expires_at) <= Date.now() ? "expired" : item.state ?? "pending";
        const label = stateLabel(item, state);
        return <article key={item.id} ref={item.id === triggerId ? focused : undefined} className={`completion-card ${item.id === triggerId ? "selected" : ""}`}>
          <header><strong>{item.title}</strong><span className={`completion-state ${label.tone}`}>{t(label.key)}</span></header>
          {item.watch_session_id && <p>{t("completionTriggers.watching", { p0: item.watch_session_id })}</p>}
          <div className="completion-followup"><span>{t("completionTriggers.followup")}</span><p>{item.on_fire}</p></div>
          <footer><small title={t("completionTriggers.expires", { p0: new Date(item.expires_at).toLocaleString(getLocale()) })}><Clock3 size={12} />{t("completionTriggers.expires", { p0: new Date(item.expires_at).toLocaleString(getLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) })}</small>
          {state === "pending" && <button type="button" className="completion-cancel" title={t("completionTriggers.cancelHelp")} disabled={busy} aria-label={t("completionTriggers.cancel", { p0: item.title })} onClick={() => void cancel(item.id)}>{t("completionTriggers.cancelAction")}</button>}</footer>
        </article>;
      })}
    </>}
  </section>;
}
