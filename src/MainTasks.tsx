import { TaskActions, useDecisions, useExpandedTasks, type TaskNavigation } from "./TaskActions";
import { TaskDetails } from "./TaskDetails";
import { anchor, mentionTokens } from "../shared/attention";
import { Archive, Bell, CalendarDays, ChevronDown, CircleAlert, CircleDashed, Columns3, Inbox, ListFilter } from "lucide-react";
import { useEffect, useState } from "react";
import type { ClientApi } from "../shared/clientTypes";
import { getLocale, t } from "../shared/i18n/index";
import { boardColumns, mainQuery, taskCards, taskHighlight, taskLabelKey, type TaskCard } from "../shared/mainAgent";
import { formatLongDate, systemTimeZone, todayIn } from "../shared/usageModel";
import { MainDate, useMainDate } from "./MainDate";

type BoardClient = Pick<ClientApi, "mainOverview">;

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

const columnIcons = { progress: CircleDashed, attention: CircleAlert, results: Inbox, closed: Archive };

type ReferenceTask = (id: string, title: string) => void;

function Task({ card, expanded, toggle, sessionTitle, decisions, client, onOpen, byDate, onReference, referenced, alerts }: TaskNavigation & {
  expanded: boolean; toggle: () => void; decisions?: ReturnType<typeof useDecisions>;
  onReference?: ReferenceTask; referenced: boolean; card: TaskCard;
  client: BoardClient; byDate: boolean; alerts: boolean;
}) {
  const created = new Date(card.created);
  const v = card.current;
  const item = taskHighlight(card);
  const title = v?.title || v?.goal || item?.title;
  const status = t(taskLabelKey(card));
  const preview = item?.summary || (v?.acceptance ? t("main.criteria") + " · " + v.acceptance : "");
  const Icon = columnIcons[card.column];
  return <article className="main-review" data-column={card.column}>
    <details className="task-content" open={expanded}>
      <summary onClick={event => { event.preventDefault(); toggle(); }}>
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
      {expanded && <TaskDetails key={v?.version} card={card} partial={alerts && !!v} client={client} sessionTitle={sessionTitle} onOpen={onOpen}/>}
    </details>
    <div className="task-links">
      <TaskActions card={card} alertClient={alerts ? client : undefined} decisions={decisions} sessionTitle={sessionTitle} onOpen={onOpen}
        referenced={referenced} onReference={onReference}/>
    </div>
  </article>;
}

export function MainTasks({ client, active, onOpen, draft = "", onReference, sessionTitle }: {
  sessionTitle?: TaskNavigation["sessionTitle"];
  draft?: string;
  onReference?: ReferenceTask;
  client: BoardClient & Partial<Pick<ClientApi, "decideTask">>;
  active: boolean;
  onOpen: (id: string) => Promise<void>;
}) {
  const decisions = useDecisions(client);
  const expanded = useExpandedTasks();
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
            {items.map(item => <Task key={item.id} alerts={alerts} decisions={result?.editable && !error && client.decideTask ? decisions : undefined} byDate={byDate} client={client} card={item}
              sessionTitle={sessionTitle} expanded={expanded.ids.includes(item.id)} toggle={() => expanded.toggle(item.id)}
              onReference={onReference} referenced={referenced.has(anchor({ task: item.id }))}
              onOpen={id => void onOpen(id).catch(err => setOpenError(String(err)))} />)}
            {!items.length && <p>{t("main.noItems")}</p>}
          </div>
        </section>;
      })}
    </div>}
  </section>;
}
