import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";

import { WorkMessage, WorkPreview } from "../src/conversation/WorkLinks";
import { expandMessage } from "../src/conversation/selectionText";
import { installDialogMethods } from "./support/dialog";
import { createClientApi } from "../shared/clientApi";
import type { DesktopState, NavigationItem, SessionEventEnvelope, SessionQuery } from "../shared/clientTypes";
import { ClientContext } from "../src/ClientContext";
import type { DisplayItem } from "../shared/zotigod";
import { HostShell } from "../src/HostShell";
import { ModelFavoritesProvider } from "../src/modelFavorites";
import { ToastProvider } from "../src/Toast";
import App, { discardHostVolatileState } from "../src/App";

const emptyState: DesktopState = {
  projects: [], repositories: [], folders: [], workspaces: [], conversations: [], bindings: [],
  selectedProjectId: null, selectedWorkspaceId: null, selectedConversationId: null,
};

test("paginated activity never fetches the full session list and selection never refreshes the catalog", async () => {
  const restore = installDom();
  const callbacks = new Map<number, () => void>();
  const originalInterval = window.setInterval;
  window.setInterval = ((handler: () => void, ms: number) => { callbacks.set(ms, handler); return originalInterval(handler, ms); }) as typeof window.setInterval;
  const client = hostClient(false, {...emptyState, sessionQueryVersion: 1});
  let fullLists = 0, snapshots = 0;
  const getState = client.api.getDesktopState;
  client.api.getDesktopState = async () => { snapshots++; return getState(); };
  client.api.listSessions = async () => { fullLists++; return []; };
  const queries: SessionQuery[] = [];
  const now = new Date().toISOString();
  const conversation = {id:"own",title:"My completed task",project_id:null,workspace_id:null,created_at:now,updated_at:now};
  client.api.querySessions = async query => {
    queries.push(query);
    return {conversations: query.unread ? [conversation] : [], bindings: [], sessions: [{id:"own",created_at:now,state:"ended",live:false,working:false,read_state:{unread:true,version:1,read_version:0,completed_sequence:1}}]};
  };
  const root = await mountHostShell(client.api);
  try {
    assert.equal(fullLists,0,"initial closure must use discovered capabilities");
    await act(async () => click(document.querySelector(".recent-sessions-toggle")!)); await flush();
    assert.ok(queries.some(query => query.unread === true && query.channel === "pinned"));
    assert.ok(queries.some(query => query.unread === false && query.since));
    assert.match(document.querySelector(".recent-session-navigation")!.textContent!,/My completed task/);
    const before = snapshots;
    await act(async () => click(document.querySelector(".recent-session-navigation .sidebar-session > button")!)); await flush();
    assert.equal(snapshots,before);
    assert.ok(client.calls.some(call=>call.channel==="desktop:save-selection"));
    await act(async () => { callbacks.get(5000)?.(); }); await flush();
    assert.equal(fullLists,0,"periodic status poll must remain scoped");
    assert.match(document.querySelector(".recent-session-navigation")!.textContent!,/My completed task/);
  } finally { await act(async () => root.unmount()); window.setInterval=originalInterval; restore(); }
});

test("activity shows a running session from beyond the first page without fetching the next page", async () => {
  const restore = installDom();
  const client = hostClient(false, {...emptyState, sessionQueryVersion: 1});
  const listeners = new Set<(event: SessionEventEnvelope) => void>();
  client.api.onSessionEvent = fn => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  client.api.subscribeSessionEvents = async () => {};
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  const conversations = Array.from({length: 21}, (_, i) => {
    const time = new Date(date.getTime() - i * 60000).toISOString();
    return {id: String(i), title: `Task ${i}`, created_at: time, updated_at: time, project_id: null, workspace_id: null};
  });
  let release!: () => void;
  const slowLookup = new Promise<void>(resolve => {release = resolve;});
  const queries: SessionQuery[] = [];
  client.api.querySessions = async query => {
    queries.push(query);
    if (query.ids?.includes("20")) await slowLookup;
    if (query.ids?.includes("extra")) throw new Error("active lookup failed");
    const rows = query.ids ? conversations.filter(row => query.ids!.includes(row.id)) :
      query.unread === false ? conversations.slice(0, 20) : [];
    return {
      conversations: rows,
      bindings: rows.map(row => ({conversation_id: row.id, daemon_session_id: row.id, created_at: row.created_at})),
      sessions: rows.map(row => ({id: row.id, created_at: row.created_at, state: "running", working: row.id === "20", live: true})),
      nextCursor: query.unread === false ? "page-2" : undefined,
    };
  };
  const root = await mountHostShell(client.api);
  try {
    await act(async () => click(document.querySelector(".recent-sessions-toggle")!));
    await act(async () => {
      for (const listener of listeners) listener({session_id: null, event: {type: "activity", revision: 1, active: {"20": "running"}}});
    });
    // Other sessions may start and finish while the remote ID lookup is in flight.
    await act(async () => {
      for (const listener of listeners) listener({session_id: null, event: {type: "activity", revision: 2, active: {"20": "running", extra: "running"}}});
    });
    await act(async () => release());
    await flush();
    assert.equal(queries.filter(query => query.ids?.includes("20")).length, 1);
    assert.match(document.querySelector(".recent-session-navigation [role=alert]")?.textContent ?? "", /active lookup failed/);
    const rows = () => document.querySelectorAll(".recent-session-navigation .sidebar-session");
    assert.equal(rows().length, 20);
    assert.equal(rows()[0].querySelector("button")?.title, "Task 20");
    assert.ok(rows()[0].querySelector(".sidebar-session-spinner"));
    assert.ok(queries.some(query => query.ids?.includes("20") && query.channel === "pinned"));
    assert.ok(!queries.some(query => query.cursor));
    assert.ok(document.querySelector(".recent-session-navigation > .recent-session-more"), "the chronological cursor belongs to the list, not a date group");
    await act(async () => {
      for (const listener of listeners) listener({session_id: null, event: {type: "activity", revision: 3, active: {}}});
    });
    assert.equal(document.querySelector(".recent-session-navigation [role=alert]"), null);
    assert.equal(rows()[0].querySelector("button")?.title, "Task 0");
    assert.equal(document.querySelector(".recent-session-navigation .sidebar-session-spinner"), null);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("background completion removes the sidebar spinner without opening the session", async () => {
  const restore = installDom();
  const now = new Date().toISOString();
  const client = hostClient(false, {...emptyState, sessionQueryVersion: 1});
  const listeners = new Set<(event: SessionEventEnvelope) => void>();
  client.api.onSessionEvent = fn => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  client.api.subscribeSessionEvents = async () => {};
  client.api.querySessions = async query => query.ungrouped ? {
    conversations: [{id:"background", title:"Background investigation", project_id:null, workspace_id:null, created_at:now, updated_at:now}],
    bindings: [{conversation_id:"background",daemon_session_id:"background",state:"running",created_at:now}],
    sessions: [{id:"background", state:"running", live:true, working:true, created_at:now}],
  } : {conversations:[], bindings:[], sessions:[]};
  const root = await mountHostShell(client.api);
  try {
    assert.ok(document.querySelector(".sidebar-session-spinner"));
    await act(async () => {
      for (const listener of listeners) listener({session_id:null, event:{type:"activity",revision:2,active:{}}});
    });
    assert.match(document.querySelector(".ungrouped-section")!.textContent!, /Background investigation/);
    assert.equal(document.querySelector(".sidebar-session-spinner"), null);
    assert.ok(!client.calls.some(call => call.channel === "sessions:list-items"));
  } finally { await act(async () => root.unmount()); restore(); }
});

test("idle detail polling recovers profile changes without a body stream or new completion", async () => {
  const restore = installDom();
  const now = new Date().toISOString();
  const state = { ...emptyState, selectedConversationId: "idle",
    conversations: [{ id: "idle", title: "Idle chat", project_id: null, workspace_id: null, created_at: now, updated_at: now }],
    bindings: [{ conversation_id: "idle", daemon_session_id: "idle", state: "running" as const, created_at: now }],
  };
  const client = hostClient(false, state);
  const listeners = new Set<(event: SessionEventEnvelope) => void>();
  const subscriptions: Array<string | null> = [];
  client.api.onSessionEvent = fn => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  client.api.subscribeSessionEvents = async id => { subscriptions.push(id); };
  const items: DisplayItem[] = [{ id: "prompt", sequence: 1, type: "user_message", created_at: now, content: [{ type: "text", text: "hello" }] }];
  client.api.getSession = async () => ({ id: "idle", created_at: now, state: "running", working: false, live: true,
    latest_item_sequence: items.at(-1)!.sequence, read_state: { completed_sequence: 0, unread: false, version: 0, read_version: 0 } });
  const requests: Array<number | undefined> = [];
  client.api.listSessionItems = async (_id, query) => {
    requests.push(query?.after);
    return { items: items.filter(item => item.sequence > (query?.after ?? 0)), next_cursor: "", prev_cursor: "", has_more: false };
  };
  client.api.listQueuedInputs = async () => [];
  const originalInterval = window.setInterval;
  let poll: (() => void) | undefined;
  window.setInterval = ((handler: () => void, ms: number) => {
    if (ms === 5000) poll = handler;
    return originalInterval(handler, ms);
  }) as typeof window.setInterval;
  const root = await mountHostShell(client.api);
  try {
    await act(async () => {
      for (const listener of listeners) listener({session_id:null, event:{type:"activity",revision:0,active:{}}});
    });
    await flush();
    assert.ok(poll);
    const before = requests.length;
    await act(async () => poll!()); await flush();
    assert.equal(requests.length, before, "unchanged idle history shouldn't poll body pages");
    items.push({id:"profile",sequence:4,type:"profile_changed",profile:{from:"old",to:"new-profile"},created_at:now});
    await act(async () => poll!()); await flush();
    assert.equal(requests.at(-1), 1);
    assert.match(document.body.textContent!, /new-profile/);
    assert.deepEqual(subscriptions,[null]);
  } finally { await act(async () => root.unmount()); window.setInterval = originalInterval; restore(); }
});

test("Find hides the previous async question when the next match is already in the window", async () => {
  const restore = installDom();
  Object.defineProperty(globalThis, "NodeFilter", { configurable: true, value: window.NodeFilter });
  const now = new Date().toISOString();
  const id = "find-window";
  const { api } = hostClient(false, { ...emptyState, selectedConversationId: id,
    conversations: [{ id, title: "Find window", project_id: null, workspace_id: null, created_at: now, updated_at: now }],
    bindings: [{ conversation_id: id, daemon_session_id: id, created_at: now }],
  });
  const items: DisplayItem[] = [
    { id: "regular", sequence: 1, type: "user_message", created_at: now, content: [{ type: "text", text: "Option from user" }] },
    { id: "question", sequence: 2, type: "assistant_message", created_at: now, followup_question_id: "expired",
      content: [{ type: "text", text: "Option from question" }] },
  ];
  const page = { items, next_cursor: "", prev_cursor: "", has_more: false };
  api.getSession = async () => ({ id, state: "ended", live: false, working: false, created_at: now });
  api.listSessionItems = async () => page;
  api.searchSession = async () => ({ hits: items.map(({ id, sequence }) => ({ id, sequence })), truncated: false });
  const windows: (number | string)[] = [];
  api.getSessionItemWindow = async (_id, target) => { windows.push(target); return page; };
  const root = await mountHostShell(api);
  try {
    assert.ok(!document.querySelector('[data-message-id="question"]'));
    await act(async () => click(document.querySelector('[aria-label="Find in conversation"]')!));
    const input = document.querySelector<HTMLInputElement>('.conversation-find input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "Option");
      input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "n", bubbles: true }));
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    assert.ok(document.querySelector('[data-message-id="question"]'));
    assert.ok(document.querySelector('[data-message-id="regular"]'));
    await act(async () => click(document.querySelector('[aria-label="Next match"]')!));
    assert.match(document.querySelector('.conversation-find [role="status"]')!.textContent!, /2\/2/);
    assert.ok(!document.querySelector('[data-message-id="question"]'), "the expired question should disappear on the regular match");
    assert.deepEqual(windows, [2]);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(globalThis, "NodeFilter");
    restore();
  }
});

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  installDialogMethods(dom);
  dom.window.Range.prototype.getBoundingClientRect = () => new dom.window.DOMRect();
  dom.window.Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Object.defineProperty(dom.window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  Object.defineProperties(dom.window.HTMLElement.prototype, {
    attachEvent: { configurable: true, value() {} },
    detachEvent: { configurable: true, value() {} },
    scrollTo: { configurable: true, value() {} },
  });
  class TestResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const replacements = {
    window: dom.window,
    Window: dom.window.Window,
    CSS: { escape: (id: string) => id },
    document: dom.window.document,
    Node: dom.window.Node,
    Event: dom.window.Event,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    navigator: dom.window.navigator,
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    ResizeObserver: TestResizeObserver,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.fromEntries(
    Object.keys(replacements).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(replacements)) {
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
  }
  return () => {
    // Per-host state outlives an App by design; each test starts from a fresh process view.
    discardHostVolatileState();
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
    dom.window.close();
  };
}

function hostClient(failDev = false, initialState = emptyState, sync?: () => Promise<DesktopState>) {
  let state = initialState;
  let activeHost = "local";
  const calls: Array<{ host: string; channel: string; args: unknown[] }> = [];
  const api = createClientApi({
    onFileEvent: () => () => {}, onSessionEvent: () => () => {},
    invoke: async <T,>(channel: string, ...args: unknown[]) => {
      calls.push({ host: activeHost, channel, args });
      if (channel === "hosts:list") return [
        { id: "local", name: "Local", baseUrl: "http://127.0.0.1:8766" },
        { id: "dev", name: "dev", baseUrl: "http://dev:8766" },
      ] as T;
      if (channel === "hosts:test") {
        if (failDev && args[0] === "dev") throw new Error("unreachable");
        return undefined as T;
      }
      if (channel === "hosts:activate") {
        activeHost = String(args[0]);
        return undefined as T;
      }
      if (channel === "daemon:model-favorites") return [] as T;
      if (channel === "daemon:get-config") return { baseUrl: "http://127.0.0.1:8766", token: "" } as T;
      if (channel === "desktop:get-state") return state as T;
      if (channel === "desktop:sync-state" && sync) { state = await sync(); return state as T; }
      if (channel === "desktop:set-navigation-pinned") {
        const item = args[0] as NavigationItem;
        const pins = state.pinnedItems ?? [];
        state = { ...state, pinnedItems: args[1] ? [...pins, item] : pins.filter((pin) => pin.kind !== item.kind || pin.id !== item.id) };
        return state as T;
      }
      if (channel === "desktop:reorder-pinned-items") {
        state = { ...state, pinnedItems: args[0] as NavigationItem[] };
        return state as T;
      }
      if (channel === "desktop:save-selection") {
        const next = args[0] as {projectId: string | null; workspaceId: string | null; sessionId: string | null};
        state = {...state, selectedProjectId: next.projectId, selectedWorkspaceId: next.workspaceId, selectedConversationId: next.sessionId};
        return undefined as T;
      }
      if (channel === "desktop:select-project") {
        state = { ...state, selectedProjectId: args[0] as string | null, selectedWorkspaceId: null };
        return state as T;
      }
      if (channel === "desktop:select-conversation") {
        state = { ...state, selectedConversationId: args[0] as string | null };
        return state as T;
      }
      if (channel === "sessions:list") return [] as T;
      if (channel === "daemon:get-profiles") return { default_profile: "", profiles: [] } as T;
      if (channel === "daemon:get-agents") return { default_agent: "zotigo", agents: [] } as T;
      if (channel === "sessions:unsubscribe-events" || channel === "files:unsubscribe-events") return undefined as T;
      throw new Error(`Unexpected operation: ${channel}`);
    },
  });
  return { api, calls, activeHost: () => activeHost };
}

async function flush() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

function click(element: Element) {
  element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
}

async function mountHostShell(api: ReturnType<typeof hostClient>["api"]) {
  const root = createRoot(document.querySelector("#root")!);
  await act(async () => root.render(
    <ClientContext.Provider value={{ api, kind: "desktop" }}><HostShell /></ClientContext.Provider>,
  ));
  await flush();
  return root;
}

async function chooseDevHost() {
  await act(async () => click(document.querySelector('[aria-label="Switch host"]')!));
  const dev = [...document.querySelectorAll<HTMLButtonElement>(".host-menu-popover button")]
    .find((button) => button.textContent?.includes("dev"));
  assert.ok(dev);
  await act(async () => click(dev));
  await flush();
}

for (const override of [false, true]) test(`new sessions default to full access and respect explicit auto selection (${override})`, async () => {
  const restore = installDom();
  const client = hostClient();
  let submitted: Parameters<typeof client.api.createConversation>[0] | undefined;
  client.api.createConversation = async input => { submitted = input; return { state: emptyState, session: { id: "new", state: "created", live: true, working: false, created_at: "2026-01-01T00:00:00Z" } }; };
  client.api.waitFirstMessage = async id => ({ command: { id, sequence: 1, type: "message", created_at: "2026-01-01T00:00:00Z" } });
  const root = await mountHostShell(client.api);
  try {
    assert.equal(document.querySelector(".approval-policy-trigger")?.textContent, "Full access");
    if (override) {
      await act(async () => click(document.querySelector(".approval-policy-trigger")!));
      const auto = [...document.querySelectorAll(".approval-policy-menu button")].find(button => button.querySelector("strong")?.textContent === "Auto");
      assert.ok(auto);
      await act(async () => click(auto));
    }
    const editor = EditorView.findFromDOM(document.querySelector(".cm-content")!)!;
    await act(async () => editor.dispatch({ changes: { from: 0, insert: "hello" } }));
    await act(async () => document.querySelector("form.new-chat-composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.ok(submitted);
    assert.equal(submitted.approvalPolicy, override ? "auto" : "bypass_permissions");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

for (const timelineHasPrompt of [false, true]) test(`a new session appears in navigation before its first message is delivered (timeline prompt: ${timelineHasPrompt})`, async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const project = { id: "project", name: "Project", created_at: time, updated_at: time };
  const workspace = { id: "workspace", project_id: "project", title: "Workspace", root_path: "/workspace", status: "ready" as const, created_at: time, updated_at: time };
  const initial: DesktopState = { ...emptyState, projects: [project], workspaces: [workspace], selectedProjectId: "project", selectedWorkspaceId: "workspace" };
  const client = hostClient(false, initial);
  const session = { id: "new-session", state: "created" as const, live: true, working: false, created_at: time };
  const created: DesktopState = { ...initial, selectedConversationId: session.id,
    conversations: [{ id: session.id, project_id: "project", workspace_id: "workspace", title: "hello", created_at: time, updated_at: time }],
    bindings: [{ conversation_id: session.id, daemon_session_id: session.id, created_at: time }] };
  let sent: NonNullable<Parameters<typeof client.api.createConversation>[0]["message"]> | undefined;
  client.api.createConversation = async input => { sent = input.message; return { state: created, session }; };
  let deliver!: () => void;
  const waited: string[] = [];
  client.api.waitFirstMessage = id => { waited.push(id); return new Promise(resolve => { deliver = () => resolve({ session, command: { id, sequence: 1, type: "message", created_at: time } }); }); };
  client.api.getSession = async () => session;
  // The daemon may already show the accepted prompt, under its client message id, before the send request returns.
  client.api.listSessionItems = async () => ({ items: timelineHasPrompt && sent?.clientMessageId
    ? [{ id: sent.clientMessageId, sequence: 1, type: "user_message", created_at: time, content: [{ type: "text", text: "hello" }] }] : [],
  next_cursor: "", prev_cursor: "", has_more: false });
  client.api.subscribeSessionEvents = async () => {};
  client.api.listQueuedInputs = async () => [];
  const root = await mountHostShell(client.api);
  const prompts = () => [...document.querySelectorAll(".conversation-body .message-row.user")].filter(row => row.textContent?.includes("hello")).length;
  const body = () => document.querySelector(".conversation-body")?.textContent ?? "";
  try {
    const editor = EditorView.findFromDOM(document.querySelector(".cm-content")!)!;
    await act(async () => editor.dispatch({ changes: { from: 0, insert: "hello" } }));
    await act(async () => document.querySelector("form.new-chat-composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
    assert.equal(sent?.text, "hello", "the first message travels with the create request");
    assert.deepEqual(waited, [sent?.clientMessageId], "the page only waits for the backend's delivery");
    assert.ok(document.querySelector(`[data-workspace-id="workspace"] [data-session-id="${session.id}"]`), "navigation shows the session while delivery is pending");
    assert.equal(prompts(), 1, "the submitted prompt is shown exactly once");
    assert.doesNotMatch(body(), /No display items|Loading display history/, "the pending prompt replaces the empty timeline note");
    await act(async () => deliver());
    await flush();
    assert.ok(document.querySelector(`[data-session-id="${session.id}"]`));
    assert.equal(prompts(), 1, "the delivered prompt stays visible until the timeline shows it");
    assert.doesNotMatch(body(), /Sending/);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

for (const stage of ["rejected", "create", "send"] as const) test(`a failed new session ${stage} keeps the prompt recoverable in the right draft`, async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const project = { id: "project", name: "Project", created_at: time, updated_at: time };
  const workspace = { id: "workspace", project_id: "project", title: "Workspace", root_path: "/workspace", status: "ready" as const, created_at: time, updated_at: time };
  const initial: DesktopState = { ...emptyState, projects: [project], workspaces: [workspace], selectedProjectId: "project", selectedWorkspaceId: "workspace" };
  const client = hostClient(false, initial);
  const session = { id: "new-session", state: "created" as const, live: true, working: false, created_at: time };
  const created: DesktopState = { ...initial, selectedConversationId: session.id,
    conversations: [{ id: session.id, project_id: "project", workspace_id: "workspace", title: "hello", created_at: time, updated_at: time }],
    bindings: [{ conversation_id: session.id, daemon_session_id: session.id, created_at: time }] };
  client.api.createConversation = async () => stage === "send"
    ? { state: created, session }
    : { state: initial, error: "create exploded", deliveryState: stage === "rejected" ? "rejected" : undefined };
  let sent = false;
  client.api.waitFirstMessage = async () => { sent = true; return { error: "send exploded" }; };
  client.api.listQueuedInputs = async () => [];
  client.api.getSession = async () => session;
  client.api.listSessionItems = async () => ({ items: [], next_cursor: "", prev_cursor: "", has_more: false });
  client.api.subscribeSessionEvents = async () => {};
  const root = await mountHostShell(client.api);
  try {
    const editor = EditorView.findFromDOM(document.querySelector(".cm-content")!)!;
    await act(async () => editor.dispatch({ changes: { from: 0, insert: "hello" } }));
    await act(async () => document.querySelector("form.new-chat-composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
    assert.equal(sent, stage === "send");
    const body = document.querySelector(".conversation-body")?.textContent ?? "";
    assert.match(body, /hello/, "the failed prompt stays visible");
    // Only an uncreated session can leave the user unsure whether creation happened.
    assert.equal(body.includes("creation may have succeeded"), stage === "create");
    assert.match(document.body.textContent ?? "", stage === "send" ? /send exploded/ : /create exploded/);
    assert.equal(document.querySelector(`[data-session-id="${session.id}"]`) !== null, stage === "send");
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".conversation-body button")];
    const restoreButton = buttons.find(button => /Restore/.test(button.textContent ?? ""));
    if (stage === "send") {
      // The message may have arrived, so only a retry under the same message id, or letting go, is offered.
      assert.ok(buttons.some(button => /Retry/.test(button.textContent ?? "")));
      assert.equal(restoreButton, undefined);
      const dismiss = buttons.find(button => /Dismiss/.test(button.textContent ?? ""));
      assert.ok(dismiss);
      await act(async () => click(dismiss));
      await flush();
      assert.doesNotMatch(document.querySelector(".conversation-body")?.textContent ?? "", /hello/);
      assert.doesNotMatch(document.body.textContent ?? "", /send exploded/);
      return;
    }
    assert.ok(restoreButton, "the prompt can be restored");
    await act(async () => click(restoreButton));
    await flush();
    assert.match(EditorView.findFromDOM(document.querySelector(".cm-content")!)!.state.doc.toString(), /hello/, "the draft returns to the composer the user is looking at");
    assert.ok(document.querySelector("form.new-chat-composer"));
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("the side panel follows a conversation opened from Channels and hides on configuration pages", async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const project = { id: "project", name: "Project", created_at: time, updated_at: time };
  const workspace = { id: "workspace", project_id: "project", title: "Workspace", root_path: "/workspace", status: "ready" as const, created_at: time, updated_at: time };
  const state: DesktopState = { ...emptyState, projects: [project], workspaces: [workspace], selectedProjectId: "project", selectedWorkspaceId: "workspace", selectedConversationId: "session-1",
    conversations: [{ id: "session-1", project_id: "project", workspace_id: "workspace", title: "Investigate README", created_at: time, updated_at: time }],
    bindings: [{ conversation_id: "session-1", daemon_session_id: "session-1", created_at: time }] };
  const client = hostClient(false, state);
  const session = { id: "session-1", state: "ended" as const, live: false, working: false, created_at: time };
  client.api.getSession = async () => session;
  client.api.listSessionItems = async () => ({ items: [], next_cursor: "", prev_cursor: "", has_more: false });
  client.api.subscribeSessionEvents = async () => {};
  client.api.listQueuedInputs = async () => [];
  const base = { connection_id: "connection-1", chat_id: "chat", chat_type: "group", chat_name: "Group", session_strategy: "topic", enabled: true, allowed_sender_ids: [], observed_senders: [], agent: "zotigo", profile_name: "", model: "", reasoning_effort: "", agent_instructions_mode: "inherit", agent_instructions: "", approval_instructions_mode: "inherit", approval_instructions: "", last_activity_at: time, created_at: time, updated_at: time };
  client.api.listChannelConnections = async () => [{ id: "connection-1", provider: "feishu", name: "Bot", app_id: "app", has_secret: true, enabled: true, status: "running", allow_chat_ids: [], owner_sender_ids: [], agent_instructions: "", approval_instructions: "", review_all_tools: true, cot_available: true, progress_mode: "cot", created_at: time, updated_at: time }] as never;
  client.api.listChannelGroups = async () => [{ chat_id: "chat", name: "Group", available: true, conversation_id: "group", workspace_id: "workspace", enabled: true, allowed_sender_ids: [], session_strategy: "topic", agent: "zotigo", profile_name: "", model: "", reasoning_effort: "" }] as never;
  client.api.listChannelConversations = async () => [
    { ...base, id: "group", display_name: "Group", workspace_id: "workspace" },
    { ...base, id: "topic", root_id: "message-1", display_name: "Investigate README", session_id: "session-1" },
  ] as never;
  const root = await mountHostShell(client.api);
  const panelHidden = () => document.querySelector(".subagent-side-panel")!.hasAttribute("inert");
  try {
    await act(async () => click(document.querySelector('[aria-label="Toggle side panel"]')!));
    assert.equal(panelHidden(), false, "the side panel opens for a selected session");
    await act(async () => click(document.querySelector('[aria-label="Channels"]')!));
    await flush();
    assert.equal(panelHidden(), true, "Channels configuration has no side panel");
    const topic = [...document.querySelectorAll<HTMLButtonElement>(".channels-conversation-item > button")].find(button => button.textContent?.includes("Investigate README"));
    assert.ok(topic);
    await act(async () => click(topic));
    await flush();
    // Entering Channels closes the panel; the opened conversation can show it again.
    await act(async () => click(document.querySelector('[aria-label="Toggle side panel"]')!));
    assert.equal(panelHidden(), false, "a conversation opened from Channels can use the side panel");
    await act(async () => click(document.querySelector('[aria-label="Configure Group"]')!));
    await flush();
    assert.equal(panelHidden(), true, "returning to a Channels group hides the side panel");
    await act(async () => click(document.querySelector('[aria-label="Repository library"]')!));
    await flush();
    assert.equal(panelHidden(), true, "Repositories has no side panel");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

// Shared fixtures for first-message delivery of a new session.
function newSessionFixture(initial: DesktopState = emptyState) {
  const time = "2026-01-01T00:00:00Z";
  const client = hostClient(false, initial);
  const sessionFor = (id: string) => ({ id, state: "created" as const, live: true, working: false, created_at: time });
  const conversationFor = (id: string, title: string, workspaceId: string | null = initial.selectedWorkspaceId) =>
    ({ id, project_id: initial.selectedProjectId, workspace_id: workspaceId, title, created_at: time, updated_at: time });
  const items = new Map<string, DisplayItem[]>();
  const listeners = new Set<(event: SessionEventEnvelope) => void>();
  client.api.onSessionEvent = fn => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  client.api.subscribeSessionEvents = async () => {};
  client.api.getSession = async id => sessionFor(id);
  client.api.listSessionItems = async id => ({ items: items.get(id) ?? [], next_cursor: "", prev_cursor: "", has_more: false });
  client.api.listQueuedInputs = async () => [];
  const promptItem = (id: string): DisplayItem => ({ id, sequence: 1, type: "user_message", created_at: time, content: [{ type: "text", text: "hello" }] });
  const emitItem = async (sessionId: string, item: DisplayItem) => {
    items.set(sessionId, [...(items.get(sessionId) ?? []), item]);
    await act(async () => { for (const listener of listeners) listener({ session_id: sessionId, event: { type: "item", item } }); });
    await flush();
  };
  const command = (id: string) => ({ id, sequence: 1, type: "message" as const, created_at: time });
  const submit = async () => {
    const editor = EditorView.findFromDOM(document.querySelector(".cm-content")!)!;
    await act(async () => editor.dispatch({ changes: { from: 0, insert: "hello" } }));
    await act(async () => document.querySelector("form.new-chat-composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await flush();
  };
  const prompts = () => [...document.querySelectorAll(".conversation-body .message-row.user")].filter(row => row.textContent?.includes("hello")).length;
  const body = () => document.querySelector(".conversation-body")?.textContent ?? "";
  const composer = () => EditorView.findFromDOM(document.querySelector(".cm-content")!)!.state.doc.toString();
  const buttonIn = (label: RegExp) => [...document.querySelectorAll<HTMLButtonElement>(".conversation-body button")].find(button => label.test(button.textContent ?? ""));
  const openSession = async (id: string) => {
    const row = document.querySelector(`[data-session-id="${id}"] button`);
    assert.ok(row, `navigation row for ${id}`);
    await act(async () => click(row));
    await flush();
  };
  return { time, client, sessionFor, conversationFor, promptItem, emitItem, command, submit, prompts, body, composer, buttonIn, openSession };
}

async function chooseHost(name: string) {
  await act(async () => click(document.querySelector('[aria-label="Switch host"]')!));
  const host = [...document.querySelectorAll<HTMLButtonElement>(".host-menu-popover button")].find((button) => button.textContent?.includes(name));
  assert.ok(host);
  await act(async () => click(host));
  await flush();
}

test("a first message accepted on one host is delivered there even if the page switches hosts", async () => {
  const restore = installDom();
  const fixture = newSessionFixture();
  const { client } = fixture;
  const session = fixture.sessionFor("dev-session");
  let devState: DesktopState | null = null;
  let releaseCreate!: () => void;
  const accepted: Array<{ host: string; clientMessageId?: string }> = [];
  // The backend owns delivery: once it accepts the create request, the message reaches dev on its own.
  client.api.createConversation = async input => {
    accepted.push({ host: client.activeHost(), clientMessageId: input.message?.clientMessageId });
    await new Promise<void>(resolve => { releaseCreate = resolve; });
    devState = { ...emptyState, selectedConversationId: session.id, conversations: [fixture.conversationFor(session.id, "hello", null)],
      bindings: [{ conversation_id: session.id, daemon_session_id: session.id, created_at: fixture.time }] };
    return { state: devState, session };
  };
  const hostState = () => client.activeHost() === "dev" && devState ? devState : emptyState;
  client.api.getDesktopState = async () => hostState();
  client.api.selectProject = async () => ({ ...hostState(), selectedConversationId: null });
  client.api.selectConversation = async id => ({ ...hostState(), selectedConversationId: id });
  const firstMessageCalls: Array<{ host: string; id: string }> = [];
  client.api.waitFirstMessage = async id => { firstMessageCalls.push({ host: client.activeHost(), id }); return { command: fixture.command(id) }; };
  client.api.retryFirstMessage = async input => { firstMessageCalls.push({ host: client.activeHost(), id: input.clientMessageId }); return { command: fixture.command(input.clientMessageId) }; };
  const listItems = client.api.listSessionItems;
  client.api.listSessionItems = async (id, ...rest) => {
    const id0 = accepted[0]?.clientMessageId;
    return client.activeHost() === "dev" && id === session.id && id0 ? { items: [fixture.promptItem(id0)], next_cursor: "", prev_cursor: "", has_more: false } : listItems(id, ...rest);
  };
  const root = await mountHostShell(client.api);
  try {
    await chooseHost("dev");
    await fixture.submit();
    assert.equal(accepted.length, 1);
    assert.equal(accepted[0].host, "dev");
    assert.ok(accepted[0].clientMessageId, "the first message travels with the create request");
    await chooseHost("Local");
    await act(async () => releaseCreate());
    await flush();
    assert.equal(fixture.prompts(), 0, "the dev prompt does not appear on local");
    assert.ok(firstMessageCalls.every(call => call.host === "dev"), "local never waits for or retries the dev message");
    await chooseHost("dev");
    await fixture.openSession(session.id);
    assert.equal(fixture.prompts(), 1, "the dev session shows its first message exactly once");
    assert.doesNotMatch(fixture.body(), /host changed|Could not confirm|not sent/i);
    assert.equal(fixture.buttonIn(/Retry|Restore/), undefined);
    assert.ok(firstMessageCalls.every(call => call.host === "dev" && call.id === accepted[0].clientMessageId));
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

for (const outcome of ["refused", "delivered"] as const) test(`a session selected while creation is pending keeps the first message bound to the created session (${outcome})`, async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const project = { id: "project", name: "Project", created_at: time, updated_at: time };
  const workspace = { id: "workspace", project_id: "project", title: "Workspace", root_path: "/workspace", status: "ready" as const, created_at: time, updated_at: time };
  const other = { id: "other", project_id: "project", workspace_id: "workspace", title: "Other session", created_at: time, updated_at: time };
  const initial: DesktopState = { ...emptyState, projects: [project], workspaces: [workspace], selectedProjectId: "project", selectedWorkspaceId: "workspace",
    conversations: [other], bindings: [{ conversation_id: other.id, daemon_session_id: other.id, created_at: time }] };
  const fixture = newSessionFixture(initial);
  const { client } = fixture;
  const session = fixture.sessionFor("created");
  let releaseCreate!: () => void;
  const created: DesktopState = { ...initial, conversations: [fixture.conversationFor(session.id, "hello"), other],
    bindings: [{ conversation_id: session.id, daemon_session_id: session.id, created_at: time }, ...initial.bindings] };
  let selected: string | null = null;
  let exists = false;
  const current = () => ({ ...(exists ? created : initial), selectedConversationId: selected });
  client.api.getDesktopState = async () => current();
  client.api.selectConversation = async id => { selected = id; return current(); };
  client.api.saveSelection = async next => { selected = next.sessionId; };
  client.api.createConversation = async () => {
    await new Promise<void>(resolve => { releaseCreate = resolve; });
    exists = true;
    // Web selection projection reports the user's later choice, not the created session.
    return { state: { ...created, selectedConversationId: selected }, session };
  };
  const sends: string[] = [];
  client.api.createConversation = (create => async input => { if (input.message) sends.push(input.message.clientMessageId); return create(input); })(client.api.createConversation);
  client.api.waitFirstMessage = async id => outcome === "refused" ? { error: "refused", deliveryState: "rejected" } : { command: fixture.command(id) };
  const root = await mountHostShell(client.api);
  try {
    await fixture.submit();
    await fixture.openSession(other.id);
    await act(async () => releaseCreate());
    await flush();
    assert.equal(sends.length, 1, "the first message travels with the create request, so it targets the created session");
    assert.ok(document.querySelector(`[data-session-id="${other.id}"].selected`), "the user's navigation choice is kept");
    assert.equal(fixture.prompts(), 0, "the created session's prompt is not shown in another session");
    assert.doesNotMatch(document.body.textContent ?? "", /refused/, "the failure does not surface in another session");
    assert.equal(fixture.composer(), "");
    await fixture.openSession(session.id);
    if (outcome === "delivered") {
      // The confirmed prompt is left to history; a short tail page must not show it twice.
      assert.equal(fixture.prompts(), 0);
      return;
    }
    assert.equal(fixture.prompts(), 1);
    const restoreButton = fixture.buttonIn(/Restore/);
    assert.ok(restoreButton);
    await act(async () => click(restoreButton));
    await flush();
    assert.match(fixture.composer(), /hello/, "the draft returns only to the created session");
    await fixture.openSession(other.id);
    assert.equal(fixture.composer(), "");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

for (const order of ["event-first", "timeout-then-event", "timeout-then-retry", "timeout-then-rejected-retry"] as const) test(`a first message whose response times out reconciles by its message id (${order})`, async () => {
  const restore = installDom();
  const fixture = newSessionFixture();
  const { client } = fixture;
  const session = fixture.sessionFor("created");
  client.api.createConversation = async () => ({ session, state: { ...emptyState, selectedConversationId: session.id,
    conversations: [fixture.conversationFor(session.id, "hello", null)], bindings: [{ conversation_id: session.id, daemon_session_id: session.id, created_at: fixture.time }] } });
  const sends: string[] = [];
  const responses: Array<(result: Awaited<ReturnType<typeof client.api.waitFirstMessage>>) => void> = [];
  const respond = () => new Promise<Awaited<ReturnType<typeof client.api.waitFirstMessage>>>(resolve => { responses.push(resolve); });
  client.api.waitFirstMessage = id => { sends.push(id); return respond(); };
  client.api.retryFirstMessage = input => { assert.equal(input.conversationId, session.id); sends.push(input.clientMessageId); return respond(); };
  const timeout = { error: "request timed out", deliveryState: "unknown" as const };
  const root = await mountHostShell(client.api);
  try {
    await fixture.submit();
    assert.equal(sends.length, 1);
    const id = sends[0];
    if (order === "event-first") {
      await fixture.emitItem(session.id, fixture.promptItem(id));
      await act(async () => responses[0](timeout));
      await flush();
    } else if (order === "timeout-then-event") {
      await act(async () => responses[0](timeout));
      await flush();
      assert.match(document.body.textContent ?? "", /request timed out/);
      await fixture.emitItem(session.id, fixture.promptItem(id));
    } else {
      await act(async () => responses[0](timeout));
      await flush();
      assert.equal(fixture.prompts(), 1);
      const retry = fixture.buttonIn(/Retry/);
      assert.ok(retry, "an unconfirmed first message can be retried");
      assert.equal(fixture.buttonIn(/Restore/), undefined, "restoring would resend under a new id");
      await act(async () => click(retry));
      await flush();
      assert.deepEqual(sends, [id, id], "the retry reuses the message id so the daemon runs it once");
      if (order === "timeout-then-rejected-retry") {
        // The first attempt may already be accepted; a refused retry cannot prove otherwise.
        await act(async () => responses[1]({ error: "permission denied", deliveryState: "rejected" }));
        await flush();
        assert.equal(fixture.prompts(), 1);
        assert.ok(fixture.buttonIn(/Retry/), "the message stays retryable under its id");
        assert.equal(fixture.buttonIn(/Restore/), undefined, "restoring would resend under a new id");
        assert.doesNotMatch(fixture.body(), /Message was not sent/);
      } else await act(async () => responses[1]({ command: fixture.command(id) }));
      await fixture.emitItem(session.id, fixture.promptItem(id));
    }
    assert.equal(fixture.prompts(), 1, "the prompt is shown once");
    assert.doesNotMatch(fixture.body(), /Could not confirm|creation may have succeeded/);
    assert.doesNotMatch(document.body.textContent ?? "", /request timed out|permission denied/, "a confirmed message leaves no failure banner");
    assert.equal(fixture.buttonIn(/Retry|Restore|Dismiss/), undefined);
    assert.ok(sends.every(value => value === id));
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("retry clears the previous send warning while pending and preserves a new failure", async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const state: DesktopState = { ...emptyState, selectedConversationId: "retry-test", conversations: [
    { id: "retry-test", project_id: null, workspace_id: null, title: "Retry session", created_at: time, updated_at: time },
  ] };
  const client = hostClient(false, state);
  let finish!: (result: Awaited<ReturnType<typeof client.api.sendConversationMessage>>) => void;
  client.api.sendConversationMessage = () => new Promise(resolve => { finish = resolve; });
  const root = await mountHostShell(client.api);
  const warning = () => document.querySelector(".assistant-note.warning")?.textContent;
  const retry = async () => {
    const button = [...document.querySelectorAll(".user-message-stack button")].find(button => button.textContent === "Retry");
    assert.ok(button);
    await act(async () => click(button));
    assert.equal(warning(), undefined, "previous warning clears before the network response");
  };
  try {
    const editor = EditorView.findFromDOM(document.querySelector(".cm-content")!)!;
    await act(async () => editor.dispatch({ changes: { from: 0, insert: "hello" } }));
    await act(async () => document.querySelector("form.composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => finish({ state, error: "message requires an online worker" }));
    assert.equal(warning(), "message requires an online worker");
    await retry();
    await act(async () => finish({ state, error: "connection interrupted" }));
    assert.equal(warning(), "connection interrupted");
    await retry();
    await act(async () => finish({ state, command: { id: "accepted", sequence: 1, type: "message", text: "hello", created_at: time } }));
    await flush();
    assert.equal(warning(), undefined, "successful retry must not retain the old warning");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("recent sessions toggles with the bell, keeps unread first, selects sessions and returns to the tree", async () => {
  const restore = installDom();
  const today = new Date().toISOString();
  const old = new Date(Date.now() - 20 * 86400000).toISOString();
  const state: DesktopState = { ...emptyState, conversations: [
    { id: "recent", title: "Recent read session", project_id: null, workspace_id: null, created_at: today, updated_at: today },
    { id: "unread", title: "Unread older session", project_id: null, workspace_id: null, created_at: old, updated_at: old },
    { id: "old", title: "Old read session", project_id: null, workspace_id: null, created_at: old, updated_at: old },
  ] };
  const client = hostClient(false, state);
  client.api.listSessions = async () => [{ id: "unread", created_at: old, state: "ended", live: false, working: false, read_state: { unread: true, version: 2, read_version: 1, completed_sequence: 3 } }];
  const root = await mountHostShell(client.api);
  try {
    const bell = document.querySelector<HTMLButtonElement>(".recent-sessions-toggle")!;
    assert.equal(bell.disabled, false);
    await act(async () => click(bell));
    assert.equal(bell.getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector(".projects-section"), null);
    assert.deepEqual([...document.querySelectorAll(".recent-session-navigation .sidebar-session-title")].map(node => node.textContent), ["Unread older session", "Recent read session"]);
    assert.ok(document.querySelector(".recent-session-navigation .sidebar-session-unread"));
    await act(async () => click(document.querySelectorAll(".recent-session-navigation .sidebar-session > button")[1]));
    assert.match(document.querySelector(".recent-session-navigation .sidebar-session.selected")?.textContent ?? "", /Recent read session/);
    await act(async () => click(bell));
    assert.ok(document.querySelector(".projects-section"));
    assert.ok(document.querySelector(".ungrouped-section")?.textContent?.includes("Old read session"));
    await act(async () => click(bell));
    await act(async () => click(document.querySelector('.utility-nav [aria-label="Home"]')!));
    assert.equal(bell.getAttribute("aria-pressed"), "false");
    assert.ok(document.querySelector(".projects-section"));
  } finally { await act(async () => root.unmount()); restore(); }
});

test("sidebar sections collapse independently and ungrouped sessions exist without projects", async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const state: DesktopState = {
    ...emptyState,
    conversations: [{ id: "loose", project_id: null, workspace_id: null, title: "Loose session", created_at: time, updated_at: time }],
  };
  const client = hostClient(false, state);
  let root = await mountHostShell(client.api);
  try {
    assert.ok(document.querySelector(".ungrouped-section")?.textContent?.includes("Loose session"));
    for (const name of ["pinned", "projects", "ungrouped"]) {
      const button = document.querySelector<HTMLButtonElement>(`.${name}-section .sidebar-section-toggle`)!;
      assert.equal(button.getAttribute("aria-expanded"), "true");
      await act(async () => click(button));
      assert.equal(button.getAttribute("aria-expanded"), "false");
      assert.equal(document.getElementById(button.getAttribute("aria-controls")!)?.hidden, true);
    }
    assert.ok(!document.querySelector(".ungrouped-section")?.textContent?.includes("Loose session"));
    assert.ok(document.querySelector('[aria-label="Add project"]'), "create action remains available while collapsed");
    await act(async () => root.unmount());
    root = await mountHostShell(client.api);
    assert.equal(document.querySelector('.ungrouped-section button')?.getAttribute("aria-expanded"), "false");
    await act(async () => click(document.querySelector('.ungrouped-section button')!));
    assert.ok(document.querySelector(".ungrouped-section")?.textContent?.includes("Loose session"));
    assert.equal(document.querySelector('.projects-section .sidebar-section-toggle')?.getAttribute("aria-expanded"), "false");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a late workspace save failure cannot undo a second selection of the same workspace", async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const client = hostClient(false, {
    ...emptyState,
    projects: [{ id: "p", name: "Project", created_at: time, updated_at: time }],
    workspaces: [{ id: "w", project_id: "p", title: "Workspace", root_path: "/tmp/test", status: "ready", created_at: time, updated_at: time }],
    conversations: [{ id: "s", project_id: "p", workspace_id: "w", title: "Session", created_at: time, updated_at: time }],
    selectedProjectId: "p", selectedWorkspaceId: "w", selectedConversationId: "s",
  });
  let finishProject: (() => void) | undefined;
  let rejectFirst: ((error: Error) => void) | undefined;
  client.api.saveSelection = async input => {
    if (!input.workspaceId) await new Promise<void>(resolve => { finishProject = resolve; });
    else if (!input.sessionId && !rejectFirst) await new Promise<void>((_, reject) => { rejectFirst = reject; });
  };
  const root = await mountHostShell(client.api);
  try {
    const workspace = () => document.querySelector('.workspace-row-actions button:last-child')!;
    await act(async () => click(workspace()));
    assert.ok(rejectFirst);
    await act(async () => click(document.querySelector('[data-session-id="s"] > button')!));
    await act(async () => click(workspace()));
    await act(async () => rejectFirst!(new Error("obsolete save failure")));
    assert.ok(document.querySelector(".workspace-row.selected"));
    assert.equal(document.querySelector(".sidebar-session.selected"), null);
    assert.ok(!document.body.textContent?.includes("obsolete save failure"));
    await act(async () => click(document.querySelector(".sidebar-new-session")!));
    assert.ok(finishProject);
    await act(async () => click(workspace()));
    await act(async () => finishProject!());
    assert.ok(document.querySelector(".workspace-row.selected"), "an earlier project selection must not clear the workspace");

  } finally { await act(async () => root.unmount()); restore(); }
});

test("pinned navigation moves whole subtrees without duplicate selected sessions and supports mixed dragging", async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const state: DesktopState = {
    ...emptyState,
    projects: [{ id: "p", name: "Project Alpha", created_at: time, updated_at: time }],
    workspaces: [{ id: "w", project_id: "p", title: "Workspace Beta", root_path: "/tmp/test", status: "ready", created_at: time, updated_at: time }],
    conversations: [
      { id: "s", project_id: "p", workspace_id: "w", title: "Pinned session", pinned_at: time, created_at: time, updated_at: time },
      { id: "t", project_id: "p", workspace_id: "w", title: "Nested session", created_at: time, updated_at: time },
    ],
    pinnedItems: [{ kind: "session", id: "s" }],
    selectedProjectId: "p", selectedWorkspaceId: "w", selectedConversationId: "s",
  };
  const client = hostClient(false, state);
  const root = await mountHostShell(client.api);
  try {
    const pins = () => document.querySelector('section[aria-label="Pinned"]')!;
    const projects = () => document.querySelector('section[aria-label="Projects"]')!;
    assert.equal(document.querySelectorAll(".sidebar-session.selected").length, 1);
    assert.ok(pins().textContent?.includes("Pinned session"));
    assert.ok(!projects().textContent?.includes("Pinned session"));
    async function menuAction(name: string, action: string) {
      await act(async () => click(document.querySelector(`[aria-label="More actions for ${name}"]`)!));
      const button = [...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === action);
      assert.ok(button, action);
      await act(async () => click(button));
      await flush();
    }
    await menuAction("Workspace Beta", "Pin workspace");
    assert.ok(pins().textContent?.includes("Workspace Beta"));
    assert.ok(pins().textContent?.includes("Nested session"));
    assert.ok(!projects().textContent?.includes("Workspace Beta"));
    await menuAction("Project Alpha", "Pin project");
    assert.ok(pins().textContent?.includes("Project Alpha"));
    assert.ok(!projects().textContent?.includes("Project Alpha"));
    assert.equal(document.querySelectorAll('[aria-label="More actions for Workspace Beta"]').length, 1);
    // Drag the pinned project before the pinned workspace.
    const source = pins().querySelector(".project-row-shell")!;
    const target = pins().querySelector(".workspace-row-shell")!;
    const dataTransfer = { setData() {}, effectAllowed: "", dropEffect: "" };
    for (const [node, type] of [[source, "dragstart"], [target, "dragover"], [target, "drop"]] as const) {
      const event = new window.Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, { dataTransfer: { value: dataTransfer }, clientY: { value: -1 } });
      await act(async () => node.dispatchEvent(event));
    }
    await flush();
    assert.deepEqual(client.calls.find((call) => call.channel === "desktop:reorder-pinned-items")?.args[0], [
      { kind: "session", id: "s" }, { kind: "project", id: "p" }, { kind: "workspace", id: "w" },
    ]);
    await menuAction("Workspace Beta", "Unpin workspace");
    assert.ok(pins().querySelector(".project-group .workspace-group"));
    await menuAction("Project Alpha", "Unpin project");
    assert.ok(projects().textContent?.includes("Nested session"));
    assert.ok(!pins().textContent?.includes("Nested session"));
    assert.equal(document.querySelectorAll(".sidebar-session.selected").length, 1);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("the settings shortcut cannot hide an open workbench confirmation", async () => {
  const restore = installDom();
  const time = new Date().toISOString();
  const client = hostClient(false, { ...emptyState, conversations: [
    { id: "test", project_id: null, workspace_id: null, title: "Test session", created_at: time, updated_at: time },
  ] });
  const root = await mountHostShell(client.api);
  const shortcut = (modifiers: KeyboardEventInit) => act(async () => {
    const key = new window.KeyboardEvent("keydown", { key: ",", bubbles: true, cancelable: true, ...modifiers });
    document.activeElement!.dispatchEvent(key);
    assert.equal(key.defaultPrevented, true);
  });
  try {
    await act(async () => click(document.querySelector('[aria-label="Archive Test session"]')!));
    const cancel = document.querySelector("dialog[open] .dialog-cancel");
    assert.ok(cancel);
    await shortcut({ ctrlKey: true });
    await shortcut({ metaKey: true });
    assert.equal(document.querySelector(".settings-page"), null);
    await act(async () => click(cancel));
    await shortcut({ ctrlKey: true });
    assert.ok(document.querySelector(".settings-page"));
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("close shortcut leaves a session with its draft intact, then confirms closing the main window", async () => {
  const restore = installDom();
  const time = "2026-01-01T00:00:00Z";
  const client = hostClient(false, { ...emptyState, selectedConversationId: "close-test", conversations: [
    { id: "close-test", project_id: null, workspace_id: null, title: "Draft session", created_at: time, updated_at: time },
  ] });
  let closes = 0, confirmations = 0, confirmed = false;
  client.api.closeWindow = async () => { closes++; };
  window.confirm = () => { confirmations++; return confirmed; };
  const root = await mountHostShell(client.api);
  const requestClose = async () => { await act(async () => { window.dispatchEvent(new Event("zotigo:close-request")); }); await flush(); };
  const editor = () => EditorView.findFromDOM(document.querySelector(".cm-content")!)!;
  try {
    await act(async () => editor().dispatch({ changes: { from: 0, insert: "Keep my session draft" } }));
    await requestClose();
    assert.equal(confirmations, 0);
    assert.equal(closes, 0);
    assert.equal(document.querySelectorAll(".sidebar-session.selected").length, 0);
    assert.equal(editor().state.doc.toString(), "");
    await act(async () => editor().dispatch({ changes: { from: 0, insert: "Keep my new-session draft" } }));
    await requestClose();
    assert.equal(confirmations, 1);
    assert.equal(closes, 0, "cancel must not close the window");
    confirmed = true;
    await requestClose();
    assert.equal(closes, 1);
    assert.equal(editor().state.doc.toString(), "Keep my new-session draft");
    await act(async () => click(document.querySelector(".sidebar-session button")!));
    await flush();
    assert.equal(editor().state.doc.toString(), "Keep my session draft");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a successful host switch opens New session without clearing unread state", async () => {
  const restore = installDom();
  try {
    const client = hostClient();
    const root = await mountHostShell(client.api);
    assert.ok(client.calls.some((call) => call.host === "local" && call.channel === "desktop:get-state"));
    assert.ok(!client.calls.some((call) => call.channel === "desktop:select-project"));

    await chooseDevHost();

    assert.equal(client.activeHost(), "dev");
    assert.ok(client.calls.some((call) => call.host === "dev" && call.channel === "desktop:select-project" && call.args[0] === null));
    assert.ok(!client.calls.some(call => call.channel === "sessions:set-read-state"), "opening New session must not acknowledge another session");
    await act(async () => root.unmount());
  } finally { restore(); }
});

test("a failed host switch keeps the current host and its restored selection", async () => {
  const restore = installDom();
  try {
    const client = hostClient(true);
    const root = await mountHostShell(client.api);
    await chooseDevHost();

    assert.equal(client.activeHost(), "local");
    assert.ok(!client.calls.some((call) => call.channel === "desktop:select-project"));
    assert.equal(client.calls.filter((call) => call.channel === "desktop:get-state").length, 1);
    await act(async () => root.unmount());
  } finally { restore(); }
});

test("refreshing Codex in Settings updates the mounted composer without mismatching its selected model and effort", async () => {
  const restore = installDom();
  const client = hostClient();
  const capabilities = { profiles: false, models: true, steering: true, approvals: false };
  let preparations = 0;
  let updatedCatalog = false;
  const api = { ...client.api,
    modelFavorites: async () => [{ agent: "codex" as const, model: "model-b", reasoningEffort: "high" }],
    getAgents: async () => ({ default_agent: "codex" as const, agents: [{ id: "codex" as const, label: "Codex", availability: "installed" as const, capabilities }] }),
    prepareCodex: async () => {
      preparations++;
      return { id: "codex" as const, label: "Codex", availability: "available" as const, capabilities, models: [
        { id: "model-a", display_name: "Model A", is_default: true, supported_reasoning_efforts: ["medium"] },
        { id: "model-b", display_name: "Model B", is_default: false, supported_reasoning_efforts: ["high"] },
        ...(updatedCatalog ? [{ id: "model-c", display_name: "Model C", is_default: false, supported_reasoning_efforts: ["low"] }] : []),
      ] };
    },
  };
  const root = await mountHostShell(api);
  try {
    await act(async () => click(document.querySelector('.runtime-settings-trigger')!));
    await act(async () => click(document.querySelector('.runtime-favorite > button')!));
    assert.match(document.querySelector('.runtime-settings-trigger')!.textContent!, /Model B · high/);
    await act(async () => click(document.querySelector('[aria-label="Switch host"]')!));
    await act(async () => click([...document.querySelectorAll('.host-menu-popover button')].find((button) => button.textContent === 'Settings')!));
    await flush();
    assert.equal(document.querySelector("#favorite-models-heading"), null);
    await act(async () => click(document.querySelectorAll(".settings-nav-item")[1]));
    await flush();
    assert.ok(document.querySelector("#favorite-models-heading"));
    const beforeRefresh = preparations;
    updatedCatalog = true;
    await act(async () => click([...document.querySelectorAll('button')].find((button) => button.textContent === 'Refresh models')!));
    await flush();
    assert.equal(preparations, beforeRefresh + 1);
    await act(async () => click(document.querySelector('.settings-back')!));
    assert.match(document.querySelector('.runtime-settings-trigger')!.textContent!, /Model B · high/);
    await act(async () => click(document.querySelector('.runtime-settings-trigger')!));
    await act(async () => click([...document.querySelectorAll('.runtime-settings-row')].find((button) => button.textContent === 'Custom')!));
    await act(async () => click(document.querySelector('[data-runtime-section="model"]')!));
    assert.match(document.querySelector('.runtime-settings-submenu')!.textContent!, /Model C/);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});


test("Sync lives in Settings, reports errors and refreshes the mounted sidebar after retry", async () => {
  const restore = installDom();
  let complete!: (state: DesktopState) => void;
  let attempts = 0;
  const client = hostClient(false, emptyState, async () => {
    if (++attempts === 1) throw new Error("Sync network failure");
    return new Promise<DesktopState>((resolve) => { complete = resolve; });
  });
  const root = await mountHostShell(client.api);
  try {
    assert.equal(document.querySelector('.utility-nav')?.textContent?.includes('Sync'), false);
    assert.ok(document.querySelector('.utility-nav [aria-label="Home"]'));
    assert.equal(document.querySelector('.sidebar-new-session')?.parentElement, document.querySelector('.sidebar'));
    assert.ok(document.querySelector('.utility-nav [aria-label="Channels"]'));
    const pinned = document.querySelector('[aria-label="Pinned"]')!;
    const projects = document.querySelector('[aria-label="Projects"]')!;
    assert.equal(pinned.parentElement, projects.parentElement);
    await act(async () => click(document.querySelector('[aria-label="Switch host"]')!));
    await act(async () => click(Array.from(document.querySelectorAll('.host-menu-popover button')).find((button) => button.textContent === 'Settings')!));
    const syncButton = () => Array.from(document.querySelectorAll('.settings-page button')).find((button) => /^(Sync|Syncing…)$/.test(button.textContent ?? '')) as HTMLButtonElement;
    await act(async () => click(syncButton()));
    assert.match(document.querySelector('.settings-page [role="alert"]')?.textContent ?? '', /Sync network failure/);
    await act(async () => click(syncButton()));
    assert.equal(syncButton().disabled, true);
    assert.equal((document.querySelector('[aria-label="Switch host"]') as HTMLButtonElement).disabled, true);
    const escape = (options: KeyboardEventInit = {}) => act(async () => {
      document.body.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options }));
    });
    const dialog = document.createElement("dialog");
    dialog.open = true;
    document.body.append(dialog);
    await escape();
    assert.ok(document.querySelector(".settings-page"));
    dialog.remove();
    await escape({ isComposing: true });
    assert.ok(document.querySelector(".settings-page"));
    // Escape returns to the mounted workbench while the sync continues.
    await escape();
    assert.equal(document.querySelector(".settings-page"), null);
    await act(async () => complete({ ...emptyState, projects: [{ id: 'synced-project', name: 'Synced project', created_at: '', updated_at: '' }] }));
    await flush();
    assert.ok(document.querySelector('[aria-label="Projects"]')?.textContent?.includes('Synced project'));
    assert.equal(client.calls.filter((call) => call.channel === 'desktop:sync-state').length, 2);
  } finally {
    await act(async () => root.unmount()); restore();
  }
});

test("switching back shows only that host's cached sidebar while its refresh is pending", async () => {
  const { discardHostVolatileState } = await import("../src/App");
  discardHostVolatileState();
  const restore = installDom();
  const base = hostClient();
  const time = "2026-01-01T00:00:00Z";
  const states = Object.fromEntries(["local", "dev"].map(host => [host, { ...emptyState,
    conversations: [{ id: `${host}-session`, project_id: null, workspace_id: null, title: `${host} private conversation`, created_at: time, updated_at: time }],
  }]));
  let pendingHost: string | undefined;
  let release: (() => void) | undefined;
  const load = async () => {
    const host = base.activeHost();
    if (host === pendingHost) await new Promise<void>(resolve => { release = resolve; });
    return states[host];
  };
  const api = { ...base.api, getDesktopState: load, selectProject: load,
    selectConversation: async (id: string | null) => ({ ...states[base.activeHost()], selectedConversationId: id }),
  };
  const root = await mountHostShell(api);
  const choose = async (name: string) => {
    await act(async () => click(document.querySelector('[aria-label="Switch host"]')!));
    const button = [...document.querySelectorAll<HTMLButtonElement>(".host-menu-popover button")].find(b => b.textContent?.includes(name));
    assert.ok(button); await act(async () => click(button)); await flush();
  };
  try {
    assert.match(document.body.textContent!, /local private conversation/);
    await choose("dev");
    assert.match(document.body.textContent!, /dev private conversation/);
    assert.doesNotMatch(document.body.textContent!, /local private conversation/);
    pendingHost = "local";
    await choose("Local");
    assert.ok(release, "refresh should be pending");
    assert.match(document.body.textContent!, /local private conversation/);
    assert.doesNotMatch(document.body.textContent!, /dev private conversation/);
    const cachedRow = [...document.querySelectorAll(".sidebar-session")].find(row => row.textContent?.includes("local private conversation"));
    assert.ok(cachedRow);
    await act(async () => click(cachedRow.querySelector("button")!)); await flush();
    assert.match(document.querySelector(".sidebar-session.selected")?.textContent ?? "", /local private conversation/);
    pendingHost = undefined;
    await act(async () => release?.()); await flush();
    assert.match(document.querySelector(".sidebar-session.selected")?.textContent ?? "", /local private conversation/, "late initial snapshot must not clear a newer selection");
  } finally {
    release?.();
    await act(async () => root.unmount());
    discardHostVolatileState(); restore();
  }
});

test("a session opened from Usage loads it, and a later sidebar choice wins over a slow load", async () => {
  const restore = installDom();
  // Revealing the opened session in the sidebar uses CSS.escape, which jsdom lacks.
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: { escape: (value: string) => value } });
  const now = new Date().toISOString();
  const row = (id: string) => ({ id, title: `Session ${id}`, project_id: null, workspace_id: null, created_at: now, updated_at: now });
  const client = hostClient(false, { ...emptyState, sessionQueryVersion: 1, conversations: [row("b")], bindings: [{ conversation_id: "b", daemon_session_id: "b", created_at: now }] });
  const pending = new Map<string, () => void>();
  const failing = new Map<string, () => void>();
  client.api.querySessions = query => new Promise((resolve, reject) => {
    // Sidebar pages list b; a, c and d are only reachable by id and load slowly.
    const id = query.ids?.[0] ?? "b";
    const page = { conversations: [row(id)], bindings: [{ conversation_id: id, daemon_session_id: id, created_at: now }], sessions: [] };
    if (id === "b") resolve(page); else { pending.set(id, () => resolve(page)); failing.set(id, () => reject(new Error(`load ${id} failed`))); }
  });
  const totals = { total: 10, input: 10, cacheRead: 0, cacheWrite: 0, output: 0, cacheInput: 0, turns: 1 };
  client.api.getUsageActivity = async () => ({ supported: true, data: { trackingSince: now, range: totals, allTime: totals, byModel: [], days: [], peakDay: null, currentStreakDays: 0, longestStreakDays: 0 } });
  client.api.getUsageSessions = async () => ({ supported: true, data: { sessions: ["a", "c", "d", "a2"].map(id => ({ ...totals, sessionId: id, title: `Session ${id}`, availability: "available" as const, models: [], channelTurns: 0, lastCompletedAt: now })) } });
  const root = await mountHostShell(client.api);
  const openFromUsage = async (id: string) => {
    await act(async () => click(document.querySelector(".brand-button")!));
    await act(async () => click([...document.querySelectorAll(".host-menu-popover button")].at(-1)!));
    await act(async () => click([...document.querySelectorAll(".settings-nav-item")].find(button => button.textContent === "Usage")!));
    await flush();
    await act(async () => click([...document.querySelectorAll("button.usage-session-row")].find(button => button.textContent?.includes(`Session ${id}`))!));
    await flush();
  };
  const selected = () => document.querySelector(".sidebar-session.selected")?.textContent ?? "";
  try {
    await openFromUsage("a");
    assert.equal(document.querySelector(".settings-page"), null, "returns to the workbench");
    await act(async () => pending.get("a")!()); await flush();
    assert.match(selected(), /Session a/);

    await openFromUsage("c");
    await act(async () => click([...document.querySelectorAll(".sidebar-session > button")].find(button => button.textContent?.includes("Session b"))!));
    await flush();
    assert.match(selected(), /Session b/);
    await act(async () => pending.get("c")!()); await flush();
    assert.match(selected(), /Session b/, "the slow load must not take over the newer choice");

    // A late failure of a superseded load does not show its error on the newer choice.
    await openFromUsage("d");
    await act(async () => click([...document.querySelectorAll(".sidebar-session > button")].find(button => button.textContent?.includes("Session b"))!));
    await flush();
    await act(async () => failing.get("d")!()); await flush();
    assert.match(selected(), /Session b/);
    assert.doesNotMatch(document.body.textContent ?? "", /load d failed/);

    // A failure of the current load is still reported.
    await openFromUsage("a2");
    await act(async () => failing.get("a2")!()); await flush();
    assert.match(document.body.textContent ?? "", /load a2 failed/);
  } finally { await act(async () => root.unmount()); Reflect.deleteProperty(globalThis, "CSS"); restore(); }
});

test("the locate button reveals the selected session in the tree like a search result, without leaving it", async () => {
  const restore = installDom();
  Object.defineProperty(globalThis, "CSS", { configurable: true, value: { escape: (value: string) => value } });
  const time = new Date().toISOString();
  localStorage.setItem("zotigo:sidebar-section:ungrouped:collapsed", "true");
  const client = hostClient(false, {
    ...emptyState,
    conversations: [{ id: "loose", project_id: null, workspace_id: null, title: "Loose session", created_at: time, updated_at: time }],
  });
  const root = await mountHostShell(client.api);
  const locate = () => document.querySelector<HTMLButtonElement>(".brand-actions .locate-selection")!;
  const ungrouped = () => document.querySelector<HTMLButtonElement>(".ungrouped-section .sidebar-section-toggle")!;
  try {
    assert.equal(locate().disabled, true, "nothing to locate without a selection");
    // Select the session from the activity view, then return to the collapsed tree.
    await act(async () => click(document.querySelector(".recent-sessions-toggle")!));
    await act(async () => click(document.querySelector(".recent-session-navigation .sidebar-session > button")!));
    await flush();
    assert.equal(locate().disabled, false);
    const saves = client.calls.filter(call => call.channel === "desktop:save-selection").length;
    assert.equal(document.querySelector(".ungrouped-section"), null, "the activity view replaces the tree");

    await act(async () => click(locate()));
    await flush();
    // The tree replaces the activity view and the collapsed section opens at the selected row.
    assert.equal(document.querySelector(".recent-sessions-toggle")!.getAttribute("aria-pressed"), "false");
    assert.equal(ungrouped().getAttribute("aria-expanded"), "true");
    assert.match(document.querySelector(".ungrouped-section .sidebar-session.selected")?.textContent ?? "", /Loose session/);
    assert.equal(client.calls.filter(call => call.channel === "desktop:save-selection").length, saves, "locating does not reselect");
    // Collapsing again dismisses the reveal; locating once more reopens it.
    await act(async () => click(ungrouped()));
    assert.equal(ungrouped().getAttribute("aria-expanded"), "false");
    await act(async () => click(locate()));
    await flush();
    assert.equal(ungrouped().getAttribute("aria-expanded"), "true");
  } finally { await act(async () => root.unmount()); Reflect.deleteProperty(globalThis, "CSS"); restore(); }
});

test("a short transcript can load deferred history without scrolling", async () => {
  const restore = installDom();
  const id = "short-history";
  const now = new Date().toISOString();
  const { api } = hostClient(false, { ...emptyState, selectedConversationId: id,
    conversations: [{ id, title: "Short history", project_id: null, workspace_id: null, created_at: now, updated_at: now }],
    bindings: [{ conversation_id: id, daemon_session_id: id, created_at: now }],
  });
  const row = (sequence: number, type: DisplayItem["type"], turn: string, text?: string): DisplayItem => ({
    id: String(sequence), sequence, type, turn: { id: turn }, created_at: now,
    content: text ? [{ type: "text", text }] : undefined,
  });
  const previous = [row(1, "turn_started", "a"), row(2, "turn_completed", "a")];
  const latest = [row(3, "turn_started", "b"), row(4, "assistant_message", "b", "Latest answer"),
    row(5, "turn_completed", "b"), row(6, "assistant_message", "a", "Earlier answer")];
  const pages: number[] = [];
  api.getSession = async () => ({ id, state: "ended", live: false, working: false, created_at: now });
  api.listSessionItems = async (_, query) => {
    if (query?.before) pages.push(query.before);
    return query?.before
      ? { items: previous, next_cursor: "", prev_cursor: "", has_more: false }
      : { items: latest, next_cursor: "", prev_cursor: "3", has_more: true };
  };
  const root = await mountHostShell(api);
  try {
    await flush();
    assert.match(document.body.textContent!, /Latest answer/);
    assert.doesNotMatch(document.body.textContent!, /Earlier answer/);
    assert.deepEqual(pages, []);
    const find = document.querySelector('button[aria-label="Find in conversation"]')!;
    await act(async () => click(find));
    assert.equal(document.querySelector(".history-pagination"), null);
    await act(async () => click(find));
    const button = document.querySelector(".history-pagination button");
    assert.ok(button);
    await act(async () => click(button));
    await flush();
    assert.deepEqual(pages, [3]);
    assert.match(document.body.textContent!, /Earlier answer[\s\S]*Latest answer/);
    assert.equal(document.querySelector(".history-pagination"), null);
  } finally { await act(async () => root.unmount()); restore(); }
});

function mainStartFixture(work = "work") {
  const created_at = "2026-01-01T00:00:00Z";
  const ids = [work, "sess_main_agent"];
  const client = hostClient(false, { ...emptyState, selectedConversationId: work,
    projects: ["home", "personal"].map(id => ({ id, name: "Main Agent", created_at, updated_at: created_at })),
    workspaces: ["home", "personal"].map(id => ({ id: "ws-" + id, project_id: id, title: id, root_path: "/" + id,
      status: "ready" as const, created_at, updated_at: created_at })),
    pinnedItems: [{ kind: "workspace", id: "ws-home" }],
    conversations: ids.map(id => ({ id, title: id, project_id: id === work ? null : "home",
      workspace_id: id === work ? null : "ws-home", created_at, updated_at: created_at })),
    bindings: ids.map(id => ({ conversation_id: id, daemon_session_id: id, state: "running" as const, created_at })),
  });
  let opened = 0;
  client.api.getDaemonFeatures = async () => ["main_agent", "main_agent_settings"];
  client.api.mainSettings = async () => ({ enabled: true, initial_profile: "", current_profile: "default", review_enabled: false, review_profile: "" });
  client.api.mainOverview = async () => ({ events: [], turns: [] });
  client.api.openMainAgent = async () => { opened++; return ids[1]; };
  client.api.listSessionItems = async () => ({ items: [], next_cursor: "", prev_cursor: "", has_more: false });
  client.api.listQueuedInputs = async () => [];
  return { ...client, opened: () => opened };
}

test("Main Agent starts in the existing workbench and Home restores the prior conversation", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  const root = await mountHostShell(client.api);
  try {
    assert.equal(client.opened(), 1);
    assert.ok(document.querySelector(".main-mode"));
    assert.equal(document.querySelector(".utility-nav button")?.getAttribute("aria-label"), "Main Agent");
    assert.equal(document.querySelectorAll(".project-row-shell").length, 1, "keep only the user's same-named project");
    assert.equal(document.querySelectorAll(".workspace-row-shell").length, 1);
    assert.equal(document.querySelector(".workspace-row-shell")?.textContent?.includes("personal"), true);
    assert.equal(document.querySelector(".display-log")?.textContent, "", "an empty conversation has no technical placeholder");
    assert.ok(document.querySelector(".sidebar-lower-stack"));
    assert.equal(document.querySelector(".main-navigation"), null);
    await act(async () => click(document.querySelector(".main-task-button")!));
    assert.ok(document.querySelector(".has-subagent-panel .task-panel"));
    assert.equal(document.querySelector(".conversation.has-composer")?.hasAttribute("hidden"), false);
    await act(async () => click(document.querySelector('.task-panel-tools button[aria-label="Open task board"]')!));
    assert.ok(document.querySelector(".main-board"));
    assert.ok(document.querySelector(".sidebar-new-session"));
    await act(async () => click(document.querySelector('.utility-nav [aria-label="Home"]')!));
    assert.equal(document.querySelector(".main-mode"), null);
    assert.equal((await client.api.getDesktopState()).selectedConversationId, "work");
    assert.equal(document.querySelectorAll(".project-row-shell").length, 1);
    assert.equal(document.querySelector(".display-log")?.textContent, "");
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(client.opened(), 1);
    await act(async () => click(document.querySelector('[aria-label="Main Agent"]')!));
    assert.ok(document.querySelector(".main-mode"));
  } finally { await act(async () => root.unmount()); restore(); }
});

test("an empty Main Agent timeline still reports a history request failure", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  client.api.listSessionItems = async () => { throw new Error("History request failed"); };
  const root = await mountHostShell(client.api);
  try {
    assert.equal(document.querySelector(".display-log .warning")?.textContent, "History request failed");
  } finally { await act(async () => root.unmount()); restore(); }
});

test("new sessions cannot target the protected workspace from the picker", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  const root = await mountHostShell(client.api);
  try {
    await act(async () => click(document.querySelector(".sidebar-new-session")!));
    await act(async () => click(document.querySelector(".new-chat-project-trigger")!));
    assert.deepEqual(Array.from(document.querySelectorAll(".new-chat-workspace-option"), row => row.textContent), ["personal"]);
  } finally { await act(async () => root.unmount()); restore(); }
});

for (const pinned of [false, true]) test(`ordinary sessions in the protected workspace remain reachable across pages (first page pinned: ${pinned})`, async () => {
  const restore = installDom();
  const client = mainStartFixture();
  const getState = client.api.getDesktopState;
  client.api.getDesktopState = async () => ({ ...await getState(), sessionQueryVersion: 1 });
  const main = (await getState()).conversations.find(row => row.id === "sess_main_agent")!;
  client.api.querySessions = async query => {
    if (query.workspaceId !== main.workspace_id) return { conversations: [], sessions: [], bindings: [] };
    const ids = query.cursor ? ["older"] : Array.from({ length: 19 }, (_, i) => "ordinary-" + i);
    const conversations: DesktopState["conversations"] = ids.map(id => ({ ...main, id, title: id, pinned_at: pinned && !query.cursor ? "now" : undefined }));
    if (!query.cursor) conversations.unshift(main);
    return { conversations, sessions: [], bindings: [], nextCursor: query.cursor ? undefined : "next" };
  };
  const root = await mountHostShell(client.api);
  try {
    const section = document.querySelector(".ungrouped-section");
    assert.ok(section);
    assert.equal(!!section.querySelector('[data-session-id="ordinary-0"]'), !pinned);
    assert.equal(section.querySelector('[data-session-id="older"]'), null);
    assert.equal(section.querySelector('[data-session-id="sess_main_agent"]'), null);
    await act(async () => click(section.querySelector(".workspace-sessions-more")!));
    assert.ok(section.querySelector('[data-session-id="older"]'));
  } finally { await act(async () => root.unmount()); restore(); }
});

test("archiving the protected workspace clears its cursor and opening it after restore enters Main Agent", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  const getState = client.api.getDesktopState;
  const main = (await getState()).conversations.find(row => row.id === "sess_main_agent")!;
  let archived = false;
  let enabled = false;
  const settings = client.api.mainSettings;
  client.api.mainSettings = async () => ({ ...await settings(), enabled });
  client.api.getDesktopState = async () => {
    const state = await getState();
    return { ...state, sessionQueryVersion: 1, mainHome: main,
      workspaces: state.workspaces.filter(row => !archived || row.id !== main.workspace_id),
      conversations: state.conversations.filter(row => !archived || row.id !== main.id) };
  };
  client.api.querySessions = async query => ({
    conversations: query.workspaceId === main.workspace_id ? Array.from({ length: 20 }, (_, i) => ({ ...main, id: "fork-" + i })) : [],
    sessions: [], bindings: [], nextCursor: query.workspaceId === main.workspace_id ? "more" : undefined,
  });
  const root = createRoot(document.querySelector("#root")!);
  const render = (revision: number, open = false, active = true) => act(async () => root.render(
    <ClientContext.Provider value={{ api: client.api, kind: "desktop" }}>
      <ToastProvider><ModelFavoritesProvider host="local">
        <App clientScope="local" hostName="Local" thinkingDisplay="latest" translationLanguage="en" translationProfile=""
          launchMode="restore" catalogSyncRevision={revision} surfaceActive={active}
          openSessionRequest={open ? { kind: "workspace", id: "ws-home", nonce: 1 } : undefined} />
      </ModelFavoritesProvider></ToastProvider>
    </ClientContext.Provider>,
  ));
  try {
    await render(0);
    assert.ok(document.querySelector(".ungrouped-section .workspace-sessions-more"));
    archived = true;
    await render(1);
    assert.ok(!document.querySelector(".ungrouped-section .workspace-sessions-more"));
    assert.ok(!document.querySelector('.utility-nav [aria-label="Main Agent"]'));
    await render(1, false, false);
    // Enable Main Agent in settings and immediately open the restored workspace.
    enabled = true;
    archived = false;
    await render(1, true);
    assert.ok(document.querySelector(".main-mode"));
    assert.equal((await client.api.getDesktopState()).selectedConversationId, main.id);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("opening Main Agent keeps the user's recent sessions sidebar and saved preference", async () => {
  const restore = installDom();
  localStorage.setItem("zotigo:sidebar-recent", "true");
  const client = mainStartFixture();
  const root = await mountHostShell(client.api);
  try {
    assert.ok(document.querySelector(".main-mode"));
    assert.equal(document.querySelector(".recent-sessions-toggle")?.getAttribute("aria-pressed"), "true");
    assert.equal(localStorage.getItem("zotigo:sidebar-recent"), "true");
  } finally { await act(async () => root.unmount()); restore(); }
});

test("a late feature response cannot take over after the user starts typing", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  let ready!: (features: string[]) => void;
  client.api.getDaemonFeatures = () => new Promise(resolve => { ready = resolve; });
  const root = await mountHostShell(client.api);
  try {
    await act(async () => {
      document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "a", bubbles: true }));
      ready(["main_agent", "main_agent_settings"]);
    });
    assert.equal(client.opened(), 0);
    assert.ok(document.querySelector('.utility-nav [aria-label="Main Agent"]'));
  } finally { await act(async () => root.unmount()); restore(); }
});

test("the local launch preference preserves the restored selection without disabling Main Agent", async () => {
  const restore = installDom();
  localStorage.setItem("zotigo:main-launch:local", "restore");
  const client = mainStartFixture();
  const root = await mountHostShell(client.api);
  try {
    assert.equal(client.opened(), 0);
    assert.equal((await client.api.getDesktopState()).selectedConversationId, "work");
    assert.ok(document.querySelector('.utility-nav [aria-label="Main Agent"]'));
  } finally { await act(async () => root.unmount()); restore(); }
});

test("a late main open cannot replace an active workbench after input", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  let finish!: (id: string) => void;
  client.api.openMainAgent = () => new Promise(resolve => { finish = resolve; });
  const root = await mountHostShell(client.api);
  try {
    await act(async () => {
      document.dispatchEvent(new window.Event("input", { bubbles: true }));
      finish("sess_main_agent");
    });
    assert.equal((await client.api.getDesktopState()).selectedConversationId, "work");
    assert.equal(document.querySelector(".main-mode"), null);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("an unavailable Main Agent keeps the original workbench usable", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  let attempts = 0;
  client.api.openMainAgent = async () => { attempts++; throw new Error("Profile unavailable"); };
  const root = await mountHostShell(client.api);
  try {
    assert.equal(attempts, 1);
    assert.equal((await client.api.getDesktopState()).selectedConversationId, "work");
    assert.ok(document.querySelector(".utility-nav"));
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(attempts, 1);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("failed host activation cannot replay startup over the previous host's work", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  const activate = client.api.setActiveHost;
  client.api.setActiveHost = async id => {
    if (id === "dev") throw new Error("activation failed");
    return activate(id);
  };
  const root = await mountHostShell(client.api);
  try {
    await act(async () => click(document.querySelector('.utility-nav [aria-label="Home"]')!));
    await chooseDevHost();
    assert.equal(client.activeHost(), "local");
    assert.equal(client.opened(), 1);
    assert.equal((await client.api.getDesktopState()).selectedConversationId, "work");
  } finally { await act(async () => root.unmount()); restore(); }
});

test("switching to a capable host does not open its Main Agent automatically", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  client.api.getDaemonFeatures = async () => client.activeHost() === "local" ? [] : ["main_agent", "main_agent_settings"];
  const root = await mountHostShell(client.api);
  try {
    assert.equal(document.querySelector('.utility-nav [aria-label="Main Agent"]'), null);
    await chooseDevHost();
    assert.ok(document.querySelector('.utility-nav [aria-label="Main Agent"]'));
    assert.equal(client.opened(), 0);
  } finally { await act(async () => root.unmount()); restore(); }
});

function runtimeHandoffClient(secondAgent: "codex" | "zotigo" = "zotigo") {
  const stamp = { created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  const ids = ["first", "second"];
  const { api } = hostClient(false, {
    ...emptyState, selectedProjectId: "p", selectedWorkspaceId: "w", selectedConversationId: "first",
    projects: [{ id: "p", name: "Project", ...stamp }],
    workspaces: [{ id: "w", project_id: "p", title: "Work", root_path: "/tmp/test", status: "ready", ...stamp }],
    conversations: ids.map(id => ({ id, title: id, project_id: "p", workspace_id: "w", ...stamp })),
    bindings: ids.map(id => ({ conversation_id: id, daemon_session_id: id, state: "running", ...stamp })),
  });
  const session = (id: string) => ({ id, state: "running" as const, live: true, working: false,
    working_directory: "/" + id, session_tools_version: 1, ...stamp,
    ...(id === "second" && secondAgent === "codex"
      ? { agent: "codex" as const, model: "astra", reasoning_effort: "medium" }
      : { agent: "zotigo" as const, profile: "original" }) });
  const capabilities = { profiles: false, models: true, steering: true, approvals: false };
  const codex = { id: "codex" as const, label: "Codex", availability: "available" as const, capabilities,
    models: [{ id: "astra", display_name: "Astra", is_default: true, supported_reasoning_efforts: ["medium"] }] };
  api.getAgents = async () => ({ default_agent: "zotigo", agents: [
    { id: "zotigo", label: "Zotigo", availability: "available", capabilities: { ...capabilities, profiles: true, models: false } }, codex,
  ] });
  api.prepareCodex = async () => codex;
  api.getProfiles = async () => ({ default_profile: "original", profiles: [{ name: "original", model: "original", provider: "openai" }] });
  api.modelFavorites = async () => [{ agent: "codex", model: "astra", reasoningEffort: "medium" }];
  api.getDaemonFeatures = async () => ["session_runtime_switch"];
  api.getSession = async id => session(id);
  api.listSessions = async () => ids.map(session);
  api.listSessionItems = async () => ({ items: [], has_more: false, next_cursor: "", prev_cursor: "" });
  api.listQueuedInputs = async () => [];
  return api;
}

test("runtime handoff closes confirmation and blocks only the originating composer", async () => {
  const restore = installDom();
  const api = runtimeHandoffClient();
  let fail!: () => void;
  api.switchSessionRuntime = async () => new Promise((_, reject) => { fail = () => reject(Error("compact failed")); });
  const root = await mountHostShell(api);
  try {
    const select = async (id: string) => {
      await act(async () => click([...document.querySelectorAll(".sidebar-session button")].find(el => el.textContent?.trim() === id)!));
      await flush();
    };
    const trigger = () => document.querySelector<HTMLButtonElement>(".runtime-settings-trigger")!;
    await act(async () => click(trigger()));
    await act(async () => click(document.querySelector(".runtime-favorite > button")!));
    await act(async () => click(document.querySelector("dialog .dialog-submit")!));
    assert.equal(document.querySelector("dialog[open]"), null);
    assert.match(document.body.textContent!, /Handing over context/);
    assert.ok(trigger().disabled);
    await select("second");
    assert.doesNotMatch(document.body.textContent!, /Handing over context/);
    assert.ok(!trigger().disabled);
    await select("first");
    assert.match(document.body.textContent!, /Handing over context/);
    await select("second");
    await act(async () => fail());
    assert.doesNotMatch(document.body.textContent!, /compact failed/);
    await select("first");
    assert.match(document.body.textContent!, /compact failed/);
    assert.ok(!trigger().disabled);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

for (const agent of ["zotigo", "codex"] as const) {
  test(`runtime picker waits for workspace profiles when switching to a ${agent} session`, async () => {
    const restore = installDom();
    const api = runtimeHandoffClient(agent);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    api.modelFavorites = async () => [{ agent: "zotigo", profile: "first-only" }];
    api.getProfiles = async directory => {
      if (directory === "/second") await pending;
      const name = directory === "/second" ? "second-only" : "first-only";
      return { default_profile: name, profiles: [{ name, model: name, provider: "openai" }] };
    };
    const root = await mountHostShell(api);
    try {
      await act(async () => click([...document.querySelectorAll(".sidebar-session button")].find(el => el.textContent?.trim() === "second")!));
      await flush();
      await act(async () => click(document.querySelector(".runtime-settings-trigger")!));
      assert.ok(document.querySelector<HTMLButtonElement>(".runtime-favorite > button")!.disabled);
      await act(async () => click(document.querySelector(".runtime-settings-menu > button.runtime-settings-row")!));
      const section = agent === "codex" ? "agent" : "profile";
      const sectionButton = () => document.querySelector<HTMLButtonElement>(`[data-runtime-section="${section}"]`)!;
      assert.ok(sectionButton().disabled);
      await act(async () => finish());
      await flush();
      assert.ok(!sectionButton().disabled);
      await act(async () => click(sectionButton()));
      const options = document.querySelector(".runtime-settings-submenu")!.textContent!;
      assert.match(options, /second-only/);
      assert.doesNotMatch(options, /first-only/);
    } finally {
      await act(async () => root.unmount());
      restore();
    }
  });
}

test("Main Agent card references join the original draft and reach only explicit submission", async () => {
  const restore = installDom();
  const client = mainStartFixture();
  const created = new Date().toISOString();
  const sent: string[] = [];
  client.api.sendConversationMessage = async input => { sent.push(input.conversationId + " " + input.text); return {}; };
  client.api.mainOverview = async () => ({
    tasks: { task_demo: [{ id: "task_demo", created, source: "turn", version: 1, goal: "Check design", state: "active" }] },
    events: [{ id: "watch", task: "task_demo", version: 1, created, title: "Check design", review: {}, retries: 0, state: "waiting" }],
    turns: [],
  });
  const root = await mountHostShell(client.api);
  try {
    const editor = () => EditorView.findFromDOM(document.querySelector("form.composer .cm-content")!)!;
    const prior = "Check @[review](#session-sess_demo) and @[reply](#session-sess_demo/12)";
    await act(async () => editor().dispatch({ changes: { from: 0, insert: prior } }));
    assert.equal(document.querySelector(".main-navigation"), null);
    await act(async () => click(document.querySelector(".main-task-button")!));
    assert.ok(document.querySelector(".has-subagent-panel .task-panel"));
    assert.equal(document.querySelector(".conversation.has-composer")?.hasAttribute("hidden"), false);
    await act(async () => click(document.querySelector('.task-panel-tools button[aria-label="Open task board"]')!));
    await act(async () => click(document.querySelector('.task-links button[title="Add to the Main Agent draft"]')!));
    assert.ok(document.querySelector('.task-links button[disabled]'));
    assert.match(document.body.textContent!, /Added to the Main Agent draft/);
    assert.equal(sent.length, 0);
    await act(async () => click(document.querySelector('.main-report-back')!));
    const draft = prior + " @[Check design](#task-task_demo)";
    assert.equal(editor().state.doc.toString(), draft + " ");
    assert.equal(editor().contentDOM.querySelectorAll(".inline-mention").length, 3);
    assert.doesNotMatch(editor().contentDOM.textContent!, /#session|#task|@\[/);
    await act(async () => document.querySelector("form.composer")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.deepEqual(sent, ["sess_main_agent " + draft]);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("Cmd+K highlights separated search terms and keeps a single open action", async () => {
  const restore = installDom();
  const { api } = hostClient();
  api.getDaemonFeatures = async () => ["unified_search"];
  const searches: string[] = [];
  api.searchPalette = async query => {
    searches.push(query);
    return {projects:[],workspaces:[],partial:false, hits:[{session:"sess_other",sequence:45,title:"生服变更已合入",snippet:"已合入本次生服变更，生服装"}]};
  };
  const root = await mountHostShell(api);
  try {
    await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", { key:"k",metaKey:true })));
    const input = document.querySelector<HTMLInputElement>(".search-palette input")!;
    const key = (value:string) => input.dispatchEvent(new window.KeyboardEvent("keydown",{key:value,bubbles:true,cancelable:true}));
    assert.equal(document.querySelector(".search-message-mode"), null);
    assert.deepEqual(searches, []);
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "生服 合入 服装");
      key("a");
    });
    await act(async () => { await new Promise(resolve=>setTimeout(resolve,300)); });
    assert.deepEqual(searches, ["生服 合入 服装"]);
    const marks = (selector:string) => Array.from(document.querySelectorAll(selector + " mark"), m => m.textContent);
    assert.deepEqual(marks(".search-result-line"), ["生服","合入"]);
    assert.deepEqual(marks(".search-message-content"), ["合入","生服","生服装"]);
    assert.equal(document.querySelector(".search-palette-hints")?.children.length,1);
    assert.equal(document.querySelector(".search-message-content")?.hasAttribute("title"),false);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("Cmd+K switches scopes without losing text, ignores stale pages and pages individual messages", async () => {
  const restore = installDom();
  const {api} = hostClient(false, {...emptyState,
    projects: [{ id:"p", name:"budget roadmap", created_at:"", updated_at:"" }]});
  api.getDaemonFeatures = async () => ["unified_search"];
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const hit = {session:"sess_one", title:"budget", snippet:"budget text", sender:"user" as const, createdAt:"2025-12-01T05:00:00Z"};
  const base = {projects:[], workspaces:[], partial:false};
  api.searchPalette = async (query,scope,cursor) => {
    calls.push([query,scope,cursor].join("/"));
    if (scope === "sessions") {
      await gate;
      return {...base, hits:[{session:"sess_old",title:"late response"}]};
    }
    if (scope === "locations") return {...base,hits:[]};
    if (scope === "all") return {...base, projects:["p"], nextCursor:cursor ? undefined : "second",
      hits: (cursor ? [4,5] : [1,2,3]).map(n => ({session:"sess_"+n, title:"budget "+n}))};
    return {...base, nextCursor:cursor ? undefined : "more",
      hits:(cursor ? [13,12] : [15,14]).map(sequence=>({...hit,sequence,snippet:"budget "+sequence}))};
  };
  const root = await mountHostShell(api);
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
  const tab = async (id:string) => {
    await act(async () => click(document.querySelector("#scope-"+id)!));
    await settle();
  };
  try {
    await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "k", metaKey: true })));
    const input = document.querySelector<HTMLInputElement>(".search-palette input")!;
    assert.equal(document.querySelector('[role="tab"][aria-selected="true"]')?.id,"scope-all");
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input, "budget");
      input.dispatchEvent(new window.KeyboardEvent("keydown",{key:"a",bubbles:true}));
    });
    await settle();
    assert.equal(document.querySelectorAll(".search-palette-row").length,4);
    for (const n of [2,3,4,5]) {
      await act(async () => input.dispatchEvent(new window.KeyboardEvent("keydown", {key:"ArrowDown",bubbles:true})));
      assert.match(document.querySelector('[role="option"][aria-selected="true"]')!.textContent!,new RegExp("budget "+n));
    }
    await tab("sessions");
    await tab("messages");
    await act(async () => release());
    assert.equal(input.value,"budget");
    assert.equal(document.activeElement,input);
    assert.equal(document.querySelectorAll(".search-palette-row").length,2);
    assert.match(document.querySelector(".search-author")!.textContent!,/You/);
    assert.equal(document.querySelector(".search-author time")?.getAttribute("datetime"),hit.createdAt);
    const list = document.querySelector(".search-palette-results")!;
    Object.defineProperties(list, {clientHeight:{value:320},scrollHeight:{value:780},scrollTop:{value:450,writable:true}});
    await act(async () => {
      list.dispatchEvent(new window.Event("scroll"));
      list.dispatchEvent(new window.Event("scroll"));
    });
    assert.equal(document.querySelectorAll(".search-palette-row").length,4);
    assert.match(document.querySelector('[role="option"][aria-selected="true"]')!.textContent!,/budget 15/);
    await tab("locations");
    assert.equal(document.querySelectorAll(".search-palette-row").length,0);
    assert.deepEqual(calls,["budget/all/","budget/all/second","budget/sessions/","budget/messages/","budget/messages/more","budget/locations/"]);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("Cmd+K Enter and clicking the excerpt both go directly to the original message", async () => {
  const restore = installDom();
  const now = new Date().toISOString();
  const computed = window.getComputedStyle.bind(window);
  window.getComputedStyle = (element, pseudo) => {
    const style = computed(element, pseudo);
    if (element.classList.contains("user-message-content")) style.lineHeight = "20px";
    return style;
  };
  Object.defineProperty(window.HTMLElement.prototype, "scrollHeight", {
    configurable: true, get() { return this.classList.contains("user-message-content") ? 620 : 0; },
  });
  const ids = ["sess_history", "sess_another"];
  let id = ids[0];
  const {api} = hostClient(false, {...emptyState,
    conversations: ids.map(id => ({ id, title: id, project_id: null, workspace_id: null, created_at: now, updated_at: now })),
    bindings: ids.map(id => ({ conversation_id: id, daemon_session_id: id, created_at: now }))});
  api.getDaemonFeatures = async () => ["unified_search"];
  api.searchPalette = async () => ({projects:[],workspaces:[],partial:false, hits:[{session:id, sequence:19, title:id,snippet:"budget message"}]});
  api.getSession = async id => ({ id, state: "ended", live: false, working: false, created_at: now });
  api.listSessionItems = async () => ({ items:[], next_cursor:"", prev_cursor:"", has_more:false });
  api.getSessionItemWindow = async (session, sequence) => {
    assert.deepEqual([session, sequence], [id, 19]);
    return {items: [{type:"user_message", id:"original_"+session, sequence:19, created_at:now, content:[{type:"text",text:"line\n".repeat(30)+"budget message"}]}],
      next_cursor:"", prev_cursor:"", has_more:false};
  };
  const root = await mountHostShell(api);
  try {
    for (id of ids) {
      await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", {key:"k", metaKey:true})));
      const input = document.querySelector<HTMLInputElement>(".search-palette input")!;
      const key = (key: string) => input.dispatchEvent(new window.KeyboardEvent("keydown", {key, bubbles:true, cancelable:true}));
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input,"budget");
        key("a");
      });
      await act(async () => { await new Promise(resolve => setTimeout(resolve,300)); });
      if (id === ids[0]) await act(async () => { key("Enter"); });
      else {
        await act(async () => click(document.querySelector(".search-message-content")!));
        assert.equal(document.querySelector(".work-preview"), null);
      }
      await flush();
      for (let frame = 0; frame < 3; frame++) {
        await act(async () => { await new Promise(requestAnimationFrame); });
      }
      const row = document.querySelector('[data-message-id="original_' + id + '"].palette-hit');
      assert.ok(row);
      assert.equal(row.querySelector(".user-message-toggle")?.getAttribute("aria-expanded"), "true");
      assert.match(row.textContent!, /budget message/);
      assert.equal(document.querySelector(".work-preview"), null);
    }
  } finally { await act(async () => root.unmount()); restore(); }
});

test("Cmd+K opening a title supersedes an in-flight jump to a message in that session", async () => {
  const restore = installDom();
  const now = new Date().toISOString();
  const id = "sess_delayed";
  const {api} = hostClient(false, {...emptyState,
    conversations: [{id, title:"History", project_id:null, workspace_id:null, created_at:now, updated_at:now}],
    bindings: [{conversation_id:id, daemon_session_id:id, created_at:now}]});
  api.getDaemonFeatures = async () => ["unified_search"];
  api.getSession = async () => ({id, state:"ended", live:false, working:false, created_at:now});
  api.listSessionItems = async () => ({items:[], next_cursor:"", prev_cursor:"", has_more:false});
  api.searchPalette = async query => ({projects:[],workspaces:[],partial:false,hits:[
    {session:id,title:"History", ...(query==="budget" ? {sequence:19,snippet:"budget"} : {})}
  ]});
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  api.getSessionItemWindow = async () => {
    requested = true;
    await gate;
    return {items:[{type:"assistant_message",id:"late",sequence:19,created_at:now,content:[{type:"text",text:"budget"}]}],
      next_cursor:"",prev_cursor:"",has_more:false};
  };
  const root = await mountHostShell(api);
  try {
    for (const query of ["budget","history"]) {
      await act(async () => window.dispatchEvent(new window.KeyboardEvent("keydown", {key:"k",metaKey:true})));
      const input = document.querySelector<HTMLInputElement>(".search-palette input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(input,query);
        input.dispatchEvent(new window.KeyboardEvent("keydown", {key:"a",bubbles:true}));
      });
      await act(async () => { await new Promise(resolve => setTimeout(resolve,300)); });
      await act(async () => click(document.querySelector(".search-palette-row")!));
      await flush();
      assert.ok(requested);
    }
    await act(async () => release());
    await flush();
    assert.equal(document.querySelector(".search-history-notice"), null);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("Tasks and Background notifications share the right panel split in both directions", async () => {
  const restore = installDom();
  sessionStorage.setItem("zotigo:panel-ratio", "0.45");
  sessionStorage.setItem("zotigo:task-width", "400");
  const bounds = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.matches(".app-frame")) return new window.DOMRect(0, 0, 1500, 900);
    if (this.matches(".sidebar")) return new window.DOMRect(0, 0, 300, 900);
    if (this.matches(".subagent-side-panel")) {
      const width = this.closest<HTMLElement>(".app-frame")!.style.getPropertyValue("--side-panel-width");
      return new window.DOMRect(0, 0, parseFloat(width), 900);
    }
    return bounds.call(this);
  };
  const root = await mountHostShell(mainStartFixture().api);
  try {
    const width = () => document.querySelector<HTMLElement>(".app-frame")!.style.getPropertyValue("--side-panel-width");
    const press = async (selector: string) => {
      await act(async () => click(document.querySelector(selector)!));
      await flush();
    };
    const resize = async (key: string) => {
      await act(async () => {
        document.querySelector(".side-panel-resize-handle")!.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true }));
      });
    };
    await press(".main-task-button");
    assert.equal(width(), "540px");
    await resize("ArrowLeft");
    assert.equal(width(), "564px");
    assert.equal(Number(sessionStorage.getItem("zotigo:panel-ratio")), 564 / 1200);
    await press(".panel-new-tab");
    await press(".workspace-tool-grid button:last-child");
    assert.equal(document.querySelector(".subagent-panel-tab.active")?.textContent, "Background notifications");
    assert.equal(width(), "564px");
    await resize("ArrowRight");
    await press(".subagent-panel-tab-select");
    assert.equal(document.querySelector(".subagent-panel-tab.active")?.textContent, "Tasks");
    assert.equal(width(), "540px");
  } finally { await act(async () => root.unmount()); restore(); }
});

test("task tab follows navigation, references Main only and never sends a draft", async () => {
  const restore = installDom();
  const { api } = mainStartFixture();
  const created = new Date().toISOString();
  const sent: string[] = [];
  api.sendConversationMessage = async input => { sent.push(input.text); return {}; };
  api.mainOverview = async () => ({
    tasks: { task_demo: [{ id:"task_demo", created, source:"turn", version:1, goal:"Check layout", state:"active" }] },
    events: [{ id:"watch", task:"task_demo", target:"work", version:1, created, title:"Check layout", review:{}, retries:0, state:"waiting" }],
    turns: [],
  });
  const root = await mountHostShell(api);
  try {
    const editor = () => EditorView.findFromDOM(document.querySelector("form.composer .cm-content")!)!;
    const press = async (selector: string) => {
      const element = document.querySelector(selector);
      assert.ok(element,selector);
      await act(async () => click(element));
      await flush();
    };
    await act(async () => editor().dispatch({ changes: { from: 0, insert: "main draft" } }));
    await press('button[aria-label="Toggle side panel"]');
    const tabLabels = () => [...document.querySelectorAll(".subagent-panel-tab-select")].map(b => b.textContent);
    assert.deepEqual(tabLabels(), ["New tab"]);
    await press(".workspace-tool-grid button");
    assert.deepEqual(tabLabels(), ["Tasks"]);
    await press(".panel-new-tab");
    await press(".workspace-tool-grid button");
    assert.deepEqual(tabLabels(), ["Tasks"]);
    await press(".panel-expand-button");
    assert.ok(document.querySelector(".side-panel-expanded"));
    await press(".panel-close-button");
    await press(".main-task-button");
    assert.ok(document.querySelector(".has-subagent-panel:not(.side-panel-expanded) .task-panel"));
    await press('.task-panel-tools button[aria-label="Usage"]');
    await press(".main-report-back");
    await press(".panel-expand-button");
    await press('button[aria-label="Open task board"]');
    await press(".main-board .task-jump");
    assert.equal(document.querySelector(".side-panel-expanded"), null);
    assert.ok(document.querySelector(".has-subagent-panel:not(.main-mode)"));
    await act(async () => editor().dispatch({ changes: { from: 0, insert: "work draft" } }));
    await press(".task-go");
    assert.ok(document.querySelector(".task-entry .task-inline"));
    assert.equal(editor().state.doc.toString(), "work draft");
    await press(".task-row-actions .task-panel-ref");
    assert.ok(document.querySelector(".has-subagent-panel.main-mode"));
    assert.ok(document.querySelector(".task-entry .task-inline"));
    assert.equal(editor().state.doc.toString(),"main draft @[Check layout](#task-task_demo) ");
    await press(".task-row-actions .task-panel-ref");
    assert.equal(editor().state.doc.toString().trim(),"main draft");
    await press(".task-row-actions .task-jump");
    assert.equal(editor().state.doc.toString(),"work draft");
    await press(".panel-new-tab");
    await press(".workspace-tool-grid button:nth-child(3)");
    assert.equal(tabLabels().length, 2);
    await press(".subagent-panel-tab-select");
    await press(".task-row-actions .task-panel-ref");
    assert.deepEqual(tabLabels(), ["Tasks"], "local tools stay with the execution session");
    await press(".task-row-actions .task-jump");
    assert.equal(tabLabels().length, 2);
    assert.equal(document.querySelector(".subagent-panel-tab.active")?.textContent, "Tasks");
    await press(".subagent-panel-tab.active .subagent-panel-tab-close");
    assert.equal(tabLabels().length, 1);
    await press(".subagent-panel-tab-close");
    assert.equal(document.querySelector(".has-subagent-panel"), null);
    await press('button[aria-label="Toggle side panel"]');
    assert.deepEqual(tabLabels(), ["New tab"]);
    assert.deepEqual(sent, []);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("dispatch receipts and Back leave the user's current Activity filter and sidebar choice alone", async () => {
  const restore = installDom();
  localStorage.setItem("zotigo:sidebar-recent", "true");
  const { api } = mainStartFixture("sess_child");
  api.getDaemonFeatures = async () => ["main_agent", "main_agent_settings", "attention"];
  api.attention = async () => ({ pending: [], changes: [], links: [] });
  api.listSessionItems = async id => ({
    next_cursor: "", prev_cursor: "", has_more: false,
    items: id === "sess_main_agent" ? [{
      id: "receipt", sequence: 1, type: "assistant_message", created_at: "2026-01-01T00:00:00Z",
      content: [
        { type: "tool_result", tool_result: { tool_name: "send_session_message", json: {
          session_id: "sess_child", title: "Inspect logs".repeat(50), task_id: "task_logs", task_version: 2, command_id: "dispatch", status: "accepted",
        } } },
        { type: "text", text: "Dispatched." },
      ],
    }] : [],
  });
  const root = await mountHostShell(api);
  try {
    const press = async (selector: string) => {
      const element = document.querySelector(selector);
      assert.ok(element, selector);
      await act(async () => click(element));
      await flush();
    };
    const bell = ".recent-sessions-toggle";
    const back = '.conversation button[aria-label="Back"]';
    const receipt = ".work-actions .work-button";
    assert.equal(document.querySelector(".conversation .overview"), null);
    assert.deepEqual([...document.querySelectorAll(receipt)].map(e => e.textContent), ["Open session", "View task"]);
    assert.doesNotMatch(document.querySelector(".work-actions")!.textContent!, /Inspect logs/);
    assert.equal(document.querySelector(".dispatch-receipt > .sr-only")?.textContent, "Submitted");
    assert.equal(document.querySelector(".dispatch-receipt > span svg"), null);
    await press("form.composer .composer-add-wrap > button");
    const batch = Array.from(document.querySelectorAll(".attachment-menu button")).find(e => e.textContent === "Multiple assignments");
    assert.ok(batch);
    await act(async () => click(batch));
    await flush();
    const editor = EditorView.findFromDOM(document.querySelector("form.composer .cm-content")!)!;
    assert.match(editor.state.doc.toString(), /independent items.*\n1\. \n2\. /);
    assert.equal(document.querySelector(".attachment-menu"), null);
    const assertActivity = () => {
      assert.equal(document.querySelector(bell)?.getAttribute("aria-pressed"), "true");
      assert.equal(document.querySelector('.desk-tabs [aria-pressed="true"]')?.textContent, "Unread");
      assert.equal(localStorage.getItem("zotigo:sidebar-recent"), "true");
    };
    await press(".desk-tabs button:nth-child(2)");
    assertActivity();
    await press(receipt);
    assert.equal((await api.getDesktopState()).selectedConversationId, "sess_child");
    assertActivity();
    await press(back);
    assert.ok(document.querySelector(".main-mode"));
    assertActivity();
    await press(receipt);
    await press(bell);
    await press(back);
    assert.ok(document.querySelector(".main-mode"));
    assert.equal(document.querySelector(bell)?.getAttribute("aria-pressed"), "false");
    assert.equal(localStorage.getItem("zotigo:sidebar-recent"), "false");
  } finally { await act(async () => root.unmount()); restore(); }
});

test("session details scopes the task tab to historical assignments and restores the list", async () => {
  const restore = installDom();
  const { api } = mainStartFixture("sess_worker");
  api.getDaemonFeatures = async () => ["main_agent", "main_agent_settings", "main_agent_links"];
  const created = new Date().toISOString();
  const assignment = {id:"task_old", created:"2025-01-01", source:"turn", version:2, title:"Previous work", goal:"A much longer goal", state:"active" as const};
  api.mainOverview = async query => {
    if (query?.view === "task") {
      return {
        tasks:{task_old:[assignment]}, turns:[],
        events:["sess_worker", "sess_main_agent"].map(target => ({
          id:target, target, task:"task_old", version:2, title:target, created, state:"reviewed" as const, review:{}, retries:0,
        })),
      };
    }
    if (query?.view === "related") {
      assert.equal(query.session_id, "sess_worker");
      const row = {...assignment, relatedStatus: "attention" as const};
      return {tasks:{task_old:[row]}, events:[], turns:[], relatedTotal:query.filter === "open" ? 6 : 1};
    }
    return {
      events:[{id:"event", task:"task_example", title:"Review", version:1, created, target:"sess_worker",
        state:"reviewed", verdict:"verified", review:{}, retries:0}],
      turns:[],
    };
  };
  const root = await mountHostShell(api);
  const press = async (selector: string) => {
    const target = document.querySelector(selector);
    assert.ok(target, selector);
    await act(async () => click(target));
    await flush();
  };
  try {
    await press(".main-task-button");
    assert.equal(document.querySelector(".task-go"), null);
    await press('[data-status="results"] .task-group');
    assert.equal(document.querySelector(".task-go small"), null);
    assert.match(document.querySelector(".task-go .sr-only")!.textContent!, /verified/i);
    assert.ok(!document.querySelector(".task-go")?.hasAttribute("aria-label"), "read the actual title, status and time");
    await press(".task-row-actions .task-jump");
    await press('button[aria-label="Session details"]');
    assert.equal(document.querySelector(".related-heading small")?.textContent, "6 open");
    await press(".related-heading");
    assert.equal(document.querySelector(".inspector"), null);
    assert.match(document.querySelector(".related-scope")!.textContent!, /sess_worker/);
    assert.equal(document.querySelector(".related-row span")?.textContent, "Previous work");
    assert.match(document.querySelector(".related-row")!.getAttribute("title")!, /A much longer goal/);
    await press(".related-pages button:last-child");
    assert.match(document.querySelector(".related-pages span")!.textContent!, /2/);
    await press(".related-filters button:last-child");
    assert.equal(document.querySelector(".related-pages"), null);
    await press(".panel-expand-button");
    await press(".related-row");
    assert.equal(document.querySelector(".work-preview"), null);
    assert.match(document.querySelector(".related-detail")!.textContent!, /A much longer goal/);
    assert.equal(document.querySelector<HTMLDetailsElement>(".related-detail .task-disclosure")?.open, false);
    assert.equal(document.querySelector(".related-detail .task-more"), null);
    await press(".related-row");
    assert.equal(document.querySelector(".related-detail"), null);
    assert.ok(document.querySelector(".side-panel-expanded .related-scope"), "cancel preserves the expanded panel");
    await press(".related-row");
    await press(".related-detail .work-button");
    assert.ok(!document.querySelector(".side-panel-expanded"), "the current conversation must be visible");
    assert.ok(document.querySelector(".related-scope"));
    await press(".related-scope");
    assert.equal(document.querySelector(".related-row"), null);
    assert.equal(document.querySelector(".task-go span")?.textContent, "Review");
    document.documentElement.dataset.platform = "web";
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true });
    await press(".panel-close-button");
    await press('button[aria-label="Session details"]');
    await press(".related-heading");
    await press(".related-row");
    await press(".related-detail .work-button:last-child");
    assert.ok(document.querySelector(".main-mode"));
    assert.ok(!document.querySelector(".has-subagent-panel"), "the destination must be visible on narrow Web");
    assert.equal(document.querySelector(".related-scope"), null);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("task reports disclose prose in place and keep questions, reminders and navigation visible", async () => {
  const restore = installDom();
  const root = createRoot(document.getElementById("root")!);
  try {
    const item: DisplayItem = {
      id: "main_report_1", type: "assistant_message", sequence: 1, created_at: new Date().toISOString(),
      content: [{ type: "text", text: "One\n\nTwo" }],
      report: { kind: "task", title: "Release", task_id: "task_demo", sources: [{session: "sess_dev", sequence: 1}] },
    };
    const render = (row: DisplayItem, last: React.ReactNode) => act(async () => root.render(
      <WorkMessage items={[row]} session="sess_main_agent">
        <div data-message-id={row.id} className="markdown-copy"><p>One</p><p>{last}</p></div>
      </WorkMessage>
    ));
    await render(item, "Two");
    const body = document.querySelector<HTMLElement>(".report-body")!;
    assert.equal(body.dataset.folded, "true");
    assert.deepEqual([...document.querySelectorAll<HTMLButtonElement>(".report-tools button")].map(b => b.title), ["View original", "View task"]);
    await act(async () => { assert.ok(expandMessage(body.firstElementChild as HTMLElement)); });
    assert.equal(body.dataset.folded, "false");
    await act(async () => click(document.querySelector(".report-title")!));
    assert.equal(body.dataset.folded, "true");
    await render({...item, report: { kind: "task", sources: [{ session: "sess_dev" }, { session: "sess_ui" }] }}, "Ship？");
    assert.equal(body.dataset.folded, "false");
    await act(async () => click(document.querySelector(".report-tools button")!));
    assert.equal(document.querySelectorAll(".report-response .work-actions .work-button").length, 2);
    await render({...item}, <span className="markdown-image-status">Image loading</span>);
    assert.equal(body.dataset.folded, "false");
    await render({...item, id: "main_inbox_1", report: {kind: "inbox"}}, "Two");
    assert.equal(body.dataset.folded, "false");
  } finally { await act(async () => root.unmount()); restore(); }
});

test("work previews render Markdown with separate context and no cross-session file or image loads", async () => {
  const restore = installDom();
  const root = createRoot(document.getElementById("root")!);
  const {api} = hostClient();
  const text = [
    "**Before**",
    "### Result\n\n[Notes](https://example.org/x) and `data`\n\n|a|b|\n|---|---|\n|1|2|\n\n[local](report.txt) ![](pic.jpg) [bad](javascript:alert) <script>alert()</script>",
    "**After**",
  ];
  api.getSessionItemWindow = async () => ({
    items: text.map((value, i) => ({ type: "assistant_message", id: "row"+i, sequence: i+1, created_at: new Date().toISOString(), content: [{type:"text",text:value}] })),
    next_cursor: "", prev_cursor: "", has_more: false,
  });
  try {
    await act(async () => root.render(<WorkPreview to={{session: "sess_dev", sequence: 2}} client={api} close={() => {}} open={() => {}} />));
    const preview = document.querySelector(".work-preview")!;
    assert.equal(preview.querySelector("h3")?.textContent, "Result");
    assert.equal(preview.querySelector("td")?.textContent, "1");
    assert.equal(preview.querySelector("code")?.textContent, "data");
    assert.equal(preview.querySelectorAll("img,script,details[open]").length, 0);
    assert.deepEqual(Array.from(preview.querySelectorAll("a"), a => a.href), ["https://example.org/x"]);
    assert.deepEqual(Array.from(preview.querySelectorAll("details strong"), el => el.textContent), ["Before", "After"]);
    assert.match(preview.textContent!, /report.txt/);
    assert.ok(preview.querySelector("em")?.textContent);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("Add to chat appends a sidebar session to the current draft without Main Agent or navigation", async () => {
  const restore = installDom();
  localStorage.setItem("zotigo:sidebar-recent", "true");
  const now = new Date().toISOString();
  const ids = ["sess_current", "sess_source"];
  const {api} = hostClient(false, {...emptyState, selectedConversationId: ids[0],
    conversations: ids.map(id => ({id, title: id === ids[0] ? "Current" : "Other", project_id: null,
      workspace_id: null, created_at: now, updated_at: now})),
    bindings: ids.map(id => ({conversation_id: id, daemon_session_id: id, created_at: now})),
  });
  api.getDaemonFeatures = async () => [];
  api.getSession = async id => ({id, state: "running", live: true, working: false, created_at: now});
  api.listSessionItems = async () => ({items: [], next_cursor: "", prev_cursor: "", has_more: false});
  api.listQueuedInputs = async () => [];
  const sent: string[] = [];
  api.sendConversationMessage = async input => { sent.push(input.conversationId + " " + input.text); return {}; };
  const root = await mountHostShell(api);
  try {
    const editor = () => EditorView.findFromDOM(document.querySelector(".conversation .cm-content")!)!;
    const add = async () => {
      const other = document.querySelector('[data-session-id="sess_source"]');
      assert.ok(other);
      await act(async () => other.dispatchEvent(new window.MouseEvent("contextmenu", {bubbles:true, cancelable:true})));
      const item = [...document.querySelectorAll(".session-context-menu button")].find(button => button.textContent === "Add to chat");
      assert.ok(item);
      await act(async () => click(item));
      await flush();
      assert.equal(document.querySelector(".session-context-menu"), null);
    };
    await act(async () => editor().dispatch({changes: {from: 0, insert: "Compare"}}));
    await add();
    await add();
    assert.equal((await api.getDesktopState()).selectedConversationId, ids[0]);
    assert.equal(editor().state.doc.toString(), "Compare @[Other](#session-sess_source) ");
    assert.equal(editor().contentDOM.querySelectorAll(".inline-mention").length, 1);
    assert.doesNotMatch(editor().contentDOM.textContent!, /#session/);
    assert.deepEqual(sent, []);
    await act(async () => document.querySelector("form.composer")!.dispatchEvent(new Event("submit", {bubbles:true, cancelable:true})));
    assert.deepEqual(sent, ["sess_current Compare @[Other](#session-sess_source)"]);
    await act(async () => click(document.querySelector(".sidebar-new-session")!));
    await flush();
    await add();
    assert.equal(document.querySelector(".new-chat-composer .inline-mention")?.textContent, "Other");
    assert.equal(sent.length, 1);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("task previews show the requested revision, with independent summary and requirement disclosures", async () => {
  const restore = installDom();
  const root = createRoot(document.getElementById("root")!);
  const {api} = hostClient();
  const created = new Date().toISOString();
  const first = {
    id: "task_sample", version: 1, title: "Review", goal: "Review the **changes**", state: "active" as const,
    created, source: "turn", instruction: "Read [notes](https://example.org/doc)  \nNext\n\n- one\ntwo", acceptance: "Check `draft`",
  };
  let reads = 0;
  api.mainOverview = async query => {
    reads++;
    assert.deepEqual(query, {view: "task", task: first.id});
    return {
      turns: [], tasks: {task_sample: [{ ...first, version: 2, title: "Revised" }, first]},
      events: [1, 2].map(version => ({
        id: "e" + version, version, task: first.id, title: "Source " + version, target: "sess_" + version,
        summary: version === 1 ? "**Ready**\n\nOne caveat" : "New evidence", targetSequence: 21,
        created, state: "reviewed" as const, review: {}, retries: 0,
      })),
    };
  };
  try {
    await act(async () => root.render(<WorkPreview client={api} to={{task: first.id, version: 1}} close={() => {}} open={() => {}} />));
    const preview = document.querySelector(".work-preview")!;
    assert.equal(preview.querySelector("header strong")!.textContent, first.title);
    assert.match(preview.querySelector(".task-meta")!.textContent!, /Historical assignment.*Version 1/);
    assert.equal(preview.querySelector(".task-meta .work-button")!.getAttribute("title"), "Source 1");
    assert.doesNotMatch(preview.textContent!, /Revised|New evidence/);
    assert.equal(preview.querySelector(".task-summary strong")!.textContent, "Ready");
    const requirements = preview.querySelector<HTMLDetailsElement>(".task-disclosure")!;
    const toggle = preview.querySelector<HTMLButtonElement>(".summary-toggle")!;
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(requirements.open, false);
    await act(async () => toggle.click());
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(requirements.open, false);
    await act(async () => requirements.querySelector("summary")!.click());
    assert.ok(requirements.open);
    assert.match(requirements.textContent!, /Source 1/);
    assert.equal(requirements.querySelector("strong")!.textContent, "changes");
    assert.equal(requirements.querySelector("a")!.href, "https://example.org/doc");
    assert.equal(requirements.querySelector("code")!.textContent, "draft");
    assert.equal(requirements.querySelectorAll("p br").length, 1);
    assert.equal(requirements.querySelectorAll("li br").length, 1);
    assert.equal(reads, 1);
  } finally { await act(async () => root.unmount()); restore(); }
});

test("a legacy task with an unbroken goal keeps its full text in the scrollable details", async () => {
  const restore = installDom();
  const root = createRoot(document.getElementById("root")!);
  const {api} = hostClient();
  const goal = "执行检查".repeat(500);
  api.mainOverview = async () => ({
    turns: [], events: [], tasks: {task_old: [{
      id: "task_old", version: 1, goal, instruction: "[状态]: 未通过\n[原因]: 超时", state: "active", created: new Date().toISOString(), source: "turn",
    }]},
  });
  try {
    await act(async () => root.render(<WorkPreview client={api} to={{task: "task_old"}} close={() => {}} open={() => {}} />));
    const header = document.querySelector(".work-preview header strong")!;
    assert.equal(header.textContent, goal.slice(0, 48) + "…");
    assert.equal(header.getAttribute("title"), goal);
    assert.equal(document.querySelector(".work-preview section .task-field p")?.textContent, goal);
    const instructions = document.querySelector(".task-field:last-child p")!;
    assert.match(instructions.textContent!, /未通过\s*\[原因\]: 超时/);
    assert.ok(instructions.querySelector("br"));
  } finally { await act(async () => root.unmount()); restore(); }
});

test("a pausing turn keeps the stop control visible and rejects repeated stops", async () => {
  const restore = installDom();
  const id = "already-stopping";
  const now = new Date().toISOString();
  const { api } = hostClient(false, { ...emptyState, selectedConversationId: id,
    conversations: [{ id, title: "Stopping", project_id: null, workspace_id: null, created_at: now, updated_at: now }],
    bindings: [{ conversation_id: id, daemon_session_id: id, created_at: now }],
  });
  api.getSession = async () => ({ id, state: "pausing", live: true, working: true, created_at: now });
  api.listSessionItems = async () => ({
    items: [{ id: "start", sequence: 1, type: "turn_started", turn: { id: "turn-1" }, created_at: now }],
    next_cursor: "", prev_cursor: "", has_more: false,
  });
  api.listQueuedInputs = async () => [];
  api.subscribeSessionEvents = async () => {};
  const root = await mountHostShell(api);
  try {
    await flush();
    const stop = document.querySelector<HTMLButtonElement>('button[aria-label="Stop requested"]');
    assert.ok(stop);
    assert.equal(stop.disabled, true);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});
