import { profileLabel } from "@zotigo/shared/modelSettings";
import { useScheduleProfiles } from "./useScheduleProfiles";
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { t, type MessageKey } from "@zotigo/shared/i18n/index";
import {
  browserTimeZone,
  frequencyTiming,
  scheduleFrequency,
  weekdayName,
  type ScheduleFrequency,
  type ScheduleFrequencyKind,
} from "@zotigo/shared/scheduleFrequency";
import type { Schedule, ScheduleCreateInput, ScheduleUpdateInput } from "@zotigo/shared/schedules";
import type { CatalogProject, CatalogSessionProjection, CatalogWorkspace, ProfilesResponse, AgentCatalogResponse } from "@zotigo/shared/zotigod";
import type { ModelFavorite } from "@zotigo/shared/modelFavorites";
import { BottomSheet, ChoiceRow } from "../../components/BottomSheet";
import { RuntimePicker } from "../../components/RuntimePicker";
import { Action, ListGroup, ListRow, Loading, Notice, TextField, errorText, space } from "../../components/ui";
import { useDaemon } from "../../platform/context";
import { useLocale } from "../../platform/i18n";
import { changeFrequencyKind, parseClock, parseRunAt, runAtText, runtimeInput, sameRuntime, scheduleRuntimeChoice } from "../../core/scheduleForm";

const frequencyKinds: { kind: ScheduleFrequencyKind; label: MessageKey }[] = [
  { kind: "once", label: "schedules.preset.once" },
  { kind: "hourly", label: "schedules.preset.hourly" },
  { kind: "daily", label: "schedules.preset.daily" },
  { kind: "weekdays", label: "schedules.preset.weekdays" },
  { kind: "weekly", label: "schedules.preset.weekly" },
  { kind: "cron", label: "schedules.preset.cron" },
];

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * Create or edit a schedule. The Desktop form, laid out as one sheet:
 * where it runs (create only), when, and the runtime for new-session runs.
 * Dates and times are typed as `YYYY-MM-DD HH:MM` / `HH:MM` in this
 * device's time zone; cron runs in the time zone field.
 */
export function ScheduleEditor({ schedule, currentState, onCompleted, projects, workspaces, sessions, onClose, onSaved }: {
  schedule?: Schedule;
  currentState?: Schedule["state"];
  onCompleted(saved: Schedule): void;
  projects: CatalogProject[];
  workspaces: CatalogWorkspace[];
  sessions: CatalogSessionProjection[];
  onClose(): void;
  onSaved(showCurrent: boolean): void;
}) {
  useLocale();
  const daemon = useDaemon();
  const initialFrequency = useMemo<ScheduleFrequency>(() => schedule ? scheduleFrequency(schedule) : { kind: "daily", hour: 9, minute: 0 }, [schedule]);
  const initialTimezone = schedule?.timezone || browserTimeZone();
  const [title, setTitle] = useState(schedule?.title ?? "");
  const [prompt, setPrompt] = useState(schedule?.prompt ?? "");
  const [workspaceId, setWorkspaceId] = useState(schedule?.workspace_id ?? workspaces.find(w => w.status === "ready")?.id ?? workspaces[0]?.id ?? "");
  const [target, setTarget] = useState<Schedule["target"]>(schedule?.target ?? "new_session");
  const [sessionId, setSessionId] = useState(schedule?.session_id ?? "");
  const [frequency, setFrequency] = useState<ScheduleFrequency>(initialFrequency);
  const [timezone, setTimezone] = useState(initialTimezone);
  // The field keeps what was typed; the frequency only takes complete values.
  const [runAt, setRunAt] = useState(initialFrequency.kind === "once" ? runAtText(initialFrequency.at) : "");
  const [clock, setClock] = useState("hour" in initialFrequency ? `${pad(initialFrequency.hour)}:${pad(initialFrequency.minute)}` : "09:00");
  // An existing new-session schedule starts from its saved runtime; undefined
  // means "workspace default" for a new one.
  const initialRuntime = useMemo(() => schedule ? scheduleRuntimeChoice(schedule) : undefined, [schedule]);
  const [runtime, setRuntime] = useState<ModelFavorite | undefined>(initialRuntime);
  const [pane, setPane] = useState<"form" | "workspace" | "target" | "session" | "frequency" | "day" | "runtime">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const workspace = workspaces.find(value => value.id === workspaceId);
  // The runtime belongs to schedules that start their own session; one that
  // delivers into a session uses that session's model.
  const runtimeEditable = (schedule?.target ?? target) === "new_session";
  const projectName = (id: string) => projects.find(project => project.id === id)?.name;
  const workspaceLabel = (value?: CatalogWorkspace) => value ? [projectName(value.project_id), value.title].filter(Boolean).join(" · ") : "";
  const workspaceSessions = useMemo(() => sessions.flatMap(entry => {
    const id = entry.runtime?.id ?? entry.organization?.session_id;
    const inWorkspace = entry.organization?.workspace_id === workspaceId;
    return id && inWorkspace && !entry.organization?.self_archived_at
      ? [{ id, title: entry.organization?.title || id }] : [];
  }), [sessions, workspaceId]);
  const clockValid = !("hour" in frequency) || !!parseClock(clock);
  const valid = !!title.trim() && !!prompt.trim() && (!!schedule || !!workspaceId)
    && (!!schedule || target === "new_session" || !!sessionId)
    && (frequency.kind !== "once" || !!parseRunAt(runAt))
    && (frequency.kind !== "cron" || !!frequency.expression.trim()) && clockValid;

  const timingChanged = !schedule || JSON.stringify(frequency) !== JSON.stringify(initialFrequency)
    || (frequency.kind !== "once" && timezone !== initialTimezone);
  // Polling updates the state without replacing the draft's original values.
  const [enablePending, setEnablePending] = useState(false);
  const state = currentState ?? schedule?.state;
  const reactivate = (state === "completed" && timingChanged) || (enablePending && state !== "paused");

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const timing = timingChanged ? frequencyTiming(frequency, timezone.trim() || browserTimeZone()) : {};
      if (schedule) {
        const input: ScheduleUpdateInput = { ...timing };
        if (reactivate) input.state = "active";
        if (title.trim() !== schedule.title) input.title = title.trim();
        if (prompt.trim() !== schedule.prompt) input.prompt = prompt.trim();
        if (runtimeEditable && runtime && !sameRuntime(runtime, initialRuntime)) Object.assign(input, runtimeInput(runtime));
        const saved = await daemon.updateSchedule(schedule.id, input);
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
          ...base,
          workspace_id: workspaceId,
          ...(runtime ? runtimeInput(runtime) : {}),
        };
        await daemon.createSchedule(input);
      }
      onSaved(!schedule || reactivate);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const setClockText = (text: string) => {
    setClock(text);
    const parsed = parseClock(text);
    if (parsed) setFrequency(current => "hour" in current ? { ...current, ...parsed } : current);
  };
  const titleKey: MessageKey = pane === "workspace" ? "schedules.workspace" : pane === "target" ? "schedules.target" : pane === "session" ? "schedules.session"
    : pane === "frequency" ? "schedules.frequency" : pane === "day" ? "schedules.day" : pane === "runtime" ? "schedules.runtime"
      : schedule ? "schedules.editTitle" : "schedules.newTitle";
  const [picked, setPicked] = useState<{ root: string; profiles: ProfilesResponse }>();
  const chosen = picked?.root === workspace?.root_path ? picked?.profiles : undefined;
  const initialProfiles = useScheduleProfiles(!chosen && runtime?.agent === "zotigo" && runtime.profile ? workspace?.root_path : undefined);
  const catalog = chosen ?? initialProfiles;
  const runtimeText = runtime
    ? runtime.agent === "codex" ? ["Codex", runtime.model, runtime.reasoningEffort].filter(Boolean).join(" · ") : `Zotigo · ${profileLabel(runtime.profile, catalog?.profiles, t("channelsPage.workspaceDefault2")) || t("channelsPage.workspaceDefault2")}`
    : t("channelsPage.workspaceDefault2");

  return (
    <BottomSheet visible title={t(titleKey)} onClose={onClose} disabled={busy} scroll={pane !== "runtime"}
      back={pane !== "form" ? { label: t("channelsPage.back"), onPress: () => setPane("form") } : undefined}>
      {pane === "workspace" && workspaces.map(value => (
        <ChoiceRow key={value.id} title={workspaceLabel(value)} selected={value.id === workspaceId}
          onPress={() => { if (workspaceId !== value.id) setPicked(undefined); setWorkspaceId(value.id); setSessionId(""); setPane("form"); }} />
      ))}
      {pane === "target" && (["new_session", "this_session"] as const).map(value => (
        <ChoiceRow key={value} title={t(value === "new_session" ? "schedules.newSessionEachRun" : "schedules.intoThisSession")}
          selected={target === value} onPress={() => { setTarget(value); setPane("form"); }} />
      ))}
      {pane === "session" && (workspaceSessions.length
        ? workspaceSessions.map(value => (
            <ChoiceRow key={value.id} title={value.title} selected={value.id === sessionId}
              onPress={() => { setSessionId(value.id); setPane("form"); }} />
          ))
        : <Notice text={t("schedules.noSessions")} />)}
      {pane === "frequency" && frequencyKinds.map(value => (
        <ChoiceRow key={value.kind} title={t(value.label)} selected={value.kind === frequency.kind}
          onPress={() => {
            // The current preset: keep the draft as typed, even if incomplete.
            if (value.kind === frequency.kind) { setPane("form"); return; }
            const next = changeFrequencyKind(frequency, value.kind);
            setFrequency(next);
            if ("hour" in next) setClock(`${pad(next.hour)}:${pad(next.minute)}`);
            if (next.kind === "once") setRunAt(runAtText(next.at));
            setPane("form");
          }} />
      ))}
      {pane === "day" && frequency.kind === "weekly" && [1, 2, 3, 4, 5, 6, 0].map(day => (
        <ChoiceRow key={day} title={weekdayName(day)} selected={day === frequency.day}
          onPress={() => { setFrequency({ ...frequency, day }); setPane("form"); }} />
      ))}
      {pane === "runtime" && workspace && (
        <ScheduleRuntimePane root={workspace.root_path} value={runtime} allowDefault={!schedule}
          onChange={(value, profiles) => {
            setPicked(profiles && { root: workspace.root_path, profiles });
            setRuntime(value);
            setPane("form");
          }} />
      )}
      {pane === "form" && (
        <View style={{ gap: space.lg }}>
          <TextField label={t("schedules.titleField")} value={title} maxLength={200} editable={!busy}
            placeholder={t("schedules.titlePlaceholder")} onChangeText={setTitle} autoCapitalize="sentences" />
          <TextField label={t("schedules.prompt")} value={prompt} multiline editable={!busy}
            placeholder={t("schedules.promptPlaceholder")} onChangeText={setPrompt} autoCapitalize="sentences" />
          {!schedule && (
            <ListGroup>
              <ListRow title={t("schedules.workspace")} value={workspaceLabel(workspace)} disabled={busy} onPress={() => setPane("workspace")} />
              <ListRow title={t("schedules.target")} value={t(target === "new_session" ? "schedules.newSessionEachRun" : "schedules.intoThisSession")}
                disabled={busy} onPress={() => setPane("target")} />
              {target === "this_session" && (
                <ListRow title={t("schedules.session")} disabled={busy}
                  value={workspaceSessions.find(value => value.id === sessionId)?.title || t("schedules.chooseSession")}
                  onPress={() => setPane("session")} />
              )}
            </ListGroup>
          )}
          <ListGroup>
              <ListRow title={t("schedules.frequency")} disabled={busy}
                value={t(frequencyKinds.find(value => value.kind === frequency.kind)!.label)} onPress={() => setPane("frequency")} />
              {frequency.kind === "weekly" && (
                <ListRow title={t("schedules.day")} value={weekdayName(frequency.day)} disabled={busy} onPress={() => setPane("day")} />
              )}
          </ListGroup>
          {frequency.kind === "once" && (
            <TextField label={t("schedules.runAt")} value={runAt} editable={!busy}
              placeholder="2026-12-31 09:00" keyboardType="numbers-and-punctuation"
              onChangeText={text => {
                setRunAt(text);
                const at = parseRunAt(text);
                if (at) setFrequency({ kind: "once", at });
              }} />
          )}
          {frequency.kind === "hourly" && (
            <TextField label={t("schedules.minute")} value={String(frequency.minute)} editable={!busy} keyboardType="number-pad"
              onChangeText={text => setFrequency({ kind: "hourly", minute: Math.min(59, Math.max(0, Math.trunc(Number(text) || 0))) })} />
          )}
          {"hour" in frequency && (
            <TextField label={t("schedules.time")} value={clock} editable={!busy} placeholder="09:00"
              keyboardType="numbers-and-punctuation" onChangeText={setClockText} />
          )}
          {frequency.kind === "cron" && (
            <TextField label={t("schedules.cron")} value={frequency.expression} editable={!busy} placeholder="0 9 * * 1-5"
              help={t("schedules.cronHelp")} onChangeText={expression => setFrequency({ kind: "cron", expression })} />
          )}
          {frequency.kind !== "once" && (
            <TextField label={t("schedules.timezone")} value={timezone} editable={!busy}
              help={frequency.kind === "cron" ? undefined : t("schedules.timezoneHelp")} onChangeText={setTimezone} />
          )}
          {runtimeEditable && (
            <ListGroup>
              <ListRow title={t("schedules.runtime")} value={runtimeText} disabled={busy || !workspace}
                subtitle={workspace ? undefined : t("schedules.loading")} onPress={() => setPane("runtime")} />
            </ListGroup>
          )}
          <Notice text={error} error />
          <Action primary block disabled={!valid || busy}
            label={busy ? t("confirmActionDialog.working") : schedule ? t(reactivate ? "schedules.saveAndEnable" : "schedules.save") : t("schedules.create")}
            onPress={() => void submit()} />
        </View>
      )}
    </BottomSheet>
  );
}

function ScheduleRuntimePane({ root, value, allowDefault, onChange }: { root: string; value?: ModelFavorite; allowDefault: boolean; onChange(value?: ModelFavorite, profiles?: ProfilesResponse): void }) {
  useLocale();
  const daemon = useDaemon();
  const [catalog, setCatalog] = useState<AgentCatalogResponse>();
  const [profiles, setProfiles] = useState<ProfilesResponse>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void Promise.all([daemon.modelCatalog(), daemon.profiles(root)])
      .then(([agents, values]) => { if (active) { setCatalog(agents); setProfiles(values); } })
      .catch(e => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [daemon, root]);
  return (
    <>
      <Notice text={error} error />
      {/* A saved schedule has a resolved runtime; the daemon cannot clear it back to "default". */}
      {allowDefault && <ChoiceRow title={t("channelsPage.workspaceDefault2")} selected={!value} onPress={() => onChange(undefined)} />}
      {!catalog && !error && <Loading />}
      {catalog && (
        <RuntimePicker agents={catalog.agents} unavailableAgents={catalog.unavailable_agents} profiles={profiles}
          disabled={false} confirmLabel={t("app.save")}
          value={value ?? { agent: "zotigo", profile: "" }} onConfirm={choice => onChange(choice, profiles)} />
      )}
    </>
  );
}
