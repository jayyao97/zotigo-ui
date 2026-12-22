import { appendTaskMention } from "../shared/attention";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { act, Activity } from "react";
import { createRoot } from "react-dom/client";
import type { ClientApi } from "../shared/clientTypes";
import { t } from "../shared/i18n";
import { MainTasks } from "../src/MainTasks";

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
      const task = { created, source: "turn", version: 1, goal: "Verify release" };
      return {
        tasks: { t: [{ ...task, id: "t", state: "active" }], done: [{ ...task, id: "done", version: 2, state: "closed" }] },
        turns: [],
        events: ["t", "done"].map(id => ({ id, task: id, version: 1, created, title: "Check build", review: {}, retries: 0,
          state: "reviewed", verdict: "partial", summary: "Pending a tablet check", outcome: "turn_failed",
          followup: { turn: "continued", through: 52, sequence: 50, batch: "batch2", finished: created, evidence: "Phone logs verified.",
            previousVerdict: "needs_user", previousSummary: query?.view === "task" ? "Which device?" : undefined } })),
      };
    },
  };
  await act(async () => root.render(<MainTasks active client={client} onOpen={async () => {}} />));
  const active = document.querySelector('.main-review[data-column="attention"]')!;
  assert.ok(active.textContent?.includes(t("main.verdict.partial")));
  assert.ok(active.textContent?.includes("Phone logs verified."));
  assert.ok(!active.textContent?.includes(t("main.executionFailed")));
  assert.equal(active.querySelector(".task-receipt time")?.getAttribute("datetime"), created);
  const closed = document.querySelector('.main-review[data-column="closed"]')!;
  assert.ok(closed.textContent?.includes(t("main.closedTask")));
  assert.ok(!closed.textContent?.includes("Phone logs verified."));
  await act(async () => active.querySelector<HTMLButtonElement>(".task-links button[aria-expanded]")!.click());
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
  const button = document.querySelector<HTMLButtonElement>(".task-links button[aria-expanded]")!;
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
  assert.equal(requests.includes("task"), false);
  await click(".task-links button[aria-label]");
  assert.deepEqual(opened, ["executor"]);
  await showBoard(false);
  await showBoard(true);
  assert.equal(document.querySelector(".board-grouping button:last-child")?.getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelector<HTMLDetailsElement>(".task-content")?.open, true);
  await click(".task-links button[aria-expanded]");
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
    onOpen={async () => assert.fail("must stay on the board")}
    onReference={(id, title) => { draft = appendTaskMention(draft, id, title); }} />));
  await render();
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
