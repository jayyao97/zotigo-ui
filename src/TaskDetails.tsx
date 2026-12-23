import { useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import type { ClientApi } from "../shared/clientTypes";
import { getLocale, t } from "../shared/i18n";
import { mainUsageRows, taskStatusKey, taskLabelKey, type MainEvent, type MainOverview, type TaskCard } from "../shared/mainAgent";
import { useTaskOverview } from "./useTaskOverview";
import { WorkButton } from "./conversation/WorkLinks";
import { completeCard, targetLabels, taskTitle, type TaskNavigation } from "./TaskActions";

type BoardClient = Pick<ClientApi, "mainOverview">;
type Open = TaskNavigation["onOpen"];

function Disclosure({ label, children, meta }: { label: string; children: React.ReactNode; meta?: React.ReactNode }) {
  return <details className="task-disclosure">
    <summary><ChevronDown size={14} aria-hidden/>{label}{meta}</summary>
    <div>{children}</div>
  </details>;
}

function Receipt({ item, onOpen, title, session, status, single }: {
  item: MainEvent; onOpen: Open; title?: string; session?: string; status?: string; single?: boolean;
}) {
  const {target, followup} = item;
  const label = t(taskStatusKey(item));
  const name = session || (target && !title ? item.title : undefined);
  const preview = target && (followup || item.targetSequence) ? (
    <WorkButton to={{ session: target, sequence: followup?.sequence, through: item.targetSequence }} />
  ) : null;
  const link = target && name && <button type="button" onClick={() => onOpen(target)}>
    {name}<ArrowUpRight size={14} aria-hidden/>
  </button>;
  const finished = followup && new Date(followup.finished);
  const reviewed = finished && t("main.followup", { time: finished.toLocaleString(getLocale()) });
  const outcome = label !== status && <small>{label}</small>;
  return <div className="task-receipt">
    {!single && (link || preview) && <div className="task-sources">{link}{preview}{outcome}</div>}
    {item.title !== title && item.title !== name && !(single && item.handoff) && <strong>{item.title}</strong>}
    {(single || (!link && !preview)) && outcome}
    {!item.conversation && item.verdict && label !== t(`main.verdict.${item.verdict}`) && <small>{t(`main.verdict.${item.verdict}`)}</small>}
    {item.summary && <p>{item.summary}</p>}
    {item.state === "recorded" && item.error === "policy" ? <p>{t("main.policyRecorded")}</p>
      : item.error && <p role="alert">{t("main.failure", { code: item.error })}</p>}
    {single && (preview || link) && <div className="task-sources">{preview}{link}</div>}
    {followup && finished && <Disclosure label={t("main.followupEvidence")} meta={
      <time dateTime={followup.finished} title={reviewed}>
        {finished.toLocaleString(getLocale(), {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"})}
      </time>
    }>
      <small>{reviewed}</small>
      <p>{followup.evidence}</p>
    </Disclosure>}
    {!single && item.handoff && <Disclosure label={t("main.handoff")}><p>{item.handoff}</p></Disclosure>}
  </div>;
}

function TaskHistory({ data, card, onOpen }: { data: MainOverview; card: TaskCard; onOpen: Open }) {
  return <>
    {data.tasks?.[card.id]?.map(v => <div key={v.version} className="task-receipt">
      <b>{t("main.version", { version: v.version })}</b>
      {v.version !== card.current?.version && <><p>{v.goal}</p>{v.acceptance && <p>{t("main.criteria")} · {v.acceptance}</p>}</>}
      {v.instruction && <p>{t("main.instruction")} · {v.instruction}</p>}
      <small>{t("main.task", { id: v.source })}</small>
      {data.events.filter(e => e.task === card.id && e.version === v.version).map(e => <div key={e.id}>
        {!card.events.some(event => event.id === e.id) && <Receipt item={e} onOpen={onOpen} />}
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

export function TaskDetails({ card, client, partial, onOpen, sessionTitle }: TaskNavigation & {
  card: TaskCard; client: BoardClient; partial?: boolean;
}) {
  const [history, setHistory] = useState(false);
  const v = card.current;
  const {data, error} = useTaskOverview(client, card, !!v && (history || !!partial));
  const full = partial && data && !error ? completeCard(card, data) : undefined;
  const visible = full ?? card;
  const targets = targetLabels(visible, sessionTitle);
  const single = visible.events.length === 1 ? visible.events[0] : undefined;
  const goal = v?.title && v.title !== v.goal ? v.goal : undefined;
  const handoff = single?.handoff;
  const acceptance = v?.acceptance;
  const requirements = !!(goal || handoff);
  const section = acceptance
    ? (requirements ? "panel.requirements" : "main.criteria")
    : (handoff ? "main.handoff" : "panel.goal");
  return <div className="task-inline">
    {partial && v && !full && !error && <p role="status">{t(data ? "work.unavailable" : "usage.loading")}</p>}
    {visible.events.map(event => <Receipt key={event.id} item={event} onOpen={onOpen}
      title={taskTitle(card)} single={!!single} status={single ? t(taskLabelKey(card)) : undefined}
      session={targets.find(target => target.id === event.target)?.label}/>)}
    {targets.length > 0 && !visible.events.some(event => event.target) && <div className="task-sources">
      {targets.map(({id, label}) => <button type="button" key={id} onClick={() => onOpen(id)}>
        {label}<ArrowUpRight size={14} aria-hidden/>
      </button>)}
    </div>}
    {(requirements || acceptance) && <Disclosure label={t(section)}>
      {handoff && single.title !== taskTitle(card) && single.title !== goal && <b>{single.title}</b>}
      {goal && goal !== handoff && <p>{goal}</p>}
      {handoff && <p>{handoff}</p>}
      {acceptance && <p>{requirements && <b>{t("main.criteria")} · </b>}{acceptance}</p>}
    </Disclosure>}
    {v && <>
      <button type="button" className="task-history-toggle" aria-expanded={history} onClick={() => setHistory(!history)}>
        <ChevronDown size={14} aria-hidden/>{t("main.history")}
      </button>
      {error && (history || partial) && <p role="alert">{error}</p>}
      {history && !error && <div className="task-history">
        {data ? <TaskHistory data={data} card={visible} onOpen={onOpen}/> : t("usage.loading")}
      </div>}
    </>}
  </div>;
}
