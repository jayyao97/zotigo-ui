import { parseIndex } from "../../shared/attention";
import type { MainOverview, MainSettings } from "../../shared/mainAgent";
import { parseMainOverview, parseMainSettings } from "../../shared/mainAgentWire";
import { expectRecord, expectString } from "./validation";
export { parseMainOverview, parseMainSettings } from "../../shared/mainAgentWire";
import { requestJSON, jsonRequest, forgetDaemonFeatures } from "./http";

export async function mainSettings(input?: unknown): Promise<MainSettings> {
  const path = "/main-agent/settings";
  if (input == null) return parseMainSettings(await requestJSON(path));
  const change = expectRecord(input, "main agent settings change");
  const data = await requestJSON(path, { ...jsonRequest("PATCH", change), signal: AbortSignal.timeout(105000) });
  forgetDaemonFeatures();
  return parseMainSettings(data);
}

export async function openMainAgent(): Promise<string> {
  const data = expectRecord(await requestJSON("/main-agent", { method: "POST" }), "main agent");
  return expectString(data.session_id, "main session");
}

export async function decideTask(input: unknown): Promise<void> {
  const { task_id, task_version, action } = expectRecord(input, "task decision");
  if (typeof task_id !== "string" || !Number.isSafeInteger(task_version) ||
      !["complete", "close", "reopen"].includes(String(action))) throw new Error("Invalid task decision");
  await requestJSON("/main-agent/task", jsonRequest("POST", { task_id, task_version, action }));
}

export async function mainOverview(query?: unknown): Promise<MainOverview> {
  if (query == null) return parseMainOverview(await requestJSON("/main-agent"));
  const input = expectRecord(query, "date range");
  const view = expectString(input.view, "view");
  if (view === "related" || view === "task" || view === "attention") {
    const params = new URLSearchParams({ view });
    if (view === "related") {
      params.set("session_id", expectString(input.session_id, "session"));
      for (const key of ["filter", "offset", "limit"]) {
        if (input[key] !== undefined) params.set(key, expectString(input[key], key));
      }
    }
    if (view === "task") params.set("task_id", expectString(input.task, "task"));
    const data = expectRecord(await requestJSON("/main-agent?" + params), "main agent");
    if (data.view !== view) throw new Error("Unsupported Main Agent view");
    return parseMainOverview(data);
  }
  if (view !== "board" && view !== "usage") throw new Error("Invalid Main Agent view");
  const params = new URLSearchParams({ view, since: expectString(input.since, "since"), until: expectString(input.until, "until") });
  const data = expectRecord(await requestJSON("/main-agent?" + params), "main agent");
  if (data.view !== view) throw new Error("This daemon does not support dated Main Agent views");
  return parseMainOverview(data);
}

export async function attention(query?: unknown) {
  const suffix = query == null ? "" : "?q=" + encodeURIComponent(expectString(query, "query"));
  return parseIndex(await requestJSON("/attention" + suffix));
}
