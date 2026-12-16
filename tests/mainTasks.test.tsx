import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ClientApi } from "../shared/clientTypes";
import { MainTasks } from "../src/MainTasks";

test("board keeps the selected day and status across alerts, with history fetched on demand", async () => {
  const dom = new JSDOM("<div id='root'></div>", { pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true });
  const root = createRoot(document.getElementById("root")!);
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
  try {
    await act(async () => root.render(<MainTasks active client={client} onOpen={async id => { opened.push(id); }} />));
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
    await click(".task-links button[aria-expanded]");
    assert.equal(requests.at(-1), "task");
    await click(".board-bell");
    assert.equal(document.querySelector("input")!.value, day);
    assert.equal(document.querySelectorAll("select")[1].value, "progress");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
    for (const name of Object.keys(globals)) {
      if (saved[name]) Object.defineProperty(globalThis, name, saved[name]);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
