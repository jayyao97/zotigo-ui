import { toLocalDateTimeInput, type ScheduleFrequency, type ScheduleFrequencyKind } from "@zotigo/shared/scheduleFrequency";
import type { ModelFavorite } from "@zotigo/shared/modelFavorites";
import type { Schedule, ScheduleRuntimeInput } from "@zotigo/shared/schedules";

/** Same carry-over rules as the Desktop dialog: switching presets keeps the time. */
export function changeFrequencyKind(current: ScheduleFrequency, kind: ScheduleFrequencyKind, now = Date.now()): ScheduleFrequency {
  // Picking the preset already in use changes nothing, like re-selecting a
  // <select> option on Desktop; otherwise "once" or "weekly" would reset.
  if (kind === current.kind) return current;
  const hour = "hour" in current ? current.hour : 9;
  const minute = "minute" in current ? current.minute : 0;
  switch (kind) {
    case "once": return { kind, at: toLocalDateTimeInput(new Date(now + 3_600_000)) };
    case "hourly": return { kind, minute };
    case "daily": case "weekdays": return { kind, hour, minute };
    case "weekly": return { kind, day: 1, hour, minute };
    case "cron": return { kind, expression: current.kind === "once" ? `${minute} ${hour} * * *` : current.kind === "cron" ? current.expression : "" };
  }
}

/** `HH:MM` → hour and minute, or undefined while the text is incomplete. */
export function parseClock(text: string): { hour: number; minute: number } | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : undefined;
}

/** `datetime-local` value (`YYYY-MM-DDTHH:MM`) → what the field shows. */
export function runAtText(value: string): string {
  return value.replace("T", " ");
}

/**
 * Typed `YYYY-MM-DD HH:MM` → `YYYY-MM-DDTHH:MM`, or undefined until it is a
 * complete, real local date and time. A date alone is refused: Hermes reads
 * an ISO date without a time as UTC midnight, not as local time.
 */
export function parseRunAt(text: string): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return undefined;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  if (hour > 23 || minute > 59) return undefined;
  // Rejects 2026-02-30 (the constructor rolls the date over) and a local
  // time a daylight-saving jump skips, such as 02:30 when clocks go to 03:00.
  const date = new Date(year, month - 1, day, hour, minute);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day
    || date.getHours() !== hour || date.getMinutes() !== minute) return undefined;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${match[1]}-${match[2]}-${match[3]}T${pad(hour)}:${match[5]}`;
}

/** A saved new-session schedule's runtime as a picker value; undefined when it has none. */
export function scheduleRuntimeChoice(schedule: Pick<Schedule, "target" | "agent" | "profile" | "model" | "reasoning_effort">): ModelFavorite | undefined {
  if (schedule.target !== "new_session" || !schedule.agent) return undefined;
  if (schedule.agent === "codex") return { agent: "codex", model: schedule.model ?? "", reasoningEffort: schedule.reasoning_effort ?? "" };
  return { agent: "zotigo", profile: schedule.profile ?? "" };
}

/** Picker value → the fields the daemon takes on create and update. */
export function runtimeInput(runtime: ModelFavorite): ScheduleRuntimeInput {
  return runtime.agent === "codex"
    ? { agent: "codex", model: runtime.model, reasoning_effort: runtime.reasoningEffort }
    : { agent: "zotigo", ...(runtime.profile ? { profile: runtime.profile } : {}) };
}

export function sameRuntime(a: ModelFavorite | undefined, b: ModelFavorite | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Whether the schedules screen should read its catalog again: only when it
 * was skipped as unsupported and schedules now load. Keyed on that state, not
 * on each poll's list, so a slow catalog read is not replaced before it lands.
 */
export function catalogRecoveryKey(schedules: unknown, catalog: unknown): "recover" | "idle" {
  return Array.isArray(schedules) && catalog === null ? "recover" : "idle";
}
