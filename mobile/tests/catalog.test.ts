import { DaemonClient } from "../src/core/client";
import { stickyCatalogRows } from "../src/core/catalog";
import test from "node:test";
import assert from "node:assert/strict";
import type {
  CatalogSessionProjection,
  CatalogProject,
  CatalogWorkspace,
} from "@zotigo/shared/zotigod";
import {
  visibleSessions,
  sessionId,
  catalogRows,
  UNGROUPED_PREVIEW,
  type CatalogRow,
} from "../src/core/catalog";
/** Session rows of the project tree only. */
const inTree = (row: CatalogRow): row is Extract<CatalogRow, { kind: "session" }> =>
  row.kind === "session" && row.key.startsWith("workspace:");
const item = (
  id: string,
  overrides: Partial<
    NonNullable<CatalogSessionProjection["organization"]>
  > = {},
): CatalogSessionProjection => ({
  runtime: null,
  availability: "offline",
  organization: {
    session_id: id,
    project_id: "p",
    workspace_id: "w",
    title: id,
    pinned_at: null,
    pinned_position: null,
    workspace_position: null,
    self_archived_at: null,
    workspace_archived_at: null,
    revision: 1,
    created_at: "2026-01-01",
    updated_at: "2026-01-01",
    ...overrides,
  },
});
test("catalog preserves unavailable sessions, excludes archives and scopes workspace", () => {
  const result = visibleSessions(
    [
      item("offline"),
      item("archived", { self_archived_at: "2026-01-02" }),
      item("workspace archived", { workspace_archived_at: "2026-01-02" }),
      item("other", { workspace_id: "other" }),
    ],
    "",
    "w",
  );
  assert.deepEqual(result.map(sessionId), ["offline"]);
});
test("pinned positions precede recency and search is case insensitive", () => {
  const input = [
    item("NEW", { updated_at: "2026-05-01" }),
    item("PIN-B", { pinned_at: "2026-01-01", pinned_position: 2 }),
    item("PIN-A", { pinned_at: "2026-01-01", pinned_position: 1 }),
  ];
  assert.deepEqual(visibleSessions(input).map(sessionId), [
    "PIN-A",
    "PIN-B",
    "NEW",
  ]);
  assert.deepEqual(visibleSessions(input, " pin- ").map(sessionId), [
    "PIN-A",
    "PIN-B",
  ]);
  assert.equal(sessionId(input[0]), "NEW");
});

const project: CatalogProject = {
  id: "p",
  name: "Mobile",
  created_at: "",
  updated_at: "",
};
const workspace: CatalogWorkspace = {
  id: "w",
  project_id: "p",
  title: "iOS",
  root_path: "/mobile",
  status: "ready",
  created_at: "",
  updated_at: "",
};
test("Main Agent uses its shortcut even when the protected tree is pinned or searched", () => {
  const main = item("sess_main_agent", { pinned_at: "today" });
  const pins = [{ kind: "project", id: "p" }, { kind: "workspace", id: "w" }];
  for (const query of ["", "Mobile", "iOS", "sess_main_agent"]) {
    assert.deepEqual(catalogRows([project], [workspace], [main], query, new Set(), {}, new Set(), pins), []);
  }
  assert.deepEqual(catalogRows([project], [], [item("sess_main_agent", { workspace_archived_at: "today" })], "", new Set()), []);
  const failed = catalogRows([project], [], [main], "", new Set(), { p: "Failed to load" });
  assert.ok(failed.some(row => row.kind === "notice" && row.title === "Failed to load"));
  const fork = catalogRows([project], [workspace], [main, item("fork")], "", new Set());
  assert.ok(fork.some(row => row.kind === "session" && sessionId(row.value) === "fork"));
  const other = { ...workspace, id: "other", title: "Main Agent" };
  const rows = catalogRows([project], [workspace, other], [main], "", new Set());
  assert.deepEqual(rows.map(row => row.key), ["projects", "project:p", "workspace:other"]);
});

test("an archived Main Agent still reserves its workspace in the tree and session picker", async () => {
  const main = item("sess_main_agent", { self_archived_at: "today" });
  const workspaces = [workspace];
  const client = new DaemonClient({ id: "test", name: "Test", baseUrl: "https://home.test", token: "test" }, async url => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/catalog/sessions") {
      assert.equal(searchParams.get("ids"), "sess_main_agent");
      assert.equal(searchParams.get("include_archived"), "true");
      return Response.json({ code: "ok", data: { sessions: [main] } });
    }
    const data = pathname === "/projects" ? { projects: [project] } : pathname === "/workspaces/w" ? workspace : { workspaces };
    return Response.json({ code: "ok", data });
  });
  const home = await client.mainHome([]);
  assert.deepEqual(catalogRows([project], workspaces, [], "", new Set(), {}, new Set(), [], undefined, home), []);
  assert.deepEqual(await client.selectableProjects(), []);
  assert.equal(await client.selectableWorkspace("w"), undefined);
  workspaces.push({ ...workspace, id: "other" });
  assert.deepEqual(await client.selectableProjects(), [project]);
  assert.deepEqual(await client.selectableWorkspaces("p"), [workspaces[1]]);
});

test("tree collapse hides descendants, keeps pinned shortcuts and restores nested collapse", () => {
  const sessions = [
    item("one"),
    item("pin", { pinned_at: "today" }),
    item("loose", { workspace_id: null }),
  ];
  const rows = (closed: string[]) =>
    catalogRows([project], [workspace], sessions, "", new Set(closed));
  assert.ok(rows([]).some((row) => row.key === "workspace:w:one"));
  assert.ok(
    !rows(["workspace:w"]).some((row) => row.key === "workspace:w:one"),
  );
  assert.ok(rows(["workspace:w"]).some((row) => row.key === "pinned:pin"));
  assert.ok(
    !rows(["project:p", "workspace:w"]).some(
      (row) => row.kind === "workspace",
    ),
  );
  assert.ok(rows(["workspace:w"]).some((row) => row.key === "workspace:w"));
  assert.deepEqual(
    rows([])
      .filter((row) => row.key.startsWith("ungrouped:"))
      .map((row) => row.key),
    ["ungrouped:loose"],
  );
  assert.equal(new Set(rows([]).map((row) => row.key)).size, rows([]).length);
});
test("search reveals matching ancestry without changing stored collapse state", () => {
  const closed = new Set(["projects", "project:p", "workspace:w"]);
  const sessions = [item("needle"), item("unrelated")];
  const result = catalogRows(
    [project],
    [workspace],
    sessions,
    "needle",
    closed,
  );
  assert.ok(result.some((row) => row.key === "project:p"));
  assert.ok(result.some((row) => row.key === "workspace:w:needle"));
  assert.ok(!result.some((row) => row.key === "workspace:w:unrelated"));
  assert.ok(
    !catalogRows([project], [workspace], sessions, "", closed).some(
      (row) => row.kind === "project",
    ),
  );
  assert.equal(
    catalogRows([project], [workspace], sessions, "iOS", closed).filter(
      (row) => row.kind === "session",
    ).length,
    2,
  );
});
test("empty and unavailable projects remain actionable while archived workspaces stay hidden", () => {
  const empty = catalogRows([project], [], [], "", new Set());
  assert.ok(empty.some((row) => row.key === "project:p:empty"));
  assert.deepEqual(catalogRows([project], [], [item("sess_main_agent", { workspace_archived_at: "today" })], "", new Set()), []);
  const failed = catalogRows([project], [], [item("one")], "", new Set(), {
    p: "Offline",
  });
  assert.ok(
    failed.some((row) => row.kind === "notice" && row.title === "Offline"),
  );
  assert.ok(failed.some((row) => row.key === "ungrouped:one"), "a session whose workspace failed to load stays reachable");
  assert.ok(
    !catalogRows(
      [project],
      [{ ...workspace, status: "archived" }],
      [],
      "",
      new Set(),
    ).some((row) => row.kind === "workspace"),
  );
});

test("workspace starts with five sessions; more and search reveal the rest", () => {
  const sessions = Array.from({ length: 9 }, (_, i) => item("session-" + i));
  const rows = (expanded = new Set<string>(), query = "") =>
    catalogRows(
      [project],
      [workspace],
      sessions,
      query,
      new Set(),
      {},
      expanded,
    );
  assert.equal(rows().filter(inTree).length, 5);
  assert.ok(
    rows().some((r) => r.kind === "more" && r.group === "workspace:w" && r.remaining === 4),
  );
  assert.equal(rows(new Set(["workspace:w"])).filter(inTree).length, 9);
  assert.equal(
    rows(new Set(), "session").filter((r) => r.kind === "session").length,
    9,
  );
});

test("pinned workspace is visible independently of project collapse and appears once", () => {
  const rows = catalogRows(
    [project],
    [workspace],
    [item("one")],
    "",
    new Set(["project:p", "projects"]),
    {},
    new Set(),
    [{ kind: "workspace", id: "w" }],
  );
  assert.equal(rows.filter((r) => r.kind === "workspace").length, 1);
  assert.ok(rows.some((r) => r.key === "workspace:w:one"));
  const hidden = catalogRows(
    [project],
    [workspace],
    [item("one")],
    "",
    new Set(["pinned"]),
    {},
    new Set(),
    [{ kind: "workspace", id: "w" }],
  );
  assert.ok(!hidden.some((r) => r.kind === "workspace"));
});

test("pinned workspace starts at root depth and its children have one indent", () => {
  const pinned = catalogRows(
    [project],
    [workspace],
    [item("one")],
    "",
    new Set(),
    {},
    new Set(),
    [{ kind: "workspace", id: "w" }],
  );
  assert.equal(pinned.find((r) => r.kind === "workspace")?.depth, 0);
  assert.equal(pinned.find((r) => r.kind === "session")?.depth, 1);
  const normal = catalogRows(
    [project],
    [workspace],
    [item("one")],
    "",
    new Set(),
  );
  assert.equal(normal.find((r) => r.kind === "workspace")?.depth, 1);
  assert.equal(normal.find(inTree)?.depth, 2);
});

test("section, project and workspace stick in three rows, including pinned trees", () => {
  const rows = catalogRows(
    [project],
    [workspace, { ...workspace, id: "w2", title: "Second" }],
    [item("one")],
    "",
    new Set(),
  );
  const layouts = new Map(
    rows.map((r, i) => [r.key, { y: i * 44, height: 44 }]),
  );
  const projectY = layouts.get("project:p")!.y;
  assert.deepEqual(
    stickyCatalogRows(rows, layouts, projectY + 10).map((r) => [
      r.row.key,
      r.top,
    ]),
    [
      ["projects", 0],
      ["project:p", 44],
      ["workspace:w", 78],
    ],
  );
  const secondY = layouts.get("workspace:w2")!.y;
  assert.equal(
    stickyCatalogRows(rows, layouts, secondY - 44).at(-1)?.row.key,
    "workspace:w2",
  );
  const pinned = catalogRows(
    [project],
    [workspace],
    [item("one")],
    "",
    new Set(),
    {},
    new Set(),
    [{ kind: "workspace", id: "w" }],
  );
  const pinnedLayouts = new Map(
    pinned.map((r, i) => [r.key, { y: i * 44, height: 44 }]),
  );
  assert.deepEqual(stickyCatalogRows(pinned, pinnedLayouts, 50).map(({ row, top }) => [row.key, top]), [["pinned", 0], ["workspace:w", 38]]);
});

test("daemon navigation controls mixed pins and project/workspace order", () => {
  const projects = [project, { ...project, id: "p2", title: "Second" }];
  const workspaces = [workspace, { ...workspace, id: "w2", title: "Second" }];
  const order = {
    projects: [{ id: "p2" }, { id: "p" }],
    workspaces: [{ id: "w2" }, { id: "w" }],
  };
  const normal = catalogRows(
    projects,
    workspaces,
    [],
    "",
    new Set(),
    {},
    new Set(),
    [],
    order,
  );
  assert.deepEqual(
    normal.filter((r) => r.kind === "project").map((r) => r.value.id),
    ["p2", "p"],
  );
  assert.deepEqual(
    normal.filter((r) => r.kind === "workspace").map((r) => r.value.id),
    ["w2", "w"],
  );
  const pins = [
    { kind: "workspace", id: "w2" },
    { kind: "session", id: "one" },
    { kind: "workspace", id: "w" },
  ];
  const rows = catalogRows(
    projects,
    workspaces,
    [item("one", { pinned_at: "2026-01-01" })],
    "",
    new Set(),
    {},
    new Set(),
    pins,
    order,
  );
  assert.deepEqual(
    rows
      .slice(
        0,
        rows.findIndex((r) => r.key === "projects"),
      )
      .filter((r) => r.kind === "workspace" || r.kind === "session")
      .map((r) => r.key),
    ["workspace:w2", "pinned:one", "workspace:w"],
  );
});

test("workspace sessions follow daemon position before recency", () => {
  const rows = catalogRows(
    [project],
    [workspace],
    [
      item("new", { updated_at: "2026-06-01" }),
      item("second", { workspace_position: 1, updated_at: "2026-06-01" }),
      item("first", { workspace_position: 0 }),
    ],
    "",
    new Set(),
  );
  assert.deepEqual(
    rows.filter(inTree).map((row) => sessionId(row.value)),
    ["first", "second", "new"],
  );
});

 test("pinned projects follow mixed server order, omit their normal copy and keep nested pins unique", () => {
   const pins = [{ kind: "session", id: "top" }, { kind: "project", id: "p" }, { kind: "workspace", id: "w2" }];
   const rows = catalogRows([project], [workspace, { ...workspace, id: "w2" }], [item("one"), item("top", { pinned_at: "2026-01-01" })], "", new Set(), {}, new Set(), pins);
   assert.deepEqual(rows.filter(row => ["project", "workspace", "session"].includes(row.kind)).map(row => row.key), ["pinned:top", "project:p", "workspace:w", "workspace:w:one", "workspace:w2"]);
   assert.equal(new Set(rows.map(row => row.key)).size, rows.length);
   const collapsed = catalogRows([project], [workspace], [item("one")], "", new Set(["pinned"]), {}, new Set(), [{ kind: "project", id: "p" }]);
   // Collapsing Pinned hides the pinned project; the "New project" heading remains.
   assert.deepEqual(collapsed.map(row => row.key), ["pinned", "projects", "projects:empty"]);
 });

 test("sticky pinned workspace ends before the next standalone pinned session", () => {
   const rows = catalogRows([project], [workspace], [item("one"), item("top", { pinned_at: "2026-01-01" })], "", new Set(), {}, new Set(), [{ kind: "workspace", id: "w" }, { kind: "session", id: "top" }]);
   const layouts = new Map(rows.map((row, index) => [row.key, { y: index * 44, height: 44 }]));
   const boundary = layouts.get("pinned:top")!.y;
   assert.deepEqual(stickyCatalogRows(rows, layouts, boundary - 44).map(entry => entry.row.key), ["pinned"]);
   const before = stickyCatalogRows(rows, layouts, boundary - 64);
   assert.equal(before.at(-1)?.row.key, "workspace:w");
   assert.equal(before.at(-1)?.top, 20);
 });

test("empty workspaces render no placeholder row; the workspace row itself is the action", () => {
  const rows = catalogRows([project], [workspace], [], "", new Set());
  assert.ok(rows.some((row) => row.kind === "workspace"));
  assert.ok(!rows.some((row) => row.key.startsWith("workspace:") && row.kind === "notice"));
});

test("sessions outside every project tree follow the projects, newest first", () => {
  const rows = catalogRows(
    [project],
    [workspace, { ...workspace, id: "orphan", project_id: "gone" }],
    [
      item("old", { updated_at: "2026-01-01" }),
      item("new", { updated_at: "2026-03-01" }),
      item("loose", { workspace_id: null, updated_at: "2026-02-01" }),
      item("stray", { workspace_id: "orphan", updated_at: "2026-02-15" }),
      item("pin", { workspace_id: null, pinned_at: "2026-01-01", updated_at: "2026-04-01" }),
    ],
    "",
    new Set(),
  );
  assert.deepEqual(
    rows.filter((row) => row.kind === "heading").map((row) => row.key),
    ["pinned", "projects", "ungrouped"],
  );
  assert.deepEqual(
    rows.filter((row) => row.key.startsWith("ungrouped:")).map((row) => row.key),
    ["ungrouped:stray", "ungrouped:loose"],
  );
  // Project sessions appear once, in their tree.
  assert.deepEqual(rows.filter(inTree).map((row) => row.key), ["workspace:w:new", "workspace:w:old"]);
});

test("ungrouped shows a short preview until expanded and collapses with its heading", () => {
  const sessions = Array.from({ length: UNGROUPED_PREVIEW + 3 }, (_, i) =>
    item("s" + i, { workspace_id: null, updated_at: `2026-01-${10 + i}` }),
  );
  const rows = (expanded = new Set<string>(), collapsed = new Set<string>()) =>
    catalogRows([project], [workspace], sessions, "", collapsed, {}, expanded);
  const ungrouped = (list: CatalogRow[]) =>
    list.filter((row) => row.kind === "session" && row.key.startsWith("ungrouped:"));
  assert.equal(ungrouped(rows()).length, UNGROUPED_PREVIEW);
  assert.ok(rows().some((row) => row.kind === "more" && row.group === "ungrouped" && row.remaining === 3));
  assert.equal(ungrouped(rows(new Set(["ungrouped"]))).length, UNGROUPED_PREVIEW + 3);
  assert.equal(ungrouped(rows(new Set(), new Set(["ungrouped"]))).length, 0);
  assert.equal(new Set(rows().map((row) => row.key)).size, rows().length);
});

test("search shows each project conversation once, in its tree", () => {
  const rows = catalogRows(
    [project],
    [workspace],
    [item("needle"), item("needle-loose", { workspace_id: null })],
    "needle",
    new Set(),
  );
  assert.deepEqual(
    rows.filter((row) => row.kind === "session").map((row) => row.key),
    ["workspace:w:needle", "ungrouped:needle-loose"],
  );
});

test("the projects heading stays reachable so a project can always be created", () => {
  const key = (rows: CatalogRow[]) => rows.map((row) => row.key);
  // Conversations but no project yet.
  assert.deepEqual(
    key(catalogRows([], [], [item("loose", { workspace_id: null })], "", new Set())),
    ["projects", "projects:empty", "ungrouped", "ungrouped:loose"],
  );
  // Every project pinned.
  const allPinned = catalogRows([project], [workspace], [], "", new Set(), {}, new Set(), [
    { kind: "project", id: "p" },
  ]);
  assert.deepEqual(key(allPinned).slice(-2), ["projects", "projects:empty"]);
  // Nothing at all: Home shows its empty state, which offers both actions.
  assert.deepEqual(catalogRows([], [], [], "", new Set()), []);
  // A search with no project match does not grow a heading of its own.
  assert.ok(
    !key(catalogRows([], [], [item("loose", { workspace_id: null })], "loose", new Set())).includes(
      "projects",
    ),
  );
});

test("an untitled session shows its prompt, then a generic name, never its ID", async () => {
  const { sessionTitle } = await import("../src/core/catalog");
  const untitled = item("sess_9b34d429a406707c", { title: undefined });
  assert.equal(sessionTitle({ ...untitled, organization: { ...untitled.organization!, title: "  Named  " } }), "Named");
  const prompted = {
    ...untitled,
    runtime: { id: "sess_9b34d429a406707c", last_prompt: "  why does the\nsidebar lag  " },
  } as CatalogSessionProjection;
  assert.equal(sessionTitle(prompted), "why does the sidebar lag");
  assert.equal(sessionTitle({ ...prompted, runtime: { ...prompted.runtime!, last_prompt: "x".repeat(80) } }), `${"x".repeat(57)}...`);
  assert.doesNotMatch(sessionTitle(untitled), /sess_/);
  assert.ok(sessionTitle(untitled).length > 0);
});
