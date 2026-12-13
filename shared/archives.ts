import { getLocale, t } from "./i18n/index";
import type { SessionItemsResponse } from "./zotigod";

export const archiveTabs = ["all", "project", "workspace", "session"] as const;
export type ArchiveTab = typeof archiveTabs[number];
export type ArchiveKind = Exclude<ArchiveTab, "all">;
export interface ArchiveItem {
  kind: ArchiveKind;
  id: string;
  name: string;
  at: number;
  project_id?: string;
  project_name?: string;
  project_at?: number;
  workspace_id?: string;
  workspace_name?: string;
  workspace_at?: number;
  inherited?: boolean;
  detached?: boolean;
}
export type ArchivePage = { items: ArchiveItem[]; next_cursor?: string };
export type RestoreStep = Pick<ArchiveItem, "id" | "name" | "kind" | "at">;

export function restorePath(kind: unknown, id: unknown) {
  if ((kind !== "project" && kind !== "workspace" && kind !== "session") ||
      typeof id !== "string" || !id || id === "." || id === ".." || /[\\/]/.test(id)) throw new Error("Invalid archive target");
  return "/" + kind + "s/" + encodeURIComponent(id) + "/unarchive";
}

export const archiveKey = (x: RestoreStep) => x.kind + ":" + x.id;
export const archiveName = (x: RestoreStep) => x.name || t("app.newSession");
export const archiveAction = (x: ArchiveItem) => x.detached ? t("archives.history") :
  x.inherited ? t("archives.restoreWorkspace") : needsConfirm(x) ? t("archives.confirm") : t("archives.restore");
export const needsConfirm = (x: ArchiveItem) => x.kind !== "session" || !!x.workspace_at || !!x.project_at;
export const archivePath = (x: ArchiveItem) => [x.project_name, x.workspace_name].filter(Boolean).join(" / ") || t("app.ungroupedSessions");

export async function readArchives(read: (cursor?: string) => Promise<ArchivePage | null>) {
  const records = new Map<string, ArchiveItem>();
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    if (!page) throw new Error(t("archives.unsupported"));
    if (!Array.isArray(page.items) || (cursor && page.next_cursor === cursor)) throw new Error("Invalid archives page");
    for (const item of page.items) records.set(archiveKey(item), item);
    cursor = page.next_cursor;
  } while (cursor);
  return [...records.values()];
}

export function archiveIndex(items: ArchiveItem[]) {
  const counts = new Map<string, number>();
  const children = new Map<string, ArchiveItem[]>();
  for (const x of items) {
    if (x.kind === "workspace" && x.project_id) {
      const rows = children.get(x.project_id) ?? [];
      rows.push(x);
      children.set(x.project_id, rows);
    }
    if (x.inherited && x.workspace_id) counts.set(x.workspace_id, (counts.get(x.workspace_id) ?? 0) + 1);
  }
  const impact = (id?: string) => id && counts.has(id) ? t("archives.sessions", { count: counts.get(id)! }) : "";
  function subtitle(x: ArchiveItem) {
    const parts = [t(`archives.${x.kind}Label`)];
    if (x.kind === "project") parts.push(t("archives.projectCount", { count: children.get(x.id)?.length ?? 0 }));
    else if (x.detached) parts.push(t("archives.detached"));
    else {
      parts.push(archivePath(x));
      if (x.inherited) parts.push(t("archives.inherited"));
      else if (x.workspace_at) parts.push(t("archives.blocked"));
      else if (x.project_at) parts.push(t("archives.parent"));
      if (x.kind === "workspace") parts.push(impact(x.id));
    }
    return parts.filter(Boolean).join(" · ");
  }
  return { children, impact, subtitle };
}

export function archiveGroups(items: ArchiveItem[], tab: ArchiveTab, query: string, now = new Date()) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const yesterday = new Date(midnight);
  yesterday.setDate(yesterday.getDate() - 1);
  const groups = { today: [] as ArchiveItem[], yesterday: [] as ArchiveItem[], earlier: [] as ArchiveItem[] };
  for (const x of items) {
    if (tab === "all" ? x.inherited && !terms.length : x.kind !== tab) continue;
    const label = [archiveName(x), x.project_name, x.workspace_name].join(" ").toLowerCase();
    if (!terms.every(term => label.includes(term))) continue;
    groups[x.at >= midnight ? "today" : x.at >= yesterday.getTime() ? "yesterday" : "earlier"].push(x);
  }
  return (["today", "yesterday", "earlier"] as const).filter(day => groups[day].length)
    .map(day => ({ title: t(`archives.${day}`), data: groups[day], earlier: day === "earlier" }));
}
export function archiveTime(at: number, earlier: boolean) {
  const date = new Date(at);
  return earlier ? date.toLocaleDateString(getLocale(), { month: "short", day: "numeric" }) :
    date.toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" });
}

export function restoreSteps(x: ArchiveItem, selected: ArchiveItem[] = []): RestoreStep[] {
  if (x.detached) return [];
  if (x.kind === "project") return [x, ...selected.filter(w => w.kind === "workspace" && w.project_id === x.id)];
  const steps: RestoreStep[] = [];
  if (x.project_at && x.project_id) steps.push({ kind: "project", id: x.project_id, name: x.project_name!, at: x.project_at });
  if (x.workspace_at && x.workspace_id) steps.push({ kind: "workspace", id: x.workspace_id, name: x.workspace_name!, at: x.workspace_at });
  if (!x.inherited) steps.push(x);
  return steps;
}

export function restoreInfo(x: ArchiveItem, index: ReturnType<typeof archiveIndex>, selected: ArchiveItem[]) {
  const parents = restoreSteps(x).filter(s => s.kind !== x.kind);
  const names = parents.map(s => s.name + " (" + new Date(s.at).toLocaleDateString(getLocale()) + ")").join(" / ");
  const project = x.kind === "project";
  return {
    title: t("archives.ask", { name: archiveName(x) }),
    body: [project && t("archives.projectInfo"), x.inherited && t("archives.together"),
      names && t("archives.requires", { names }), index.impact(x.kind === "workspace" ? x.id : x.workspace_id),
      !project && t("archives.others")].filter(Boolean).join("\n"),
    label: project ? selected.length ? t("archives.projectWith", { count: selected.length }) : t("archives.projectOnly") :
      x.inherited ? t("archives.affected") : t("archives.restore"),
  };
}

export function archiveHistory(page: SessionItemsResponse) {
  return page.items.flatMap(item => {
    if (!["user_message", "assistant_message", "steering_message"].includes(item.type)) return [];
    const text = item.content?.filter(c => c.type === "text").map(c => c.text).join("\n");
    return text ? [{ id: item.id, assistant: item.type === "assistant_message", text }] : [];
  });
}
