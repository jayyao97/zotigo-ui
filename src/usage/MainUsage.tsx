import { ArrowUpRight, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { MainDate, useMainDate } from "../MainDate";
import { systemTimeZone } from "../../shared/usageModel";
import { contextRunId, mainQuery, mainUsageRows, reviewGroups, type MainOverview } from "../../shared/mainAgent";
import { getLocale, t } from "../../shared/i18n/index";
import { useClient } from "../ClientContext";

type Rows = ReturnType<typeof mainUsageRows>;
const stages = ["inference", "execution", "subagent", "context", "review", "classifier", "compaction"] as const;
const number = (value?: number) => value === undefined ? "—" : value.toLocaleString();

function sum(rows: Rows, get: (row: Rows[number]) => number | undefined, tokens = true) {
  const values = rows.map(get).filter(value => value !== undefined);
  if (!values.length) return "—";
  const partial = values.length < rows.length || (tokens && rows.some(row => row.missing));
  return (partial ? "≥ " : "") + number(values.reduce((a, b) => a + b, 0));
}

function Overview({ rows }: { rows: Rows }) {
  return <>
    <div className="usage-overview">
      <div className="usage-stat"><span>{t("main.observed")}</span><strong>{sum(rows, r => r.cost.usage?.total_tokens)}</strong></div>
      <div className="usage-stat"><span>{t("main.reasoning")}</span><strong>{sum(rows, r => r.cost.usage?.reasoning_tokens)}</strong></div>
      <div className="usage-stat"><span>{t("main.callCount")}</span><strong>{sum(rows, r => r.cost.calls, false)}</strong></div>
      <div className="usage-stat"><span>{t("main.background")}</span><strong>{sum(rows.filter(r => r.stage === "review"), r => r.cost.usage?.total_tokens)}</strong></div>
    </div>
    <p className="usage-hint">{t("main.coverage")}</p>
    <section className="usage-subsection">
      <div className="usage-section-heading"><h2>{t("main.stages")}</h2></div>
      <div className="main-usage-table"><table>
        <thead><tr>
          <th>{t("main.stage")}</th><th>{t("main.callCount")}</th><th>{t("usage.input")}</th>
          <th>{t("usage.cacheRead")}</th><th>{t("usage.cacheWrite")}</th><th>{t("usage.output")}</th>
          <th>{t("main.inOutput")}</th><th>{t("usage.total")}</th>
        </tr></thead>
        <tbody>{stages.map(stage => {
          const group = rows.filter(row => row.stage === stage);
          if (!group.length) return null;
          return <tr key={stage}>
            <th>{t(`main.${stage}`)}</th><td>{sum(group, r => r.cost.calls, false)}</td>
            <td>{sum(group, r => r.cost.usage?.input_tokens)}</td>
            <td>{sum(group, r => r.cost.usage?.cache_read_input_tokens)}</td>
            <td>{sum(group, r => r.cost.usage?.cache_creation_input_tokens)}</td>
            <td>{sum(group, r => r.cost.usage?.output_tokens)}</td>
            <td>{sum(group, r => r.cost.usage?.reasoning_tokens)}</td>
            <td>{sum(group, r => r.cost.usage?.total_tokens)}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <p className="usage-hint">{t("main.local")}</p>
    </section>
  </>;
}

function Turn({ data, turn, rows, onOpen }: {
  data: MainOverview; turn: MainOverview["turns"][number]; rows: Rows; onOpen?: (id: string) => void;
}) {
  const contextRun = rows[0]?.stage === "context";
  const groups = reviewGroups(data.events.filter(event => (event.source ?? event.task) === turn.id));
  const title = groups.flat().map(item => item.title).join(" · ");
  return <details className="main-usage-turn">
    <summary>
      <span>{contextRun ? t("main.context") : title || turn.model || turn.id}</span>
      {turn.finished && <time>{new Date(turn.finished).toLocaleString(getLocale())}</time>}
      <strong>{t("main.count", { value: sum(rows, r => r.cost.usage?.total_tokens) })}</strong>
    </summary>
    <div>
      <p>{t("main.task", { id: turn.id })} · {turn.status === "linked" ? t("main.linked") : turn.status === "completed" ? t("main.returned") : turn.status === "failed" ? t("main.executionFailed") : t("main.executionInterrupted")}</p>
      {!!turn.contextBytes && <p>{t("main.injected", { count: Math.ceil(turn.contextBytes / 4) })}</p>}
      <p>{[turn.firstText !== undefined && t("main.first", { ms: turn.firstText }), turn.duration !== undefined && t("main.duration", { ms: turn.duration })].filter(Boolean).join(" · ")}</p>
      {rows.map(({ stage, cost, target, label, missing, failures }, index) => {
        const usage = cost.usage;
        return <div className="main-usage-line" key={index}>
          <b>{t(`main.${stage}`)}</b>
          {target && onOpen && <button type="button" onClick={() => onOpen(target)}>{label}<ArrowUpRight size={14} /></button>}
          <p>{[cost.model, cost.calls !== undefined && t("main.calls", { count: cost.calls }),
            cost.duration !== undefined && t("main.duration", { ms: cost.duration })].filter(Boolean).join(" · ")}</p>
          <p>{usage ? t("main.tokenDetail", { input: number(usage.input_tokens), output: number(usage.output_tokens),
            read: number(usage.cache_read_input_tokens), write: number(usage.cache_creation_input_tokens),
            total: number(usage.total_tokens), reasoning: number(usage.reasoning_tokens) }) : contextRun && turn.status === "interrupted" ? t("main.unknownCharge") : t("main.noUsage")}</p>
          {!(contextRun && turn.status === "interrupted") && !!(missing || failures) && <p>{t("main.missing", { missing: missing ?? 0, failures: failures ?? 0 })}</p>}
        </div>;
      })}
      {groups.map(group => <div className="main-usage-line" key={group[0].id}>
        <b>{t("main.trace", { count: group.length })}</b>
        {group.map(item => <div key={item.id}>
          <p>{item.title} · {t(`main.state.${item.state}`)}</p>
          <p>{item.version && item.task} {item.id} {item.targetTurn}</p>
          {item.started && item.fired && <p>{t("main.wait", { ms: Date.parse(item.started) - Date.parse(item.fired) })}</p>}
          {item.finished && <p>{t("main.totalTime", { ms: Date.parse(item.finished) - Date.parse(item.created) })}</p>}
        </div>)}
        {group[0].batch && <p>{t("main.batch", { retries: group[0].retries })} · {group[0].batch}</p>}
      </div>)}
    </div>
  </details>;
}

export function MainUsage({ hostName, onOpenSession }: { hostName: string; onOpenSession?: (id: string) => void }) {
  const { api } = useClient();
  const date = useMainDate();
  const { day } = date;
  const [snapshot, setSnapshot] = useState<{ day: string; data: MainOverview }>();
  const data = snapshot?.day === day ? snapshot.data : undefined;
  const [revision, refresh] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    setLoading(true);
    void api.mainOverview(mainQuery("usage", day)).then(value => {
      if (live) { setSnapshot({ day, data: value }); setError(""); }
    }, err => { if (live) setError(String(err)); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [api, revision, day]);
  const rows = data ? mainUsageRows(data, mainQuery("usage", day)) : [];
  const sources = new Map(data?.turns.map(turn => [turn.id, turn]));
  for (const run of data?.contextRuns ?? []) {
    const id = contextRunId(run);
    sources.set(id, { id, status: run.error === "interrupted" ? "interrupted" : run.error ? "failed" : "completed", finished: run.finished, model: run.model });
  }
  for (const row of rows) {
    if (!sources.has(row.source)) sources.set(row.source, { id: row.source, status: "linked" });
  }
  return <section className="usage-settings" aria-labelledby="main-usage-heading">
    <header className="usage-header">
      <div><h1 id="main-usage-heading">{t("main.usage")}</h1>
        <p>{t("usage.hostLine", { host: hostName })} · {t("main.window", { zone: systemTimeZone() })}</p>
      </div>
      <div className="main-day-picker">
      <MainDate {...date} />
      <button type="button" className="main-today" onClick={() => date.select(date.today)}>{t("main.today")}</button>
      <button type="button" className="usage-icon-button" disabled={loading} onClick={() => refresh(n => n + 1)} aria-label={t("usage.refresh")}>
        <RefreshCw size={15} className={loading ? "usage-spin" : undefined} />
      </button>
      </div>
    </header>
    {error && <p role="alert" className="usage-error">{error}</p>}
    {loading && !data && <p className="usage-muted">{t("usage.loading")}</p>}
    {data && (rows.length ? <>
      <Overview rows={rows} />
      {data.turns.some(turn => turn.contextBytes) && <p className="usage-hint">{t("main.injected", { count: data.turns.reduce((n, turn) => n + Math.ceil((turn.contextBytes ?? 0) / 4), 0) })}</p>}
      <section className="usage-subsection">
        <div className="usage-section-heading"><h2>{t("main.front")}</h2></div>
        {Array.from(sources.values(), turn => <Turn key={day + turn.id} turn={turn} data={data} rows={rows.filter(row => row.source === turn.id)} onOpen={onOpenSession} />)}
      </section>
    </> : <p className="usage-muted">{t("main.noDailyUsage")}</p>)}
  </section>;
}
