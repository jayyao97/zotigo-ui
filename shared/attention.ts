import { workLink, mainReport, type WorkLink, type Source } from "./workLinks";
import type { DisplayItem } from "./zotigod";
import { mainSessionId } from "./runtimeSwitches";
import { t } from "./i18n";

export type Entry = {
  kind: "approval" | "input" | "decision" | "saved" | "resume" | "change" | "mention";
  key: string;
  title: string;
  to: WorkLink;
  until?: number;
};
export type Index = { partial?: boolean; pending: Entry[]; links: Entry[]; changes: Entry[] };
export const emptyIndex: Index = { pending: [], links: [], changes: [] };
export function anchor(to: WorkLink) {
  return "task" in to
    ? "#task-" + to.task
    : "#session-" + to.session + (to.sequence ? "/" + to.sequence : "");
}
export function parseIndex(raw: unknown): Index {
  const data = raw as { partial?: unknown; pending: unknown[]; links: unknown[] };
  if (!Array.isArray(data?.links) || !Array.isArray(data.pending)) throw Error("Invalid attention index");
  const result: Index = { pending: [], links: [], changes: [] };
  if (data.partial === true) result.partial = true;
  for (const [pending, rows] of [
    [true, data.pending],
    [false, data.links],
  ] as const) {
    for (const r of rows) {
      if (!r || typeof r !== "object") continue;
      const v = r as Record<string, unknown>;
      if (typeof v.title !== "string") continue;
      const to =
        typeof v.task === "string"
          ? workLink("#task-" + v.task)
          : typeof v.session === "string" && !v.session.includes("/")
            ? workLink("#session-" + v.session)
            : undefined;
      if (!to) continue;
      const title = (v.workspace && typeof v.workspace === "string" ? v.workspace + " · " : "") + v.title;
      if (!pending) {
        result.links.push({ kind: "mention", to, key: anchor(to), title });
        if ("session" in to && v.unread === true && Number.isSafeInteger(v.through) && Number(v.through) > 0)
          result.changes.push({
            kind: "change",
            to: { ...to, through: Number(v.through) },
            key: anchor(to),
            title,
          });
      } else if (
        "task" in to &&
        v.kind === "decision" &&
        typeof v.evidence === "string" &&
        Number.isSafeInteger(v.version) &&
        Number(v.version) > 0
      ) {
        result.pending.push({
          kind: "decision",
          to: { ...to, version: Number(v.version) },
          key: anchor(to) + ":" + v.version + ":" + v.evidence,
          title,
        });
      } else if (
        "session" in to &&
        (v.kind === "approval" || v.kind === "input") &&
        Number.isSafeInteger(v.sequence) &&
        Number(v.sequence) > 0
      ) {
        result.pending.push({ kind: v.kind, to, key: anchor(to) + ":" + v.kind + ":" + v.sequence, title });
      }
    }
  }
  return result;
}

type Local = { pins: Record<string, number>; until: Record<string, number>; resume?: string; last?: string };
const empty = (): Local => ({ pins: {}, until: {} });
export function inbox(index: Index, personal: Local, now: number) {
  const links = new Map(index.links.map((e) => [e.key, e.title]));
  function point(key: string | undefined, kind: "saved" | "resume"): Entry | undefined {
    const to = key && workLink(key);
    if (!to || !("session" in to) || !to.sequence) return;
    const title =
      to.session === mainSessionId
        ? t("main.name")
        : links.get(anchor({ session: to.session })) || to.session;
    return { kind, to, key: key!, title: title + " · #" + to.sequence };
  }
  const pins = Object.keys(personal.pins)
    .sort((a, b) => personal.pins[b] - personal.pins[a])
    .flatMap((k) => point(k, "saved") ?? []);
  const active = [...index.pending, ...pins]
    .map((e) => ({ ...e, until: personal.until[e.key] || 0 }))
    .filter((e) => e.until !== -1);
  return {
    due: active.filter((e) => e.until <= now),
    later: active.filter((e) => e.until > now).sort((a, b) => a.until - b.until),
    resume: point(personal.resume || personal.last, "resume"),
  };
}

// Keep personal state scoped to one client and host. Only stable references
// and deadlines go into preferences. No prompt bodies or generated summaries.
export class Personal {
  private data = empty();
  private listeners = new Set<() => void>();
  private writes = Promise.resolve();
  failed = false;
  constructor(
    private storage: {
      get: (k: string) => Promise<string | null>;
      set: (k: string, v: string) => Promise<void>;
      exclusive?: (key: string, write: () => Promise<void>) => Promise<void>;
    },
    private key: string,
  ) {
    void this.reload();
  }
  private async read(): Promise<Local> {
    const raw = await this.storage.get(this.key);
    if (!raw) return empty();
    const data = JSON.parse(raw);
    const validMap = (v: unknown) =>
      v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every(Number.isSafeInteger);
    if (!validMap(data?.pins) || !validMap(data?.until) ||
        (data.resume !== undefined && typeof data.resume !== "string") ||
        (data.last !== undefined && typeof data.last !== "string")) throw Error("Invalid personal marks");
    return data;
  }
  reload() {
    this.writes = this.writes.then(async () => this.publish(await this.read())).catch(() => this.failure());
    return this.writes;
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  snapshot = () => this.data;
  private publish(data: Local) {
    this.data = data;
    this.listeners.forEach((f) => f());
  }
  private failure() {
    this.failed = true;
    this.publish({ ...this.data });
  }
  change(action: "save" | "saveLater" | "resume" | "last" | "follow" | "done" | "later" | "now" | "clear", key: string) {
    const write = async () => {
      if (this.failed) return;
      // Other windows can write between actions. Merge inside their shared lock.
      const current = this.storage.exclusive ? await this.read() : this.data;
      const d = { ...current, pins: { ...current.pins }, until: { ...current.until } };
      if (action === "follow" || action === "last") {
        if (d.last === key) return;
        // Wait for persisted state before deciding whether opening Main can replace it.
        const main = "#session-" + mainSessionId + "/";
        if (action === "follow" && key.startsWith(main) && d.last && !d.last.startsWith(main)) return;
        d.last = key;
      }
      if (action === "save" || action === "saveLater") {
        d.pins[key] = Date.now();
        delete d.until[key];
      }
      if (action === "resume") d.resume = key;
      if (action === "clear" && (!key || d.resume === key)) delete d.resume;
      if (action === "done") {
        if (d.pins[key]) {
          delete d.pins[key];
          delete d.until[key];
        } else d.until[key] = -1;
      }
      if (action === "later" || action === "saveLater") d.until[key] = Date.now() + 3600000;
      if (action === "now") delete d.until[key];
      await this.storage.set(this.key, JSON.stringify(d));
      this.publish(d);
    };
    this.writes = this.writes
      .then(() => this.storage.exclusive ? this.storage.exclusive(this.key, write) : write())
      .catch(() => this.failure());
    return this.writes;
  }
}
export function mentionQuery(text: string, caret: number) {
  const match = /(?:^|\s)@([^@\n\[\]]{0,60})$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, end: caret, query: match[1] } : undefined;
}
export function insertMention(text: string, m: NonNullable<ReturnType<typeof mentionQuery>>, entry: Entry) {
  const label = entry.title.replace(/[\[\]\\\r\n]/g, " ").slice(0, 100);
  const prefix = text.slice(0, m.start) + "@[" + label + "](" + anchor(entry.to) + ") ";
  return { text: prefix + text.slice(m.end), caret: prefix.length };
}
export function references(links: Entry[], session: string, items: DisplayItem[], term: string) {
  const messages = items
    .filter(isText)
    .slice()
    .reverse()
    .map((row): Entry => {
      const to = { session, sequence: row.sequence };
      return {
        kind: "mention",
        key: anchor(to),
        to,
        title: excerpt(row)
          .replace(/\[([^\]]+)\]\(#(?:session|task)-[^)]+\)/g, "$1")
          .slice(0, 80),
      };
    })
    .filter((e) => e.title.toLowerCase().includes(term.trim().toLowerCase()));
  return [
    ...links.filter((e) => "session" in e.to).slice(0, 3),
    ...links.filter((e) => "task" in e.to).slice(0, 2),
    ...messages.slice(0, 3),
  ];
}
export function excerpt(row: DisplayItem) {
  return (
    row.content
      ?.filter((p) => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .trim() ||
    (row.type === "user_message" || row.type === "steering_message" ? row.command?.text?.trim() : "") ||
    ""
  );
}
export function isText(row: DisplayItem) {
  return (
    !row.subagent &&
    row.sequence > 0 &&
    ["user_message", "steering_message", "assistant_message"].includes(row.type) &&
    !!excerpt(row)
  );
}
export function lastPoint(session: string, items: DisplayItem[]): Source | undefined {
  const row = items
    .slice()
    .reverse()
    .find((i) => isText(i) && !mainReport(session, i));
  if (row) return { session, sequence: row.sequence };
}
export function incoming(items: DisplayItem[], after: number) {
  return items.filter((v) => v.sequence > after && mainReport(mainSessionId, v)).length;
}

export function localKey(scope: string) {
  return "zotigo:attention:v1:" + encodeURIComponent(scope);
}
export type Agenda = ReturnType<typeof inbox>;
export type Filter = "recent" | "unread" | "due" | "later";
export const filters = ["recent", "unread", "due", "later"] as const;
export function caption(e: Entry) {
  if (e.kind !== "mention") return t(`desk.${e.kind}`);
  return t("task" in e.to ? "desk.task" : e.to.sequence ? "desk.message" : "desk.session");
}
export function dueTime(e: Entry) {
  return e.until && e.until > Date.now()
    ? new Date(e.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";
}
export function retryDraft(call: string) {
  return t("desk.retryText", { call: call.replace(/[^a-zA-Z0-9_.:-]/g, "").slice(0, 120) });
}

export function dispatchIssues(rows: DisplayItem[]) {
  return rows.flatMap((row) =>
    row.subagent || row.type !== "assistant_message"
      ? []
      : (row.content ?? []).flatMap((part) => {
          const r = part.tool_result;
          if (
            !r?.is_error ||
            !r.tool_call_id ||
            !/^(?:zotigo(?:__?|\.))?(?:create_session|send_session_message)$/.test(r.tool_name ?? "")
          )
            return [];
          return [{ key: r.tool_call_id, error: (r.reason || r.text || r.tool_name || "").slice(0, 160) }];
        }),
  );
}

// The preview is ephemeral and independent of session read state. Prefer the
// user's own words at or before the checkpoint, never a newer exchange.
export function resumeText(items: DisplayItem[], sequence: number) {
  const rows = items.filter((r) => r.sequence <= sequence && isText(r));
  if (!rows.some((r) => r.sequence === sequence)) return "";
  const last = rows.reverse().find((r) => r.type !== "assistant_message") ?? rows[0];
  return excerpt(last).replace(/\s+/g, " ").slice(0, 160);
}
