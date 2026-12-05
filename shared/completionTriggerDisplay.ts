import type { DisplayToolCall, DisplayToolResult } from "./zotigod";

// create_completion_trigger is the pre-split tool name; keep its history linked.
export function isCompletionTriggerCall(call: DisplayToolCall | undefined): boolean {
  return Boolean(call?.name && /(^|[._])(create_callback|watch_session|create_completion_trigger)$/.test(call.name));
}

// The legacy tool registered watches through watch_session_id.
export function isSessionWatchCall(call: DisplayToolCall | undefined): boolean {
  if (!call?.name) return false;
  if (/(^|[._])watch_session$/.test(call.name)) return true;
  return /(^|[._])create_completion_trigger$/.test(call.name) && /"watch_session_id"\s*:\s*"[^"]/.test(call.arguments ?? "");
}

export function createdCompletionTrigger(call: DisplayToolCall | undefined, result: DisplayToolResult | undefined): string | undefined {
  if (!isCompletionTriggerCall(call) || !result || result.is_error) return;
  let value = result.json;
  if (value === undefined) {
    try { value = JSON.parse(result.text || (result.content ?? []).map(part => part.text ?? "").join("\n")); } catch { return; }
  }
  if (!value || typeof value !== "object" || !("trigger_id" in value)) return;
  return typeof value.trigger_id === "string" && value.trigger_id ? value.trigger_id : undefined;
}
