import { appendTaskMention } from "../shared/attention";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act, Activity } from "react";
import { createRoot } from "react-dom/client";
import type { ClientApi } from "../shared/clientTypes";
import { t } from "../shared/i18n";
import { MainTasks } from "../src/MainTasks";
import { TaskPanel } from "../src/TaskPanel";

function boardDOM(context: TestContext) {
  const dom = new JSDOM("<div id='root'></div>", { pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true });
  const root = createRoot(document.getElementById("root")!);
  context.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    for (const name of Object.keys(globals)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name]);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
  return { dom, root };
}

test("task evidence separates the latest review, the original review and manual closure", async context => {
  const { root } = boardDOM(context);
  const created = new Date().toISOString();
  const client: Pick<ClientApi, "mainOverview"> = {
    async mainOverview(query) {
      const task = { created, source: "turn", version: 1, goal: "Verify release", acceptance: "Check phone and tablet" };
      return {
        tasks: { t: [{ ...task, id: "t", state: "active" }], done: [{ ...task, id: "done", version: 2, state: "closed" }] },
        turns: [],
        events: ["t", "done"].map(id => ({ id, task: id, version: 1, created, title: "Check build", target: "sess_mobile", handoff: "Test the release", review: {}, retries: 0,
          state: "reviewed", verdict: "partial", summary: "Pending a tablet check", outcome: "turn_failed",
          followup: { turn: "continued", through: 52, sequence: 50, batch: "batch2", finished: created, evidence: "Phone logs verified.",
            previousVerdict: "needs_user", previousSummary: query?.view === "task" ? "Which device?" : undefined } })),
      };
    },
  };
  await act(async () => root.render(<MainTasks active client={client} onOpen={async () => {}} />));
  const active = document.querySelector('.main-review[data-column="attention"]')!;
  await act(async () => active.querySelector<HTMLElement>("summary")!.click());
  assert.ok(active.textContent?.includes(t("main.verdict.partial")));
  assert.ok(active.textContent?.includes("Phone logs verified."));
  const [evidence, requirements] = active.querySelectorAll<HTMLDetailsElement>(".task-disclosure");
  assert.equal(active.querySelector(".task-summary .work-markdown")?.textContent, "Pending a tablet check");
  assert.ok(requirements.querySelector(".task-field .work-markdown"));
  assert.equal(evidence.open, false);
  assert.equal(requirements.open, false);
  assert.ok(evidence.textContent?.includes("Phone logs verified."));
  assert.equal(evidence.querySelector("small")?.textContent, evidence.querySelector("time")?.title);
  assert.equal(requirements.querySelector("summary")?.textContent, t("panel.requirements"));
  assert.match(requirements.textContent!, /Test the release.*Check phone and tablet/);
  assert.equal(active.querySelectorAll(".task-sources button").length, 2);
  const [preview, jump] = active.querySelectorAll(".task-sources button");
  assert.equal(preview.getAttribute("aria-haspopup"), "dialog");
  assert.equal(jump.hasAttribute("aria-haspopup"), false);
  assert.ok(preview.querySelector("span + svg.lucide-chevron-right"));
  assert.ok(jump.querySelector("span + svg.lucide-arrow-up-right"));
  await act(async () => requirements.querySelector("summary")!.click());
  assert.ok(requirements.open);
  assert.equal(evidence.open, false);
  assert.equal(active.querySelector("details.task-content")?.hasAttribute("open"), true);
  assert.ok(!active.textContent?.includes(t("main.executionFailed")));
  assert.equal(active.querySelector(".task-receipt time")?.getAttribute("datetime"), created);
  const closed = document.querySelector('.main-review[data-column="closed"]')!;
  assert.ok(closed.textContent?.includes(t("main.closedTask")));
  assert.ok(!closed.textContent?.includes("Phone logs verified."));
  await act(async () => active.querySelector<HTMLButtonElement>(".task-history-toggle")!.click());
  assert.ok(active.querySelector(".task-history")?.textContent?.includes("Which device?"));
});

test("expanded history refreshes old executions and partial costs without overlapping requests", async context => {
  const { dom, root } = boardDOM(context);
  let poll!: () => void;
  dom.window.setTimeout = ((fn: () => void) => { poll = fn; return 1; }) as typeof dom.window.setTimeout;
  const created = new Date().toISOString();
  const task = { id: "t", source: "turn", created, state: "active" as const, goal: "Revised" };
  let reads = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const client: Pick<ClientApi, "mainOverview"> = {
    async mainOverview(query) {
      const history = query?.view === "task";
      if (history && ++reads === 2) await pending;
      const done = history && reads > 1;
      return {
        tasks: { t: [{ ...task, version: 2 }, { ...task, version: 1 }] },
        events: [{ id: "old", task: "t", version: 1, created, title: "Old", review: {}, retries: 0,
          state: done ? "reviewed" : "waiting", summary: done ? "Previous run finished" : undefined }],
        turns: done ? [{ id: "turn", status: "completed", generations: [{
          stage: "main", model: "test", duration: 1, calls: 3, missing: 2, failures: 1,
          usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
        }] }] : [],
      };
    },
  };
  await act(async () => root.render(<MainTasks active client={client} onOpen={async () => {}} />));
  await act(async () => document.querySelector<HTMLElement>(".task-content > summary")!.click());
  const button = document.querySelector<HTMLButtonElement>(".task-history-toggle")!;
  await act(async () => button.click());
  assert.equal(reads, 1);
  await act(async () => poll());
  await act(async () => poll());
  assert.equal(reads, 2);
  await act(async () => release());
  const history = document.querySelector(".task-history")!.textContent!;
  assert.match(history, /Previous run finished/);
  assert.match(history, /≥ 12/);
  assert.ok(history.includes(t("main.missing", { missing: 2, failures: 1 })));
  await act(async () => button.click());
  await act(async () => poll());
  assert.equal(reads, 2, "collapsed cards do not fetch task history");
});

test("board keeps the selected day and status across alerts, with history fetched on demand", async context => {
  const { dom, root } = boardDOM(context);
  const requests: string[] = [];
  const opened: string[] = [];
  const created = new Date().toISOString();
  const client: Pick<ClientApi, "mainOverview"> = {
    async mainOverview(query) {
      requests.push(query?.view ?? "");
      return {
        tasks: { t: [{ id: "t", created, source: "turn", version: 1, state: "active", goal: "Verify release" }] },
        turns: [],
        events: [{ id: "row", task: "t", version: 1, created, title: "Report", review: {}, retries: 0,
          target: "executor", state: "reviewed", verdict: "blocked", summary: "Missing evidence" }],
      };
    },
  };
  const click = async (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
  const select = async (index: number, value: string) => act(async () => {
    const menu = document.querySelectorAll("select")[index];
    menu.value = value;
    menu.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  const showBoard = (visible: boolean) => act(async () => root.render(
    <Activity mode={visible ? "visible" : "hidden"}>
      <MainTasks active client={client} onOpen={async id => { opened.push(id); }} />
    </Activity>));
  await showBoard(true);
  assert.equal(document.querySelector("input[type=date]"), null);
  await select(0, "1");
  await click(".main-date button");
  const day = document.querySelector("input")!.value;
  await select(1, "progress");
  assert.equal(document.querySelector("article"), null);
  await click(".board-bell");
  assert.equal(document.querySelector(".task-preview")?.textContent, "Missing evidence");
  await click(".board-grouping button:last-child");
  assert.equal(document.querySelector(".board-grouping button:last-child")?.getAttribute("aria-pressed"), "true");
  await click(".task-content > summary");
  assert.equal(requests.includes("task"), true, "alerts need the complete set of executions");
  await click(".task-links .task-jump");
  assert.deepEqual(opened, ["executor"]);
  await showBoard(false);
  await showBoard(true);
  assert.equal(document.querySelector(".board-grouping button:last-child")?.getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelector<HTMLDetailsElement>(".task-content")?.open, true);
  await click(".task-history-toggle");
  assert.equal(requests.at(-1), "task");
  await click(".board-bell");
  assert.equal(document.querySelector("input")!.value, day);
  assert.equal(document.querySelectorAll("select")[1].value, "progress");
});

test("board appends several references without opening a session and reflects edits to the draft", async context => {
  const { root } = boardDOM(context);
  const created = new Date().toISOString();
  const ids = ["task_first", "task_second"];
  const client: Pick<ClientApi, "mainOverview"> = {
    async mainOverview() {
      return {
        tasks: Object.fromEntries(ids.map(id => [id, [{ id, created, source: "turn", version: 1, goal: "Review", state: "active" as const }]])),
        turns: [],
        events: [...ids, "legacy"].map(id => ({ id, task: id, version: 1, created, target: "sess_a", title: id, review: {}, retries: 0, state: "waiting" as const })),
      };
    },
  };
  let draft = "prior [$skill]";
  const render = () => act(async () => root.render(<MainTasks active client={client} draft={draft}
    sessionTitle={() => "Release"} workspaceTitle={() => "Client"}
    onOpen={async () => assert.fail("must stay on the board")}
    onReference={(id, title) => { draft = appendTaskMention(draft, id, title); }} />));
  await render();
  assert.equal(document.querySelector(".task-origin")?.textContent, "Client / Release");
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>(".task-links button")].filter(b => b.title === t("desk.referenceTask"));
  assert.equal(buttons().length, 2);
  for (const button of buttons()) {
    await act(async () => button.click());
    await render();
    assert.ok(button.disabled);
  }
  assert.equal(buttons().length, 0);
  assert.equal(draft, "prior [$skill] @[Review](#task-task_first) @[Review](#task-task_second) ");
  draft = "";
  await render();
  assert.equal(buttons().length, 2);
});

test("task rows expand independently and separate draft, session and versioned status actions", async context => {
  const { dom, root } = boardDOM(context);
  let poll!: () => void;
  dom.window.setTimeout = ((fn: () => void) => { poll = fn; return 1; }) as typeof dom.window.setTimeout;
  let summary = "Missing device";
  const created = new Date().toISOString();
  const requests: string[] = [];
  const decisions: Parameters<ClientApi["decideTask"]>[0][] = [];
  const opened: string[] = [];
  const added: string[] = [];
  const client: Pick<ClientApi, "mainOverview" | "decideTask"> = {
    async mainOverview(query) {
      requests.push(query?.view ?? "");
      const tasks = ["task_a", "task_b"];
      return {
        taskActions: true, turns: [],
        tasks: Object.fromEntries(tasks.map(id => [id, [{
          id, created, source: "turn", version: 3, state: "active" as const, title: "Short " + id,
          goal: "Full goal " + id, acceptance: "Confirm the build",
          instruction: query?.view === "task" ? "Original text" : undefined,
        }]])),
        events: tasks.map(task => ({task, id: task, version: 3, created, title: "Build check",
          state: "reviewed" as const, verdict: "partial" as const, summary, review: {}, retries: 0})),
      };
    },
    async decideTask(input) { decisions.push(input); throw new Error("Version changed"); },
  };
  const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
  await act(async () => root.render(<TaskPanel active client={client} main draft="" onReport={() => {}}
    sessionTitle={() => undefined} onOpen={id => opened.push(id)} onReference={id => added.push(id)} />));
  assert.equal(document.querySelector(".task-jump, .task-status button, .task-inline"), null);
  await click(".task-go");
  await click(".task-go[aria-expanded=false]");
  assert.equal(document.querySelectorAll(".task-inline").length, 2);
  assert.match(document.querySelector(".task-inline")!.textContent!, /Build check.*Missing device.*Confirm the build/);
  assert.equal(requests.includes("task"), false);
  await click(".task-panel-ref");
  assert.deepEqual(added, ["task_a"]);
  assert.equal(document.querySelectorAll(".task-inline").length, 2);
  await click(".task-history-toggle");
  assert.match(document.querySelector(".task-history")!.textContent!, /Original text/);
  await click(".task-history-toggle");
  summary = "New result";
  await act(async () => poll());
  assert.match(document.querySelector(".task-inline")!.textContent!, /New result/);
  await click(".task-go");
  assert.equal(document.querySelectorAll(".task-inline").length, 1);
  await click(".task-more");
  assert.equal(document.querySelectorAll(".task-action-menu button").length, 2);
  document.body.appendChild(document.createElement("aside")).dispatchEvent(new dom.window.Event("scroll"));
  assert.ok(document.querySelector(".task-action-menu"));
  const key = (key: string) => act(async () => {
    document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent("keydown", {key, bubbles: true}));
  });
  await key("ArrowDown");
  assert.equal(document.activeElement?.textContent, t("panel.close"));
  await key("Escape");
  assert.equal(document.activeElement, document.querySelector(".task-more"));
  assert.equal(document.querySelector(".task-action-menu"), null);
  assert.deepEqual(decisions, []);
  await click(".task-more");
  await click(".task-action-menu button");
  assert.deepEqual(decisions, [{task_id: "task_a", task_version: 3, action: "complete"}]);
  assert.match(document.querySelector('[role="alert"]')!.textContent!, /Version changed/);
  assert.equal(document.activeElement, document.querySelector(".task-more"));
  assert.deepEqual(opened, []);
});

test("alert-only tasks resolve all matching sessions and disambiguate repeated names before jumping", async context => {
  const { root } = boardDOM(context);
  const opened: string[] = [];
  const created = new Date().toISOString();
  const client: Pick<ClientApi, "mainOverview" | "decideTask"> = {
    async mainOverview(query) {
      const targets = query?.view === "task" ? ["sess_a", "sess_b", "sess_b"] : ["sess_a"];
      if (query?.view === "board") return {events: [], turns: []};
      return {
        turns: [],
        tasks: {task_test: [{id: "task_test", created, source: "turn", version: 2, goal: "Check", state: "active"}]},
        events: targets.map((target, index) => ({id: "event" + index, target, targetSequence: 10, task: "task_test",
          version: 2, created, title: "Check", state: "reviewed" as const, retries: 0, review: {},
          verdict: index ? "verified" as const : "blocked" as const, summary: "Result " + index})),
      };
    },
    async decideTask() { assert.fail("read-only host"); },
  };
  await act(async () => root.render(<TaskPanel active client={client} main draft="" onReport={() => {}}
    sessionTitle={() => "Same name"} onOpen={id => opened.push(id)} onReference={() => {}} />));
  assert.equal(document.querySelector(".task-more"), null);
  await act(async () => document.querySelector<HTMLButtonElement>(".task-jump")!.click());
  assert.deepEqual(opened, []);
  const choices = Array.from(document.querySelectorAll<HTMLButtonElement>(".task-action-menu button"));
  assert.deepEqual(choices.map(b => b.textContent), ["Same name · sess_a", "Same name · sess_b"]);
  await act(async () => choices[1].click());
  assert.deepEqual(opened, ["sess_b"]);
  assert.equal(document.querySelector(".task-inline"), null);
  await act(async () => document.querySelector<HTMLButtonElement>(".task-go")!.click());
  assert.equal(document.querySelectorAll(".task-receipt")[1].querySelectorAll(".task-sources button").length, 2);
  assert.match(document.querySelectorAll(".task-receipt")[1].textContent!, /sess_b.*Result 1/);
});

test("a callback alert can have other executions and a failed refresh must not mask the latest summary", async context => {
  const { dom, root } = boardDOM(context);
  const created = new Date().toISOString();
  let poll!: () => void;
  dom.window.setTimeout = ((fn: () => void) => { poll = fn; return 1; }) as typeof dom.window.setTimeout;
  let failed = false;
  const client: Pick<ClientApi, "mainOverview" | "decideTask"> = {
    async mainOverview(query) {
      if (query?.view === "board") return {events: [], turns: []};
      const full = query?.view === "task";
      if (full && failed) throw new Error("Timeout");
      const event = {id: "callback", task: "task_test", version: 2, created, title: "Review",
        state: "reviewed" as const, retries: 0, review: {}, verdict: "blocked" as const,
        summary: failed ? "Latest result" : "Old result"};
      return {
        turns: [],
        tasks: {task_test: [{id: "task_test", created, source: "turn", version: 2, goal: "Check", state: "active"}]},
        events: full ? [event, {...event, id: "work", target: "sess_b", verdict: "verified" as const}] : [event],
      };
    },
    async decideTask() { assert.fail("read-only host"); },
  };
  const opened: string[] = [];
  await act(async () => root.render(<TaskPanel active client={client} main draft="" onReport={() => {}}
    sessionTitle={() => undefined} onOpen={id => opened.push(id)} onReference={() => {}} />));
  await act(async () => document.querySelector<HTMLButtonElement>(".task-go")!.click());
  await act(async () => document.querySelector<HTMLButtonElement>(".task-jump")!.click());
  assert.deepEqual(opened, ["sess_b"]);
  failed = true;
  await act(async () => poll());
  const body = document.querySelector(".task-inline")!.textContent!;
  assert.match(body, /Latest result/);
  assert.doesNotMatch(body, /Old result/);
  assert.match(body, /Timeout/);
});

test("collapsed task rows surface catalog titles and prefer the matching session without fetching details", async context => {
  const { root, dom } = boardDOM(context);
  const created = new Date().toISOString();
  const queries: string[] = [];
  const client: Pick<ClientApi, "mainOverview" | "decideTask"> = {
    async mainOverview(query) {
      queries.push(query?.view ?? "");
      return {
        turns: [], tasks: {task_test: [{id: "task_test", created, source: "turn", version: 1, goal: "Release check", state: "active"}]},
        events: ["sess_ios", "sess_android", "sess_ios"].map((target, index) => ({
          id: "e" + index, task: "task_test", target, version: 1, title: "Receipt " + index, created,
          state: "reviewed" as const, verdict: "partial" as const, retries: 0, review: {},
        })),
      };
    },
    async decideTask() { assert.fail("read-only host"); },
  };
  const render = async (names: Record<string, string>, workspaces?: Record<string, string>) => act(async () => root.render(
    <TaskPanel active client={client} main draft="" onReport={() => {}} sessionTitle={id => names[id]}
      workspaceTitle={id => workspaces?.[id]}
      onOpen={() => assert.fail("unexpected navigation")} onReference={() => {}} />));
  await render({sess_ios: "sess_ios"});
  assert.equal(document.querySelector(".task-context"), null);
  await render({sess_ios: "Release iOS", sess_android: "Release Android"});
  assert.equal(document.querySelector(".task-session")?.textContent, "Release iOS");
  assert.match(document.querySelector(".task-context")!.textContent!, /[+]1/);
  const input = document.querySelector<HTMLInputElement>(".task-panel-tools input")!;
  Object.assign(input, {attachEvent() {}, detachEvent() {}});
  const search = async (query: string) => act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new dom.window.KeyboardEvent("keydown", {key:"a", bubbles:true}));
  });
  await search("release ANDROID");
  assert.equal(document.querySelector(".task-session")?.textContent, "Release Android");
  await search("");
  await render({sess_ios: "Mobile iOS", sess_android: "Mobile Android"});
  await search("release mobile android");
  assert.equal(document.querySelector(".task-session")?.textContent, "Mobile Android");
  await render({sess_ios: "Build", sess_android: "Build"}, {sess_ios: "Phone", sess_android: "Tablet"});
  await search("release tablet build");
  assert.equal(document.querySelector(".task-session")?.textContent, "Tablet / Build");
  await act(async () => document.querySelector<HTMLButtonElement>(".task-go")!.click());
  assert.equal(document.querySelector(".task-session")?.textContent, "Tablet / Build");
  assert.deepEqual(queries, ["board", "attention"]);
});

test("task views retry only failed batches of off-page targets on refresh", async context => {
  const {dom, root} = boardDOM(context);
  let poll!: () => void;
  dom.window.setTimeout = ((fn: () => void, delay: number) => {
    if (delay === 10000 || delay === 15000) poll = fn;
    return 1;
  }) as typeof dom.window.setTimeout;
  const created = new Date().toISOString();
  const pagedWorkspaces = [{id: "ws", project_id: "p", title: "Client", root_path: "/ws", status: "ready" as const, created_at: created, updated_at: created}];
  const requests: string[][] = [];
  const client: Pick<ClientApi, "mainOverview" | "querySessions" | "decideTask"> = {
    async mainOverview() {
      return {turns: [], events: Array.from({length: 202}, (_, i) => ({
        id: "event" + i, task: "task" + i, target: "sess_" + i, title: "Verify", created,
        state: "waiting" as const, retries: 0, review: {},
      }))};
    },
    async querySessions({ids = [], limit}) {
      requests.push(ids);
      assert.equal(limit, ids.length);
      if (requests.length === 2) throw new Error("offline");
      return {
        sessions: [],
        bindings: ids.map(id => ({conversation_id: "c" + id, daemon_session_id: id, created_at: created})),
        conversations: ids.map(id => ({id: "c" + id, title: "Build " + id, workspace_id: "ws", project_id: "p", created_at: created, updated_at: created})),
      };
    },
    async decideTask() { assert.fail("unexpected action"); },
  };
  const props = {active: true, client, pagedWorkspaces, sessionTitle: (id: string) => id === "sess_0" ? "Local" : undefined,
    onOpen: async () => { assert.fail("unexpected navigation"); }};
  for (const view of [<TaskPanel {...props} main draft="" onReport={() => {}} onReference={() => {}}/>, <MainTasks {...props}/>]) {
    requests.length = 0;
    await act(async () => root.render(view));
    assert.deepEqual(requests.map(ids => ids.length), [200, 1]);
    assert.ok(!requests.flat().includes("sess_0"));
    assert.match(document.body.textContent!, /Client \/ Build sess_1/);
    assert.doesNotMatch(document.body.textContent!, /Client \/ Build sess_99/);
    await act(async () => poll());
    await act(async () => poll());
    assert.deepEqual(requests.map(ids => ids.length), [200, 1, 1]);
    assert.match(document.body.textContent!, /Client \/ Build sess_1/);
    assert.match(document.body.textContent!, /Client \/ Build sess_99/);
    assert.match(document.body.textContent!, /Local/);
  }
});

test("awaiting revisions keep older sessions available for navigation only", async context => {
  const {root} = boardDOM(context);
  const opened: string[] = [];
  const created = new Date().toISOString();
  const client: Pick<ClientApi, "mainOverview" | "decideTask"> = {
    async mainOverview() {
      return {
        turns: [], tasks: {task_new: [{id: "task_new", created, source: "turn", version: 2, goal: "New work", state: "active"}]},
        events: [{id: "old", task: "task_new", target: "sess_old", version: 1, title: "Old work", created,
          state: "reviewed", verdict: "verified", retries: 0, review: {}}],
      };
    },
    async decideTask() { assert.fail("read-only host"); },
  };
  await act(async () => root.render(<TaskPanel active client={client} main draft="" onReport={() => {}}
    sessionTitle={() => "Old conversation"} selected="sess_old" onOpen={id => opened.push(id)} onReference={() => {}} />));
  assert.equal(document.querySelector(".task-go")?.getAttribute("aria-expanded"), "false");
  assert.equal(document.querySelector(".task-context, .task-panel-row[data-current=true]"), null);
  await act(async () => document.querySelector<HTMLButtonElement>(".task-jump")!.click());
  assert.deepEqual(opened, ["sess_old"]);
});
