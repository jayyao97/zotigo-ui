import { useCallback, useEffect, useState } from "react";
import { AppState, Text, View } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { getLocale, t, type MessageKey } from "@zotigo/shared/i18n/index";
import { describeScheduleFrequency, formatScheduleDate } from "@zotigo/shared/scheduleFrequency";
import type { Schedule } from "@zotigo/shared/schedules";
import { useLocale } from "../platform/i18n";
import { useDaemon } from "../platform/context";
import { scheduleStateLabel } from "../features/schedules/SchedulesScreen";
import { Action, ListGroup, ListRow, Notice, Section, colors, errorText, styles } from "./ui";
import type { ClientApi } from "@zotigo/shared/clientTypes";

type Trigger = NonNullable<Awaited<ReturnType<ClientApi["listCompletionTriggers"]>>>[number];
type TriggerState = NonNullable<Trigger["state"]>;
type Tone = "waiting" | "queued" | "delivered" | "inactive";

// Finished notifications older than this fold away, as on Desktop. The record
// has no end time; its expiry is the closest bound the daemon reports.
const recentFinishedMs = 3 * 24 * 60 * 60 * 1000;

/** Where a notification is, in Desktop's words: a fired trigger becomes queued input. */
export function triggerStateLabel(item: Trigger, state: TriggerState): { key: MessageKey; tone: Tone } {
  if (state === "pending") return { key: item.watch_session_id ? "completionTriggers.waitingSession" : "completionTriggers.waitingCallback", tone: "waiting" };
  if (state !== "fired") return { key: `completionTriggers.${state}`, tone: "inactive" };
  switch (item.callback_state) {
    case "queued": return { key: "completionTriggers.callbackQueued", tone: "queued" };
    case "delivered": return { key: "completionTriggers.callbackDelivered", tone: "delivered" };
    case "cancelled": return { key: "completionTriggers.cancelled", tone: "inactive" };
    default: return { key: "completionTriggers.fired", tone: "delivered" };
  }
}

const toneColor = (tone: Tone) => tone === "waiting" ? colors.accent : tone === "queued" ? colors.warning : colors.muted;

export function CompletionNotifications({ sessionId, sessionTitle, onOpenSchedules }: { sessionId: string; sessionTitle?: (id: string) => string | undefined; onOpenSchedules: (id: string) => void }) {
  useLocale();
  const client = useDaemon();
  const focused = useIsFocused();
  const [items, setItems] = useState<Trigger[] | null>();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [showOlder, setShowOlder] = useState(false);
  useEffect(() => {
    if (!focused) return;
    let disposed = false;
    // One guard per read: a slow schedule read must not skip notification
    // refreshes, and the reverse.
    let triggersInFlight = false;
    let schedulesInFlight = false;
    async function refresh(initial = false) {
      if (disposed || (!initial && AppState.currentState !== "active")) return;
      // Schedules are an addition to this sheet; a failed read never hides notifications.
      if (!schedulesInFlight) {
        schedulesInFlight = true;
        void client.listSchedules().then(all => {
          if (!disposed && all) setSchedules(all.filter(schedule => schedule.session_id === sessionId || schedule.created_by_session_id === sessionId));
        }, () => {}).finally(() => { schedulesInFlight = false; });
      }
      if (triggersInFlight) return;
      triggersInFlight = true;
      try {
        const result = await client.listCompletionTriggers(sessionId);
        if (!disposed) { setItems(result); setError(""); }
      } catch (e) { if (!disposed) setError(errorText(e)); }
      finally { triggersInFlight = false; }
    }
    void refresh(true);
    const timer = setInterval(() => void refresh(), 5000);
    const subscription = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
    return () => { disposed = true; clearInterval(timer); subscription.remove(); };
  }, [client, sessionId, focused, revision]);
  const cancel = useCallback(async (id: string) => {
    setBusy(true);
    try { await client.cancelCompletionTrigger(sessionId, id); setError(""); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); setRevision(value => value + 1); }
  }, [client, sessionId]);
  const labeled = (items ?? []).map(item => {
    const state: TriggerState = (item.state ?? "pending") === "pending" && Date.parse(item.expires_at) <= Date.now() ? "expired" : item.state ?? "pending";
    return { item, state, label: triggerStateLabel(item, state) };
  });
  const cutoff = Date.now() - recentFinishedMs;
  const old = ({ item, label }: (typeof labeled)[number]) => (label.tone === "delivered" || label.tone === "inactive") && Date.parse(item.expires_at) < cutoff;
  const visible = showOlder ? labeled : labeled.filter(entry => !old(entry));
  const hidden = labeled.length - visible.length;
  return <View style={{ gap: 12 }}>
    <Notice text={error} error />
    {schedules.length > 0 && <Section title={t("schedules.sessionTitle")}>
      <ListGroup>
        {schedules.map(schedule => <ListRow key={schedule.id} title={schedule.title} value={scheduleStateLabel(schedule)}
          subtitle={[t(schedule.session_id === sessionId ? "schedules.deliversHere" : "schedules.createdHere"), describeScheduleFrequency(schedule),
            schedule.next_run_at && schedule.state === "active" ? t("schedules.nextRunAt", { time: formatScheduleDate(schedule.next_run_at) }) : ""].filter(Boolean).join(" · ")}
          onPress={() => onOpenSchedules(schedule.id)} />)}
      </ListGroup>
    </Section>}
    {items === undefined ? <Notice text={t("completionTriggers.loading")} /> : items === null ? <Notice text={t("completionTriggers.unsupported")} /> : !visible.length && !hidden ? <Notice text={t("completionTriggers.empty")} /> : visible.map(({ item, state, label }) => (
      <Section key={item.id} title={item.title}>
        <Text style={[styles.muted, { color: toneColor(label.tone) }]}>{t(label.key)}</Text>
        {item.watch_session_id && <Text selectable style={styles.muted}>{t("completionTriggers.watching", { p0: sessionTitle?.(item.watch_session_id) || item.watch_session_id })}</Text>}
        <Text selectable style={styles.text}>{item.on_fire}</Text>
        <Notice text={t("completionTriggers.expires", { p0: new Date(item.expires_at).toLocaleString(getLocale()) })} />
        {state === "pending" && <><Action label={t("completionTriggers.cancelAction")} secondary disabled={busy} onPress={() => void cancel(item.id)} /><Notice text={t("completionTriggers.cancelHelp")} /></>}
      </Section>
    ))}
    {hidden > 0 && <Action secondary label={t("completionTriggers.showOlder", { count: hidden })} onPress={() => setShowOlder(true)} />}
  </View>;
}
