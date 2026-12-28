import { parseInteractionResponse, parseSessionItemsResponse } from "../backend/daemon/displayParsers";
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";

import {
  parseSessionEventFrame,
  setDaemonBaseUrl,
  streamSessionEvents,
  UnsupportedSessionEventsError,
} from "../backend/zotigod";
import type { SessionDisplayEvent } from "../shared/zotigod";

let server: http.Server;
let baseUrl = "";

before(async () => {
  server = http.createServer((request, response) => {
    if (request.url === "/sessions/held/events") {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write(": heartbeat\n\n");
      return;
    }
    if (request.url === "/sessions/session-1/events?after=3") {
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write(": heartbeat\n\n");
      response.write('event: delta\ndata: {"item_id":"assistant-1","role":"assistant",');
      response.write('"part_type":"text","delta":"Hel"}\n\n');
      response.end(
        `event: item\nid: 4\ndata: ${JSON.stringify(displayItem("assistant-1", 4, "Hello"))}\n\n`,
      );
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
  setDaemonBaseUrl(baseUrl);
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

test("parses mixed delta and durable item events across chunks", async () => {
  const events: SessionDisplayEvent[] = [];
  let connected = false;

  await streamSessionEvents(
    "session-1",
    3,
    (event) => { events.push(event); },
    () => {
      connected = true;
    },
    new AbortController().signal,
  );

  assert.equal(connected, true);
  assert.deepEqual(events[0], {
    type: "delta",
    delta: { item_id: "assistant-1", role: "assistant", part_type: "text", delta: "Hel" },
  });
  assert.equal(events[1]?.type, "item");
  if (events[1]?.type === "item") {
    assert.equal(events[1].item.id, "assistant-1");
    assert.equal(events[1].item.sequence, 4);
    assert.equal(events[1].item.content?.[0]?.text, "Hello");
  }
});

test("reports old daemons without the events endpoint", async () => {
  await assert.rejects(
    streamSessionEvents(
      "missing",
      undefined,
      () => undefined,
      () => undefined,
      new AbortController().signal,
    ),
    UnsupportedSessionEventsError,
  );
});

test("aborts a connected event stream without waiting for more data", async () => {
  const controller = new AbortController();
  await assert.rejects(
    streamSessionEvents(
      "held",
      undefined,
      () => undefined,
      () => controller.abort(),
      controller.signal,
    ),
    (error: unknown) => error instanceof Error && error.name === "AbortError",
  );
});

test("parses volatile shell progress with its tool call identity", () => {
  const event = parseSessionEventFrame({
    event: "delta",
    id: "",
    data: [JSON.stringify({
      item_id: "tool-progress:call-1",
      role: "assistant",
      part_type: "tool_progress",
      delta: "building...\n",
      tool_call_id: "call-1",
      tool_name: "shell",
    })],
  });
  assert.deepEqual(event, {
    type: "delta",
    delta: {
      item_id: "tool-progress:call-1",
      role: "assistant",
      part_type: "tool_progress",
      delta: "building...\n",
      tool_call_id: "call-1",
      tool_name: "shell",
    },
  });
});

test("parses durable model usage and retry progress", () => {
  for (const item of [
    { type: "model_usage_updated", context_usage: { tokens: 527163, window: 512000, status: "available", source: "provider_estimate" } },
    { type: "request_retry", retry: { request_id: "request-1", status: "waiting", attempt: 1, delay_ms: 1500 } },
  ]) {
    const event = parseSessionEventFrame({ event: "item", id: "2", data: [JSON.stringify({ ...item, id: "progress", sequence: 2, created_at: "2026-10-25T00:00:00Z" })] });
    assert.equal(event?.type, "item");
    if (event?.type !== "item") throw new Error("missing item");
    if (item.retry) assert.deepEqual(event.item.retry, item.retry);
    else assert.equal(event.item.context_usage?.tokens, 527163);
  }
});

test("preserves daemon ordering boundaries in streaming and durable events", () => {
  const delta = parseSessionEventFrame({
    event: "delta", id: "",
    data: [JSON.stringify({
      item_id: "thinking", role: "assistant", part_type: "reasoning", delta: "", before_input_id: "steer",
    })],
  });
  assert.equal(delta?.type, "delta");
  if (delta?.type === "delta") assert.equal(delta.delta.before_input_id, "steer");
  const durable = parseSessionEventFrame({
    event: "item", id: "5",
    data: [JSON.stringify({
      id: "thinking", sequence: 5, type: "assistant_message", role: "assistant",
      content: [{ type: "reasoning", text: "old thinking" }],
      before_input_id: "steer", created_at: "2026-10-20T00:00:00Z",
    })],
  });
  assert.equal(durable?.type, "item");
  if (durable?.type === "item") assert.equal(durable.item.before_input_id, "steer");
});

test("parses volatile subagent progress with its parent spawn identity", () => {
  const event = parseSessionEventFrame({
    event: "delta",
    id: "",
    data: [JSON.stringify({
      item_id: "subagent-text-1",
      role: "assistant",
      part_type: "text",
      delta: "Reviewing",
      subagent: {
        tool_call_id: "spawn-1",
        name: "reviewer",
        agent_type: "general-purpose",
        status: "running",
      },
    })],
  });
  assert.equal(event?.type, "delta");
  if (event?.type === "delta") {
    assert.equal(event.delta.subagent?.tool_call_id, "spawn-1");
    assert.equal(event.delta.subagent?.status, "running");
  }
});

function displayItem(id: string, sequence: number, text: string) {
  return {
    id,
    sequence,
    type: "assistant_message" as const,
    role: "assistant",
    content: [{ type: "text", text }],
    created_at: new Date(0).toISOString(),
  };
}

test("activity frames carry an optional catalog_revision", () => {
  const parse = (data: unknown) => parseSessionEventFrame({ event: "activity", id: "", data: [JSON.stringify(data)] });
  assert.deepEqual(parse({ revision: 3, active: { a: "running" } }), { type: "activity", revision: 3, active: { a: "running" } });
  assert.deepEqual(parse({ revision: 3, catalog_revision: 12, active: {} }), { type: "activity", revision: 3, catalog_revision: 12, active: {} });
  assert.throws(() => parse({ revision: 3, catalog_revision: -1, active: {} }), /catalog_revision/);
  assert.throws(() => parse({ revision: 3, catalog_revision: "1", active: {} }), /catalog_revision/);
});

test("history, live events and replies accept legacy null answers without weakening other validation", () => {
  const interaction = { id: "i", kind: "user_input", status: "resolved", turn_id: "t",
    answers: { q1: null, q2: ["yes"], q3: [] } };
  const item = { id: "answer", sequence: 2, type: "interaction_response", created_at: "now", interaction };
  const page = parseSessionItemsResponse({
    items: [displayItem("before", 1, "before"), item, displayItem("after", 3, "after")],
    next_cursor: "", prev_cursor: "", has_more: false,
  }, "test");
  assert.equal(page.items.length, 3);
  const event = parseSessionEventFrame({ event: "item", id: "2", data: [JSON.stringify(item)] });
  assert.ok(event?.type === "item");
  const reply = { ...interaction, session_id: "s" };
  for (const value of [page.items[1].interaction, event.item.interaction, parseInteractionResponse(reply, "test")]) {
    assert.deepEqual(value?.answers, { q1: [], q2: ["yes"], q3: [] });
  }
  assert.throws(() => parseInteractionResponse({ ...reply, answers: { q1: "yes" } }, "test"), /must be an array/);
  assert.throws(() => parseInteractionResponse({ ...reply, answers: { q1: [null] } }, "test"), /must be a string/);
});

test("HTTP history and SSE retain managed round identity and interruption", () => {
  const item = { ...displayItem("event-1", 1, "stopped"),
    subagent: { subagent_id: "child-1", round: 2, tool_call_id: "follow", status: "interrupted" } };
  const page = parseSessionItemsResponse({ items: [item], next_cursor: "", prev_cursor: "", has_more: false }, "test");
  const event = parseSessionEventFrame({ event: "item", id: "1", data: [JSON.stringify(item)] });
  assert.ok(event?.type === "item");
  for (const row of [page.items[0], event.item]) {
    assert.equal(row.subagent?.subagent_id, "child-1");
    assert.equal(row.subagent?.round, 2);
    assert.equal(row.subagent?.status, "interrupted");
  }
});

test("HTTP history and SSE preserve explicit Codex activity markers", () => {
  const item = { ...displayItem("web", 1, ""), content: [
    { type: "tool_call", tool_call: { id: "web", name: "codex.webSearch", codex_activity: true } },
    { type: "tool_call", tool_call: { id: "mcp", name: "codex.lookup" } },
  ] };
  const page = parseSessionItemsResponse({ items: [item], next_cursor: "", prev_cursor: "", has_more: false }, "test");
  const event = parseSessionEventFrame({ event: "item", id: "1", data: [JSON.stringify(item)] });
  assert.ok(event?.type === "item");
  for (const row of [page.items[0], event.item]) {
    assert.equal(row.content?.[0].tool_call?.codex_activity, true);
    assert.equal(row.content?.[1].tool_call?.codex_activity, undefined);
  }
});
