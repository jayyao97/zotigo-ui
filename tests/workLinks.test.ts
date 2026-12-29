import { test } from "node:test";
import assert from "node:assert/strict";
import { relatedQuery, relatedPage, dispatchLabel, dispatchRows, mainReport, parseReport, taskRefreshSequence, workDetail, workLink } from "../shared/workLinks";
import { parseDisplayItem } from "../backend/daemon/displayParsers";
import { mainSessionId } from "../shared/runtimeSwitches";
import type { DisplayItem } from "../shared/zotigod";

const row: DisplayItem = {
  id: "main_report_fixture",
  sequence: 3,
  type: "assistant_message",
  created_at: "2026-01-01T01:00Z",
};

test("navigation accepts only explicit host-local reading anchors", () => {
  assert.deepEqual(workLink("#session-sess_a/12"), { session: "sess_a", sequence: 12 });
  assert.deepEqual(workLink("#session-sess_a"), { session: "sess_a" });
  assert.deepEqual(workLink("#task-task_a"), { task: "task_a" });
  for (const s of [
    "sess_a",
    "#message-xyz",
    "#session-sess_a/0",
    "#session-sess_x/4/edit",
    "#session-sess_a/1e10",
    "#session-../a",
    "#task-task_a?delete",
    "#session-sess_a/9007199254740992",
  ])
    assert.equal(workLink(s), undefined);
});

test("old and new main reports keep independent boundaries and trusted sources", () => {
  assert.deepEqual(mainReport(mainSessionId, row), { kind: "task" });
  assert.deepEqual(mainReport(mainSessionId, { ...row, id: "main_inbox_1" }), { kind: "inbox" });
  assert.equal(mainReport("sess_other", row), undefined);
  assert.equal(mainReport(mainSessionId, { ...row, id: "normal" }), undefined);
  const report = {
    kind: "task",
    task_id: "task_1",
    version: 2,
    sources: [{ session: "sess_a", through: 11 }, { session: "sess_a" }, { session: "../" }],
  };
  const parsed = parseDisplayItem({ ...row, report }, "report");
  assert.deepEqual(mainReport(mainSessionId, parsed), parseReport(report));
  assert.equal(parsed.report?.sources?.length, 1);
  assert.equal(parsed.report?.sources?.[0].through, 11);
});

test("dispatch receipts show historical acceptance independently of task success", () => {
  const json = { session_id: "sess_child", title: "internal request ".repeat(40), task_id: "task_a", command_id: "one", status: "queued" };
  const result = (tool_name: string, extra = {}) => ({
    type: "tool_result" as const,
    tool_result: { tool_name, json, ...extra },
  });
  const rows = dispatchRows([
    {
      ...row,
      content: [
        result("zotigo__send_session_message"),
        result("create_session"),
        result("send_session_message", {
          json: undefined,
          text: JSON.stringify({ ...json, command_id: "two", status: "accepted" }),
        }),
        result("zotigo.create_session", {
          json: undefined,
          content: [
            { type: "text", text: JSON.stringify({ ...json, command_id: "codex", status: "queued" }) },
          ],
        }),
        result("other", { json: { ...json, command_id: "three" } }),
        result("create_session", { is_error: true, json: { ...json, command_id: "four" } }),
      ],
    },
  ]);
  assert.ok(rows.every(row => !("title" in row)));
  assert.notEqual(dispatchLabel(0, rows.length), dispatchLabel(1, rows.length));
  assert.deepEqual(
    rows.map((r) => [r.task, r.status]),
    [
      ["task_a", "queued"],
      ["task_a", "accepted"],
      ["task_a", "queued"],
    ],
  );
});

test("history preview honors exact evidence and never uses later messages for a terminal boundary", async () => {
  const reader = {
    task: async () => ({ events: [], turns: [] }),
    window: async () => ({
      items: [2, 5, 7].map((sequence) => ({
        ...row,
        sequence,
        content: [{ type: "text" as const, text: "answer " + sequence }],
      })),
      has_more: false,
      next_cursor: "",
      prev_cursor: "",
    }),
  };
  const context = await workDetail({ session: "sess_a", through: 6 }, reader);
  assert.deepEqual(context.paragraphs, ["answer 5"]);
  assert.equal(context.after, "");
  await assert.rejects(workDetail({ session: "sess_a", sequence: 6 }, reader));
  assert.deepEqual((await workDetail({ session: "sess_a", sequence: 2 }, reader)).paragraphs, ["answer 2"]);
  await assert.rejects(workDetail({ task: "task_a" }, reader));
});

test("a historical assignment cannot acquire a newer revision's verdict or session", async () => {
  const version = {
    id: "task_x",
    version: 2,
    source: "origin",
    created: "2026-01-02",
    goal: "New goal",
    state: "active" as const,
  };
  const event = {
    id: "tr_1",
    task: "task_x",
    title: "Check",
    state: "reviewed" as const,
    created: "2026-01-02",
    review: {},
    retries: 0,
  };
  for (const [task, expected] of [
    [{ ...version, needsAcceptance: true }, "Awaiting your acceptance"],
    [{ ...version, state: "closed", completed: true }, "Completed manually"],
  ] as const) {
    const preview = await workDetail({ task: "task_x" }, {
      task: async () => ({
        tasks: { task_x: [task] }, turns: [],
        events: [{ ...event, version: 2, verdict: "verified" }],
      }),
      window: async () => { throw Error("unexpected history read"); },
    });
    assert.equal(preview.task?.status, expected);
  }
  const detail = await workDetail(
    { task: "task_x", version: 1 },
    {
      task: async () => ({
        tasks: { task_x: [version, { ...version, version: 1, goal: "First goal" }] },
        turns: [],
        events: [
          { ...event, version: 1, summary: "Needs review", target: "sess_old" },
          {
            ...event,
            id: "tr_2",
            version: 2,
            verdict: "verified",
            summary: "New evidence",
            target: "sess_new",
          },
        ],
      }),
      window: async () => {
        throw Error("unexpected history read");
      },
    },
  );
  assert.equal(detail.heading, "First goal");
  assert.deepEqual(
    detail.links.map((l) => l.to.session),
    ["sess_old"],
  );
  assert.deepEqual(detail.task?.summaries, ["Needs review"]);
  assert.ok(detail.paragraphs.includes("Needs review"));
  assert.ok(!detail.paragraphs.includes("New evidence"));
});

test("related tasks refresh at a new turn and completion, not on assistant deltas", () => {
  const start: DisplayItem = { ...row, type: "turn_started", sequence: 1 };
  const end: DisplayItem = { ...row, type: "turn_completed", sequence: 4 };
  assert.equal(taskRefreshSequence([]), 0);
  assert.equal(taskRefreshSequence([start, row]), 1);
  assert.equal(taskRefreshSequence([start, row, end]), 4);
});

test("related pages count task identities, preserve same-name tasks and fall back on legacy hosts", () => {
  const tasks = Object.fromEntries(Array.from({length: 7}, (_, i) => {
    const id = "task_" + i;
    const task = {id, source:"turn", version:1, goal:"Same", state:"active" as const, created:new Date(i).toISOString()};
    return [id, [task, {...task, version:2}]];
  }));
  const legacy = {tasks, events:[], turns:[]};
  const first = relatedPage(legacy, "open", 0);
  assert.equal(first.total, 7);
  assert.equal(first.rows.length, 5);
  assert.equal(first.rows[0].version, 2);
  assert.equal(relatedPage(legacy,"ended",0).total,0);
  assert.deepEqual(relatedPage(legacy,"open",1).rows.map(r => r.id), ["task_1","task_0"]);
  assert.deepEqual(relatedQuery("sess_a","ended",4), {view:"related",session_id:"sess_a",filter:"ended",offset:"20",limit:"5"});
  const last = relatedPage({...legacy, tasks:{task_0:tasks.task_0},relatedTotal:21},"ended",4);
  assert.equal(last.rows.length,1);
  assert.equal(last.last,4);
  assert.equal(last.total,21);
});
