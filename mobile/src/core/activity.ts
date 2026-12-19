import type { CatalogProject, CatalogSessionProjection, CatalogWorkspace } from "@zotigo/shared/zotigod";
import { mainSessionId } from "@zotigo/shared/runtimeSwitches";
import { activityCutoff, groupByActivity, localDateKey } from "@zotigo/shared/recentConversations";
import { t } from "@zotigo/shared/i18n/index";
import { sessionId, type CatalogRow } from "./catalog";
import type { SessionQuery } from "@zotigo/shared/clientTypes";

export type ChannelMode = NonNullable<SessionQuery["channel"]>;
export const activityPageSize = 20;

function activityTime(item: CatalogSessionProjection) {
  return Math.max(...[item.runtime?.updated_at, item.runtime?.created_at,
    item.organization?.updated_at, item.organization?.created_at].map(value => Date.parse(value ?? "") || 0));
}

export function inActivity(item: CatalogSessionProjection, cutoff: number) {
  const { runtime, organization } = item;
  if (sessionId(item) === mainSessionId) return false;
  if (!runtime?.id || organization?.self_archived_at || organization?.workspace_archived_at ||
      item.availability === "archived") return false;
  // Daemon "since" filters by session time. Renaming an old session must
  // not make it eligible. Organization times still affect its display order.
  return !!runtime.read_state?.unread || Date.parse(runtime.updated_at || runtime.created_at) >= cutoff;
}

export function activityRows(
  projects: CatalogProject[], workspaces: CatalogWorkspace[], sessions: CatalogSessionProjection[],
  collapsed: ReadonlySet<string>, expanded: ReadonlySet<string>, locale: string, now: number,
): CatalogRow[] {
  const cutoff = activityCutoff(now);
  const today = localDateKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const projectNames = new Map(projects.map(p => [p.id, p.name]));
  const workspaceMap = new Map(workspaces.map(w => [w.id, w]));
  const unique = new Map(sessions.map(item => [sessionId(item), item]));
  const entries = [...unique.values()]
    .filter(item => inActivity(item, cutoff))
    .map(item => ({ item, at: activityTime(item), unread: !!item.runtime?.read_state?.unread }));
  const groups = groupByActivity(entries, now, entry => sessionId(entry.item), entry => !!entry.item.runtime?.working);
  const rows: CatalogRow[] = [];
  for (const { key: date, entries: group } of groups) {
    const key = "activity:" + date;
    const title = date === "unread" ? t("app.unread") : date === today ? t("recentSessions.today")
      : date === localDateKey(yesterday.getTime()) ? t("recentSessions.yesterday")
      : new Date(group[0].at).toLocaleDateString(locale, { month: "short", day: "numeric", weekday: "short" });
    rows.push({ kind: "heading", key, title, open: !collapsed.has(key) });
    if (collapsed.has(key)) continue;
    for (const { item } of expanded.has(key) ? group : group.slice(0, activityPageSize)) {
      const org = item.organization;
      const workspace = workspaceMap.get(org?.workspace_id ?? "");
      const project = projectNames.get(org?.project_id ?? workspace?.project_id ?? "");
      rows.push({ kind: "session", key: "activity:session:" + sessionId(item), value: item, depth: 0,
        context: [project, workspace?.title].filter(Boolean).join(" · ") });
    }
    if (group.length > activityPageSize) rows.push({
      kind: "more", key: key + ":more", group: key, depth: 0,
      expanded: expanded.has(key), remaining: group.length - activityPageSize,
    });
  }
  return rows;
}
