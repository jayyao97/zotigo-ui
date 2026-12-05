import type { Schedule, ScheduleCreateInput, ScheduleFilter, ScheduleRun, ScheduleUpdateInput } from "../../shared/schedules";
import { expectArray, expectOptionalBoolean, expectOptionalString, expectRecord, expectString } from "./validation";
import { ZotigodRequestError, jsonRequest, requestJSON } from "./http";

const scheduleStates = ["active", "paused", "completed"] as const;
const runStatuses = ["started", "queued", "delivered", "cancelled", "skipped", "failed"] as const;

/** Lists schedules; `null` means this daemon does not support schedules. */
export async function listSchedules(filter: ScheduleFilter = {}): Promise<Schedule[] | null> {
  const query = new URLSearchParams();
  if (filter.workspaceId) query.set("workspace_id", filter.workspaceId);
  if (filter.sessionId) query.set("session_id", filter.sessionId);
  const search = query.toString();
  let data: unknown;
  try { data = await requestJSON(`/schedules${search ? `?${search}` : ""}`); }
  catch (error) {
    if (error instanceof ZotigodRequestError && (error.status === 404 || error.status === 405)) return null;
    throw error;
  }
  const response = expectRecord(data, "schedule list");
  return expectArray(response.items, "schedules").map((value, index) => parseSchedule(value, `schedules[${index}]`));
}

export async function createSchedule(input: ScheduleCreateInput): Promise<Schedule> {
  return parseSchedule(await requestJSON("/schedules", jsonRequest("POST", { ...input })), "created schedule");
}

export async function updateSchedule(id: string, input: ScheduleUpdateInput): Promise<Schedule> {
  return parseSchedule(await requestJSON(`/schedules/${encodeURIComponent(id)}`, jsonRequest("PATCH", { ...input })), "updated schedule");
}

export async function deleteSchedule(id: string): Promise<void> {
  await requestJSON(`/schedules/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function runSchedule(id: string): Promise<ScheduleRun> {
  return parseScheduleRun(await requestJSON(`/schedules/${encodeURIComponent(id)}/run`, { method: "POST" }), "schedule run");
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], context: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) throw new Error(`Invalid ${context}`);
  return value as T;
}

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value ? { [key]: value } as Record<K, string> : {};
}

function parseScheduleRun(value: unknown, context: string): ScheduleRun {
  const row = expectRecord(value, context);
  return {
    at: expectString(row.at, `${context}.at`),
    ...(expectOptionalBoolean(row.manual, `${context}.manual`) ? { manual: true } : {}),
    status: oneOf(row.status, runStatuses, `${context}.status`),
    ...optional("session_id", expectOptionalString(row.session_id, `${context}.session_id`)),
    ...optional("command_id", expectOptionalString(row.command_id, `${context}.command_id`)),
    ...optional("error", expectOptionalString(row.error, `${context}.error`)),
  };
}

function parseSchedule(value: unknown, context: string): Schedule {
  const row = expectRecord(value, context);
  const text = (key: string) => expectOptionalString(row[key], `${context}.${key}`);
  return {
    id: expectString(row.id, `${context}.id`),
    workspace_id: expectString(row.workspace_id, `${context}.workspace_id`),
    target: oneOf(row.target, ["new_session", "this_session"] as const, `${context}.target`),
    ...optional("session_id", text("session_id")),
    title: expectString(row.title, `${context}.title`),
    prompt: expectString(row.prompt, `${context}.prompt`),
    ...optional("at", text("at")),
    ...optional("cron", text("cron")),
    ...optional("timezone", text("timezone")),
    ...optional("agent", text("agent")),
    ...optional("profile", text("profile")),
    ...optional("model", text("model")),
    ...optional("reasoning_effort", text("reasoning_effort")),
    ...optional("approval_policy", text("approval_policy")),
    ...optional("created_by_session_id", text("created_by_session_id")),
    state: oneOf(row.state, scheduleStates, `${context}.state`),
    ...optional("paused_reason", text("paused_reason")),
    ...optional("next_run_at", text("next_run_at")),
    created_at: expectString(row.created_at, `${context}.created_at`),
    updated_at: expectString(row.updated_at, `${context}.updated_at`),
    runs: row.runs == null ? [] : expectArray(row.runs, `${context}.runs`).map((run, index) => parseScheduleRun(run, `${context}.runs[${index}]`)),
  };
}
