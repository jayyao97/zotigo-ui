import { getLocale, t } from "./i18n/index";
import type { Schedule, ScheduleTiming } from "./schedules";

/** Form presets for a schedule's timing. Every recurring preset is a cron shape. */
export type ScheduleFrequency =
  | { kind: "once"; at: string }
  | { kind: "hourly"; minute: number }
  | { kind: "daily"; hour: number; minute: number }
  | { kind: "weekdays"; hour: number; minute: number }
  | { kind: "weekly"; day: number; hour: number; minute: number }
  | { kind: "cron"; expression: string };

export type ScheduleFrequencyKind = ScheduleFrequency["kind"];
export type RecurringFrequency = Exclude<ScheduleFrequency, { kind: "once" }>;

export function browserTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; }
  catch { return "UTC"; }
}

/** Compiles a recurring preset to a 5-field cron expression. */
export function frequencyCron(frequency: RecurringFrequency): string {
  switch (frequency.kind) {
    case "hourly": return `${frequency.minute} * * * *`;
    case "daily": return `${frequency.minute} ${frequency.hour} * * *`;
    case "weekdays": return `${frequency.minute} ${frequency.hour} * * 1-5`;
    case "weekly": return `${frequency.minute} ${frequency.hour} * * ${frequency.day}`;
    case "cron": return frequency.expression.trim().split(/\s+/).join(" ");
  }
}

function field(value: string, max: number): number | undefined {
  if (!/^\d{1,2}$/.test(value)) return undefined;
  const number = Number(value);
  return number <= max ? number : undefined;
}

/** Recognizes the preset cron shapes; anything else stays a custom expression. */
export function parseCronFrequency(cron: string): RecurringFrequency {
  const expression = cron.trim().split(/\s+/).join(" ");
  const parts = expression.split(" ");
  if (parts.length === 5 && parts[2] === "*" && parts[3] === "*") {
    const [minuteText, hourText, , , dayText] = parts;
    const minute = field(minuteText, 59);
    if (minute !== undefined) {
      if (hourText === "*" && dayText === "*") return { kind: "hourly", minute };
      const hour = field(hourText, 23);
      if (hour !== undefined) {
        if (dayText === "*") return { kind: "daily", hour, minute };
        if (dayText === "1-5") return { kind: "weekdays", hour, minute };
        const day = field(dayText, 6);
        if (day !== undefined) return { kind: "weekly", day, hour, minute };
      }
    }
  }
  return { kind: "cron", expression };
}

/** Timing fields for the daemon. `once` takes a `datetime-local` value in browser time. */
export function frequencyTiming(frequency: ScheduleFrequency, timezone: string): ScheduleTiming {
  if (frequency.kind === "once") return { at: fromLocalDateTimeInput(frequency.at) };
  return { cron: frequencyCron(frequency), timezone };
}

/** The form preset for an existing schedule. */
export function scheduleFrequency(schedule: Pick<Schedule, "at" | "cron">): ScheduleFrequency {
  if (schedule.cron) return parseCronFrequency(schedule.cron);
  return { kind: "once", at: schedule.at ? toLocalDateTimeInput(schedule.at) : "" };
}

const pad = (value: number) => String(value).padStart(2, "0");

/** RFC3339 → `YYYY-MM-DDTHH:MM` in browser time, for `<input type="datetime-local">`. */
export function toLocalDateTimeInput(value: string | Date): string {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** `datetime-local` value in browser time → RFC3339 (UTC). */
export function fromLocalDateTimeInput(value: string): string {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) throw new Error(t("schedules.invalidTime"));
  return date.toISOString();
}

export function weekdayName(day: number): string {
  // 2026-01-04 is a Sunday; cron counts days from Sunday = 0.
  return new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(getLocale(), { weekday: "long", timeZone: "UTC" });
}

export function formatScheduleDate(value: string, timeZone?: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try { return date.toLocaleString(getLocale(), { dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }); }
  catch { return date.toLocaleString(getLocale(), { dateStyle: "medium", timeStyle: "short" }); }
}

/** Human description of a schedule's timing; custom cron shows the raw expression. */
export function describeScheduleFrequency(schedule: Pick<Schedule, "at" | "cron" | "timezone">, localTimeZone = browserTimeZone()): string {
  if (!schedule.cron) return schedule.at ? t("schedules.frequency.onceAt", { time: formatScheduleDate(schedule.at) }) : t("schedules.frequency.unknown");
  const frequency = parseCronFrequency(schedule.cron);
  const timezone = schedule.timezone || "UTC";
  if (frequency.kind === "cron") return t("schedules.frequency.cron", { cron: frequency.expression, timezone });
  const time = frequency.kind === "hourly" ? "" : `${pad(frequency.hour)}:${pad(frequency.minute)}`;
  const text = frequency.kind === "hourly" ? t("schedules.frequency.hourly", { minute: pad(frequency.minute) })
    : frequency.kind === "daily" ? t("schedules.frequency.daily", { time })
      : frequency.kind === "weekdays" ? t("schedules.frequency.weekdays", { time })
        : t("schedules.frequency.weekly", { day: weekdayName(frequency.day), time });
  return timezone === localTimeZone ? text : t("schedules.frequency.withTimezone", { text, timezone });
}
