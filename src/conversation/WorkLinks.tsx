import { PreviewText, TaskRequirements, TaskSummary, useFoldableProse } from "../TaskContent";
import { messageTimestamp } from "./messageTimestamp";
import { useTaskOverview } from "../useTaskOverview";
import { useExpandedTasks } from "../TaskActions";
import { TaskLabel, taskListTitle } from "../TaskLabel";
import { Mark, Marker } from "./Attention";
import { dispatchIssues } from "../../shared/attention";
import { ArrowUpRight, Bell, Check, ChevronDown, ChevronRight, Clock, CircleAlert, ListChecks, MessageSquare, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ClientApi } from "../../shared/clientTypes";
import { t } from "../../shared/i18n/index";
import {
  dispatchLabel,
  dispatchRows,
  mainReport,
  relatedFilters,
  relatedPage,
  relatedQuery,
  relatedSubtitle,
  type RelatedFilter,
  type Report,
  taskDetail,
  workDetail,
  type WorkDetail,
  type WorkLink,
} from "../../shared/workLinks";
import type { DisplayItem } from "../../shared/zotigod";

export const WorkNavigation = createContext<(link: WorkLink) => void>(() => {});

// Text links use the same trailing cue in task details, receipts and previews.
export function SessionAction({label, hint, preview, onClick}: {
  label: string; hint?: string; preview?: boolean; onClick: () => void;
}) {
  const Icon = preview ? ChevronRight : ArrowUpRight;
  return <button type="button" className="work-button" title={hint}
    aria-haspopup={preview ? "dialog" : undefined} onClick={onClick}>
    <span>{label}</span><Icon size={13} strokeWidth={1.6} aria-hidden />
  </button>;
}

export function WorkButton({ to, label, compact, hint }: { to: WorkLink; label?: string; compact?: boolean; hint?: string }) {
  const show = useContext(WorkNavigation);
  const task = "task" in to;
  const preview = task || !!(to.sequence || to.through);
  const Icon = task ? ListChecks : preview ? MessageSquare : ArrowUpRight;
  const action = task ? "work.task" : to.sequence ? "work.original" : to.through ? "work.context" : "work.open";
  if (!task && !compact) return <SessionAction label={label || t(action)} hint={hint} preview={preview} onClick={() => show(to)} />;
  return (
    <button
      type="button"
      className="work-button"
      title={hint || (compact ? label || t(action) : undefined)}
      aria-haspopup={preview ? "dialog" : undefined}
      onClick={() => show(to)}
    >
      <Icon size={15} aria-hidden />
      <span className={compact ? "sr-only" : undefined}>{label || t(action)}</span>
    </button>
  );
}

function ReportMessage({ report, item, session, latest, children }: {
  report: Report; item: DisplayItem; session: string; latest?: boolean; children: ReactNode;
}) {
  const { foldable, expanded, toggle, bodyProps } = useFoldableProse(
    item, report.kind === "task" && item.content?.length === 1,
  );
  const [showSources, setShowSources] = useState(false);
  const kind = t(report.kind === "task" ? "work.report" : "work.inbox");
  const time = messageTimestamp(item.created_at);
  const sources = report.sources ?? [];

  const label = report.title ? taskListTitle(report.title) : kind;
  const description = report.title ? kind + " · " + report.title : kind;
  const heading = <>
    <Bell size={14} aria-hidden />
    <span>{label}</span>
    {foldable && <ChevronDown size={14} aria-hidden />}
  </>;
  return (
    <div className={`report-response${latest ? " is-latest" : ""}`}>
      <div className="work-report">
        {foldable ? (
          <button type="button" className="report-title" aria-expanded={expanded}
            aria-label={description} title={description}
            onClick={toggle}>{heading}</button>
        ) : <div className="report-title" title={description}>{report.title && <span className="sr-only">{kind}</span>}{heading}</div>}
        {time && <time dateTime={item.created_at} title={time.full}>{time.label}</time>}
        <div className="report-tools">
          {sources.length === 1 && <WorkButton to={sources[0]} compact />}
          {sources.length > 1 && (
            <button type="button" className="work-button" aria-expanded={showSources}
              title={t("work.sources", { count: sources.length })} onClick={() => setShowSources(!showSources)}>
              <MessageSquare size={15} aria-hidden />
              <span className="sr-only">{t("work.sources", { count: sources.length })}</span>
              <span aria-hidden>{sources.length}</span>
            </button>
          )}
          {report.task_id && <WorkButton compact to={{ task: report.task_id, version: report.version }} />}
          <Mark session={session} item={item} />
        </div>
      </div>
      {sources.length > 1 && showSources && (
        <div className="work-actions">
          {sources.map((source, i) => (
            <WorkButton key={source.session} to={source} label={t("work.source", { number: i + 1 })} />
          ))}
        </div>
      )}
      <div className="report-body foldable-prose" {...bodyProps}>
        {children}
      </div>
    </div>
  );
}

export function WorkMessage({
  session,
  items,
  children,
  latest,
}: {
  latest?: boolean;
  session: string;
  items: DisplayItem[];
  children: ReactNode;
}) {
  const item = items[0];
  const report = item && mainReport(session, item);
  const rows = dispatchRows(items);
  const marker = useContext(Marker);
  const issues = session === "sess_main_agent" ? dispatchIssues(items) : [];
  if (!report && !rows.length && !issues.length) return children;
  return (
    <>
      {report ? (
        <ReportMessage report={report} item={item} session={session} latest={latest}>{children}</ReportMessage>
      ) : children}
      {issues.map((issue) => (
        <div className="work-actions" key={issue.key}>
          <span>
            {t("desk.issue")} · {issue.error}
          </span>
          <button onClick={() => marker?.retry(issue.key)}>{t("desk.retry")}</button>
        </div>
      ))}
      {rows.map((row, index) => {
        const Status = row.status === "accepted" ? Check : row.status === "queued" ? Clock : CircleAlert;
        const status = t(`work.${row.status}`);
        return (
          <div className="work-actions dispatch-receipt" key={row.command}>
            <span className={row.status} title={status}>
              <Status size={15} aria-hidden />
              <span className={row.status === "accepted" ? "sr-only" : undefined}>{status}</span>
            </span>
            <WorkButton to={{ session: row.session }} label={dispatchLabel(index, rows.length)} />
            {row.task && <WorkButton compact to={{ task: row.task, version: row.version }} />}
          </div>
        );
      })}
    </>
  );
}

type RelatedProps = {
  client: Pick<ClientApi, "mainOverview">;
  id: string;
  revision: number;
  active?: boolean;
};

// A session can be linked to an earlier assignment. Keep its version visible
// and read-only instead of offering actions that affect the latest revision.
function RelatedAssignment({client, row}: Pick<RelatedProps, "client"> & {row: ReturnType<typeof relatedPage>["rows"][number]}) {
  const {data, error} = useTaskOverview(client, row);
  if (error || !data) return <p role="status">{t(error ? "work.unavailable" : "usage.loading")}</p>;
  if (!data.tasks?.[row.id]?.some(version => version.version === row.version)) return <p role="status">{t("work.unavailable")}</p>;
  const detail = taskDetail({task: row.id, version: row.version}, data);
  return <TaskSnapshot detail={detail} title={row.title || row.goal} />;
}

// A snapshot has already been resolved to a specific version. Reuse the
// board's presentation without fetching the current card or its actions.
function TaskSnapshot({ detail, title }: { detail: WorkDetail; title: string }) {
  const task = detail.task;
  if (!task) return null;
  const single = detail.links.length === 1 ? detail.links[0] : undefined;
  const names = [task.title, single?.title].filter(name => name && name !== title && name !== detail.heading);
  return <div className="task-inline related-detail">
    <div className="task-meta">
      <span>{task.status} · {task.version}</span>
      {single && <WorkButton to={single.to} hint={single.title} />}
    </div>
    {task.summaries.map(text => <TaskSummary key={text} text={text} />)}
    {detail.links.length > 1 && <div className="task-sources">
      {detail.links.map((link, i) => {
        const duplicate = detail.links.some(other => other.title === link.title && other.to.session !== link.to.session);
        const name = duplicate ? link.title + " · " + link.to.session : link.title;
        return <WorkButton key={i} to={link.to} hint={name} label={name || t("work.source", { number: i + 1 })} />;
      })}
    </div>}
    <TaskRequirements title={[...new Set(names)].join(" · ")} goal={detail.heading !== title ? detail.heading : undefined}
      instruction={task.instruction} acceptance={task.acceptance} />
  </div>;
}

export function RelatedTasks({client, id, revision, active = true, ...view}: RelatedProps & (
  | {open: () => void}
  | {session: string; clear: () => void; show: (link: WorkLink) => void}
)) {
  const expanded = useExpandedTasks();
  const [filter, setFilter] = useState<RelatedFilter>("open");
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<ReturnType<typeof relatedPage>>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const data = await client.mainOverview(relatedQuery(id, filter, page));
        if (!live) return;
        const next = relatedPage(data, filter, page);
        if (page > next.last) {
          setResult(undefined);
          setPage(next.last);
        } else setResult(next);
        setFailed(false);
      } catch {
        if (live) setFailed(true);
      } finally {
        pending = false;
      }
    }
    // Review can settle after the last turn event, without another session update.
    const refreshVisible = () => {
      if (!document.hidden) void refresh();
    };
    void refresh();
    const timer = window.setInterval(refreshVisible, 10000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [active, client, id, revision, filter, page, attempt]);
  function select(next: RelatedFilter, index: number) {
    if (filter === next && page === index) return;
    setResult(undefined);
    setFailed(false);
    setFilter(next);
    setPage(index);
  }
  if ("open" in view) {
    return (
      <section className="related-tasks">
        <button type="button" className="related-heading" onClick={view.open}>
          <ListChecks size={15} aria-hidden />
          <span>{t("work.related")}</span>
          <small>{failed ? t("work.unavailable") : result
            ? t("panel.openCount", {count: result.total}) : t("desk.loading")}</small>
          <ChevronRight size={14} aria-hidden />
        </button>
      </section>
    );
  }
  return (
    <section className="task-panel" aria-label={t("work.related")}>
      <div className="task-rail">
        <div className="task-panel-tools">
          <button type="button" autoFocus className="related-scope" aria-label={t("work.related") + " · " + view.session + " · " + t("panel.clearScope")}
            title={t("panel.clearScope")} onClick={view.clear}>
            <ListChecks size={15} /><span>{t("work.related")} · {view.session}</span><X size={14} />
          </button>
        </div>
        <div className="related-filters">
          {relatedFilters.map(f => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => select(f, 0)}>
              {t(`work.filter.${f}`)}
            </button>
          ))}
        </div>
        {failed && (
          <p role="alert">
            {t("work.unavailable")}{" "}
            <button type="button" onClick={() => retry(n => n + 1)}>{t("handoff.retry")}</button>
          </p>
        )}
        {!result && !failed && <p role="status">{t("desk.loading")}</p>}
        {result?.legacy && <p>{t("work.legacy")}</p>}
        {result?.total === 0 && <p>{t("work.none")}</p>}
        {result?.rows.map(row => {
          const key = row.id + "/" + row.version;
          const open = expanded.ids.includes(key);
          return <div className="task-entry" data-expanded={open} key={key}>
            <button type="button" className="task-go related-row"
              title={row.goal + "\n" + relatedSubtitle(row)} aria-expanded={open}
              onClick={() => expanded.toggle(key)}>
              <TaskLabel label={row.title || row.goal} created={row.created} expanded={open}
                status={t(`work.status.${row.relatedStatus ?? (row.state === "active" ? "unknown" : row.state)}`)} />
            </button>
            {open && <WorkNavigation.Provider value={view.show}><RelatedAssignment client={client} row={row}/></WorkNavigation.Provider>}
          </div>;
        })}
        {result && result.last > 0 && (
          <div className="related-pages">
            <button type="button" disabled={!page} onClick={() => select(filter, page - 1)}>
              {t("schedules.previousPage")}
            </button>
            <span aria-live="polite">{t("work.page", { current: page + 1, total: result.last + 1 })}</span>
            <button type="button" disabled={page >= result.last} onClick={() => select(filter, page + 1)}>
              {t("schedules.nextPage")}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function AdjacentMessage({ label, text }: { label: string; text: string }) {
  return (
    <details className="work-adjacent">
      <summary><ChevronRight size={14} aria-hidden />{label}</summary>
      <PreviewText text={text} />
    </details>
  );
}

export function WorkPreview({
  to,
  client,
  close,
  open,
  back,
}: {
  to: WorkLink;
  client: ClientApi;
  close: () => void;
  open: (session: string, sequence?: number) => void;
  back?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<WorkDetail>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const node = ref.current!;
    const opener = document.activeElement;
    node.showModal();
    let live = true;
    workDetail(to, {
      task: (task) => client.mainOverview({ view: "task", task }),
      window: (id, n) => client.getSessionItemWindow(id, n),
    }).then(
      (d) => {
        if (live) setDetail(d);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
      node.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [to, client]);
  const title = t("task" in to ? "work.task" : to.sequence ? "work.originalTitle" : "work.contextTitle");
  const fullName = detail?.task && (detail.task.title || detail.heading);
  // Older assignments may only have a long, unpunctuated goal. Keep the
  // header bounded and let TaskSnapshot show the complete text on demand.
  const name = fullName && taskListTitle(fullName);
  const taskName = name && Array.from(name).length > 48 ? Array.from(name).slice(0, 48).join("") + "…" : name;
  return (
    <dialog className="work-preview" ref={ref} onCancel={close} aria-label={title}>
      <header>
        {back && <button onClick={back}>{t("work.back")}</button>}
        {detail?.task && <ListChecks size={16} aria-hidden />}
        <strong className={detail?.task ? "task-name" : undefined} title={fullName}>{taskName || title}</strong>
        {"session" in to && <time>{detail?.heading}</time>}
        <button aria-label={t("work.close")} title={t("work.close")} onClick={close}>
          <X size={16} />
        </button>
      </header>
      <section>
        {detail?.task ? (
          <TaskSnapshot detail={detail} title={taskName || title} />
        ) : detail ? (
          <>
            {detail.before && <AdjacentMessage label={t("work.previous")} text={detail.before} />}
            {detail.paragraphs.map((p, i) => (
              <PreviewText key={i} text={p} />
            ))}
            {detail.after && <AdjacentMessage label={t("work.next")} text={detail.after} />}
          </>
        ) : (
          <p role="status">{t(failed ? "work.unavailable" : "usage.loading")}</p>
        )}
      </section>
      {"session" in to && (
        <footer>
          <SessionAction label={t("work.open")} onClick={() => open(to.session, to.sequence)} />
        </footer>
      )}
    </dialog>
  );
}
