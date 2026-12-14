import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { buildSubagentRuns, SubagentOverview, SubagentTranscript, type SubagentRun } from "../src/conversation/SubagentPanel";
import type { DisplayItem } from "../shared/zotigod";

function mockWindow(t: import("node:test").TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { matchMedia: () => ({ matches: false }) } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
}

test("subagents display resolved runtime and the complete physical workdir across rounds", (t) => {
  mockWindow(t);
  const root = "/home/user/.zotigo/projects/project/workspaces/workspace";
  const workdir = "/data00" + root + "/code/zotigo";
  const child = (id: string, round: number): DisplayItem => ({
    id: id + round, sequence: round, type: "assistant_message", created_at: "",
    subagent: { name: "review", subagent_id: id, tool_call_id: id + round, round, agent_type: "codex", workdir, status: "completed" },
  });
  const receipt: DisplayItem = {
    id: "receipt", sequence: 2, type: "assistant_message", created_at: "",
    content: [{type: "tool_result", tool_result: {tool_name: "spawn_subagent", tool_call_id: "first1",
      content: [{type: "text", text: JSON.stringify({subagent_id: "first", agent: "codex", profile: "__zotigo_backend__:codex", model: "gpt-6.3-astra", reasoning_effort: "high"})}],
    }}],
  };
  const followup: DisplayItem = {
    id: "followup", sequence: 4, type: "assistant_message", created_at: "",
    content: [{ type: "tool_result", tool_result: {
      tool_name: "send_subagent_message", tool_call_id: "first2",
      json: { subagent_id: "first", round: 2, status: "running" },
    } }],
  };
  for (const items of [[child("first", 1), receipt], [receipt, child("first", 1)]]) {
    const runs = buildSubagentRuns([...items, child("first", 2), followup, child("second", 1)]);
    const html = renderToStaticMarkup(<>
      <SubagentOverview runs={runs} onSelect={() => {}} />
      <SubagentTranscript run={runs[0]} workspaceRoot={root} onBack={() => {}} />
    </>);
    const doc = new JSDOM(html).window.document;
    const rows = doc.querySelectorAll(".subagent-list-copy");
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent!, /Codex · gpt-6\.3-astra · high/);
    assert.match(rows[1].textContent!, /Codex/);
    assert.doesNotMatch(rows[1].textContent!, /gpt-6/);
    assert.doesNotMatch(html, /__zotigo_backend__/);
    assert.match(doc.querySelector(".subagent-transcript")!.textContent!, /Codex · gpt-6\.3-astra · high/);
    assert.equal(doc.querySelector(".subagent-transcript-workdir")?.textContent, workdir);
    assert.equal(doc.querySelectorAll(".subagent-round").length, 2);
  }
});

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
