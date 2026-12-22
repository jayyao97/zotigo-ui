import { CalendarClock, ChevronDown, ChevronLeft, ChevronRight, Pause, Pencil, Play, Plus, RotateCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { ChannelRuntime } from "../../shared/channels";
import type { ClientApi, DaemonSessionBinding, DesktopConversation, DesktopProject, DesktopWorkspace } from "../../shared/clientTypes";
import { t, type MessageKey } from "../../shared/i18n/index";
import { browserTimeZone, describeScheduleFrequency, formatScheduleDate, frequencyTiming, scheduleFrequency, toLocalDateTimeInput, weekdayName, type ScheduleFrequency, type ScheduleFrequencyKind } from "../../shared/scheduleFrequency";
import { canEnableCompleted, completedPageFor, completedSchedulePage, groupSchedules, newestRuns } from "../../shared/scheduleList";
import type { Schedule, ScheduleCreateInput, ScheduleRun, ScheduleRuntimeInput, ScheduleUpdateInput } from "../../shared/schedules";
import { approvalPolicyLabel } from "../../shared/approvalPolicy";
import type { AgentCatalogEntry, ApprovalPolicy, ProfilesResponse } from "../../shared/zotigod";
import { useClient } from "../ClientContext";
import { ChannelDefaultRuntime, ChannelRuntimePicker, runtimeLabel } from "../channels/ChannelRuntimeSetting";
import { ConfirmActionDialog } from "../ConfirmActionDialog";
import { useLocale } from "../i18n";
import type { ModelFavoritesControl } from "../modelFavorites";

type ScheduleClient = Pick<ClientApi, "listSchedules" | "createSchedule" | "updateSchedule" | "deleteSchedule" | "runSchedule"> & Partial<Pick<ClientApi, "getProfiles">>;

const refreshInterval = 30_000;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Polls `listSchedules` while active, pausing in hidden tabs. `null` items mean unsupported. */
function useSchedules(client: Pick<ClientApi, "listSchedules">, active: boolean) {
  const [items, setItems] = useState<Schedule[] | null>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++request.current;
    try {
      const result = await client.listSchedules();
      if (current !== request.current) return;
      setItems(result && [...result]); setError("");
    } catch (err) {
      if (current === request.current) setError(errorText(err));
    } finally {
      if (current === request.current) setLoaded(true);
    }
  }, [client]);
  useEffect(() => {
    if (!active) return;
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") void refresh(); }, refreshInterval);
    const visible = () => { if (document.visibilityState !== "hidden") void refresh(); };
    document.addEventListener("visibilitychange", visible);
    return () => { request.current++; window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [active, refresh]);
  return { items, loaded, error, refresh };
}

function scheduleRuntimeInput(runtime: ChannelRuntime): ScheduleRuntimeInput {
  return { agent: runtime.agent, ...(runtime.profile_name ? { profile: runtime.profile_name } : {}), ...(runtime.model ? { model: runtime.model } : {}), ...(runtime.reasoning_effort ? { reasoning_effort: runtime.reasoning_effort } : {}) };
}

function scheduleRuntime(schedule: Schedule): ChannelRuntime | undefined {
  if (!schedule.agent) return undefined;
  return { agent: schedule.agent === "codex" ? "codex" : "zotigo", profile_name: schedule.profile, model: schedule.model, reasoning_effort: schedule.reasoning_effort };
}

function StateBadge({ schedule }: { schedule: Schedule }) {
  const key: MessageKey = schedule.state === "active" ? "schedules.state.active" : schedule.state === "paused" ? "schedules.state.paused" : "schedules.state.completed";
  return <span className={`schedule-state ${schedule.state}`} title={schedule.paused_reason || undefined}>{t(key)}</span>;
}

const runStatusKey = (run: ScheduleRun): MessageKey => `schedules.run.${run.status}`;


interface SchedulesPageProps {
  surfaceActive?: boolean;
  initialScheduleId?: string;
  client: ScheduleClient;
  projects: DesktopProject[];
  workspaces: DesktopWorkspace[];
  conversations: DesktopConversation[];
  bindings: DaemonSessionBinding[];
  favorites: Omit<ModelFavoritesControl, "select">;
  agents: AgentCatalogEntry[];
  sessionTitle: (sessionId: string) => string | undefined;
  onOpenSession: (sessionId: string) => Promise<void>;
}

export function SchedulesPage({ surfaceActive = true, initialScheduleId, client, projects, workspaces, conversations, bindings, favorites, agents, sessionTitle, onOpenSession }: SchedulesPageProps) {
  useLocale();
  const { items, loaded, error, refresh } = useSchedules(client, surfaceActive);
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  // Confirmations fade; errors stay until the next action.
  useEffect(() => {
    if (!status || status.error) return;
    const timer = window.setTimeout(() => setStatus(null), 5000);
    return () => window.clearTimeout(timer);
  }, [status]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<Schedule | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const workspaceById = useMemo(() => new Map(workspaces.map(workspace => [workspace.id, workspace])), [workspaces]);
  const projectNames = useMemo(() => new Map(projects.map(project => [project.id, project.name])), [projects]);
  const { recurring, once, completed } = useMemo(() => groupSchedules(items ?? []), [items]);
  const [showCompleted, setShowCompleted] = useState(false);
  const [page, setPage] = useState(1);
  const { pageCount, currentPage, items: pageItems } = completedSchedulePage(completed, page);
  // Resolve only visible cards. The same key may refer to different profiles in two workspaces.
  const [catalogs, setCatalogs] = useState(new Map<string, ProfilesResponse>());
  useEffect(() => {
    if (!surfaceActive || !client.getProfiles) return;
    let active = true;
    const roots = new Set((showCompleted ? pageItems : [...recurring, ...once]).flatMap(item => {
      const root = workspaceById.get(item.workspace_id)?.root_path;
      return root && item.target === "new_session" && item.agent === "zotigo" && item.profile ? [root] : [];
    }));
    for (const root of roots) {
      void client.getProfiles(root).then(catalog => {
        if (active) setCatalogs(current => new Map(current).set(root, catalog));
      }).catch(() => { /* Retain the last label or the stored key while offline. */ });
    }
    return () => { active = false; };
  }, [client, surfaceActive, items, workspaceById, showCompleted, currentPage]);
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);

  const [pendingId, setPendingId] = useState(initialScheduleId);
  const linkedCard = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!pendingId || !loaded || error || !items) return;
    const destination = completedPageFor(completed, pendingId);
    if (!!destination !== showCompleted || (destination && destination !== currentPage)) {
      setShowCompleted(!!destination);
      setPage(destination ?? 1);
      return;
    }
    linkedCard.current?.focus({ preventScroll: true });
    linkedCard.current?.scrollIntoView?.({ block: "center" });
    setPendingId(undefined);
  }, [pendingId, loaded, error, items, completed, showCompleted, currentPage]);

  async function runAction<T>(schedule: Schedule, action: () => Promise<T>, success?: (result: T) => string) {
    setBusyId(schedule.id); setStatus(null);
    try {
      const result = await action();
      // A run is reported over a successful request; its own status decides.
      const failed = (result as { status?: string } | undefined)?.status === "failed";
      if (success) setStatus({ text: success(result), error: failed });
    }
    catch (err) { setStatus({ text: errorText(err), error: true }); }
    finally { setBusyId(null); void refresh(); }
  }
  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id); setDeleteError(null);
    try { await client.deleteSchedule(deleteTarget.id); setDeleteTarget(null); }
    catch (err) { setDeleteError(errorText(err)); }
    finally { setBusyId(null); void refresh(); }
  }
  const openSession = (id: string) => { void onOpenSession(id).catch((err: unknown) => setStatus({ text: errorText(err), error: true })); };
  const sessionLink = (id: string) => <button type="button" className="schedule-link" title={id} onClick={() => openSession(id)}>{sessionTitle(id) || id}</button>;

  function renderCard(schedule: Schedule) {
    const busy = busyId === schedule.id;
    const runs = newestRuns(schedule);
    const last = runs[0];
    const open = expanded.has(schedule.id);
    const runtime = schedule.target === "new_session" ? scheduleRuntime(schedule) : undefined;
    const workspace = workspaceById.get(schedule.workspace_id);
    const project = workspace ? projectNames.get(workspace.project_id) || workspace.project_id : t("schedules.unknownProject");
    return <article key={schedule.id} className="schedule-card" aria-label={schedule.title} tabIndex={-1} ref={pendingId === schedule.id ? linkedCard : undefined}>
      <header>
        <strong>{schedule.title}</strong>
        <StateBadge schedule={schedule} />
      </header>
      <p className="schedule-location">{project} / {workspace?.title || schedule.workspace_id}</p>
      {schedule.state === "paused" && schedule.paused_reason && <p className="schedule-paused-reason">{t("schedules.pausedReason", { reason: schedule.paused_reason })}</p>}
      <p className="schedule-prompt">{schedule.prompt}</p>
      <dl className="schedule-meta">
        {schedule.cron && <div><dt>{t("schedules.frequency")}</dt><dd>{describeScheduleFrequency(schedule)}</dd></div>}
        {schedule.at && schedule.at !== last?.at && <div><dt>{t("schedules.scheduledFor")}</dt><dd>{formatScheduleDate(schedule.at)}</dd></div>}
        <div><dt>{t("schedules.target")}</dt><dd>{schedule.target === "this_session" && schedule.session_id
          ? <>{t("schedules.intoSessionLabel")} {sessionLink(schedule.session_id)}</>
          : <>{t("schedules.newSessionEachRun")}{runtime && <span className="schedule-runtime"> · {runtimeLabel(runtime, workspace && catalogs.get(workspace.root_path)?.profiles)}</span>}{schedule.approval_policy && <span className="schedule-runtime"> · {approvalPolicyLabel(schedule.approval_policy as ApprovalPolicy)}</span>}</>}</dd></div>
        {schedule.created_by_session_id && schedule.created_by_session_id !== schedule.session_id && <div><dt>{t("schedules.createdBy")}</dt><dd>{sessionLink(schedule.created_by_session_id)}</dd></div>}
        {schedule.cron && schedule.next_run_at && schedule.state === "active" && <div><dt>{t("schedules.nextRun")}</dt><dd>{formatScheduleDate(schedule.next_run_at)}</dd></div>}
        {last && <div><dt>{t("schedules.lastRun")}</dt><dd><span className={`schedule-run-status ${last.status}`}>{t(runStatusKey(last))}</span> · {formatScheduleDate(last.at)}</dd></div>}
      </dl>
      <footer>
        {canEnableCompleted(schedule) && (
          <button type="button" disabled={busy} onClick={() => void runAction(schedule, async () => {
            const saved = await client.updateSchedule(schedule.id, { state: "active" });
            if (saved.state === "active") setShowCompleted(false);
          })}><Play size={14} />{t("schedules.enable")}</button>
        )}
        {schedule.state !== "completed" && (schedule.state === "active"
          ? <button type="button" disabled={busy} onClick={() => void runAction(schedule, () => client.updateSchedule(schedule.id, { state: "paused" }))}><Pause size={14} />{t("schedules.pause")}</button>
          : <button type="button" disabled={busy} onClick={() => void runAction(schedule, () => client.updateSchedule(schedule.id, { state: "active" }))}><Play size={14} />{t("schedules.resume")}</button>)}
        <button type="button" disabled={busy || (schedule.state === "paused" && schedule.target === "this_session")}
          title={schedule.state === "paused" && schedule.target === "this_session" ? t("schedules.resumeToRun") : undefined}
          onClick={() => void runAction(schedule, () => client.runSchedule(schedule.id), run => run.status === "failed" || run.status === "skipped"
            ? t("schedules.runNotStarted", { title: schedule.title, reason: run.error || t(runStatusKey(run)) })
            : t(run.status === "queued" ? "schedules.runQueued" : "schedules.runStarted", { title: schedule.title }))}><RotateCw size={14} />{t("schedules.runNow")}</button>
        <button type="button" disabled={busy} onClick={() => setEditing(schedule)}><Pencil size={14} />{t("schedules.edit")}</button>
        <button type="button" className="schedule-delete" disabled={busy} onClick={() => { setDeleteError(null); setDeleteTarget(schedule); }}><Trash2 size={14} />{t("schedules.delete")}</button>
        {runs.length > 0 && <button type="button" className="schedule-history-toggle" aria-expanded={open} onClick={() => setExpanded(current => {
          const next = new Set(current);
          if (next.has(schedule.id)) next.delete(schedule.id); else next.add(schedule.id);
          return next;
        })}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{t("schedules.runHistoryCount", { count: runs.length })}</button>}
      </footer>
      {open && <ol className="schedule-runs" aria-label={t("schedules.runHistory")}>
        {runs.map((run, index) => <li key={`${run.at}:${index}`}>
          <span className={`schedule-run-status ${run.status}`}>{t(runStatusKey(run))}</span>
          <time dateTime={run.at}>{formatScheduleDate(run.at)}</time>
          {run.manual && <span className="schedule-run-manual">{t("schedules.run.manual")}</span>}
          {run.session_id && sessionLink(run.session_id)}
          {run.error && (run.status === "failed" || run.status === "skipped") && <p className="schedule-run-error">{run.error}</p>}
        </li>)}
      </ol>}
    </article>;
  }

  function renderGroup(label: string, schedules: Schedule[]) {
    if (!schedules.length) return null;
    return <section className="schedule-group" aria-label={label}>
      <h2>{label} <span>{schedules.length}</span></h2>
      {schedules.map(renderCard)}
    </section>;
  }

  function changePage(next: number) {
    setPage(next);
    toolbar.current?.scrollIntoView?.({ block: "start" });
  }

  const pagination = pageCount > 1 && <div className="schedules-pagination">
    <button type="button" aria-label={t("schedules.previousPage")} disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}><ChevronLeft size={14} /></button>
    <span aria-live="polite">{currentPage} / {pageCount}</span>
    <button type="button" aria-label={t("schedules.nextPage")} disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}><ChevronRight size={14} /></button>
  </div>;
  const currentCount = recurring.length + once.length;

  function renderList() {
    if (!loaded) return <p className="schedules-empty" role="status">{t("schedules.loading")}</p>;
    if (items === null) return <p className="schedules-empty">{t("schedules.unsupported")}</p>;
    if (showCompleted) {
      if (!completed.length) return <p className="schedules-empty">{t("schedules.noCompleted")}</p>;
      return <>
        {pagination}
        {pageItems.map(renderCard)}
        {pagination}
      </>;
    }
    if (!currentCount) return <div className="schedules-empty">
      <CalendarClock size={20} /><p>{t(items.length ? "schedules.noCurrent" : "schedules.empty")}</p>
    </div>;
    return <>
      {renderGroup(t("schedules.recurring"), recurring)}
      {renderGroup(t("schedules.once"), once)}
    </>;
  }

  return <div className="schedules">
    <div className="schedules-toolbar" ref={toolbar}>
      {loaded && items !== null && <div className="schedules-switch" role="group" aria-label={t("app.scheduled")}>
        <button type="button" aria-pressed={!showCompleted} onClick={() => setShowCompleted(false)}>{t("schedules.current")} <span>{currentCount}</span></button>
        <button type="button" aria-pressed={showCompleted} onClick={() => setShowCompleted(true)}>{t("schedules.state.completed")} <span>{completed.length}</span></button>
      </div>}
      <button type="button" className="dialog-submit" disabled={items === null} onClick={() => setEditing("new")}><Plus size={14} />{t("schedules.new")}</button>
    </div>
    {error ? <p className="schedules-status error" role="alert">{error}</p>
      : status && <p className={status.error ? "schedules-status error" : "schedules-status"} role={status.error ? "alert" : "status"}>{status.text}</p>}
    {renderList()}
    {editing && <ScheduleDialog client={client} schedule={editing === "new" ? undefined : editing}
      currentState={editing === "new" ? undefined : items?.find(item => item.id === editing.id)?.state}
      onCompleted={saved => { setEditing(saved); void refresh(); }} projects={projects} workspaces={workspaces}
      conversations={conversations} bindings={bindings} favorites={favorites} agents={agents}
      onClose={() => setEditing(null)} onSaved={showCurrent => { if (showCurrent) setShowCompleted(false); setEditing(null); void refresh(); }} />}
    {deleteTarget && <ConfirmActionDialog title={t("schedules.deleteTitle")} description={t("schedules.deleteDescription", { title: deleteTarget.title })}
      action={t("schedules.delete")} busy={busyId === deleteTarget.id} error={deleteError}
      onCancel={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()} />}
  </div>;
}

const frequencyKinds: Array<{ kind: ScheduleFrequencyKind; label: MessageKey }> = [
  { kind: "once", label: "schedules.preset.once" },
  { kind: "hourly", label: "schedules.preset.hourly" },
  { kind: "daily", label: "schedules.preset.daily" },
  { kind: "weekdays", label: "schedules.preset.weekdays" },
  { kind: "weekly", label: "schedules.preset.weekly" },
  { kind: "cron", label: "schedules.preset.cron" },
];

const pad = (value: number) => String(value).padStart(2, "0");

function changeKind(current: ScheduleFrequency, kind: ScheduleFrequencyKind): ScheduleFrequency {
  const hour = "hour" in current ? current.hour : 9;
  const minute = "minute" in current ? current.minute : 0;
  switch (kind) {
    case "once": return { kind, at: toLocalDateTimeInput(new Date(Date.now() + 3_600_000)) };
    case "hourly": return { kind, minute };
    case "daily": case "weekdays": return { kind, hour, minute };
    case "weekly": return { kind, day: 1, hour, minute };
    case "cron": return { kind, expression: current.kind === "once" ? `${minute} ${hour} * * *` : current.kind === "cron" ? current.expression : "" };
  }
}

function ScheduleDialog({ client, schedule, currentState, onCompleted, projects, workspaces, conversations, bindings, favorites, agents, onClose, onSaved }: {
  client: ScheduleClient; schedule?: Schedule; currentState?: Schedule["state"]; onCompleted: (saved: Schedule) => void;
  projects: DesktopProject[]; workspaces: DesktopWorkspace[]; conversations: DesktopConversation[]; bindings: DaemonSessionBinding[];
  favorites: Omit<ModelFavoritesControl, "select">; agents: AgentCatalogEntry[];
  onClose: () => void; onSaved: (showCurrent: boolean) => void;
}) {
  useLocale();
  const initialFrequency = useMemo<ScheduleFrequency>(() => schedule ? scheduleFrequency(schedule) : { kind: "daily", hour: 9, minute: 0 }, [schedule]);
  const initialTimezone = schedule?.timezone || browserTimeZone();
  const [title, setTitle] = useState(schedule?.title ?? "");
  const [prompt, setPrompt] = useState(schedule?.prompt ?? "");
  const [workspaceId, setWorkspaceId] = useState(schedule?.workspace_id ?? workspaces.find(workspace => workspace.status === "ready")?.id ?? workspaces[0]?.id ?? "");
  const [target, setTarget] = useState<Schedule["target"]>(schedule?.target ?? "new_session");
  const [sessionId, setSessionId] = useState(schedule?.session_id ?? "");
  const [frequency, setFrequency] = useState<ScheduleFrequency>(initialFrequency);
  const [timezone, setTimezone] = useState(initialTimezone);
  // An existing new-session schedule starts from its saved runtime and can change it.
  const initialRuntime = useMemo(() => schedule?.target === "new_session" ? scheduleRuntime(schedule) : undefined, [schedule]);
  const [runtime, setRuntime] = useState<ChannelRuntime | undefined>(initialRuntime);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const workspace = workspaces.find(value => value.id === workspaceId);
  const projectName = (id: string) => projects.find(project => project.id === id)?.name;
  const sessions = useMemo(() => conversations.filter(conversation => conversation.workspace_id === workspaceId).flatMap(conversation => {
    const binding = bindings.find(value => value.conversation_id === conversation.id);
    return binding ? [{ id: binding.daemon_session_id, title: conversation.title }] : [];
  }), [bindings, conversations, workspaceId]);
  const time = "hour" in frequency ? `${pad(frequency.hour)}:${pad(frequency.minute)}` : "";
  const setTime = (value: string) => {
    const [hour, minute] = value.split(":").map(Number);
    if (Number.isInteger(hour) && Number.isInteger(minute)) setFrequency(current => "hour" in current ? { ...current, hour, minute } : current);
  };
  const valid = title.trim() && prompt.trim() && (schedule || workspaceId) && (schedule || target === "new_session" || sessionId)
    && (frequency.kind !== "once" || frequency.at) && (frequency.kind !== "cron" || frequency.expression.trim());

  const timingChanged = !schedule || JSON.stringify(frequency) !== JSON.stringify(initialFrequency)
    || (frequency.kind !== "once" && timezone !== initialTimezone);
  // Polling updates the state without replacing the draft's original values.
  const [enablePending, setEnablePending] = useState(false);
  const state = currentState ?? schedule?.state;
  const reactivate = (state === "completed" && timingChanged) || (enablePending && state !== "paused");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true); setError("");
    try {
      const timing = timingChanged ? frequencyTiming(frequency, timezone.trim() || browserTimeZone()) : {};
      if (schedule) {
        const input: ScheduleUpdateInput = { ...timing };
        if (reactivate) input.state = "active";
        if (title.trim() !== schedule.title) input.title = title.trim();
        if (prompt.trim() !== schedule.prompt) input.prompt = prompt.trim();
        if (schedule.target === "new_session" && runtime && JSON.stringify(runtime) !== JSON.stringify(initialRuntime)) Object.assign(input, scheduleRuntimeInput(runtime));
        const saved = await client.updateSchedule(schedule.id, input);
        if (timingChanged && saved.state === "completed") {
          // Completion raced the last poll. Do not resume without an explicit click.
          onCompleted(saved);
          setEnablePending(true);
          setError(t("schedules.completedDuringEdit"));
          return;
        }
      } else {
        const base = { title: title.trim(), prompt: prompt.trim(), ...timing };
        const input: ScheduleCreateInput = target === "this_session" ? { ...base, session_id: sessionId } : {
          ...base, workspace_id: workspaceId,
          ...(runtime ? scheduleRuntimeInput(runtime) : {}),
        };
        await client.createSchedule(input);
      }
      onSaved(!schedule || reactivate);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }} onKeyDown={(event) => {
    // A portalled menu (the runtime picker) bubbles here through React but
    // is outside this DOM; its Escape closes only the menu.
    if (event.key === "Escape" && !busy && event.currentTarget.contains(event.target as Node)) onClose();
  }}>
    <form className="create-project-dialog create-workspace-dialog schedule-dialog" role="dialog" aria-modal="true" aria-labelledby="schedule-dialog-title" onSubmit={(event) => void submit(event)}>
      <header>
        <div>
          <h2 id="schedule-dialog-title">{schedule ? t("schedules.editTitle") : t("schedules.newTitle")}</h2>
          {schedule && <p>{[projectName(workspace?.project_id ?? ""), workspace?.title || schedule.workspace_id].filter(Boolean).join(" · ")}</p>}
        </div>
        <button type="button" className="dialog-close" onClick={onClose} disabled={busy} aria-label={t("app.close2")}><X size={15} strokeWidth={1.8} /></button>
      </header>
      <div className="workspace-dialog-body">
        <label className="workspace-dialog-field">
          <span>{t("schedules.titleField")}</span>
          <input autoFocus value={title} maxLength={200} onChange={event => setTitle(event.target.value)} placeholder={t("schedules.titlePlaceholder")} disabled={busy} />
        </label>
        <label className="workspace-dialog-field">
          <span>{t("schedules.prompt")}</span>
          <textarea value={prompt} rows={4} onChange={event => setPrompt(event.target.value)} placeholder={t("schedules.promptPlaceholder")} disabled={busy} />
        </label>
        {!schedule && <>
          <label className="workspace-dialog-field">
            <span>{t("schedules.workspace")}</span>
            <select value={workspaceId} disabled={busy} onChange={event => { setWorkspaceId(event.target.value); setSessionId(""); }}>
              {workspaces.map(value => <option key={value.id} value={value.id}>{[projectName(value.project_id), value.title].filter(Boolean).join(" · ")}</option>)}
            </select>
          </label>
          <fieldset className="workspace-dialog-field schedule-target">
            <span>{t("schedules.target")}</span>
            <label><input type="radio" name="schedule-target" checked={target === "new_session"} disabled={busy} onChange={() => setTarget("new_session")} />{t("schedules.newSessionEachRun")}</label>
            <label><input type="radio" name="schedule-target" checked={target === "this_session"} disabled={busy} onChange={() => setTarget("this_session")} />{t("schedules.intoThisSession")}</label>
          </fieldset>
          {target === "this_session" && <label className="workspace-dialog-field">
            <span>{t("schedules.session")}</span>
            <select value={sessionId} disabled={busy} onChange={event => setSessionId(event.target.value)}>
              <option value="">{sessions.length ? t("schedules.chooseSession") : t("schedules.noSessions")}</option>
              {sessions.map(value => <option key={value.id} value={value.id}>{value.title || value.id}</option>)}
            </select>
          </label>}
        </>}
        <div className="workspace-dialog-grid schedule-frequency">
          <label className="workspace-dialog-field">
            <span>{t("schedules.frequency")}</span>
            <select value={frequency.kind} disabled={busy} onChange={event => setFrequency(current => changeKind(current, event.target.value as ScheduleFrequencyKind))}>
              {frequencyKinds.map(value => <option key={value.kind} value={value.kind}>{t(value.label)}</option>)}
            </select>
          </label>
          {frequency.kind === "once" && <label className="workspace-dialog-field">
            <span>{t("schedules.runAt")}</span>
            <input type="datetime-local" value={frequency.at} disabled={busy} onChange={event => setFrequency({ kind: "once", at: event.target.value })} />
          </label>}
          {frequency.kind === "hourly" && <label className="workspace-dialog-field">
            <span>{t("schedules.minute")}</span>
            <input type="number" min={0} max={59} value={frequency.minute} disabled={busy} onChange={event => {
              const minute = Math.min(59, Math.max(0, Math.trunc(Number(event.target.value) || 0)));
              setFrequency({ kind: "hourly", minute });
            }} />
          </label>}
          {(frequency.kind === "daily" || frequency.kind === "weekdays" || frequency.kind === "weekly") && <div className="schedule-time-fields">
            {frequency.kind === "weekly" && <label className="workspace-dialog-field">
              <span>{t("schedules.day")}</span>
              <select value={frequency.day} disabled={busy} onChange={event => setFrequency({ ...frequency, day: Number(event.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 0].map(day => <option key={day} value={day}>{weekdayName(day)}</option>)}
              </select>
            </label>}
            <label className="workspace-dialog-field">
              <span>{t("schedules.time")}</span>
              <input type="time" value={time} disabled={busy} onChange={event => setTime(event.target.value)} />
            </label>
          </div>}
          {frequency.kind === "cron" && <label className="workspace-dialog-field">
            <span>{t("schedules.cron")}</span>
            <input className="mono" value={frequency.expression} placeholder="0 9 * * 1-5" disabled={busy} onChange={event => setFrequency({ kind: "cron", expression: event.target.value })} />
          </label>}
        </div>
        {frequency.kind !== "once" && <label className="workspace-dialog-field">
          <span>{t("schedules.timezone")}</span>
          <input value={timezone} disabled={busy} onChange={event => setTimezone(event.target.value)} />
          <small>{frequency.kind === "cron" ? t("schedules.cronHelp") : t("schedules.timezoneHelp")}</small>
        </label>}
        {!schedule && target === "new_session" && <ChannelDefaultRuntime label={t("schedules.runtime")} value={runtime} onChange={setRuntime}
          workspaceRoot={workspace?.root_path ?? null} favorites={favorites} agents={agents} disabled={busy} />}
        {/* A saved schedule has a resolved runtime the daemon cannot reset to
            "inherit", so editing offers only another runtime. */}
        {schedule?.target === "new_session" && runtime && <ScheduleRuntimeEditor runtime={runtime} onChange={setRuntime}
          workspaceRoot={workspace?.root_path} favorites={favorites} agents={agents} disabled={busy} />}
        {error && <p className="dialog-error">{error}</p>}
      </div>
      <footer>
        <button type="button" className="dialog-cancel" onClick={onClose} disabled={busy}>{t("app.cancel")}</button>
        <button type="submit" className="dialog-submit" disabled={!valid || busy}>{busy ? t("confirmActionDialog.working") : schedule ? t(reactivate ? "schedules.saveAndEnable" : "schedules.save") : t("schedules.create")}</button>
      </footer>
    </form>
  </div>;
}

/** Compact list in the session's notification panel; hidden when the session has no schedules. */
export function SessionSchedules({ client, sessionId, active, onOpenSchedules }: { client: Pick<ClientApi, "listSchedules">; sessionId: string; active: boolean; onOpenSchedules: (id?: string) => void }) {
  useLocale();
  const { items } = useSchedules(client, active);
  const related = (items ?? []).filter(schedule => schedule.session_id === sessionId || schedule.created_by_session_id === sessionId);
  if (!related.length) return null;
  return <div className="session-schedules" aria-label={t("schedules.sessionTitle")}>
    <h2>{t("schedules.sessionTitle")}<span>{related.length}</span>
      <button type="button" className="completion-open-link" onClick={() => onOpenSchedules()}>{t("schedules.openPage")}</button></h2>
    {related.map(schedule => <button key={schedule.id} type="button" className="session-schedule" onClick={() => onOpenSchedules(schedule.id)}>
      <span className="session-schedule-title"><strong>{schedule.title}</strong><StateBadge schedule={schedule} /></span>
      <small>{t(schedule.session_id === sessionId ? "schedules.deliversHere" : "schedules.createdHere")} · {describeScheduleFrequency(schedule)}{schedule.next_run_at && schedule.state === "active" ? ` · ${t("schedules.nextRunAt", { time: formatScheduleDate(schedule.next_run_at) })}` : ""}</small>
    </button>)}
  </div>;
}

function ScheduleRuntimeEditor({ runtime, onChange, workspaceRoot, favorites, agents, disabled }: {
  runtime: ChannelRuntime; onChange: (runtime: ChannelRuntime) => void; workspaceRoot?: string;
  favorites: Omit<ModelFavoritesControl, "select">; agents: AgentCatalogEntry[]; disabled: boolean;
}) {
  useLocale();
  const { api } = useClient();
  const [catalog, setCatalog] = useState<ProfilesResponse>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // Profiles are per workspace: without the workspace there is nothing
    // correct to offer, and global profiles could name the wrong default.
    setCatalog(undefined);
    setFailed(false);
    if (!workspaceRoot) return;
    let active = true;
    void Promise.resolve().then(() => api.getProfiles(workspaceRoot))
      .then(result => { if (active) setCatalog(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [api, workspaceRoot, attempt]);
  return <div className="channels-runtime-setting">
    <label>{t("schedules.runtime")}</label>
    {/* Profile choices wait for the workspace's profiles; Codex models never depend on them. */}
    <ChannelRuntimePicker runtime={runtime} onChange={onChange} profiles={workspaceRoot ? catalog?.profiles ?? [] : []}
      profilesLoading={!workspaceRoot || !catalog} defaultProfile={workspaceRoot ? catalog?.default_profile : undefined} favorites={favorites} agents={agents} disabled={disabled}
      allowDefaultProfile={false} />
    {!workspaceRoot && <p className="dialog-error" role="alert">{t("schedules.runtimeWorkspaceUnavailable")}</p>}
    {failed && <p className="dialog-error" role="alert">{t("translationProfileSettings.couldNotLoadProfiles")}{" "}
      <button type="button" className="settings-secondary-button" disabled={disabled} onClick={() => setAttempt(value => value + 1)}>{t("app.retry2")}</button></p>}
  </div>;
}
