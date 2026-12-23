import { t, getLocale } from "./i18n/index";
import { taskCards, taskLabelKey, type MainOverview, type TaskVersion } from "./mainAgent";
import { mainSessionId } from "./runtimeSwitches";
import type { DisplayItem, SessionItemsResponse } from "./zotigod";

export type Source = { session: string; sequence?: number; through?: number };
export type WorkLink = Source | { task: string; version?: number };
export type Report = {
  title?: string;
  kind: "task" | "inbox";
  task_id?: string;
  version?: number;
  sources?: Source[];
};
export type Dispatch = {
  command: string;
  session: string;
  task?: string;
  version?: number;
  status: "accepted" | "queued" | "outcome_unknown";
};
export const relatedFilters = ["open", "ended", "all"] as const;
export type RelatedFilter = typeof relatedFilters[number];
export type RelatedQuery = { view: "related"; session_id: string; filter?: RelatedFilter; limit?: string; offset?: string };
export type WorkQuery = RelatedQuery | { view: "task"; task_id: string };

const sessionID = /^sess_(?!review_)[a-zA-Z0-9_-]{1,200}$/;
const taskID = /^task_[a-zA-Z0-9_-]{1,95}$/;
const positive = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;

// Internal anchors are read-only destinations on the current host. Never scan
// model prose, code blocks or arbitrary URLs for IDs.
export function workLink(href: string): WorkLink | undefined {
  if (href.startsWith("#task-") && taskID.test(href.slice(6))) return { task: href.slice(6) };
  if (!href.startsWith("#session-")) return;
  const [session, seq, ...extra] = href.slice(9).split("/");
  if (!sessionID.test(session) || extra.length) return;
  if (seq === undefined) return { session };
  if (/^[1-9]\d*$/.test(seq) && positive(Number(seq))) return { session, sequence: Number(seq) };
}

export function parseReport(value: unknown): Report | undefined {
  if (!value || typeof value !== "object") return;
  const r = value as Report;
  if (r.kind !== "task" && r.kind !== "inbox") return;
  const sources: Source[] = [];
  if (Array.isArray(r.sources))
    for (const s of r.sources) {
      if (
        typeof s?.session !== "string" ||
        !sessionID.test(s.session) ||
        sources.some((x) => x.session === s.session)
      )
        continue;
      sources.push({
        session: s.session,
        sequence: positive(s.sequence) ? s.sequence : undefined,
        through: positive(s.through) ? s.through : undefined,
      });
      if (sources.length === 32) break;
    }
  return {
    kind: r.kind,
    title: typeof r.title === "string" ? r.title : undefined,
    sources,
    task_id: typeof r.task_id === "string" && taskID.test(r.task_id) ? r.task_id : undefined,
    version: positive(r.version) ? r.version : undefined,
  };
}

export function mainReport(id: string, item: DisplayItem): Report | undefined {
  if (id !== mainSessionId || item.type !== "assistant_message" || item.subagent) return;
  const kind = item.id.startsWith("main_report_")
    ? "task"
    : item.id.startsWith("main_inbox_")
      ? "inbox"
      : undefined;
  if (!kind) return;
  const report = parseReport(item.report);
  return report?.kind === kind ? report : { kind };
}

// Dispatch titles can contain the whole delegated prompt. Keep navigation
// labels independent of the prompt and identify parallel receipts by order.
export function dispatchLabel(index: number, count: number) {
  return count > 1 ? t("work.openSource", { number: index + 1 }) : t("work.open");
}

export function dispatchRows(items: DisplayItem[]): Dispatch[] {
  const rows = new Map<string, Dispatch>();
  for (const item of items) {
    if (item.type !== "assistant_message" || item.subagent) continue;
    for (const part of item.content ?? []) {
      const result = part.tool_result;
      if (
        !result ||
        result.is_error ||
        !/^(?:zotigo(?:__?|\.))?(?:create_session|send_session_message)$/.test(result.tool_name ?? "")
      )
        continue;
      let data = result.json;
      const text = result.text || result.content?.find((c) => c.type === "text")?.text;
      if (!data && text && text.length < 32768) {
        try {
          data = JSON.parse(text);
        } catch {
          continue;
        }
      }
      if (!data || typeof data !== "object") continue;
      const {
        session_id: session,
        task_id: task,
        task_version: version,
        status,
        command_id: key,
      } = data as Record<string, unknown>;
      if (
        typeof session !== "string" ||
        !sessionID.test(session) ||
        typeof key !== "string" ||
        !key ||
        (status !== "accepted" && status !== "queued" && status !== "outcome_unknown")
      )
        continue;
      rows.set(key, {
        command: key,
        session,
        task: typeof task === "string" && taskID.test(task) ? task : undefined,
        version: positive(version) ? version : undefined,
        status,
      });
    }
  }
  return [...rows.values()];
}

export function reportTime(item: DisplayItem) {
  const date = new Date(item.created_at);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString(getLocale(), { dateStyle: "medium", timeStyle: "short" })
    : "";
}

// Recheck assignments at turn boundaries, never for streaming token deltas.
export function taskRefreshSequence(items: DisplayItem[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const row = items[i];
    if (!row.subagent && row.sequence > 0 && row.type.startsWith("turn_")) return row.sequence;
  }
  return 0;
}

export const relatedPageSize = 5;
export function relatedQuery(session_id: string, filter: RelatedFilter, page: number): RelatedQuery {
  return { view: "related", session_id, filter, limit: String(relatedPageSize), offset: String(page * relatedPageSize) };
}

export function relatedTasks(data: MainOverview) {
  const rows = new Map<string, TaskVersion>();
  for (const history of Object.values(data.tasks ?? {})) {
    for (const v of history) {
      if (taskID.test(v.id) && (rows.get(v.id)?.version ?? -1) < v.version) rows.set(v.id, v);
    }
  }
  return [...rows.values()].sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
}

// Older hosts ignore pagination and do not expose the outcome. Keep their
// bounded index browsable without implying an assignment is still running.
export function relatedPage(data: MainOverview, filter: RelatedFilter, page: number) {
  const legacy = data.relatedTotal === undefined;
  const rows = relatedTasks(data).filter(row => {
    if (!legacy || filter === "all") return true;
    return (filter === "open") === (row.state === "active");
  });
  const total = data.relatedTotal ?? rows.length;
  const last = Math.max(0, Math.ceil(total / relatedPageSize) - 1);
  return { total, last, legacy, rows: legacy ? rows.slice(page * relatedPageSize, (page + 1) * relatedPageSize) : rows };
}

export function relatedSubtitle(row: TaskVersion) {
  const status = row.relatedStatus ?? (row.state === "active" ? "unknown" : row.state);
  const date = new Date(row.created);
  const time = Number.isFinite(date.getTime()) ? date.toLocaleString(getLocale(), { dateStyle: "short", timeStyle: "short" }) : "";
  return [t(`work.status.${status}`), time, t("main.version", { version: row.version }), "#" + row.id.replace(/^task_/, "").slice(-8)].filter(Boolean).join(" · ");
}

type Reader = {
  task: (id: string) => Promise<MainOverview>;
  window: (id: string, sequence: number) => Promise<SessionItemsResponse>;
};
export interface WorkDetail {
  heading: string;
  task?: { version: string; status: string; instruction?: string; acceptance?: string; summaries: string[] };
  paragraphs: string[];
  links: { title: string; to: Source }[];
  before?: string;
  after?: string;
}

function original(row?: DisplayItem) {
  if (!row || row.subagent || !["assistant_message", "user_message", "steering_message"].includes(row.type))
    return "";
  return (
    row.content
      ?.filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n")
      .trim() || (row.type === "assistant_message" ? "" : (row.command?.text?.trim() ?? ""))
  );
}

export function taskDetail(to: { task: string; version?: number }, data: MainOverview): WorkDetail {
  const versions = data.tasks?.[to.task];
  const version = to.version ? versions?.find((v) => v.version === to.version) : versions?.[0];
  if (!version) throw Error(t("work.unavailable"));
  const card = taskCards(data).find((c) => c.id === to.task);
  const latest = versions?.[0];
  const status = card ? t(taskLabelKey(card))
    : latest?.state === "closed" ? t(latest.completed ? "panel.completed" : "main.closedTask")
    : latest?.state === "cancelled" ? t("main.state.cancelled") : t("main.awaiting");
  const matches = data.events.filter((e) => e.task === to.task && e.version === version.version);
  const task = {
    version: t("main.version", { version: version.version }),
    status: latest && latest.version !== version.version ? t("work.newer", { version: latest.version }) : status,
    instruction: version.instruction,
    acceptance: version.acceptance,
    summaries: [...new Set(matches.flatMap((e) => (e.summary ? [e.summary] : [])))],
  };
  return {
    heading: version.goal,
    task,
    paragraphs: [
      task.version,
      task.status,
      task.instruction && t("main.instruction") + "\n" + task.instruction,
      task.acceptance && t("main.criteria") + "\n" + task.acceptance,
      ...task.summaries,
    ].filter((p): p is string => !!p),
    links: matches.flatMap((e) =>
      e.target && sessionID.test(e.target)
        ? [
            {
              title: e.title,
              to: { session: e.target, sequence: e.followup?.sequence, through: e.targetSequence },
            },
          ]
        : [],
    ),
  };
}

// Read an isolated history window. Do not advance the live SSE or read cursor.
export async function workDetail(to: WorkLink, read: Reader): Promise<WorkDetail> {
  if ("task" in to) return taskDetail(to, await read.task(to.task));
  const sequence = to.sequence ?? to.through;
  if (!sequence) throw Error(t("work.unavailable"));
  const { items } = await read.window(to.session, sequence);
  // A terminal boundary may precede a later, unrelated exchange. Never
  // present that later exchange as the result of this task.
  const rows = items.filter((row) => original(row) && (to.sequence || row.sequence < sequence));
  const index = to.sequence ? rows.findIndex((r) => r.sequence === sequence) : rows.length - 1;
  const row = rows[index];
  if (!row) throw Error(t("work.unavailable"));
  return {
    heading: reportTime(row),
    before: original(rows[index - 1]),
    paragraphs: [original(row)],
    after: original(rows[index + 1]),
    links: [],
  };
}
