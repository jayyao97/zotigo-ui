import assert from "node:assert/strict";
import { test } from "node:test";
import { completeCard, matchingSession, targetLabels, taskRows } from "../shared/taskSessions";
import { mainRuntimePicker, runtimeTarget } from "../shared/mainRuntime";
import { parseMainSettings, parseMainOverview } from "../backend/daemon/mainAgent";
import { taskLabelKey, taskStatusKey, boardColumn, mainQuery, mainUsageRows, reviewGroups, taskCards, taskHighlight, type MainEvent } from "../shared/mainAgent";

test("older daemons do not advertise an initial access choice", () => {
  const data = { enabled: false, current_profile: "", initial_profile: "", review_enabled: false, review_profile: "" };
  assert.equal(parseMainSettings(data).choose_initial_approval, undefined);
  assert.equal(parseMainSettings(data).default_dispatch_notify, undefined);
  assert.equal(parseMainSettings(data).task_followup_review, undefined);
  assert.equal(parseMainSettings({ ...data, task_followup_review: true }).task_followup_review, true);
  assert.throws(() => parseMainSettings({ ...data, task_followup_review: "true" }));
  assert.equal(parseMainSettings({ ...data, default_dispatch_notify: true }).default_dispatch_notify, true);
  assert.equal(parseMainSettings({ ...data, choose_initial_approval: true }).choose_initial_approval, true);
  assert.throws(() => parseMainSettings({ ...data, choose_initial_approval: "true" }));
});

test("cross-session reminders require an advertised capability and a boolean setting", () => {
  const data = { enabled: true, current_profile: "", initial_profile: "", review_enabled: false, review_profile: "",
    context_enabled: true, context_profile: "" };
  assert.equal(parseMainSettings(data).inbox_supported, undefined);
  assert.equal(parseMainSettings({ ...data, inbox_enabled: true }).inbox_supported, undefined);
  for (const enabled of [false, true]) {
    const settings = parseMainSettings({ ...data, inbox_supported: true, inbox_enabled: enabled });
    assert.equal(settings.inbox_supported, true);
    assert.equal(settings.inbox_enabled, enabled);
  }
  assert.throws(() => parseMainSettings({ ...data, inbox_supported: "true", inbox_enabled: false }));
  assert.throws(() => parseMainSettings({ ...data, inbox_supported: true, inbox_enabled: "false" }));
});

test("daily reminder decisions stay separate from summaries and carry no ordinary session link", () => {
  const run = { session_id: "sess_main_agent", sequence: 1, finished_at: "2026-12-14T16:00:00Z", model: "main",
    calls: 1, duration_ms: 180, usage: { input_tokens: 80, output_tokens: 20, total_tokens: 100 } };
  const data = parseMainOverview({ events: [], context_runs: [
    run, { ...run, stage: "inbox" }, { ...run, stage: "inbox", sequence: 2, error: "interrupted", usage: undefined },
  ] });
  const rows = mainUsageRows(data);
  assert.deepEqual(rows.map(row => row.stage), ["context", "inbox", "inbox"]);
  assert.equal(new Set(rows.map(row => row.source)).size, 3);
  assert.equal(rows[1].target, undefined);
  assert.equal(rows[1].cost.usage?.total_tokens, 100);
  assert.equal(rows[2].cost.calls, undefined);
  assert.equal(rows[2].failures, 1);
  assert.equal(mainUsageRows(data, { view: "usage", since: "2026-12-13T16:00:00Z", until: run.finished_at }).length, 0);
});

test("a report request alone does not keep a completed task in attention", () => {
  const created_at = "2026-12-14T09:00:00Z";
  const task = { id: "task_x", version: 1, goal: "test", state: "active", created_at, source_turn: "edit", notify: true };
  for (const [state, verdict, notification, error, column, status] of [
    ["recorded", undefined, undefined, "policy", "results", "main.policyRecorded"],
    ["recorded", undefined, undefined, undefined, "results", "main.state.recorded"],
    ["reviewed", "verified", "pending", undefined, "attention", "main.completionAlert"],
    ["reviewed", "verified", "delivered", undefined, "results", "main.verdict.verified"],
    ["reviewed", "verified", "suppressed", undefined, "results", "main.verdict.verified"],
    ["reviewed", "blocked", "delivered", undefined, "attention", "main.verdict.blocked"],
  ]) {
    const review = { task_id: task.id, version: 1, state, verdict, notification, error, created_at, calls: 1, retries: 0 };
    const data = parseMainOverview({ tasks: { task_x: [task] }, events: [{ id: "event", title: "test", review }] });
    const [card] = taskCards(data);
    assert.equal(card.column, column);
    assert.equal(taskStatusKey(card.events[0]), status);
  }
});

test("follow-up evidence supersedes an old execution failure without rewriting the original usage date", () => {
  const created_at = "2026-12-20T18:00:00Z";
  const finished_at = "2026-12-21T10:12:00Z";
  const task = { id: "task_x", version: 1, goal: "Verify the installation", state: "active", created_at, source_turn: "main" };
  const review = { task_id: task.id, version: 1, state: "reviewed", verdict: "partial", created_at, calls: 1, retries: 0,
    outcome: "turn_failed", target_turn: "first", session_id: "review1", started_at: created_at, finished_at: created_at };
  const followup = { turn_id: "continued", through: 53, sequence: 51, evidence: "Created item confirmed by readback.",
    previous_verdict: "needs_user", previous_summary: "Please pick a project.", session_id: "review2", finished_at };
  const event = { id: "receipt", title: "Test", review: { ...review, followup } };
  const range = { view: "board" as const, since: "2026-12-21T00:00:00Z", until: "2026-12-22T00:00:00Z" };
  const data = parseMainOverview({ tasks: { task_x: [task] }, events: [event] });
  const [partial] = taskCards(data, range);
  const [row] = data.events;
  assert.equal(row.followup?.evidence, followup.evidence);
  assert.equal(row.followup?.previousVerdict, "needs_user");
  assert.equal(row.followup?.previousSummary, followup.previous_summary);
  assert.equal(row.targetTurn, "first");
  assert.equal(row.batch, "review1");
  assert.equal(row.finished, created_at);
  assert.equal(partial.created, finished_at);
  assert.equal(partial.column, "attention");
  assert.equal(taskStatusKey(row), "main.verdict.partial");
  assert.deepEqual(mainUsageRows(data, range), []);
  data.events.unshift({ ...row, id: "sibling", outcome: "turn_completed", followup: undefined, verdict: "blocked" });
  assert.equal(taskHighlight(taskCards(data)[0]), row);
  row.verdict = "verified";
  assert.equal(taskStatusKey(row), "main.verdict.verified");
  assert.equal(taskCards(data)[0].column, "attention", "an unresolved sibling remains visible");
  row.notification = "pending";
  assert.equal(taskHighlight(taskCards(data)[0]), data.events[0], "a pending delivery cannot conceal a blocker");
  data.events.reverse();
  const [pending, sibling] = data.events;
  sibling.verdict = "needs_user";
  assert.equal(taskHighlight(taskCards(data)[0]), sibling, "a user's decision wins regardless of receipt order");
  pending.notification = "delivered";
  data.events.reverse();
  data.events[0].state = "recorded";
  data.events[0].verdict = undefined;
  assert.equal(taskHighlight(taskCards(data)[0]), data.events[0], "an unreviewed result cannot be labelled verified");
  assert.equal(taskStatusKey({ ...row, state: "cancelled" }), "main.state.cancelled");
  data.events[0].state = "reviewed";
  data.events[0].verdict = "verified";
  assert.equal(taskCards(data)[0].column, "results");
  for (const state of ["closed", "cancelled"] as const) {
    data.tasks!.task_x[0].state = state;
    assert.equal(taskCards(data)[0].column, "closed");
    assert.equal(taskHighlight(taskCards(data)[0]), undefined);
  }
  for (const bad of [{ sequence: 54 }, { finished_at: "bad" }, { evidence: "" }]) {
    assert.throws(() => parseMainOverview({ events: [{ ...event, review: { ...review, followup: { ...followup, ...bad } } }] }));
  }
});

test("board dates stay in the selected window while later revisions own the status", () => {
  const first = "2026-12-14T09:00:00Z";
  const revision = "2026-12-14T17:00:00Z";
  const later = "2026-12-15T09:00:00Z";
  const range = { view: "board" as const, since: "2026-12-14T00:00:00Z", until: "2026-12-15T00:00:00Z" };
  const data = parseMainOverview({
    tasks: { task_x: [{ id: "task_x", source_turn: "edit", version: 3, goal: "Updated", state: "active", created_at: later, board_at: revision }] },
    events: [later, first].map((date, i) => ({
      id: String(i), title: "Task", review: { task_id: "task_x", version: i ? 1 : 3, state: i ? "failed" : "waiting", created_at: date, calls: 0, retries: 0 },
    })),
  });
  const [card] = taskCards(data, range);
  assert.equal(card.created, revision, "a revision without a receipt still anchors the date");
  assert.equal(card.column, "progress");
  assert.equal(card.current?.version, 3);
  delete data.tasks!.task_x[0].boardAt;
  assert.equal(taskCards(data, range)[0].created, first, "older hosts can use an in-range receipt");
});

test("current task revision owns the board while all revisions retain their costs", () => {
  const time = "2026-12-14T10:00:00Z";
  const task = { id: "task_x", version: 2, goal: "corrected", state: "active", created_at: time, source_turn: "edit" };
  const review = { task_id: task.id, state: "reviewed", created_at: time, calls: 1, retries: 0, started_at: time, finished_at: time };
  const data = parseMainOverview({
    tasks: { task_x: [task] },
    events: [
      { id: "old", title: "first", review: { ...review, version: 1, session_id: "r1", source_turn: "create", verdict: "blocked" } },
      { id: "new", title: "second", review: { ...review, version: 2, session_id: "r2", source_turn: "edit", verdict: "verified" } },
    ],
  });
  const [card] = taskCards(data);
  assert.deepEqual(card.events.map(e => e.id), ["new"]);
  assert.equal(card.column, "results");
  assert.deepEqual(mainUsageRows(data).map(r => r.source), ["create", "edit"]);
  data.events[1].verdict = "needs_user";
  assert.equal(taskCards(data)[0].column, "attention");
  data.events.pop();
  assert.equal(taskCards(data)[0].column, "attention");
  data.tasks!.task_x[0].state = "cancelled";
  assert.equal(taskCards(data)[0].column, "closed");
});

test("a manual compact does not fabricate a foreground request", () => {
  const data = parseMainOverview({ events: [], turns: [{ id: "compact", status: "completed",
    generations: [{ stage: "compactor", model: "x", calls: 1, failures: 0, missing: 0, duration_ms: 2 }] }] });
  assert.deepEqual(mainUsageRows(data).map(r => r.stage), ["compaction"]);
});

test("Main Agent settings keep review opt-in separate from chat", () => {
  const settings = { enabled: true, review_enabled: false, current_profile: "", initial_profile: "fast", review_profile: "cheap" };
  assert.deepEqual(parseMainSettings(settings), settings);
  assert.throws(() => parseMainSettings({ ...settings, review_enabled: "false" }));
});

test("summary runs have their own costs even without a foreground turn", () => {
  const data = parseMainOverview({ events: [], context_runs: [{
    session_id: "other", sequence: 24, finished_at: "2026-12-14T16:00:00Z", model: "small",
    calls: 1, duration_ms: 101, usage: { input_tokens: 80, output_tokens: 12, total_tokens: 92 },
  }] });
  const rows = mainUsageRows(data);
  assert.deepEqual(rows.map(r => [r.stage, r.target, r.cost.usage?.total_tokens]), [["context", "other", 92]]);
  assert.equal(mainUsageRows(data, { view: "usage", since: "2026-12-13T16:00:00Z", until: "2026-12-14T16:00:00Z" }).length, 0);
  const settings = { enabled: true, review_enabled: false, current_profile: "fast", initial_profile: "", review_profile: "", context_enabled: true, context_profile: "small" };
  assert.deepEqual(parseMainSettings(settings), settings);
});

test("local date ranges use calendar boundaries and include the selected day", () => {
  const query = mainQuery("board", "2026-03-10", 7);
  assert.equal(query.since, new Date(2026, 2, 4).toISOString());
  assert.equal(query.until, new Date(2026, 2, 11).toISOString());
  assert.equal(mainQuery("usage", "2026-03-08").until, new Date(2026, 2, 9).toISOString());
});

test("daily usage includes work from earlier turns but charges each stage on its own day", () => {
  const query = { view: "usage" as const, since: "2026-12-14T00:00:00Z", until: "2026-12-15T00:00:00Z" };
  const receipt: MainEvent = {
    id: "one", task: "previous", title: "Check", state: "reviewed", target: "s", targetTurn: "t",
    created: "2026-12-13T19:00:00Z", executionFinished: query.since, execution: { calls: 2 },
    fired: "2026-12-14T23:59:57Z", batch: "batch", started: "2026-12-14T23:59:59Z",
    finished: query.until, review: { calls: 1 }, retries: 0,
  };
  const data = { events: [receipt], turns: [] };
  assert.deepEqual(mainUsageRows(data, query).map(row => row.stage), ["execution"]);
  assert.deepEqual(mainUsageRows(data, { ...query, since: query.until, until: "2026-12-16T00:00:00Z" }).map(row => row.stage), ["review"]);
  assert.equal(boardColumn(receipt), "results");
  const recorded = { ...receipt, state: "recorded" as const, batch: undefined, started: undefined };
  assert.equal(boardColumn(recorded), "results");
  assert.deepEqual(mainUsageRows({ turns: [], events: [recorded] }, query).map(r => r.stage), ["execution"]);
  assert.equal(boardColumn({ ...receipt, outcome: "turn_failed" }), "attention");
  assert.equal(boardColumn({ ...receipt, state: "waiting", activity: "paused" }), "attention");
  assert.equal(boardColumn({ ...receipt, state: "queued" }), "progress");
  assert.equal(boardColumn({ ...receipt, state: "waiting", activity: "approval" }), "attention");
  assert.equal(boardColumn({ ...receipt, state: "waiting", activity: "input" }), "attention");
  assert.equal(boardColumn({ ...receipt, state: "expired" }), "closed");
});

test("charge a batch once and keep unreported usage distinct from zero", () => {
  const review = {
    task_id: "a", state: "reviewed", created_at: "2026-12-14T10:00:00Z", calls: 1, retries: 0,
    session_id: "batch", usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
  };
  const { events, turns } = parseMainOverview({
    events: [
      { id: "one", title: "API", review },
      { id: "two", title: "UI", review },
      { id: "three", title: "Pending", handoff: "Run tests", activity: "paused", review: { ...review, state: "waiting", session_id: undefined, usage: undefined, calls: 0 } },
    ],
    turns: [{ id: "a", status: "completed", generations: [{ stage: "classifier", model: "m", calls: 1, failures: 1, missing: 1, duration_ms: 5 }] }],
  });
  const groups = reviewGroups(events);
  assert.deepEqual(groups.map(group => group.length), [2, 1]);
  assert.equal(groups[0][0].review.usage?.total_tokens, 12);
  assert.equal(groups[1][0].review.usage, undefined);
  assert.equal(groups[1][0].activity, "paused");
  assert.equal(groups[1][0].handoff, "Run tests");
  assert.equal(turns[0].generations?.[0].usage, undefined);
  assert.throws(() => parseMainOverview({ events: [{ id: "one", title: "API", review: { ...review, state: "unknown" } }] }));
});

test("stage usage counts a shared execution and review once and preserves reasoning as output", () => {
  const usage = { input_tokens: 6, output_tokens: 4, total_tokens: 10, reasoning_tokens: 2 };
  const review = {
    task_id: "turn", state: "reviewed", created_at: "2026-12-14T10:00:00Z", calls: 1, retries: 0,
    session_id: "batch", usage, delegated: true, target_turn: "child", execution: usage,
    started_at: "2026-12-14T10:00:03Z", finished_at: "2026-12-14T10:00:05Z",
  };
  const rows = mainUsageRows(parseMainOverview({
    events: [
      { id: "one", target: "s", title: "API", review },
      { id: "two", target: "s", title: "UI", review },
      { id: "old", target: "s2", title: "Older", review: { ...review, task_id: "old", session_id: "old-batch" } },
    ],
    turns: [{ id: "turn", status: "completed", usage, generations: ["main", "classifier"].map(stage => ({
      stage, model: "m", calls: 1, failures: 0, missing: 0, duration_ms: 5,
      usage: stage === "main" ? usage : { ...usage, reasoning_tokens: 0 },
    })) }],
  }));
  assert.deepEqual(rows.map(row => row.stage), ["inference", "classifier", "execution", "review"]);
  assert.deepEqual(rows.map(row => row.cost.usage?.reasoning_tokens), [2, 0, 2, 2]);
  assert.equal(rows.reduce((sum, row) => sum + (row.cost.usage?.total_tokens ?? 0), 0), 40);
  assert.equal(rows[3].cost.duration, 2000);
});

test("an interrupted summary reports unknown charges on its original day", () => {
  const data = parseMainOverview({ events: [], context_runs: [{
    session_id: "other", sequence: 32, finished_at: "2026-12-14T16:00:00Z",
    model: "", calls: 0, duration_ms: 0, error: "interrupted",
  }] });
  const [row] = mainUsageRows(data);
  assert.equal(row.stage, "context");
  assert.equal(row.cost.calls, undefined);
  assert.equal(row.cost.duration, undefined);
  assert.equal(row.cost.usage, undefined);
  assert.equal(row.failures, 1);
});

test("managed child costs supplement measured generations but never duplicate terminal totals", () => {
  const turn = { id: "parent", status: "completed", usage: { input_tokens: 450, output_tokens: 50, total_tokens: 500 },
    child_usage: { input_tokens: 360, output_tokens: 40, total_tokens: 400 } };
  const main = { stage: "main", model: "parent", calls: 1, missing: 0, failures: 0, duration_ms: 5,
    usage: { input_tokens: 90, output_tokens: 10, total_tokens: 100 } };
  const data = parseMainOverview({ events: [], turns: [{ ...turn, generations: [main] }, { ...turn, id: "legacy" }] });
  const rows = mainUsageRows(data);
  assert.deepEqual(rows.map(r => [r.stage, r.cost.usage?.total_tokens]), [["inference", 100], ["subagent", 400], ["inference", 500]]);
});

test("a receipt recorded without review still reports execution failure or interruption", () => {
  const event: MainEvent = { id: "event", title: "Publish", task: "task", created: "2026-12-17T09:00:00Z",
    review: {}, retries: 0, state: "recorded", outcome: "turn_failed" };
  assert.equal(taskStatusKey(event), "main.executionFailed");
  assert.equal(taskStatusKey({ ...event, outcome: "turn_interrupted" }), "main.executionInterrupted");
  assert.equal(taskStatusKey({ ...event, outcome: "turn_completed" }), "main.state.recorded");
});


test("only supported daemons get Codex choices and each slot sends one explicit setting", () => {
  const settings = { enabled: true, current_profile: "", initial_profile: "", review_profile: "", review_enabled: false };
  const models = [{ id: "astra", display_name: "Astra", is_default: true, supported_reasoning_efforts: ["medium", "high"] }];
  const profiles = [{ name: "local", display_name: "Local chat", model: "chat", provider: "native" }];
  assert.equal(mainRuntimePicker(parseMainSettings(settings), "initial", profiles, models).options.length, 2);
  const codex = { model: "astra", reasoning_effort: "high" };
  const data = parseMainSettings({ ...settings, runtime_selection: true, context_codex: codex });
  for (const slot of ["initial", "review", "context"] as const) {
    const { options } = mainRuntimePicker(data, slot, profiles, models);
    assert.equal(options[1].label, "Local chat · chat");
    assert.deepEqual(options[1].change, { [slot + "_profile"]: "local" });
    assert.deepEqual(options[3].change, { [slot + "_codex"]: codex });
    assert.equal(options[3].selected, slot === "context");
    assert.deepEqual(options[0].change, { [slot + "_profile"]: "" });
  }
  const current = { agent: "codex", ...codex };
  const active = parseMainSettings({ ...data, current_runtime: current });
  const back = mainRuntimePicker(active, "initial", profiles, models);
  assert.equal(back.switching, true);
  assert.equal(back.options.length, 2);
  assert.deepEqual(back.options[1].change, { switch_runtime: { agent: "zotigo", profile: "local" } });
  const native = parseMainSettings({ ...data, current_runtime: { agent: "zotigo", profile: "local" } });
  const forward = mainRuntimePicker(native, "initial", profiles, models);
  assert.equal(forward.label, "Zotigo · Local chat");
  const target = { agent: "zotigo", profile: "local" } as const;
  assert.deepEqual(runtimeTarget(target, profiles), { target, label: forward.label });
  assert.equal(forward.options.length, 2);
  assert.deepEqual(forward.options[1].change, { switch_runtime: current });
  assert.throws(() => parseMainSettings({ ...data, initial_codex: { model: "astra" } }));
});

test("related task totals and session-specific status survive wire validation", () => {
  const row = {id:"task_a", version:3, created_at:"2026-01-01", source_turn:"t", state:"active", goal:"Check"};
  const parsed = parseMainOverview({events:[],related_total:31,tasks:{task_a:[{...row,related_status:"verified"}]}});
  assert.equal(parsed.relatedTotal, 31);
  assert.equal(parsed.tasks?.task_a[0].relatedStatus, "verified");
  assert.equal(parseMainOverview({events:[],tasks:{task_a:[row]}}).relatedTotal, undefined);
});

test("personal acceptance requires every assignment and keeps the review outcome", () => {
  const created_at = new Date().toISOString();
  const task = { id:"task_demo", version:1, goal:"Deploy", state:"active", created_at, source_turn:"turn", completion_mode:"user" };
  const review = { task_id:task.id, version:1, state:"reviewed", verdict:"verified", created_at, calls:1, retries:0 };
  const input = { task_actions:true, tasks:{ task_demo:[task] }, events:[{ id:"event", title:"Deploy", review }] };
  const data = parseMainOverview(input);
  assert.equal(data.taskActions,true);
  const [card] = taskCards(data);
  assert.equal(card.column,"attention");
  assert.equal(taskLabelKey(card),"panel.acceptance");
  assert.equal(taskLabelKey({...card, events:[{ ...card.events[0], verdict:"partial" }]}),"main.verdict.partial");
  task.completion_mode = "automatic";
  assert.equal(taskLabelKey(taskCards(parseMainOverview(input))[0]),"panel.autoDone");
  Object.assign(task, { state:"closed", version:2, user_action:"complete" });
  const [done] = taskCards(parseMainOverview(input));
  assert.equal(done.column,"closed");
  assert.equal(taskLabelKey(done),"panel.completed");
  assert.equal(done.events.length,0);
});

test("conversation tracking is optional and reported outcomes carry no verification or extra usage", () => {
  const settings = { enabled: true, current_profile: "", initial_profile: "", review_enabled: false, review_profile: "",
    context_enabled: true, context_profile: "" };
  assert.equal(parseMainSettings(settings).tracking_enabled, undefined);
  assert.equal(parseMainSettings({ ...settings, tracking_enabled: false }).tracking_enabled, false);
  assert.throws(() => parseMainSettings({ ...settings, tracking_enabled: 1 }));
  const id = "task_chat_01", created_at = "2026-12-23T10:00:00Z";
  for (const [state, verdict, column, key] of [
    ["waiting", undefined, "progress", "main.trackingProgress"],
    ["reviewed", "blocked", "attention", "main.trackingBlocked"],
    ["reviewed", "needs_user", "attention", "main.trackingDecision"],
    ["recorded", undefined, "results", "main.trackingResult"],
  ] as const) {
    const data = parseMainOverview({ tasks: { [id]: [{ id, state: "active", version: 1, source_turn: "u", created_at, goal: "fix" }] },
      events: [{ conversation: true, id, target: "sess_one", title: "fix",
        review: { state, verdict, created_at, task_id: id, version: 1, calls: 0, retries: 0 } }] });
    const [card] = taskCards(data);
    assert.equal(card.column, column);
    assert.equal(taskLabelKey(card), key);
    assert.deepEqual(card.targets, ["sess_one"]);
    assert.deepEqual(mainUsageRows(data), []);
  }
});

test("alert details resolve the same revision, distinguish duplicate sessions and support session searches", () => {
  const created_at = "2026-12-22T09:00:00Z";
  const task = { id: "task_x", version: 1, goal: "Release", state: "active", created_at, source_turn: "edit" };
  const review = { task_id: task.id, version: 1, state: "reviewed", verdict: "blocked", created_at, calls: 1, retries: 0 };
  const alert = { id: "a", target: "phone", title: "Check", review };
  const success = { id: "b", target: "tablet", title: "Check", review: { ...review, verdict: "verified" } };
  const tasks = { task_x: [task] };
  const [partial] = taskCards(parseMainOverview({ tasks, events: [alert] }));
  const full = parseMainOverview({ tasks, events: [alert, success] });
  const card = completeCard(partial, full);
  assert.ok(card);
  assert.deepEqual(targetLabels(card, () => "Check").map(target => target.label), ["Check · phone", "Check · tablet"]);
  const [row] = taskRows([card], id => id === "tablet" ? "iPad testing" : "Phone testing", "release ipad");
  assert.equal(matchingSession(row.names, task.goal, ["release", "ipad"]), "iPad testing");
  assert.equal(taskRows([card], () => "Check", "missing").length, 0);
  const workspace = (id: string) => id === "tablet" ? "Client" : "Store";
  const [match] = taskRows([card], () => "Check", "release CLIENT check", workspace);
  assert.deepEqual(match.context?.parts, ["Client", "Check"]);
  assert.equal(match.context?.more, 1);
  const reversed = {...card, events: [...card.events].reverse()};
  const [blocked] = taskRows([reversed], () => "Check", "Release", workspace);
  assert.equal(blocked.context?.name, "Store / Check");
  assert.deepEqual(blocked.ids, ["tablet", "phone"]);
  assert.equal(taskRows([reversed], () => "Check", "Client", workspace)[0].context?.id, "tablet");
  assert.deepEqual(taskRows([partial], () => "Check", "client", workspace), []);
  assert.equal(taskRows([partial], workspace, "", workspace)[0].context?.name, "Store");
  assert.equal(taskRows([partial], id => id, "", workspace)[0].context?.name, "Store");
  const revised = parseMainOverview({ tasks: { task_x: [{ ...task, version: 2 }] }, events: [alert, success] });
  assert.equal(completeCard(partial, revised), undefined);
});
