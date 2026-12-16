import { t } from "./i18n/index";
import type { DisplayToolCall, DisplayToolResult } from "./zotigod";

export function isCodexActivity(call?: DisplayToolCall): call is DisplayToolCall & { name: string } {
  return call?.codex_activity === true && !!call.name?.startsWith("codex.");
}

export interface CodexActivity {
  icon: "globe" | "search" | "image" | "clock" | "tool";
  label: string;
  duration: string;
  title: string;
  failed: boolean;
  fields: [string, string][];
  copy: string;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// Only display the daemon's activity summary. Details often arrive on completion.
export function codexActivity(call: DisplayToolCall | undefined, result?: DisplayToolResult, live = false): CodexActivity | undefined {
  if (!isCodexActivity(call)) return;
  const kind = call.name.slice("codex.".length);
  let args: Record<string, unknown> = {};
  try {
    if (call.arguments) args = record(JSON.parse(call.arguments));
  } catch { /* A partial call can still have a complete result. */ }
  const data = record(result?.json);
  const value = (key: string) => {
    const raw = data[key] ?? args[key];
    return typeof raw === "string" ? raw.trim() : "";
  };
  const action = value("action");
  const url = value("url");
  const query = value("query");
  const file = value("file");
  const pattern = value("pattern");
  const ms = data.duration_ms;
  const elapsed = typeof ms === "number" && Number.isFinite(ms) && ms >= 0
    ? t("activity.ms", { count: ms }) : "";
  const duration = typeof ms === "number" && elapsed && ms >= 1000
    ? t("time.seconds", { count: Math.round(ms / 100) / 10 }) : elapsed;
  const status = value("status");
  const failed = !!result?.is_error || ["failed", "error", "denied", "declined", "interrupted", "cancelled", "canceled"].includes(status);
  const running = !result && live;
  const done = !failed && !!result && status === "completed";
  const state = failed ? t("conversationTimeline.failed") : running ? t("app.running")
    : done ? t("activity.done") : t("activity.unknown");
  const page = url.replace(/^https?:\/\//i, "");
  let icon: CodexActivity["icon"] = "tool";
  let label = t("activity.generic");
  let target = [kind, action].filter(Boolean).join(" · ");
  if (kind === "webSearch") {
    if (action === "openPage") {
      icon = "globe";
      label = t(done ? "activity.opened" : "activity.open");
      target = page;
    } else if (action === "findInPage") {
      icon = "search";
      label = t(done ? "activity.found" : "activity.find");
      target = pattern || page;
    } else if (action === "search" || (!action && query)) {
      icon = "search";
      label = t(done ? "activity.searched" : "activity.search");
      target = query;
    } else {
      icon = "globe";
      label = t("activity.web");
      target = page || query || action;
    }
  } else if (kind === "imageView") {
    icon = "image";
    label = t(done ? "activity.viewed" : "activity.view");
    target = file;
  } else if (kind === "sleep") {
    icon = "clock";
    label = t(done ? "activity.waited" : "activity.wait");
    target = "";
  }
  const fields: [string, string][] = [
    [t("activity.url"), url], [t("activity.query"), query], [t("activity.pattern"), pattern],
    [t("activity.file"), file], [t("activity.status"), state], [t("activity.duration"), elapsed],
  ];
  const summary = [label, target].filter(Boolean).join(" ");
  return {
    icon, failed, duration,
    label: done ? summary : summary + " · " + state,
    title: [kind, action].filter(Boolean).join(" · "),
    fields: fields.filter(([, text]) => text),
    copy: JSON.stringify({
      tool: call.name, action: action || undefined, url: url || undefined, query: query || undefined,
      file: file || undefined, pattern: pattern || undefined, status: status || (running ? "running" : "unknown"),
      duration_ms: elapsed ? ms : undefined,
    }, null, 2),
  };
}
