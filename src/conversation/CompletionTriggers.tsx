import { useEffect, useRef, useState, type ReactNode } from "react";
import { Clock3 } from "lucide-react";
import type { ClientApi, CompletionTriggerItem } from "../../shared/clientTypes";
import { getLocale, t, type MessageKey } from "../../shared/i18n";
import { useLocale } from "../i18n";

type Trigger = CompletionTriggerItem;
type TriggerState = "pending" | "fired" | "cancelled" | "expired";
type Tone = "waiting" | "queued" | "delivered" | "inactive";

// Finished notifications older than this are folded so schedules and live
// notifications stay in view. The record has no end time; its expiry is the
// closest bound the daemon reports.
const recentFinishedMs = 3 * 24 * 60 * 60 * 1000;

// A fired trigger becomes queued input; show where that notification is.
function stateLabel(item: Trigger, state: TriggerState): { key: MessageKey; tone: Tone } {
  if (state === "pending") return { key: item.watch_session_id ? "completionTriggers.waitingSession" : "completionTriggers.waitingCallback", tone: "waiting" };
  if (state !== "fired") return { key: `completionTriggers.${state}`, tone: "inactive" };
  switch (item.callback_state) {
    case "queued": return { key: "completionTriggers.callbackQueued", tone: "queued" };
    case "delivered": return { key: "completionTriggers.callbackDelivered", tone: "delivered" };
    case "cancelled": return { key: "completionTriggers.cancelled", tone: "inactive" };
    default: return { key: "completionTriggers.fired", tone: "delivered" };
  }
}

export function CompletionTriggers({ client, sessionId, active, triggerId, focusRequest, sessionTitle, children }: { client: Pick<ClientApi, "listCompletionTriggers" | "cancelCompletionTrigger">; sessionId: string; active: boolean; triggerId?: string; focusRequest?: object; sessionTitle?: (id: string) => string | undefined; children?: ReactNode }) {
  useLocale();
  const [items, setItems] = useState<Trigger[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [supported, setSupported] = useState(true);
  const [revision, setRevision] = useState(0);
  const [showOlder, setShowOlder] = useState(false);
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
  const labeled = items.map(item => {
    const state: TriggerState = (item.state ?? "pending") === "pending" && Date.parse(item.expires_at) <= Date.now() ? "expired" : item.state ?? "pending";
    return { item, state, label: stateLabel(item, state) };
  });
  const cutoff = Date.now() - recentFinishedMs;
  const old = ({ item, label }: (typeof labeled)[number]) => (label.tone === "delivered" || label.tone === "inactive") && item.id !== triggerId && Date.parse(item.expires_at) < cutoff;
  const hidden = showOlder ? 0 : labeled.filter(old).length;
  const visible = showOlder ? labeled : labeled.filter(entry => !old(entry));
  return <section className="completion-panel" aria-label={t("completionTriggers.title")}>
    {children}
    <h2>{t("completionTriggers.session")}<span>{visible.length}</span></h2>
    {error && <p role="alert">{error}</p>}
    {!loaded ? <p role="status">{t("completionTriggers.loading")}</p> : !supported ? <p>{t("completionTriggers.unsupported")}</p> : <>
      {triggerId && !items.some(item => item.id === triggerId) && <p role="status">{t("completionTriggers.unavailable")}</p>}
      {!items.length && !triggerId && <p>{t("completionTriggers.empty")}</p>}
      {visible.map(({ item, state, label }) => {
        return <article key={item.id} ref={item.id === triggerId ? focused : undefined} className={`completion-card ${item.id === triggerId ? "selected" : ""}`}>
          <header><strong>{item.title}</strong><span className={`completion-state ${label.tone}`}>{t(label.key)}</span></header>
          {item.watch_session_id && <p className="completion-watch" title={item.watch_session_id}>{t("completionTriggers.watching", { p0: sessionTitle?.(item.watch_session_id) || item.watch_session_id })}</p>}
          <div className="completion-followup"><span>{t("completionTriggers.followup")}</span><p>{item.on_fire}</p></div>
          <footer><small title={t("completionTriggers.expires", { p0: new Date(item.expires_at).toLocaleString(getLocale()) })}><Clock3 size={12} />{t("completionTriggers.expires", { p0: new Date(item.expires_at).toLocaleString(getLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) })}</small>
          {state === "pending" && <button type="button" className="completion-cancel" title={t("completionTriggers.cancelHelp")} disabled={busy} aria-label={t("completionTriggers.cancel", { p0: item.title })} onClick={() => void cancel(item.id)}>{t("completionTriggers.cancelAction")}</button>}</footer>
        </article>;
      })}
      {hidden > 0 && <button type="button" className="completion-show-older" onClick={() => setShowOlder(true)}>{t("completionTriggers.showOlder", { count: hidden })}</button>}
    </>}
  </section>;
}
