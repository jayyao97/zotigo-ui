import test from "node:test";
import assert from "node:assert/strict";
import type { CatalogSessionProjection } from "@zotigo/shared/zotigod";
import { activityRows, activityPageSize } from "../src/core/activity";
import { DaemonClient } from "../src/core/client";
import { sessionId } from "../src/core/catalog";

const now = new Date(2026, 4, 10, 12).getTime();
const midnight = new Date(2026, 4, 10).getTime();
const start = new Date(2026, 4, 4).getTime();
const host = { id: "test", name: "Test", baseUrl: "https://home.test", token: "test" };

function item(id: string, at: number, unread = false, working = false): CatalogSessionProjection {
  return {
    availability: "ready",
    organization: null,
    runtime: {
      id, state: working ? "running" : "paused", live: working, working,
      created_at: new Date(at).toISOString(),
      read_state: { version: 1, read_version: unread ? 0 : 1, completed_sequence: 1, unread },
    },
  };
}

test("activity excludes only the reserved Main Agent ID even when working or unread", () => {
  const normal = item("ordinary", now);
  normal.runtime!.last_prompt = "Main Agent";
  for (const unread of [false, true]) {
    const rows = activityRows([], [], [item("sess_main_agent", now, unread, true), normal],
      new Set(), new Set(), "en", now);
    assert.deepEqual(rows.map(row => row.key), ["activity:2026-05-10", "activity:session:ordinary"]);
  }
});

test("activity uses seven local dates, keeps older unread sessions and sorts working sessions first within each group", () => {
  const today = item("today", now);
  const rows = activityRows([], [], [
    item("old", start - 1), item("old-unread", start - 1, true),
    item("running", midnight, false, true), today, item("new-unread", now, true),
    item("yesterday", midnight - 1), today, item("first-day", start),
    { ...item("archived", now, true), availability: "archived" },
  ], new Set(), new Set(), "en", now);
  assert.deepEqual(rows.map(row => row.kind === "session" ? sessionId(row.value) : row.key), [
    "activity:unread", "new-unread", "old-unread",
    "activity:2026-05-10", "running", "today",
    "activity:2026-05-09", "yesterday", "activity:2026-05-04", "first-day",
  ]);
});

test("an older session resumed today shows the project and workspace unless archived", () => {
  const dates = { created_at: new Date(start - 1).toISOString(), updated_at: new Date(now).toISOString() };
  const organization = {
    ...dates, session_id: "a", project_id: "p", workspace_id: "w", title: "A", revision: 1,
    pinned_at: null, pinned_position: null, workspace_position: null,
    self_archived_at: null, workspace_archived_at: null,
  };
  const resumed = item("a", start - 1);
  resumed.runtime!.updated_at = dates.updated_at;
  const rows = activityRows(
    [{ ...dates, id: "p", name: "Project" }],
    [{ ...dates, id: "w", title: "Workspace", project_id: "p", root_path: "/", status: "ready" }],
    [{ ...resumed, organization },
      { ...item("renamed", start - 1), organization: { ...organization, session_id: "renamed" } },
      { availability: "runtime_missing", runtime: null, organization: { ...organization, session_id: "missing" } },
      { ...item("b", now), organization: { ...organization, session_id: "b", workspace_archived_at: dates.updated_at } }],
    new Set(), new Set(), "zh-CN", now,
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].key, "activity:2026-05-10");
  assert.ok(rows[1].kind === "session");
  assert.equal(rows[1].context, "Project · Workspace");
});

test("activity groups collapse and expand independently with bounded previews", () => {
  const sessions = Array.from({ length: activityPageSize + 2 }, (_, i) => item(String(i), now, true));
  const group = new Set(["activity:unread"]);
  const rows = (collapsed = new Set<string>(), expanded = new Set<string>()) =>
    activityRows([], [], sessions, collapsed, expanded, "en", now);
  assert.equal(rows(group).length, 1);
  const more = rows().at(-1);
  assert.ok(more?.kind === "more");
  assert.equal(more.remaining, 2);
  assert.equal(rows(undefined, group).filter(row => row.kind === "session").length, sessions.length);
});

test("only eligible session IDs are queried in batches, respecting daemon Channel visibility", async () => {
  const calls: string[][] = [];
  const sessions = Array.from({ length: 101 }, (_, i) => item(String(i), Date.now()));
  const client = new DaemonClient(host, async url => {
    const query = new URL(url).searchParams;
    assert.equal(query.get("channel"), "pinned");
    assert.equal(query.get("page"), "true");
    const ids = query.get("ids")!.split(",");
    assert.equal(Number(query.get("limit")), ids.length);
    calls.push(ids);
    return Response.json({ code: "ok", data: { query_version: 1, sessions: [sessions[Number(ids[0])]] } });
  });
  const catalog = [item("sess_main_agent", Date.now(), true), ...sessions, item("excluded", 0)];
  assert.deepEqual((await client.activitySessions(catalog, "all")).sessions, sessions);
  assert.equal(calls.length, 0);
  const filtered = await client.activitySessions(catalog, "pinned");
  assert.equal(filtered.supported, true);
  assert.deepEqual(filtered.sessions.map(sessionId), ["0", "100"]);
  assert.deepEqual(calls.flat(), sessions.map(sessionId));
  client.dispose();
});

test("legacy daemons show the eligible catalog with a warning and cancelled queries cannot start", async () => {
  const client = new DaemonClient(host, async () => Response.json({ code: "ok", data: { sessions: [] } }));
  const sessions = [item("old-unread", 0, true)];
  assert.deepEqual(await client.activitySessions(sessions, "none"), { sessions, supported: false });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(client.activitySessions(sessions, "pinned", controller.signal), /cancelled/);
  client.dispose();
});
