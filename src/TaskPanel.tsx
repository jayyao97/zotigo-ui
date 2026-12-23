import { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight, ChartColumn, CheckCircle2, ChevronDown, CircleAlert, CircleDashed, CircleMinus, FileCheck2, Inbox, ListChecks, MoreHorizontal, Search } from "lucide-react";
import type { ClientApi } from "../shared/clientTypes";
import { anchor, mentionTokens } from "../shared/attention";
import { TaskLabel } from "./TaskLabel";
import { t } from "../shared/i18n";
import { mainQuery, taskCards, taskHighlight, taskLabelKey, type TaskCard, type TaskDecision } from "../shared/mainAgent";
import { useMainDate } from "./MainDate";

type Client = Pick<ClientApi, "mainOverview" | "decideTask">;

export function DecisionControls({card, busy, decide}: {
  card: TaskCard; busy: boolean; decide: (action: TaskDecision) => void;
}) {
  if (!card.current || card.current.state === "cancelled") return null;
  const actions: TaskDecision[] = card.current.state === "active" ? ["complete", "close"] : ["reopen"];
  return <div className="task-decisions">
    <p>{t("panel.manage")}</p>
    {actions.map(action => <button type="button" key={action} disabled={busy} onClick={() => decide(action)}>{t(`panel.${action}`)}</button>)}
  </div>;
}

export function useDecisions(client: Partial<Pick<Client, "decideTask">>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [changed, setChanged] = useState<string>();
  useEffect(() => {
    if (!changed) return;
    const timer = window.setTimeout(() => setChanged(undefined), 8000);
    return () => window.clearTimeout(timer);
  }, [changed]);
  async function decide(card: TaskCard, action: TaskDecision) {
    if (!client.decideTask || !card.current || busy) return;
    setChanged(undefined);
    setBusy(true);
    setError("");
    try {
      await client.decideTask({task_id: card.id, task_version: card.current.version, action});
      setChanged(card.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      refresh(n => n + 1);
    }
  }
  return {busy, error, revision, decide, changed};
}

const groups = ["attention","progress","results","closed"] as const;

export function TaskPanel({client, active, selected, main, draft, onReference, onOpen, onReport, sessionTitle}: {
  client: Client; active: boolean; selected?: string; main: boolean; draft: string;
  onReference: (id: string, title: string, remove: boolean) => void;
  onOpen: (session: string) => void; onReport: (page: "board" | "usage") => void;
  sessionTitle: (id: string) => string | undefined;
}) {
  const {today} = useMainDate();
  const [data, setData] = useState<{cards: TaskCard[]; editable: boolean}>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>(["results", "closed"]);
  const [detail, show] = useState("");
  const decisions = useDecisions(client);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: number;
    async function poll() {
      try {
        if (document.hidden) return;
        const range = mainQuery("board", today, 7);
        const [board, alerts] = await Promise.all([client.mainOverview(range), client.mainOverview({view: "attention"})]);
        if (!live) return;
        // Never let a partial alert receipt replace a complete multi-session task.
        const cards = new Map(taskCards(board, range).map(c => [c.id, c]));
        for (const card of taskCards(alerts)) {
          const current = cards.get(card.id);
          if (!current || (card.current?.version ?? 0) > (current.current?.version ?? 0)) cards.set(card.id, card);
        }
        setData({cards: [...cards.values()], editable: !!board.taskActions});
        setError("");
      } catch (e) {
        if (live) setError(String(e));
      } finally {
        if (live) timer = window.setTimeout(poll, 15000);
      }
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [active, client, today, decisions.revision]);

  const filter = query.trim().toLowerCase();
  const terms = filter.split(/\s+/);
  const cards = data?.cards.filter(c => {
    const text = [c.current?.title, c.current?.goal, taskHighlight(c)?.title].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const mentioned = new Set(mentionTokens(draft).map(token => token.href));
  const chosen = data?.cards.find(c => c.id === detail);
  const changed = data?.cards.find(c => c.id === decisions.changed);
  const title = (card: TaskCard) => card.current?.title || card.current?.goal || taskHighlight(card)?.title || t("desk.task");
  function destinations(card: TaskCard) {
    const current = [...new Set(card.events.flatMap(e => e.target ? [e.target] : []))];
    return current.length ? current : card.targets ?? [];
  }
  function reference(card: TaskCard) {
    if (!card.current) return null;
    const added = main && mentioned.has(anchor({task: card.id}));
    return <button type="button" aria-pressed={added} className="task-panel-ref"
      title={added ? t("panel.remove") : t("desk.referenceTask")}
      onClick={() => onReference(card.id, title(card), added)}>
      {added ? t("desk.referenced") : main ? t("desk.reference") : t("panel.ask")}
    </button>;
  }
  return <section className="task-panel" aria-label={t("panel.tasks")}>
    {(error || decisions.error) && <p role="alert">{decisions.error || error}</p>}
    {!chosen && changed && !error && <div className="task-change" role="status">
      <span>{t("panel.updated")} · {title(changed)}</span>
      {changed.current?.state === "closed" && <button type="button" disabled={decisions.busy}
        title={t("panel.manage")} onClick={() => void decisions.decide(changed, "reopen")}>{t("panel.reopen")}</button>}
    </div>}
    <div className="task-rail" hidden={!!chosen}>
      <div className="task-panel-tools">
        <label><Search size={14}/><input type="search" aria-label={t("panel.filter")} placeholder={t("panel.filter")}
          value={query} onChange={event => setQuery(event.target.value)}/></label>
        <button type="button" aria-label={t("panel.openBoard")} title={t("panel.openBoard")} onClick={() => onReport("board")}><ListChecks size={16}/></button>
        <button type="button" aria-label={t("usage.title")} title={t("usage.title")} onClick={() => onReport("usage")}><ChartColumn size={16}/></button>
      </div>
      <small className="task-scope">{t("panel.scope")}</small>
      {!cards?.length && !error && <p role="status">{t(!cards ? "panel.loading" : filter ? "main.noMatches" : "main.noItems")}</p>}
      {groups.map(group => {
        const rows = cards?.filter(c => c.column === group);
        if (!rows?.length) return null;
        const open = !!filter || !collapsed.includes(group);
        return <div key={group} data-status={group}>
          <button type="button" className="task-group" aria-expanded={open} disabled={!!filter}
            onClick={() => setCollapsed(open ? [...collapsed, group] : collapsed.filter(g => g !== group))}>
            <ChevronDown size={13}/>{t(`main.group.${group}`)}<span>{rows.length}</span>
          </button>
          {open && rows.map(c => {
            const ids = destinations(c);
            const label = title(c);
            const statusKey = taskLabelKey(c);
            const status = t(statusKey);
            const verified = statusKey === "main.verdict.verified";
            const Icon = c.current?.completed || statusKey === "panel.autoDone" ? CheckCircle2
              : group === "attention" ? CircleAlert : group === "progress" ? CircleDashed
              : group === "closed" ? CircleMinus : verified ? FileCheck2 : Inbox;
            const goal = c.current?.goal || label;
            const display = filter && !terms.every(term => label.toLowerCase().includes(term))
              ? [goal, taskHighlight(c)?.title].find(text => text && terms.every(term => text.toLowerCase().includes(term))) || label
              : label;
            const canComplete = data?.editable && c.current?.state === "active" && c.column !== "progress"
              && !c.events.some(e => e.state === "waiting" || e.state === "running" || e.state === "queued");
            return <div key={c.id} className="task-panel-row" data-current={selected && ids.includes(selected)}>
              <span className="task-status">
                <Icon size={15} aria-hidden />
                {canComplete && <button type="button" className="task-check" disabled={decisions.busy || !!error}
                  title={t("panel.complete")} aria-label={t("panel.complete") + " · " + label}
                  onClick={() => void decisions.decide(c,"complete")}>
                  <CheckCircle2 size={15}/>
                </button>}
              </span>
              <button type="button" className="task-go" title={goal + "\n" + status}
                onClick={() => ids.length === 1 ? onOpen(ids[0]) : show(c.id)}>
                <TaskLabel label={display} query={filter} created={c.created} status={status} compactStatus={verified}/>
              </button>
              <div className="task-row-actions">
                {reference(c)}
                <button type="button" aria-label={t("panel.more",{title: label})} title={t("main.details")} onClick={() => show(c.id)}><MoreHorizontal size={16}/></button>
              </div>
            </div>;
          })}
        </div>;
      })}
    </div>
    {chosen && <div className="task-panel-detail">
      <button type="button" onClick={() => show("")}><ArrowLeft size={15}/>{t("panel.back")}</button>
      <h3>{title(chosen)}</h3>
      <small>{t(taskLabelKey(chosen))}</small> {reference(chosen)}
      {!!destinations(chosen).length && <h4>{t("panel.allTargets")}</h4>}
      {destinations(chosen).map(id => <button type="button" className="task-destination" key={id} onClick={() => onOpen(id)}>
        {sessionTitle(id) || chosen.events.find(e => e.target === id)?.title || id}<ArrowUpRight size={14}/></button>)}
      {data?.editable && <DecisionControls card={chosen} busy={decisions.busy || !!error} decide={action => void decisions.decide(chosen,action)}/>}
      {chosen.current?.goal !== title(chosen) && <p>{chosen.current?.goal}</p>}
      {chosen.current?.acceptance && <><h4>{t("main.criteria")}</h4><p>{chosen.current.acceptance}</p></>}
      {chosen.events.map(e => e.summary && <p key={e.id}>{e.summary}</p>)}
    </div>}
  </section>;
}
