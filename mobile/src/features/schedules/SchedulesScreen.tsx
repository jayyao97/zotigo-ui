import { profileLabel } from "@zotigo/shared/modelSettings";
import { useScheduleProfiles } from "./useScheduleProfiles";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Text, View } from "react-native";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import CalendarClock from "lucide-react-native/icons/calendar-clock";
import Pause from "lucide-react-native/icons/pause";
import Pencil from "lucide-react-native/icons/pencil";
import Play from "lucide-react-native/icons/play";
import Plus from "lucide-react-native/icons/plus";
import RotateCw from "lucide-react-native/icons/rotate-cw";
import Trash from "lucide-react-native/icons/trash";
import { stateLabel } from "@zotigo/shared/i18n/display";
import { t, type MessageKey } from "@zotigo/shared/i18n/index";
import { approvalPolicyLabel } from "@zotigo/shared/approvalPolicy";
import { describeScheduleFrequency, formatScheduleDate } from "@zotigo/shared/scheduleFrequency";
import { canEnableCompleted, completedPageFor, completedSchedulePage, groupSchedules, latestRun, newestRuns } from "@zotigo/shared/scheduleList";
import type { Schedule, ScheduleRun } from "@zotigo/shared/schedules";
import type { ApprovalPolicy, CatalogSessionProjection, ProfilesResponse } from "@zotigo/shared/zotigod";
import { BottomSheet } from "../../components/BottomSheet";
import { Action, EmptyState, ListGroup, ListRow, Loading, Notice, Section, Segmented, errorText, space, styles } from "../../components/ui";
import { catalogRecoveryKey } from "../../core/scheduleForm";
import { Footer, useCatalogLoad, useMutation } from "../catalog/hooks";
import { sessionTitle } from "../../core/catalog";
import { useDaemon } from "../../platform/context";
import { useLocale } from "../../platform/i18n";
import type { Routes } from "../../navigation";
import { ScheduleEditor } from "./ScheduleEditor";

type Nav = NativeStackNavigationProp<Routes>;

export const runStatusKey = (run: ScheduleRun): MessageKey => `schedules.run.${run.status}`;
const stateKey = (schedule: Schedule): MessageKey =>
  schedule.state === "active" ? "schedules.state.active" : schedule.state === "paused" ? "schedules.state.paused" : "schedules.state.completed";
export const scheduleStateLabel = (schedule: Schedule) => t(stateKey(schedule));

export function scheduleRuntimeLabel(schedule: Schedule, catalog?: ProfilesResponse): string | undefined {
  if (schedule.target !== "new_session" || !schedule.agent) return undefined;
  if (schedule.agent === "codex") return ["Codex", schedule.model, stateLabel(schedule.reasoning_effort ?? "")].filter(Boolean).join(" · ");
  return `Zotigo · ${profileLabel(schedule.profile ?? "", catalog?.profiles, t("channelsPage.workspaceDefault2")) || t("channelsPage.workspaceDefault2")}`;
}

/** Session titles by daemon session ID, from the catalog list already used by Home. */
export function sessionTitles(sessions: CatalogSessionProjection[] | undefined) {
  const titles = new Map<string, string>();
  for (const entry of sessions ?? []) {
    const id = entry.runtime?.id ?? entry.organization?.session_id;
    if (id) titles.set(id, sessionTitle(entry));
  }
  return titles;
}

function scheduleTiming(schedule: Schedule, last?: ScheduleRun) {
  if (schedule.state === "completed" && last) return formatScheduleDate(last.at);
  if (schedule.at) return formatScheduleDate(schedule.at);
  const frequency = describeScheduleFrequency(schedule);
  return schedule.next_run_at && schedule.state === "active"
    ? [frequency, t("schedules.nextRunAt", { time: formatScheduleDate(schedule.next_run_at) })].join("\n")
    : frequency;
}

export function SchedulesScreen() {
  useLocale();
  const daemon = useDaemon();
  const nav = useNavigation<Nav>();
  // Whether the latest schedules answer was a list; read by the catalog load.
  const supported = useRef(false);
  // Settles with the first schedules answer, so the catalog waits for it and
  // skips the project and workspace reads on a daemon without schedules.
  const support = useMemo(() => {
    let settle!: (supported: boolean) => void;
    return { promise: new Promise<boolean>(resolve => { settle = resolve; }), settle };
  }, [daemon]);
  // Only the schedules are polled. Names for rows and the editor's
  // choices load on focus and when the catalog changes.
  const load = useCatalogLoad(useCallback(async () => {
    try {
      const result = await daemon.listSchedules();
      support.settle(result !== null);
      return result;
    } catch (error) {
      support.settle(true);
      throw error;
    }
  }, [daemon, support]), true);
  const catalog = useCatalogLoad(
    useCallback(async () => {
      // Waits for the first answer. If schedules appear later (the daemon was
      // updated while this screen stayed open) the effect below reloads.
      // null marks "skipped", distinct from "not loaded yet".
      if (!(await support.promise) && !supported.current) return null;
      const [projects, sessions] = await Promise.all([daemon.projects(), daemon.catalog()]);
      // Sequential, like Home: no fan-out across every project at once.
      // A project whose workspaces fail to load fails the read, so the last
      // complete catalog stays rather than one with workspaces missing.
      const workspaces = [];
      for (const project of projects) {
        if (daemon.signal.aborted) break;
        workspaces.push(...(await daemon.workspaces(project.id)));
      }
      return { projects, workspaces, sessions };
    }, [daemon, support]),
    false,
    daemon,
  );
  const action = useMutation();
  const [status, setStatus] = useState<{ text: string; error: boolean }>();
  const { params } = useRoute<RouteProp<Routes, "Schedules">>();
  const [selectedId, setSelectedId] = useState<string | undefined>(params?.scheduleId);
  const [editing, setEditing] = useState<Schedule | "new">();
  const schedules = load.data;
  supported.current = Array.isArray(schedules);
  // The catalog was skipped because schedules were unsupported, and now they
  // load (the daemon was updated while this screen stayed open). Read it once,
  // on that change only: a refresh per poll would replace a slow read before
  // it could land.
  const recovery = catalogRecoveryKey(schedules, catalog.data);
  const refreshCatalog = useRef(catalog.refresh);
  refreshCatalog.current = catalog.refresh;
  useEffect(() => {
    if (recovery === "recover") void refreshCatalog.current();
  }, [recovery]);
  const data = catalog.data ?? undefined;
  const titles = useMemo(() => sessionTitles(data?.sessions), [data?.sessions]);
  const locations = useMemo(() => {
    const names = new Map(data?.projects.map(project => [project.id, project.name]));
    return new Map(data?.workspaces.map(workspace => [
      workspace.id, [names.get(workspace.project_id), workspace.title || workspace.id].filter(Boolean).join(" / "),
    ]));
  }, [data]);
  const [view, setView] = useState<"current" | "completed">("current");
  const [page, setPage] = useState(1);
  const { recurring, once, completed } = useMemo(() => groupSchedules(schedules ?? []), [schedules]);
  const { pageCount, currentPage, items: pageItems } = completedSchedulePage(completed, page);
  useEffect(() => { if (page > pageCount) setPage(pageCount); }, [page, pageCount]);
  const linkedId = useRef(params?.scheduleId);
  useEffect(() => {
    if (!linkedId.current || !schedules) return;
    const destination = completedPageFor(completed, linkedId.current);
    if (destination) {
      setView("completed");
      setPage(destination);
    }
    linkedId.current = undefined;
  }, [schedules, completed]);
  const locationFor = (item: Schedule) => locations.get(item.workspace_id) ?? `${t("schedules.unknownProject")} / ${item.workspace_id}`;
  const current = view === "current";
  const emptyTitle = schedules === null ? t("schedules.unsupported")
    : !current ? t("schedules.noCompleted")
    : schedules?.length ? t("schedules.noCurrent") : t("schedules.empty");
  const selected = schedules?.find(schedule => schedule.id === selectedId);
  // A session missing from the catalog (deleted, or not loaded yet) shows its ID.
  const openSession = (id: string) => nav.navigate("Conversation", { id, title: titles.get(id) || id });
  const perform = <T,>(work: () => Promise<T>, message?: (result: T) => { text: string; error: boolean }) =>
    void action.run(async () => {
      setStatus(undefined);
      try {
        const result = await work();
        if (message) setStatus(message(result));
      } catch (error) {
        setStatus({ text: errorText(error), error: true });
      } finally {
        await load.refresh();
      }
    });
  return (
    <View style={styles.screen}>
      <FlatList
        contentContainerStyle={[styles.content, { width: "100%", maxWidth: 680, alignSelf: "center" }]}
        key={current ? view : view + currentPage}
        data={current ? [...recurring, ...once] : pageItems}
        keyExtractor={schedule => schedule.id}
        ListHeaderComponent={
          <View style={{ gap: space.md }}>
            {schedules && data && (
              <Action primary block icon={Plus} label={t("schedules.new")} disabled={action.busy} onPress={() => setEditing("new")} />
            )}
            {schedules && <Segmented<"current" | "completed">
              label={t("app.scheduled")} value={view} onChange={setView}
              choices={[
                { value: "current", label: `${t("schedules.current")} ${recurring.length + once.length}` },
                { value: "completed", label: `${t("schedules.state.completed")} ${completed.length}` },
              ]}
            />}
            {status && <Notice text={status.text} error={status.error} />}
            <Notice text={load.error || catalog.error} error />
            {/* The catalog is read on focus and on a recovery, not polled: a
                failed read stays until retried here. Hidden while it loads,
                so a slow read is not started twice. */}
            {!!catalog.error && !load.error && !catalog.loading && (
              <Action label={t("app.retry2")} icon={RotateCw} onPress={() => void catalog.refresh()} />
            )}
            {schedules === undefined && load.loading && <Loading />}
          </View>
        }
        ListEmptyComponent={schedules !== undefined ? <EmptyState icon={CalendarClock} title={emptyTitle} /> : null}
        renderItem={({ item }) => {
          const heading = item === recurring[0] ? `${t("schedules.recurring")} ${recurring.length}`
            : item === once[0] ? `${t("schedules.once")} ${once.length}` : undefined;
          const last = latestRun(item);
          return (
            <Section title={heading}>
              <ListGroup>
                <ListRow
                  title={item.title}
                  subtitle={scheduleTiming(item, last)}
                  caption={locationFor(item)}
                  value={!current && last ? t(runStatusKey(last)) : scheduleStateLabel(item)}
                  onPress={() => { setStatus(undefined); setSelectedId(item.id); }}
                />
              </ListGroup>
            </Section>
          );
        }}
      />
      {!current && pageCount > 1 && (
        <Footer>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Action secondary label={t("schedules.previousPage")} disabled={currentPage === 1} onPress={() => setPage(currentPage - 1)} />
            <Text style={styles.muted}>{currentPage} / {pageCount}</Text>
            <Action secondary label={t("schedules.nextPage")} disabled={currentPage === pageCount} onPress={() => setPage(currentPage + 1)} />
          </View>
        </Footer>
      )}
      {selected && (
        <ScheduleDetail
          schedule={selected}
          root={data?.workspaces.find(ws => ws.id === selected.workspace_id)?.root_path}
          location={locationFor(selected)}
          status={status}
          busy={action.busy}
          titles={titles}
          onClose={() => setSelectedId(undefined)}
          onOpenSession={id => { setSelectedId(undefined); openSession(id); }}
          onEdit={() => { setSelectedId(undefined); setEditing(selected); }}
          onPause={() => perform(async () => {
            const saved = await daemon.updateSchedule(selected.id, { state: selected.state === "active" ? "paused" : "active" });
            if (selected.state === "completed" && saved.state === "active") setView("current");
          })}
          onRun={() => perform(() => daemon.runSchedule(selected.id), run => run.status === "failed" || run.status === "skipped"
            ? { text: t("schedules.runNotStarted", { title: selected.title, reason: run.error || t(runStatusKey(run)) }), error: true }
            : { text: t(run.status === "queued" ? "schedules.runQueued" : "schedules.runStarted", { title: selected.title }), error: false })}
          onDelete={() => Alert.alert(t("schedules.deleteTitle"), t("schedules.deleteDescription", { title: selected.title }), [
            { text: t("app.cancel"), style: "cancel" },
            { text: t("schedules.delete"), style: "destructive", onPress: () => { setSelectedId(undefined); perform(() => daemon.deleteSchedule(selected.id)); } },
          ])}
        />
      )}
      {/* Editing needs only the schedule (its workspace for runtime choices
          comes later if the catalog is still loading); creating needs the catalog. */}
      {editing && (editing !== "new" || data) && (
        <ScheduleEditor
          schedule={editing === "new" ? undefined : editing}
          currentState={editing === "new" ? undefined : schedules?.find(item => item.id === editing.id)?.state}
          onCompleted={saved => { setEditing(saved); void load.refresh(); }}
          projects={data?.projects ?? []}
          workspaces={data?.workspaces ?? []}
          sessions={data?.sessions ?? []}
          onClose={() => setEditing(undefined)}
          onSaved={showCurrent => { if (showCurrent) setView("current"); setEditing(undefined); void load.refresh(); }}
        />
      )}
    </View>
  );
}

function ScheduleDetail({ schedule, root, location, status, busy, titles, onClose, onOpenSession, onEdit, onPause, onRun, onDelete }: {
  schedule: Schedule;
  root?: string;
  location: string;
  /** The outcome of the last action, shown where it was taken. */
  status?: { text: string; error: boolean };
  busy: boolean;
  titles: Map<string, string>;
  onClose(): void;
  onOpenSession(id: string): void;
  onEdit(): void;
  onPause(): void;
  onRun(): void;
  onDelete(): void;
}) {
  useLocale();
  const catalog = useScheduleProfiles(schedule.target === "new_session" && schedule.profile ? root : undefined);
  const runtime = scheduleRuntimeLabel(schedule, catalog);
  const runs = newestRuns(schedule);
  const last = runs[0];
  const sessionRow = (id: string, title: string) => (
    <ListRow key={title + id} title={title} value={titles.get(id) || id} onPress={() => onOpenSession(id)} />
  );
  // A paused schedule that delivers into a session must be resumed to run.
  const runBlocked = schedule.state === "paused" && schedule.target === "this_session";
  return (
    <BottomSheet visible title={schedule.title} onClose={onClose} disabled={busy}>
      {status && <Notice text={status.text} error={status.error} />}
      {schedule.state === "paused" && !!schedule.paused_reason && (
        <Notice text={t("schedules.pausedReason", { reason: schedule.paused_reason })} error />
      )}
      <Text selectable style={[styles.text, { paddingHorizontal: space.xs }]}>{schedule.prompt}</Text>
      <ListGroup>
        <ListRow title={t("schedules.workspace")} subtitle={location} subtitleLines={0} />
        <ListRow title={t("app.state")} value={scheduleStateLabel(schedule)} />
        <ListRow title={t("schedules.frequency")} subtitle={describeScheduleFrequency(schedule)} />
        {schedule.target === "this_session" && schedule.session_id
          ? sessionRow(schedule.session_id, t("schedules.intoThisSession"))
          : <ListRow title={t("schedules.target")} subtitle={[t("schedules.newSessionEachRun"), runtime,
              schedule.approval_policy ? approvalPolicyLabel(schedule.approval_policy as ApprovalPolicy) : ""].filter(Boolean).join(" · ")} />}
        {schedule.created_by_session_id && sessionRow(schedule.created_by_session_id, t("schedules.createdBy"))}
        {schedule.next_run_at && schedule.state === "active" && (
          <ListRow title={t("schedules.nextRun")} value={formatScheduleDate(schedule.next_run_at)} />
        )}
        {last && <ListRow title={t("schedules.lastRun")} subtitle={`${t(runStatusKey(last))} · ${formatScheduleDate(last.at)}`} />}
      </ListGroup>
      <ListGroup>
        {(schedule.state !== "completed" || canEnableCompleted(schedule)) && (
          <ListRow icon={schedule.state === "active" ? Pause : Play} chevron={false} disabled={busy}
            title={t(schedule.state === "active" ? "schedules.pause" : schedule.state === "completed" ? "schedules.enable" : "schedules.resume")} onPress={onPause} />
        )}
        <ListRow icon={RotateCw} chevron={false} disabled={busy || runBlocked} title={t("schedules.runNow")}
          subtitle={runBlocked ? t("schedules.resumeToRun") : undefined} onPress={onRun} />
        <ListRow icon={Pencil} disabled={busy} title={t("schedules.edit")} onPress={onEdit} />
      </ListGroup>
      {runs.length > 0 && (
        <Section title={t("schedules.runHistoryCount", { count: runs.length })}>
          <ListGroup>
            {runs.map((run, index) => (
              <ListRow
                key={`${run.at}:${index}`}
                title={t(runStatusKey(run))}
                subtitle={[formatScheduleDate(run.at), run.manual ? t("schedules.run.manual") : "",
                  run.error && (run.status === "failed" || run.status === "skipped") ? run.error : ""].filter(Boolean).join(" · ")}
                value={run.session_id ? titles.get(run.session_id) || run.session_id : undefined}
                chevron={!!run.session_id}
                onPress={run.session_id ? () => onOpenSession(run.session_id!) : undefined}
              />
            ))}
          </ListGroup>
        </Section>
      )}
      <ListGroup>
        <ListRow icon={Trash} danger disabled={busy} title={t("schedules.delete")} onPress={onDelete} />
      </ListGroup>
    </BottomSheet>
  );
}
