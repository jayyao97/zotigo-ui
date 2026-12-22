import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { parseIndex, type Index } from "../shared/attention";
import type { ClientApi } from "../shared/clientTypes";
import { Mentions } from "../src/conversation/Attention";

test("late session results preserve the highlighted message and Tab only inserts from the editor", async () => {
  const dom = new JSDOM('<form class="composer"><div contenteditable="true"></div><button></button><div id="menu"></div></form>');
  const globals = { window: dom.window, document: dom.window.document, Element: dom.window.Element, IS_REACT_ACT_ENVIRONMENT: true };
  const old = Object.fromEntries(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  Object.assign(globalThis, globals);
  const root = createRoot(document.getElementById("menu")!);
  let release!: (index: Index) => void;
  const pending = new Promise<Index>(resolve => { release = resolve; });
  const client = { attention: () => pending } as ClientApi;
  const items = [1, 2].map(sequence => ({
    type: "user_message" as const, sequence, created_at: "", id: String(sequence), command: { text: "message " + sequence },
  }));
  const changes: string[] = [];
  function key(key: string, target = "[contenteditable]", shiftKey = false) {
    const event = new window.KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    act(() => { document.querySelector(target)!.dispatchEvent(event); });
    return event.defaultPrevented;
  }
  try {
    await act(async () => root.render(<Mentions client={client} prompt="@" caret={1} id="sess_a" items={items}
      onChange={text => changes.push(text)} />));
    assert.equal(key("Tab", "button"), false);
    assert.equal(key("Tab", "[contenteditable]", true), false);
    assert.equal(key("ArrowDown"), true);
    await act(async () => {
      release(parseIndex({ pending: [], links: [{ session: "sess_b", title: "B" }] }));
      await new Promise(resolve => setTimeout(resolve, 220));
    });
    assert.equal(document.querySelectorAll("#menu button").length, 3);
    assert.equal(key("Tab"), true);
    assert.deepEqual(changes, ["@[message 1](#session-sess_a/1) "]);
  } finally {
    act(() => root.unmount());
    dom.window.close();
    for (const [k, descriptor] of Object.entries(old)) {
      if (descriptor) Object.defineProperty(globalThis, k, descriptor);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
});
