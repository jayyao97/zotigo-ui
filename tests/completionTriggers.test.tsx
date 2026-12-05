import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { listCompletionTriggers, cancelCompletionTrigger, setDaemonBaseUrl } from "../backend/zotigod";
import { CompletionTriggers } from "../src/conversation/CompletionTriggers";
import { createdCompletionTrigger, isSessionWatchCall } from "../src/conversation/CompletionTriggerNavigation";
import { formatChannelOrigin } from "../shared/channelOrigin";

test("completion API supports old daemons and validates results", async () => {
  let status = 404;
  let payload: unknown = {};
  const paths: string[] = [];
  const server = http.createServer((request, response) => {
    paths.push(`${request.method} ${request.url}`);
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(payload));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  setDaemonBaseUrl(`http://127.0.0.1:${address.port}`);
  try {
    assert.equal(await listCompletionTriggers("s"), null);
    status = 200; payload = { items: [{ id: "cb_1", title: "Build", on_fire: "Read the result", expires_at: "2030-01-01T00:00:00Z", policy: "private", token: "must-not-forward" }] };
    assert.deepEqual(await listCompletionTriggers("s"), [{ id: "cb_1", title: "Build", on_fire: "Read the result", expires_at: "2030-01-01T00:00:00Z" }]);
    payload = { items: [{ id: "cb_1", title: "Build", on_fire: "Read the result", expires_at: "2030-01-01T00:00:00Z", state: "fired", delivery_mode: "queue", callback_state: "queued", listener_state: "running" }] };
    assert.deepEqual(await listCompletionTriggers("s"), [{ id: "cb_1", title: "Build", on_fire: "Read the result", expires_at: "2030-01-01T00:00:00Z", state: "fired", delivery_mode: "queue", callback_state: "queued" }]);
    assert.equal(paths.at(-1), "GET /sessions/s/triggers?include_history=true");
    await listCompletionTriggers("s", "old/id");
    assert.equal(paths.at(-1), "GET /sessions/s/triggers?include_history=true&target=old%2Fid");
    await cancelCompletionTrigger("s/a", "cb/1");
    assert.equal(paths.at(-1), "DELETE /sessions/s%2Fa/triggers/cb%2F1");
    payload = { items: [{ id: 3 }] };
    await assert.rejects(listCompletionTriggers("s"));
    status = 503; await assert.rejects(listCompletionTriggers("s"));
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("pending callback is visible, cancellable, and labelled as automation", async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(document.getElementById("root")!);
  let focusCount = 0;
  dom.window.HTMLElement.prototype.scrollIntoView = () => { focusCount++; };
  let items = [{ state: "pending" as "pending" | "cancelled", id: "cb_1", title: "Build", on_fire: "Inspect build.log", expires_at: "2030-01-01T00:00:00Z" }];
  const client = {
    listCompletionTriggers: async () => items,
    cancelCompletionTrigger: async (id: string, trigger: string) => { assert.equal(id, "session"); assert.equal(trigger, "cb_1"); items = items.map(item => ({ ...item, state: "cancelled" })); },
  };
  try {
    let calls = 0;
    const originalList = client.listCompletionTriggers;
    client.listCompletionTriggers = async () => { calls++; return originalList(); };
    await act(async () => root.render(<CompletionTriggers client={client} sessionId="session" active={false} />));
    assert.equal(calls, 0, "closed panel must not poll");
    await act(async () => root.render(<CompletionTriggers client={client} sessionId="session" active={true} triggerId="cb_1" focusRequest={{}} />));
    assert.match(document.body.textContent!, /This session.*Build.*Inspect build.log/);
    const firstFocus = focusCount;
    const firstFetches = calls;
    await act(async () => root.render(<CompletionTriggers client={client} sessionId="session" active={true} triggerId="cb_1" focusRequest={{}} />));
    assert.equal(focusCount, firstFocus + 1, "reopening the same notification must locate it again");
    assert.equal(calls, firstFetches, "locating again does not need another fetch");
    await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
    assert.match(document.body.textContent!, /Cancelled/);
    assert.equal(document.querySelector("button"), null);
    for (const source of ["trigger", "completion_trigger"]) assert.equal(formatChannelOrigin({ source, conversation_name: "Build", actor: { id: "tr_1", role: "automation" } }), "Background task notification · Build");
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const [key, value] of Object.entries(previous)) { if (value) Object.defineProperty(globalThis, key, value); else Reflect.deleteProperty(globalThis, key); }
  }
});

test("cards show where the callback is, without listener state", async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(document.getElementById("root")!);
  const card = (id: string, state: "pending" | "fired", callback_state?: "waiting" | "queued" | "delivered" | "cancelled") =>
    ({ id, title: id, on_fire: "go", expires_at: "2030-01-01T00:00:00Z", state, callback_state });
  const client = {
    listCompletionTriggers: async () => [card("waiting", "pending", "waiting"), { ...card("watch", "pending", "waiting"), watch_session_id: "sess_b" }, card("queued", "fired", "queued"), card("delivered", "fired", "delivered"), card("removed", "fired", "cancelled")],
    cancelCompletionTrigger: async () => {},
  };
  try {
    await act(async () => root.render(<CompletionTriggers client={client} sessionId="session" active={true} sessionTitle={id => id === "sess_b" ? "Build session" : undefined} />));
    const labels = Object.fromEntries([...document.querySelectorAll("article")].map(article => [article.querySelector("strong")!.textContent, article.querySelector(".completion-state")!.textContent]));
    assert.deepEqual(labels, { waiting: "Waiting for callback", watch: "Waiting for session to finish", queued: "Notification queued", delivered: "Notification delivered", removed: "Cancelled" });
    const tones = [...document.querySelectorAll(".completion-state")].map(state => state.className.replace("completion-state ", ""));
    assert.deepEqual(tones, ["waiting", "waiting", "queued", "delivered", "inactive"]);
    const watch = document.querySelector<HTMLElement>(".completion-watch")!;
    assert.equal(watch.textContent, "Watching session: Build session");
    assert.equal(watch.title, "sess_b");
    assert.equal(document.querySelectorAll("button").length, 2, "only pending cards can cancel their notification");
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const [key, value] of Object.entries(previous)) { if (value) Object.defineProperty(globalThis, key, value); else Reflect.deleteProperty(globalThis, key); }
  }
});

 test("creation links only use successful completion tool receipts", () => {
 const call = {name:"zotigo.create_callback", arguments:"{}"};
 for (const name of ["zotigo_watch_session", "zotigo.create_completion_trigger"]) assert.equal(createdCompletionTrigger({...call,name}, {json:{trigger_id:"cb_1"}}), "cb_1");
 assert.equal(isSessionWatchCall({...call,name:"zotigo_watch_session"}), true);
 assert.equal(isSessionWatchCall({...call,name:"zotigo.create_completion_trigger",arguments:'{"watch_session_id":"s","title":"t"}'}), true);
 assert.equal(isSessionWatchCall(call), false);
 assert.equal(isSessionWatchCall({...call,name:"zotigo.create_completion_trigger"}), false);
 assert.equal(createdCompletionTrigger({...call,name:"zotigo.list_triggers"}, {json:{trigger_id:"cb_1"}}), undefined);
 assert.equal(createdCompletionTrigger(call, {json:{trigger_id:"cb_1"}}), "cb_1");
 assert.equal(createdCompletionTrigger(call, {text:'{"trigger_id":"cb_2"}'}), "cb_2");
 assert.equal(createdCompletionTrigger(call, {content:[{type:"text",text:'{"trigger_id":"cb_3"}'}]}), "cb_3");
 assert.equal(createdCompletionTrigger(call, {text:'invalid json'}), undefined);
 assert.equal(createdCompletionTrigger(call, {json:{trigger_id:"cb_1"}, is_error:true}), undefined);
 assert.equal(createdCompletionTrigger({...call,name:"shell"}, {json:{trigger_id:"cb_1"}}), undefined);
 });

test("finished notifications older than three days are folded", async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(document.getElementById("root")!);
  const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
  const recent = new Date(Date.now() - 86_400_000).toISOString();
  const card = (id: string, expires_at: string, state: "fired" | "cancelled", callback_state?: "queued" | "delivered") => ({ id, title: id, on_fire: "go", expires_at, state, callback_state });
  const client = {
    listCompletionTriggers: async () => [card("old-delivered", old, "fired", "delivered"), card("old-cancelled", old, "cancelled"), card("old-queued", old, "fired", "queued"), card("linked", old, "fired", "delivered"), card("recent", recent, "fired", "delivered")],
    cancelCompletionTrigger: async () => {},
  };
  const titles = () => [...document.querySelectorAll("article strong")].map(node => node.textContent);
  try {
    await act(async () => root.render(<CompletionTriggers client={client} sessionId="session" active={true} triggerId="linked"><div className="schedules-slot" /></CompletionTriggers>));
    assert.deepEqual(titles(), ["old-queued", "linked", "recent"]);
    assert.ok(document.querySelector(".completion-panel")!.firstElementChild!.classList.contains("schedules-slot"), "schedules come before notifications");
    const more = document.querySelector<HTMLButtonElement>(".completion-show-older")!;
    assert.equal(more.textContent, "Show 2 older");
    await act(async () => more.click());
    assert.equal(titles().length, 5);
    // When everything is folded, the panel offers older items, not an empty state.
    client.listCompletionTriggers = async () => [card("old-delivered", old, "fired", "delivered")];
    await act(async () => root.render(<CompletionTriggers key="folded" client={client} sessionId="other" active={true} />));
    assert.deepEqual(titles(), []);
    assert.ok(document.querySelector(".completion-show-older"));
    assert.doesNotMatch(document.querySelector(".completion-panel")!.textContent!, /No background notifications in this session/);
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    for (const [key, value] of Object.entries(previous)) { if (value) Object.defineProperty(globalThis, key, value); else Reflect.deleteProperty(globalThis, key); }
  }
});
