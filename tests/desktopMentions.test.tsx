import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { parseIndex, type Index } from "../shared/attention";
import type { ClientApi } from "../shared/clientTypes";
import { Mentions } from "../src/conversation/Attention";

test("session and task picker consumes Enter and Tab only in its own editor", async () => {
  const dom = new JSDOM('<form class="composer"><div contenteditable="true"></div><button></button><div id="menu"></div></form><form class="composer"><textarea></textarea></form>');
  const globals = { window: dom.window, document: dom.window.document, Element: dom.window.Element, IS_REACT_ACT_ENVIRONMENT: true };
  const old = Object.fromEntries(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.assign(globalThis, globals);
  const root = createRoot(document.getElementById("menu")!);
  let release!: (index: Index) => void;
  const pending = new Promise<Index>(resolve => { release = resolve; });
  const client = { attention: () => pending } as ClientApi;
  const changes: string[] = [];
  function key(key: string, target = "[contenteditable]", options: KeyboardEventInit = {}) {
    const event = new window.KeyboardEvent("keydown", { key, ...options, bubbles: true, cancelable: true });
    act(() => { document.querySelector(target)!.dispatchEvent(event); });
    return event.defaultPrevented;
  }
  try {
    await act(async () => root.render(<Mentions client={client} prompt="@" caret={1}
      onChange={text => changes.push(text)} />));
    assert.equal(key("Tab", "button"), false);
    assert.equal(key("Tab", "[contenteditable]", { shiftKey: true }), false);
    for (const options of [{shiftKey: true}, {metaKey: true}, {ctrlKey: true}, {isComposing: true}, {keyCode: 229}]) {
      assert.equal(key("Enter", "[contenteditable]", options), false);
    }
    assert.equal(key("Enter", "textarea"), false);
    assert.equal(key("ArrowDown"), true);
    assert.equal(key("Enter"), true);
    assert.deepEqual(changes, []);
    assert.equal(document.querySelectorAll("#menu button").length, 0);
    await act(async () => {
      release(parseIndex({ pending: [], links: [{ session: "sess_b", title: "B" }, {task:"task_a",title:"A"}] }));
      await new Promise(resolve => setTimeout(resolve, 220));
    });
    assert.equal(document.querySelectorAll("#menu button").length, 2);
    assert.equal(key("ArrowDown"), true);
    assert.equal(key("Tab"), true);
    assert.deepEqual(changes, ["@[A](#task-task_a) "]);
    let submits = 0;
    document.querySelector("[contenteditable]")!.addEventListener("keydown", e => {
      if ((e as KeyboardEvent).key === "Enter") submits++;
    });
    assert.equal(key("ArrowUp"), true);
    assert.equal(key("Enter"), true);
    assert.equal(changes[1], "@[B](#session-sess_b) ");
    assert.equal(submits, 0);
    assert.equal(key("Escape"), true);
    assert.equal(key("Enter"), false);
    assert.equal(submits, 1);
    const noMatches = {attention: async () => parseIndex({pending:[], links:[]})} as unknown as ClientApi;
    await act(async () => root.render(<Mentions client={noMatches} prompt="@x" caret={2} onChange={() => {}} />));
    assert.equal(key("Enter"), true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
    assert.equal(key("Enter"), false);
  } finally {
    act(() => root.unmount());
    dom.window.close();
    for (const [k, descriptor] of Object.entries(old)) {
      if (descriptor) Object.defineProperty(globalThis, k, descriptor);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
});
