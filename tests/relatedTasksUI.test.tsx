import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { taskListTitle } from "../src/TaskLabel";
import { RelatedTasks } from "../src/conversation/WorkLinks";
import type { ClientApi } from "../shared/clientTypes";
import type { MainOverview } from "../shared/mainAgent";

test("session inspector drops stale assignments on repeated selection and after delayed responses", async () => {
  const dom = new JSDOM("<div id='root'></div>", { pretendToBeVisual: true });
  const replacements = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(
    Object.keys(replacements).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(replacements))
    Object.defineProperty(globalThis, key, { configurable: true, value });
  let poll: (() => void) | undefined;
  dom.window.setInterval = (handler) => {
    if (typeof handler === "function") poll = () => handler();
    return 1;
  };
  dom.window.clearInterval = () => { poll = undefined; };
  const root = createRoot(document.getElementById("root")!);
  const counts: Record<string, number> = { A: 1, B: 5, C: 0 };
  let finish!: (value: MainOverview) => void;
  const pending = new Promise<MainOverview>((resolve) => {
    finish = resolve;
  });
  function data(id: string): MainOverview {
    return {
      tasks: Object.fromEntries(
        Array.from({ length: counts[id] }, (_, i) => {
          const task = "task_" + id + i;
          return [
            task,
            [{ id: task, goal: id, version: 1, source: "turn", created: "2026-01-01", state: "active" }],
          ];
        }),
      ),
      relatedTotal: counts[id],
      turns: [],
      events: [],
    };
  }
  const client: Pick<ClientApi, "mainOverview"> = {
    mainOverview: async query => {
      assert.ok(query?.view === "related");
      return query.session_id === "slow" ? pending : data(query.session_id);
    },
  };
  let opened = "";
  const select = (id: string, active = true) =>
    act(async () => {
      root.render(<RelatedTasks key={id} active={active} client={client} revision={0} id={id} open={() => { opened = id; }} />);
    });
  try {
    for (const id of "ABCABCABCA") {
      await select(id);
      assert.equal(document.querySelectorAll(".related-heading").length, 1);
      assert.equal(document.querySelector(".related-heading small")!.textContent, counts[id] + " open");
      assert.equal(document.querySelector(".related-row"), null);
    }
    counts.A = 0;
    await act(async () => poll!());
    assert.equal(document.querySelector(".related-heading small")!.textContent, "0 open");
    await select("B");
    await act(async () => document.querySelector<HTMLButtonElement>(".related-heading")!.click());
    assert.equal(opened, "B");
    await select("B", false);
    assert.equal(poll, undefined, "pause refresh behind settings");
    counts.B = 4;
    await select("B");
    assert.equal(document.querySelector(".related-heading small")!.textContent, "4 open");
    await select("slow");
    await select("C");
    await act(async () => finish(data("B")));
    assert.equal(document.querySelector(".related-heading small")!.textContent, "0 open");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("compact task labels preserve matching clauses and distinguish long log IDs", () => {
  const goal = "复查上游接口发布情况，核实最新的日志和线上异常情况。";
  assert.equal(taskListTitle(goal), "复查上游接口发布情况…");
  assert.equal(taskListTitle(goal, "上游 线上"), goal);
  const log = "Check 20261223122901292CD7375525F4423287 now";
  assert.equal(taskListTitle(log), "Check 202612…3287 now");
  assert.equal(taskListTitle(log, "CD737"), log);
});
