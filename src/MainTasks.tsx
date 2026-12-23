import { DecisionControls, useDecisions } from "./TaskPanel";
import { anchor, mentionTokens } from "../shared/attention";
import { workLink } from "../shared/workLinks";
import { Check, Quote, Archive, ArrowUpRight, Bell, CalendarDays, ChevronDown, CircleAlert, CircleDashed, Columns3, Inbox, ListFilter } from "lucide-react";
import { WorkButton } from "./conversation/WorkLinks";
import { useEffect, useRef, useState } from "react";
import type { ClientApi } from "../shared/clientTypes";
import { getLocale, t } from "../shared/i18n/index";
import { boardColumns, mainQuery, mainUsageRows, taskCards, taskHighlight, taskLabelKey, taskStatusKey, type MainEvent, type MainOverview, type TaskCard } from "../shared/mainAgent";
import { formatLongDate, systemTimeZone, todayIn } from "../shared/usageModel";
import { MainDate, useMainDate } from "./MainDate";

type BoardClient = Pick<ClientApi, "mainOverview">;
type Open = (id: string) => void;

export function TaskAlerts({ client, active }: { client: BoardClient; active: boolean }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    setCount(0);
    if (!active) return;
    let live = true;
    let timer: number;
    async function read() {
      try {
        if (!document.hidden) {
          const data = await client.mainOverview({ view: "attention" });
          if (live) setCount(taskCards(data).filter(c => c.column === "attention").length);
        }
      } catch {
        // Older daemons have no attention view.
        if (live) setCount(0);
      } finally {
        if (live) timer = window.setTimeout(read, 15000);
      }
    }
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [active, client]);
  return count ? <span className="task-alerts" role="status" aria-label={t("main.alerts", { count })}>{count}</span> : null;
}

function Receipt({ item, onOpen, hideTitle }: { item: MainEvent; onOpen: Open; hideTitle?: boolean }) {
  const target = item.target;
  return <div className="task-receipt">
    {!hideTitle && (target ? <button type="button" onClick={() => onOpen(target)}>{item.title}<ArrowUpRight size={14} aria-hidden /></button> : <strong>{item.title}</strong>)}
    {item.conversation ? <small>{t(taskStatusKey(item))}</small> : item.followup ? <small><time dateTime={item.followup.finished}>
      {t("main.followup", { time: new Date(item.followup.finished).toLocaleString(getLocale()) })}
    </time></small> : <small>{t(`main.state.${item.state}`)}{item.activity && " · " + t(`main.activity.${item.activity}`)}</small>}
    {!item.followup && item.outcome && item.outcome !== "turn_completed" && <small>{t(item.outcome === "turn_failed" ? "main.executionFailed" : "main.executionInterrupted")}</small>}
    {!item.conversation && item.verdict && <small>{t(`main.verdict.${item.verdict}`)}</small>}
    {item.summary && <p>{item.summary}</p>}
    {item.followup && <><small>{t("main.followupEvidence")}</small><p>{item.followup.evidence}</p></>}
    {item.state === "recorded" && item.error === "policy" ? <p>{t("main.policyRecorded")}</p>
      : item.error && <p role="alert">{t("main.failure", { code: item.error })}</p>}
    {target && !!(item.followup || item.targetSequence) && (
      <WorkButton to={{ session: target, sequence: item.followup?.sequence, through: item.targetSequence }} />
    )}
    {item.handoff && <details><summary>{t("main.handoff")}</summary><p>{item.handoff}</p></details>}
  </div>;
}

function TaskHistory({ client, card, onOpen }: { client: BoardClient; card: TaskCard; onOpen: Open }) {
  const [data, setData] = useState<MainOverview>();
  const [error, setError] = useState("");
  const pending = useRef<{ client: BoardClient; task: string; result: Promise<MainOverview> } | null>(null);
  useEffect(() => {
    // Each successful board poll supplies a new card. Old executions and
    // source-turn costs can finish without changing the current receipts.
    let live = true;
    if (pending.current?.client !== client || pending.current.task !== card.id) {
      const result = client.mainOverview({ view: "task", task: card.id });
      pending.current = { client, task: card.id, result };
    }
    const request = pending.current;
    void request.result.then(result => {
      if (live) { setData(result); setError(""); }
    }, err => { if (live) setError(String(err)); }).finally(() => {
      if (pending.current === request) pending.current = null;
    });
    return () => { live = false; };
  }, [client, card]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>{t("usage.loading")}</p>;
  return <>
    {data.tasks?.[card.id]?.map(v => <div key={v.version} className="task-receipt">
      <b>{t("main.version", { version: v.version })}</b>
      {v.version !== card.current?.version && <><p>{v.goal}</p>{v.acceptance && <p>{t("main.criteria")} · {v.acceptance}</p>}</>}
      {v.instruction && <p>{t("main.instruction")} · {v.instruction}</p>}
      <small>{t("main.task", { id: v.source })}</small>
      {data.events.filter(e => e.version === v.version).map(e => <div key={e.id}>
        {e.version !== card.current?.version && <Receipt item={e} onOpen={onOpen} />}
        <small>{e.source !== v.source && e.source + " · "}{e.id}</small>
        {e.targetTurn && <p>{e.target} · {e.targetTurn}</p>}
        {e.batch && <p>{e.batch}</p>}
        {e.followup && <>
          <small>{t("main.initialReview")}{e.followup.previousVerdict && " · " + t(`main.verdict.${e.followup.previousVerdict}`)}</small>
          {e.followup.previousSummary && <p>{e.followup.previousSummary}</p>}
          <small>{t("main.followupEvidence")} · {e.followup.turn} · #{e.followup.sequence}</small>
          <p>{e.followup.batch}</p>
        </>}
        {e.callback && <p>{t("main.evidence")} · {e.callback}</p>}
      </div>)}
    </div>)}
    <p>{t("main.sharedCost")}</p>
    {data.events.some(e => e.followup) && <p>{t("main.followupUsage")}</p>}
    {mainUsageRows(data).map((row, i) => <div key={i}>
      <small>{t(`main.${row.stage}`)} · {row.cost.model} · {row.cost.usage ? t("main.traceTokens", { tokens: (row.missing ? "≥ " : "") + row.cost.usage.total_tokens.toLocaleString() }) : t("main.noUsage")}</small>
      {!!(row.missing || row.failures) && <small>{t("main.missing", { missing: row.missing ?? 0, failures: row.failures ?? 0 })}</small>}
      <p>{row.source} {row.label}</p>
    </div>)}
  </>;
}

const columnIcons = { progress: CircleDashed, attention: CircleAlert, results: Inbox, closed: Archive };

type ReferenceTask = (id: string, title: string) => void;

function Task({ card, decisions, client, onOpen, byDate, onReference, referenced }: { decisions?: ReturnType<typeof useDecisions>; onReference?: ReferenceTask; referenced: boolean; card: TaskCard; client: BoardClient; onOpen: Open; byDate: boolean }) {
  const [history, setHistory] = useState(false);
  const created = new Date(card.created);
  const v = card.current;
  const item = taskHighlight(card);
  const title = v?.title || v?.goal || item?.title;
  const status = t(taskLabelKey(card));
  const preview = item?.summary || (v?.acceptance ? t("main.criteria") + " · " + v.acceptance : "");
  const target = card.events.length === 1 ? item?.target : undefined;
  const Icon = columnIcons[card.column];
  return <article className="main-review" data-column={card.column}>
    <details className="task-content">
      <summary>
        <span className="main-review-heading">
          <span><Icon size={15} aria-hidden />{byDate && <span className="sr-only">{t(`main.group.${card.column}`)}</span>}{status}</span>
          <time dateTime={card.created} title={created.toLocaleString(getLocale())}>
            {created.toLocaleString(getLocale(), { ...(byDate ? {} : { month: "short", day: "numeric" }), hour: "2-digit", minute: "2-digit" })}
          </time>
        </span>
        <span className="task-title">
          <strong>{title}</strong>
          {card.events.length > 1
            ? <span className="task-count">{t("main.trace", { count: card.events.length })}</span>
            : <span className="sr-only">{t("main.details")}</span>}
          <ChevronDown size={15} aria-hidden />
        </span>
        {preview && <span className="task-preview">{preview}</span>}
      </summary>
      {v?.title && v.title !== v.goal && <p>{v.goal}</p>}
      {decisions && <DecisionControls card={card} busy={decisions.busy} decide={action => void decisions.decide(card, action)}/>}
      {v && <small>{t("main.version", { version: v.version })}</small>}
      {v?.acceptance && <p>{t("main.criteria")} · {v.acceptance}</p>}
      {card.events.map(event => <Receipt key={event.id} item={event} onOpen={onOpen} hideTitle={card.events.length === 1 && event.title === title} />)}
    </details>
    {(v || target) && <div className="task-links">
      {target && <button type="button" aria-label={t("main.openTarget", { title: item.title })} onClick={() => onOpen(target)}>
        {t("usage.openSession")}<ArrowUpRight size={14} aria-hidden />
      </button>}
      {v && onReference && workLink(anchor({ task: v.id })) && <button type="button" disabled={referenced}
        title={t(referenced ? "desk.referenced" : "desk.referenceTask")}
        onClick={() => onReference(v.id, title || t("desk.task"))}>
        {referenced ? <Check size={14} aria-hidden /> : <Quote size={14} aria-hidden />}
        {t(referenced ? "desk.referenced" : "desk.reference")}
      </button>}
      {v && <button type="button" aria-expanded={history} onClick={() => setHistory(!history)}>
        {t("main.history")}<ChevronDown size={14} aria-hidden />
      </button>}
    </div>}
    {history && v && <div className="task-history"><TaskHistory client={client} card={card} onOpen={onOpen} /></div>}
  </article>;
}

export function MainTasks({ client, active, onOpen, draft = "", onReference }: {
  draft?: string;
  onReference?: ReferenceTask;
  client: BoardClient & Partial<Pick<ClientApi, "decideTask">>;
  active: boolean;
  onOpen: (id: string) => Promise<void>;
}) {
  const decisions = useDecisions(client);
  const date = useMainDate();
  const [days, setDays] = useState(7);
  const [alerts, setAlerts] = useState(false);
  const [byDate, setByDate] = useState(false);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");
  const [openError, setOpenError] = useState("");
  const [result, setResult] = useState<{ key: string; editable: boolean; events: TaskCard[] }>();
  const { day } = date;
  const key = alerts ? "attention" : day + "/" + days;
  const events = result?.key === key ? result.events : undefined;
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: number;
    async function poll() {
      try {
        if (!document.hidden) {
          const range = alerts ? undefined : mainQuery("board", day, days);
          const next = await client.mainOverview(range ?? { view: "attention" });
          if (live) { setResult({ key, editable: !!next.taskActions, events: taskCards(next, range) }); setError(""); }
        }
      } catch (err) {
        if (live) setError(String(err));
      } finally {
        if (live) timer = window.setTimeout(poll, 10000);
      }
    }
    setOpenError("");
    void poll();
    return () => { live = false; window.clearTimeout(timer); };
  }, [active, client, day, days, key, alerts, decisions.revision]);

  const referenced = new Set(mentionTokens(draft).map(token => token.href));
  const statusFilter = alerts ? "attention" : filter;
  const visible = (events ?? []).filter(item => !statusFilter || statusFilter === item.column);
  const columns = new Map<string, TaskCard[]>();
  if (!byDate) for (const column of boardColumns) {
    if (statusFilter ? column === statusFilter : column !== "closed" || visible.some(item => item.column === column)) columns.set(column, []);
  }
  const zone = systemTimeZone();
  for (const item of visible) {
    const group = byDate ? todayIn(zone, new Date(item.created)) : item.column;
    if (!columns.has(group)) columns.set(group, []);
    columns.get(group)!.push(item);
  }
  return <section className="main-board" aria-labelledby="board-title">
    <header>
      <div className="board-title"><h1 id="board-title">{t("main.tasks")}</h1>
        {events && <span>{t("main.taskCount", { count: visible.length })}</span>}
      </div>
      <div className="board-grouping" role="group" aria-label={t("main.groupBy")}>
        <button type="button" aria-pressed={!byDate} onClick={() => setByDate(false)}><Columns3 size={15} aria-hidden />{t("main.byStatus")}</button>
        <button type="button" aria-pressed={byDate} onClick={() => setByDate(true)}><CalendarDays size={15} aria-hidden />{t("main.byDay")}</button>
      </div>
    </header>
    <div className="main-board-filters">
      {alerts ? <span>{t("main.alertScope")}</span> : <>
        <label className="board-menu">
          <CalendarDays size={15} aria-hidden />
          <select value={days} aria-label={t("main.range")} onChange={e => { setDays(Number(e.target.value)); date.select(date.today); }}>
            <option value={1}>{t("main.single")}</option>
            <option value={7}>{t("main.week")}</option>
            <option value={30}>{t("main.month")}</option>
          </select>
          <ChevronDown size={14} aria-hidden />
        </label>
        <label className="board-menu">
          <ListFilter size={16} aria-hidden />
          <select value={filter} aria-label={t("main.statusFilter")} onChange={e => setFilter(e.target.value)}>
            <option value="">{t("main.all")}</option>
            {boardColumns.map(group => <option key={group} value={group}>{t(`main.group.${group}`)}</option>)}
          </select>
          <ChevronDown size={14} aria-hidden />
        </label>
      </>}
      <button className="board-bell" type="button" aria-pressed={alerts} onClick={() => setAlerts(!alerts)}>
        <Bell size={15} aria-hidden />{t("main.allAlerts")}
      </button>
    </div>
    {!alerts && days === 1 && <div className="board-date">
      <MainDate {...date} />
      <button type="button" className="main-today" onClick={() => date.select(date.today)}>{t("main.today")}</button>
    </div>}
    {decisions.error && <p role="alert">{decisions.error}</p>}
    {(error || openError) && <p role="alert">{error || openError}</p>}
    {!events && !error && <p className="usage-muted">{t("usage.loading")}</p>}
    {events && !error && !visible.length && <p className="board-empty" role="status">{t(alerts ? "main.noAlerts" : "main.noMatches")}</p>}
    {!!visible.length && <div className={byDate || statusFilter ? "main-days" : "main-columns"}>
      {Array.from(columns, ([group, items]) => {
        const column = group as TaskCard["column"];
        const Icon = byDate ? CalendarDays : columnIcons[column];
        return <section key={group} data-column={byDate ? undefined : column}>
          <h2><Icon size={19} aria-hidden />{byDate ? formatLongDate(group, getLocale()) : t(`main.group.${column}`)} <span>{items.length}</span></h2>
          <div>
            {items.map(item => <Task key={item.id} decisions={result?.editable && !error && client.decideTask ? decisions : undefined} byDate={byDate} client={client} card={item}
              onReference={onReference} referenced={referenced.has(anchor({ task: item.id }))}
              onOpen={id => void onOpen(id).catch(err => setOpenError(String(err)))} />)}
            {!items.length && <p>{t("main.noItems")}</p>}
          </div>
        </section>;
      })}
    </div>}
  </section>;
}
