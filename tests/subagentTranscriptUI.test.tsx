import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { SubagentTranscript, type SubagentRun } from "../src/conversation/SubagentPanel";

function mockWindow(t: import("node:test").TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { matchMedia: () => ({ matches: false }) } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
}

test("subagent transcript groups thinking, consumes result rows and shows pending tools", (t) => {
  mockWindow(t);
  const run: SubagentRun = {
    id: "review", name: "review", status: "running",
    history: [
      { role: "assistant", text: "", content: [{ type: "reasoning", text: "Checking the code" }] },
      { role: "assistant", text: "", content: [{ type: "tool_call", tool_call: { id: "done", name: "grep", arguments: '{"pattern":"test","path":"src"}' } }] },
      { role: "tool", text: "", content: [{ type: "tool_result", tool_result: { tool_call_id: "done", tool_name: "grep", text: "match" } }] },
      { role: "assistant", text: "", content: [{ type: "tool_call", tool_call: { id: "pending", name: "shell", arguments: '{"command":"go test ./..."}' } }] },
    ],
  };
  const html = renderToStaticMarkup(<SubagentTranscript run={run} thinkingDisplay="expanded" onBack={() => {}} />);
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelectorAll(".reasoning-group").length, 1);
  assert.equal(doc.querySelectorAll(".message-row.assistant").length, 3, "paired results must not leave an empty row");
  assert.equal(doc.querySelectorAll(".tool-disclosure.running").length, 1);
});

test("managed transcript displays each delegation and report in its own round", (t) => {
  mockWindow(t);
  const run: SubagentRun = {
    id: "review", name: "review", status: "completed", history: [],
    rounds: [1, 2].map(number => ({
      id: "review", name: "review", number, task: "Review request " + number, status: "completed",
      items: [{ id: "message-" + number, sequence: number, type: "assistant_message",
        content: [{ type:"text", text: "Report " + number }], created_at: "" }],
    })),
  };
  const html = renderToStaticMarkup(<SubagentTranscript run={run} onBack={() => {}} />);
  const sections = new JSDOM(html).window.document.querySelectorAll(".subagent-round");
  assert.equal(sections.length, 2);
  assert.match(sections[0].textContent!, /Review request 1.*Report 1/);
  assert.match(sections[1].textContent!, /Review request 2.*Report 2/);
});
