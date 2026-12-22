import { Mark, Marker } from "./Attention";
import { dispatchIssues } from "../../shared/attention";
import { ArrowUpRight, Bell, ListChecks, MessageSquareText, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ClientApi } from "../../shared/clientTypes";
import { t } from "../../shared/i18n/index";
import {
  dispatchRows,
  mainReport,
  relatedTasks,
  reportTime,
  workDetail,
  type WorkDetail,
  type WorkLink,
} from "../../shared/workLinks";
import type { DisplayItem } from "../../shared/zotigod";
import type { TaskVersion } from "../../shared/mainAgent";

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
}: {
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
  return (
    <>
      {report && (
        <div className="timeline-divider work-report">
          <Bell size={14} aria-hidden />
          {t(report.kind === "task" ? "work.report" : "work.inbox")}
          {report.title && <span title={report.title}>{report.title}</span>}
          <time dateTime={item.created_at}>{reportTime(item)}</time>
        </div>
      )}
      {children}
      {report && (
        <div className="work-actions">
          {sources.map((s, i) => (
            <WorkButton
              key={s.session}
              to={s}
              label={sources.length > 1 ? t("work.source", { number: i + 1 }) : undefined}
            />
          ))}
          {report.task_id && <WorkButton to={{ task: report.task_id, version: report.version }} />}
          <Mark session={session} item={item} />
        </div>
      )}
      {issues.map((issue) => (
        <div className="work-actions" key={issue.key}>
          <span>
            {t("desk.issue")} · {issue.error}
          </span>
          <button onClick={() => marker?.retry(issue.key)}>{t("desk.retry")}</button>
        </div>
      ))}
      {rows.map((row) => (
        <div className="work-actions" key={row.command}>
          <WorkButton to={{ session: row.session }} label={row.title} />
          <span>{t(`work.${row.status}`)}</span>
          {row.task && <WorkButton to={{ task: row.task, version: row.version }} />}
        </div>
      ))}
    </>
  );
}

export function RelatedTasks({ client, id, revision }: { client: ClientApi; id: string; revision: number }) {
  const show = useContext(WorkNavigation);
  const [rows, setRows] = useState<TaskVersion[]>([]);
  useEffect(() => {
    let live = true;
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const data = await client.mainOverview({ view: "related", session_id: id });
        if (live) setRows(relatedTasks(data));
      } catch {
        // Preserve existing assignments until the next turn or focus.
      } finally {
        pending = false;
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
    };
  }, [client, id, revision]);
  if (!rows.length) return null;
  return (
    <details
      className="work-related"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.currentTarget.open = false;
          e.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary title={t("work.related")} aria-label={t("work.related") + " · " + rows.length}>
        <ListChecks size={15} />
        <span>
          {t("work.related")} · {rows.length}
        </span>
      </summary>
      <div>
        {rows.map((row) => (
          <button
            key={row.id}
            onClick={(e) => {
              const details = e.currentTarget.closest("details")!;
              details.querySelector("summary")?.focus();
              details.open = false;
              show({ task: row.id, version: row.version });
            }}
          >
            {row.goal}
          </button>
        ))}
      </div>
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
  open: (session: string) => void;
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
          <button className="work-button" onClick={() => open(to.session)}>
            <ArrowUpRight size={15} aria-hidden />
            {t("work.open")}
          </button>
        </footer>
      )}
    </dialog>
  );
}
