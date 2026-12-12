import type { DesktopConversation, DesktopState } from "./clientTypes";
import type { ZotigoSession } from "./zotigod";

export interface RecentConversation {
  conversation: DesktopConversation;
  context: string;
  unread: boolean;
  at: number;
}
export interface RecentConversationGroup<T = RecentConversation> {
  key: string;
  date?: number;
  entries: T[];
}

export function localDateKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function recentConversationGroups(state: DesktopState, sessions: ZotigoSession[], now: number, workingIds: ReadonlySet<string>): RecentConversationGroup[] {
  const runtimes = new Map(sessions.map(session => [session.id, session]));
  const bindings = new Map(state.bindings.map(binding => [binding.conversation_id, binding.daemon_session_id]));
  const projects = new Map(state.projects.map(project => [project.id, project.name]));
  const workspaces = new Map(state.workspaces.map(workspace => [workspace.id, workspace.title]));
  const timestamp = (value?: string) => { const parsed = Date.parse(value ?? ""); return Number.isFinite(parsed) ? parsed : 0; };
  const entries = state.conversations.map(conversation => {
    const runtime = runtimes.get(bindings.get(conversation.id) ?? conversation.id);
    const at = Math.max(timestamp(conversation.updated_at), timestamp(conversation.created_at), timestamp(runtime?.updated_at));
    return { conversation, at, unread: runtime?.read_state?.unread === true,
      context: [projects.get(conversation.project_id ?? ""), workspaces.get(conversation.workspace_id ?? "")].filter(Boolean).join(" / ") };
  });
  return groupByActivity(entries, now, entry => entry.conversation.id, entry => workingIds.has(entry.conversation.id));
}

// Use local calendar days, including across daylight saving time changes.
export function activityCutoff(now: number) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 6);
  return start.getTime();
}

export function groupByActivity<T extends { at: number; unread: boolean }>(
  entries: T[], now: number, id: (entry: T) => string, working: (entry: T) => boolean,
): RecentConversationGroup<T>[] {
  const cutoff = activityCutoff(now);
  const recent = entries.filter(entry => entry.unread || entry.at >= cutoff)
    .sort((a, b) => b.at - a.at || id(a).localeCompare(id(b)));
  const groups = new Map<string, RecentConversationGroup<T>>();
  const unread: RecentConversationGroup<T> = { key: "unread", entries: [] };
  for (const entry of recent) {
    if (entry.unread) { unread.entries.push(entry); continue; }
    const key = localDateKey(entry.at);
    if (!groups.has(key)) groups.set(key, { key, date: entry.at, entries: [] });
    groups.get(key)!.entries.push(entry);
  }
  const orderedGroups = [...(unread.entries.length ? [unread] : []), ...groups.values()];
  for (const group of orderedGroups) {
    // Stable sorting preserves recency within each status and leaves date headings in order.
    group.entries.sort((a, b) => Number(working(b)) - Number(working(a)));
  }
  return orderedGroups;
}
