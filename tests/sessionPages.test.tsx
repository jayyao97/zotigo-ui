import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useSessionPages } from "../src/useSessionPages";
import { navigateToSession } from "../src/app/sessionNavigation";
import { loadSessionIntoState, mergeCatalogStructure, mergeSessionPage } from "../shared/sessionPages";
import type { ClientApi, DesktopState, SessionQuery } from "../shared/clientTypes";

test("the most recent session link wins over an earlier result or error", async () => {
  const catalog: DesktopState = { sessionQueryVersion: 1, projects: [], repositories: [], folders: [], workspaces: [],
    conversations: [], bindings: [], selectedProjectId: null, selectedWorkspaceId: null, selectedConversationId: null };
  const navigation = { current: 0 };
  const opened: string[] = [];
  const client = {
    openMainAgent: async () => "main",
    getDesktopState: async () => catalog,
    async querySessions(query: SessionQuery) {
      const id = query.ids![0];
      if (id === "gone") throw new Error("gone");
      return {
        conversations: [{ id, title: id, project_id: null, workspace_id: null, created_at: "", updated_at: "" }],
        bindings: [{ conversation_id: id, daemon_session_id: id, state: "running" as const, created_at: "" }],
        sessions: [],
      };
    },
  };
  const open = (id: string) => navigateToSession(navigation, client, id === "main" ? "main" : { id, catalog }, result => opened.push(result));
  await Promise.all([open("A"), open("B")]);
  assert.deepEqual(opened, ["B"]);
  await Promise.all([open("gone"), open("main")]);
  assert.deepEqual(opened, ["B", "main"]);
  const pending = open("main");
  navigation.current++;
  await pending;
  assert.deepEqual(opened, ["B", "main"]);
  await assert.rejects(open("gone"), /gone/);
});

test("loaded pages survive polling beyond 200 rows and viewport changes", async () => {
  const dom = new JSDOM("<div id='root'></div>");
  const values = {window:dom.window, document:dom.window.document, IS_REACT_ACT_ENVIRONMENT:true};
  const old = Object.fromEntries(Object.keys(values).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for (const [key,value] of Object.entries(values)) Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
  let poll: () => void = () => {};
  dom.window.setInterval = ((fn: () => void) => {poll=fn;return 1;}) as typeof dom.window.setInterval;
  dom.window.clearInterval = () => {};
  const calls: SessionQuery[] = [];
  let fail = false;
  let failNextWorkspaceRead = false;
  let pauseNextWorkspaceRead: Promise<void> | undefined;
  let online: boolean | undefined;
  const api = {querySessions: async (query: SessionQuery) => {
    calls.push(query);
    if (query.workspaceId === "w" && pauseNextWorkspaceRead) {
      const gate = pauseNextWorkspaceRead;
      pauseNextWorkspaceRead = undefined;
      await gate;
    } else if (query.workspaceId === "w" && failNextWorkspaceRead) {
      failNextWorkspaceRead = false;
      throw new Error("workspace refresh failed");
    }
    if (fail) throw new Error("daemon offline");
    const from = Number(query.cursor ?? 0), end = Math.min(from+(query.limit ?? 20),250);
    return {bindings:[],sessions:[],conversations:query.workspaceId === "w" ? Array.from({length:end-from},(_,i)=>({id:String(from+i),title:String(from+i),project_id:null,workspace_id:"w",created_at:"2026-11-13",updated_at:"2026-11-13"})) : [], nextCursor: query.workspaceId === "w" && end<250 ? String(end) : undefined};
  }} satisfies Pick<ClientApi, "querySessions">;
  let view!: ReturnType<typeof useSessionPages>;
  function Harness({ids}: {ids:string[]}) { view=useSessionPages({client:api,enabled:true,active:true,activity:false,channel:"pinned",workspaces:ids,onPage:()=>{},onConnection:value=>{online=value;}}); return null; }
  const root=createRoot(document.querySelector("#root")!);
  try {
    await act(async()=>root.render(<Harness ids={["w"]}/>));
    for(let i=0;i<11;i++) await act(async()=>view.loadMore("w"));
    assert.equal(view.ids("w")?.length,240);
    await act(async()=>poll());
    assert.equal(view.ids("w")?.length,240,"poll must not rewind to 200");
    await act(async()=>root.render(<Harness ids={["w","new-visible"]}/>));
    assert.equal(view.ids("w")?.length,240,"viewport changes must retain expanded pages");
    assert.ok(calls.every(call=>(call.limit ?? 0)<=200));
    assert.equal(online,true);
    // A poll already in flight may hold pre-drop positions. A save must get a
    // fresh workspace page even when the poll is still busy.
    let release!: () => void;
    pauseNextWorkspaceRead = new Promise<void>(resolve => { release = resolve; });
    await act(async () => poll());
    failNextWorkspaceRead = true;
    const before = calls.filter(call => call.workspaceId === "w" && !call.cursor).length;
    await act(async () => {
      const saved = view.refreshWorkspace("w", ["1", "0"]);
      release();
      await saved;
    });
    assert.equal(calls.filter(call => call.workspaceId === "w" && !call.cursor).length, before + 1);
    assert.equal(view.ids("w")?.length, 240);
    assert.deepEqual(view.savedOrder("w"), ["1", "0"], "an older poll and a failed refresh must preserve the saved order");
    await act(async () => view.refreshWorkspace("new-visible"));
    assert.deepEqual(view.savedOrder("w"), ["1", "0"], "another workspace cannot confirm this reorder");
    await act(async () => view.loadMore("w"));
    assert.deepEqual(view.savedOrder("w"), ["1", "0"], "loading a later page cannot confirm the first page");
    await act(async () => view.refreshWorkspace("w"));
    assert.equal(view.savedOrder("w"), undefined, "a fresh workspace page restores server ordering");
    fail=true;
    await act(async()=>view.refresh());
    assert.equal(online,false);
    fail=false;
    await act(async()=>view.refresh());
    assert.equal(online,true);
  } finally {
    await act(async()=>root.unmount());dom.window.close();
    for (const key of Object.keys(values)) { const descriptor=old[key]; if(descriptor) Object.defineProperty(globalThis,key,descriptor); else Reflect.deleteProperty(globalThis,key); }
  }
});

test("page updates preserve user-defined workspace ordering",()=>{
  const conversation=(id:string,position:number)=>({id,title:id,project_id:null,workspace_id:"w",workspace_position:position,created_at:"2026-11-13",updated_at:"2026-11-13"});
  const state:DesktopState={projects:[],repositories:[],folders:[],workspaces:[],conversations:[conversation("a",1),conversation("b",2)],bindings:[],selectedProjectId:null,selectedWorkspaceId:null,selectedConversationId:null};
  const next=mergeSessionPage(state,{conversations:[conversation("b",0)],bindings:[],sessions:[]});
  assert.deepEqual(next.conversations.map(row=>row.id),["b","a"]);
});

test("a session outside the paged state is fetched by id before it is opened", async () => {
  const state: DesktopState = {sessionQueryVersion:1,projects:[],repositories:[],folders:[],workspaces:[],conversations:[],bindings:[],selectedProjectId:null,selectedWorkspaceId:null,selectedConversationId:null};
  const row = {id:"bound",title:"Shared",project_id:"p",workspace_id:"w",created_at:"2026-11-13",updated_at:"2026-11-13"};
  const binding = {conversation_id:"bound",daemon_session_id:"bound",state:"running" as const,created_at:"2026-11-13"};
  const calls: SessionQuery[] = [];
  const querySessions = async (query: SessionQuery) => { calls.push(query); return {conversations:[row],bindings:[binding],sessions:[]}; };

  const loaded = await loadSessionIntoState(state, "bound", querySessions);
  assert.deepEqual(calls, [{ids:["bound"],limit:1}]);
  assert.deepEqual(loaded.state.conversations.map(item=>item.id), ["bound"]);
  assert.deepEqual(loaded.state.bindings.map(item=>item.daemon_session_id), ["bound"]);
  assert.ok(loaded.page);

  const known = await loadSessionIntoState(loaded.state, "bound", querySessions);
  assert.equal(known.page, null);
  assert.equal(known.state, loaded.state);
  const missing = await loadSessionIntoState(state, "gone", async () => ({conversations:[],bindings:[],sessions:[]}));
  assert.ok(missing.page, "a missing session is still queried");
  assert.deepEqual(missing.state.bindings, []);
  const unpaged = await loadSessionIntoState({...state, sessionQueryVersion: undefined}, "bound", querySessions);
  assert.equal(unpaged.page, null);
  assert.equal(calls.length, 1, "known sessions and unpaged daemons need no extra query");

  const archived = mergeCatalogStructure(loaded.state, state);
  assert.deepEqual(archived.conversations, []);
  const restored = await loadSessionIntoState(archived, "bound", querySessions);
  assert.deepEqual(restored.state.conversations, [row], "a retained binding alone cannot open a restored session");
});
