import { useTaskOverview } from "../useTaskOverview";
import { useExpandedTasks } from "../TaskActions";
import { TaskLabel } from "../TaskLabel";
import { Mark, Marker } from "./Attention";
import { dispatchIssues } from "../../shared/attention";
import { ArrowUpRight, Bell, ChevronRight, ListChecks, MessageSquareText, X } from "lucide-react";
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
  reportTime,
  taskDetail,
  workDetail,
  type WorkDetail,
  type WorkLink,
} from "../../shared/workLinks";
import type { DisplayItem } from "../../shared/zotigod";

export const WorkNavigation = createContext<(link: WorkLink) => void>(() => {});

export function WorkButton({ to, label }: { to: WorkLink; label?: string }) {
  const show = useContext(WorkNavigation);
  const task = "task" in to;
  const preview = task || !!(to.sequence || to.through);
  const Icon = task ? ListChecks : preview ? MessageSquareText : ArrowUpRight;
  const action = task ? "work.task" : to.sequence ? "work.original" : to.through ? "work.context" : "work.open";
  return (
    <button
      type="button"
      className="work-button"
      aria-haspopup={preview ? "dialog" : undefined}
      onClick={() => show(to)}
    >
      <Icon size={15} aria-hidden />
      {label || t(action)}
    </button>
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
  const sources = report?.sources ?? [];
  const links = sources.length > 0 || !!report?.task_id;
  const mark = <Mark session={session} item={item} />;
  return (
    <>
      {report ? (
        <div className={`report-response${latest ? " is-latest" : ""}`}>
          <div className="timeline-divider work-report">
            <Bell size={14} aria-hidden />
            {t(report.kind === "task" ? "work.report" : "work.inbox")}
            {report.title && (
              <span className="report-title" title={report.title}>
                {report.title}
              </span>
            )}
            <time dateTime={item.created_at}>{reportTime(item)}</time>
            {!links && mark}
          </div>
          {children}
          {links && (
            <div className="work-actions">
              {sources.map((s, i) => (
                <WorkButton
                  key={s.session}
                  to={s}
                  label={sources.length > 1 ? t("work.source", { number: i + 1 }) : undefined}
                />
              ))}
              {report.task_id && <WorkButton to={{ task: report.task_id, version: report.version }} />}
              {mark}
            </div>
          )}
        </div>
      ) : (
        children
      )}
      {issues.map((issue) => (
        <div className="work-actions" key={issue.key}>
          <span>
            {t("desk.issue")} · {issue.error}
          </span>
          <button onClick={() => marker?.retry(issue.key)}>{t("desk.retry")}</button>
        </div>
      ))}
      {rows.map((row, index) => (
        <div className="work-actions" key={row.command}>
          <WorkButton to={{ session: row.session }} label={dispatchLabel(index, rows.length)} />
          <span>{t(`work.${row.status}`)}</span>
          {row.task && <WorkButton to={{ task: row.task, version: row.version }} />}
        </div>
      ))}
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
  return <div className="task-inline related-detail">
    {detail.heading !== row.title && row.title && <p>{detail.heading}</p>}
    {detail.paragraphs.map((line, i) => <p key={i}>{line}</p>)}
    {detail.links.map((link, i) => {
      const duplicate = detail.links.some(other => other.title === link.title && other.to.session !== link.to.session);
      return <WorkButton key={i} to={link.to} label={duplicate ? link.title + " · " + link.to.session : link.title}/>;
    })}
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
  const title = t("task" in to ? "work.task" : to.sequence ? "work.original" : "work.context");
  return (
    <dialog className="work-preview" ref={ref} onCancel={close} aria-label={title}>
      <header>
        {back && <button onClick={back}>{t("work.back")}</button>}
        {title}
        <button aria-label={t("work.close")} onClick={close}>
          <X size={16} />
        </button>
      </header>
      <section>
        {detail ? (
          <>
            <strong>{detail.heading}</strong>
            {detail.before && <p className="work-adjacent">{detail.before}</p>}
            {detail.paragraphs.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
            {detail.after && <p className="work-adjacent">{detail.after}</p>}
            {detail.links.map((l, i) => (
              <WorkButton key={i} to={l.to} label={l.title} />
            ))}
          </>
        ) : (
          <p role="status">{t(failed ? "work.unavailable" : "usage.loading")}</p>
        )}
      </section>
      {"session" in to && (
        <footer>
          <button className="work-button" onClick={() => open(to.session, to.sequence)}>
            <ArrowUpRight size={15} aria-hidden />
            {t("work.open")}
          </button>
        </footer>
      )}
    </dialog>
  );
}
