import { installDialogMethods } from "./support/dialog";
import { ModelFavoritesProvider } from "../src/modelFavorites";
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import fs from "node:fs";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { markUpdate } from "../src/machineUpdates";
import { UpdateSettings } from "../src/UpdateSettings";
import { bindClientGeneration } from "../shared/bindClientGeneration";
import { SettingsPage } from "../src/SettingsPage";
import { ClientContext } from "../src/ClientContext";
import type { ClientApi } from "../shared/clientTypes";
import { parseUpdateRequest, parseUpdateStatus, type UpdateStatus } from "../shared/updates";

const status: UpdateStatus = { component: "daemon", version: "0.0.4-dev.29", commit: "abc", custom: false, channel: "development", checked_at: new Date().toISOString(), phase: "idle" };

test("settings select model hosts independently and run an update from one fixed action", async () => {
  const dom = new JSDOM('<div id="root"></div>', {url: "https://zotigo.test"});
  installDialogMethods(dom);
  const globals = {window: dom.window, document: dom.window.document, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true};
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, {value, configurable:true});
  const hosts = [{id:"local",name:"Local",baseUrl:"http://localhost:8766",hasToken:true}, {id:"remote",name:"Remote",baseUrl:"https://remote.test",hasToken:true}];
  const favoriteHosts: (string | undefined)[] = [];
  const modelHosts: Array<string | undefined> = [];
  const updates: Array<[string, string, string | undefined]> = [];
  let prepared = false;
  let applied = false;
  let remoteProfiles = [{name: "remote-api", provider: "openai", model: "test-model"}];
  const api = {
    listHosts: async () => hosts,
    getAgents: async (host?: string) => {favoriteHosts.push(host); return {agents:[]};},
    getDesktopState: async () => ({workspaces:[]}),
    getProfiles: async (_cwd: unknown, _scope: unknown, hostId?: string) => ({profiles:hostId === "remote" ? remoteProfiles : []}),
    getModelSettings: async (hostId?: string) => {modelHosts.push(hostId); return {revision:"r",default_profile:"",profiles:hostId === "remote" ? remoteProfiles : []};},
    updateModelSettings: async (change: {action:string}, hostId: string) => {
      assert.equal(hostId, "remote"); assert.equal(change.action, "delete");
      remoteProfiles = [];
      return {revision:"r2",default_profile:"",profiles:[]};
    },
    setActiveHost: async () => {throw new Error("Settings must not switch the workbench host");},
    updateComponent: async (target: string, action: string, _channel?: string, hostId?: string) => {
      updates.push([target,action,hostId]);
      if (hostId !== "remote") return status;
      if (action === "prepare") {prepared = true; return {...status,phase:"preparing",target:{version:"1.0.0",commit:"next"}};}
      if (action === "apply") {applied = true; return {...status,version:"1.0.0",phase:"completed"};}
      return {...status, phase:applied ? "completed" : prepared ? "ready" : "idle", ...(applied ? {} : {target:{version:"1.0.0",commit:"next"}})};
    },
  } as unknown as ClientApi;
  const root = createRoot(document.getElementById("root")!);
  // UpdateSettings waits and polls with the global setTimeout (2000ms); the mocked clock is enabled before the first
  // render so every product timer in this test is created and cleared on the same clock.
  mock.timers.enable({ apis: ["setTimeout"] });
  let workbenchCurrent = true;
  const workbenchApi = bindClientGeneration(api, () => workbenchCurrent);
  const render = (visibleHosts = hosts) => root.render(<ClientContext.Provider value={{api:workbenchApi,kind:"desktop"}}><ModelFavoritesProvider host="local"><SettingsPage updateApi={api} hosts={visibleHosts} initialPage="models" hostName="Outside selection" onSync={()=>{}} syncing={false} syncStatus="" syncError="" translationLanguage="en" onTranslationLanguageChange={()=>{}} translationProfile="" onTranslationProfileChange={()=>{}} thinkingDisplay="expanded" onThinkingDisplayChange={()=>{}} onManageHosts={()=>{}} onBack={()=>{}}/></ModelFavoritesProvider></ClientContext.Provider>);
  try {
    await act(async () => render());
    assert.deepEqual(modelHosts,["local"]);
    assert.deepEqual([...document.querySelectorAll("nav button")].map(b=>b.textContent), ["General","Models","Usage","Archive management","Versions and updates"]);
    const picker = document.querySelector<HTMLSelectElement>('[aria-label="Host to configure"]')!;
    await act(async () => {picker.value="remote";picker.dispatchEvent(new dom.window.Event("change",{bubbles:true}));});
    assert.deepEqual(modelHosts,["local","remote"]);
    assert.deepEqual(favoriteHosts,[undefined,"remote"]);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent==="Add model")!.click());
    assert.equal(picker.disabled,true,"finish or cancel a model draft before switching its destination");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent==="Cancel")!.click());
    assert.equal(picker.disabled,false);
    const favoriteOptions = () => [...document.querySelectorAll<HTMLOptionElement>(".settings-favorite-fields option")].map(option => option.value);
    assert.ok(favoriteOptions().includes("remote-api"));
    await act(async () => document.querySelector<HTMLButtonElement>(".model-settings-row button:last-child")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>("dialog[open] .dialog-submit.destructive")!.click());
    assert.ok(!favoriteOptions().includes("remote-api"));
    assert.deepEqual(favoriteHosts,[undefined,"remote"], "refreshing API profiles must not reload the agent catalog");
    await act(async () => render([hosts[0]]));
    assert.equal(document.querySelectorAll(".model-settings").length, 1, "switching hosts must replace the previous host form");
    assert.equal(picker.value,"local","removing the configured host falls back to the local host");
    await act(async () => render([...hosts,{id:"new",name:"New host",baseUrl:"https://new.test",hasToken:false}]));
    assert.equal(picker.options.length,3,"host management changes are reflected without reopening settings");
    await act(async () => render());
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("nav button")].find(b => b.textContent === "Versions and updates")!.click());
    const targetPicker = document.querySelector<HTMLSelectElement>('[aria-label="Update target"]')!;
    assert.equal(targetPicker.options.length,2);
    await act(async()=>{targetPicker.value="remote";targetPicker.dispatchEvent(new dom.window.Event("change",{bubbles:true}));});
    assert.equal(document.querySelectorAll(".settings-section")[2].parentElement!.hidden,false);
    assert.equal(document.querySelectorAll(".settings-section")[0].parentElement!.hidden,true);
    const cards = document.querySelectorAll(".settings-section");
    assert.equal(cards.length,3);
    assert.ok([...cards].every(card=>card.querySelectorAll("button").length===1));
    const updateButton = cards[2].querySelector("button")!;
    assert.equal(updateButton.textContent,"Update now");
    await act(async () => updateButton.click());
    assert.equal(updateButton.disabled,true);
    await act(async () => (document.querySelectorAll("nav button")[1] as HTMLButtonElement).click());
    assert.ok(document.querySelector("#favorite-models-heading"));
    assert.equal(document.querySelector('[aria-label="Update target"]'), null);
    workbenchCurrent = false; // Switching the workbench host invalidates its API, not the explicit update destination.
    await act(async () => {mock.timers.tick(2200); await new Promise(resolve=>setImmediate(resolve));});
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("nav button")].find(b => b.textContent === "Versions and updates")!.click());
    assert.ok(applied);
    assert.deepEqual(updates.filter(([,action])=>action==="prepare" || action==="apply"),[["daemon","prepare","remote"],["daemon","apply","remote"]]);
    assert.equal(document.querySelectorAll(".settings-section")[2].querySelector("button")!.textContent,"Check for updates");
  } finally {
    mock.timers.reset();
    await act(async()=>root.unmount());
    for(const [key,descriptor] of Object.entries(previous)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);}
    dom.window.close();
  }
});

test("published UI manifest matches its version and unsupported RPC inputs fail", () => {
  const manifest = JSON.parse(fs.readFileSync("update.json", "utf8"));
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  assert.equal(manifest.version, pkg.version);
  if (process.env.GITHUB_REF?.startsWith("refs/tags/v")) assert.equal(process.env.GITHUB_REF.slice("refs/tags/v".length), manifest.version);
  assert.equal(manifest.update_protocol, 1);
  assert.throws(() => parseUpdateRequest("shell", "stable"));
  assert.throws(() => parseUpdateRequest("channel", "master"));
  assert.throws(() => parseUpdateRequest({ toString: () => "apply" }));
  assert.throws(() => parseUpdateStatus({ ...status, phase: "unknown" }));
});

test("channels are per component, changing one only checks releases, and old host responses cannot replace the new host", async () => {
  const dom = new JSDOM('<div id="root"></div>', {url: "https://zotigo.test"});
  const globals = {window: dom.window, document: dom.window.document, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true};
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const calls: Array<[string, string, string | undefined, string | undefined]> = [];
  let pending: ((s: UpdateStatus) => void) | undefined;
  let deferStatus = false;
  const api = { updateComponent: async (target: string, action: string, channel?: string, hostId?: string) => {
    calls.push([target, action, channel, hostId]);
    if (deferStatus && target === "daemon") return new Promise<UpdateStatus>(resolve => { pending = resolve; });
    return { ...status, component: target === "client" ? "desktop" : "daemon", channel: channel ?? "development", phase: action === "status" ? "completed" : "idle", checked_at: action === "status" ? new Date(0).toISOString() : status.checked_at };
  }} as unknown as ClientApi;
  const root = createRoot(document.getElementById("root")!);
  const render = (host: string, client = api) => root.render(<ClientContext.Provider value={{api: client, kind: "desktop"}}><UpdateSettings api={client} hosts={[{id:"local",name:"Local",baseUrl:"http://localhost:8766",hasToken:true},{id:host,name:host,baseUrl:"http://remote:8766",hasToken:true}]}/></ClientContext.Provider>);
  try {
    await act(async () => render("remote-a"));
    assert.match(document.body.textContent!, /Daemon · remote-a/);
    assert.match(document.body.textContent!, /Daemon · This computer/);
    assert.equal(document.querySelectorAll("section").length, 3);
    assert.ok([...document.querySelectorAll("section")].every(section => section.querySelectorAll("button").length === 1));
    assert.ok(calls.some(([target, action]) => target === "client" && action === "check"), "a completed update must not disable future checks");
    assert.ok(calls.some(([target, action]) => target === "daemon" && action === "check"));
    const targetPicker = document.querySelector<HTMLSelectElement>('[aria-label="Update target"]')!;
    await act(async()=>{targetPicker.value="local";targetPicker.dispatchEvent(new dom.window.Event("change",{bubbles:true}));});
    const select = document.querySelectorAll("select")[1];
    await act(async () => { select.value = "stable"; select.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    assert.deepEqual(calls.slice(-3), [["daemon", "channel", "stable", "local"], ["daemon", "check", undefined, "local"], ["daemon", "status", undefined, "local"]]);
    assert.ok(!calls.some(([, action]) => action === "prepare" || action === "apply"));
    deferStatus = true;
    await act(async () => render("remote-b"));
    assert.ok(pending);
    const nextApi = { updateComponent: async () => ({...status, version: "9.0.0", channel: "stable"}) } as unknown as ClientApi;
    await act(async () => render("remote-c", nextApi));
    await act(async () => pending!({...status, version: "stale-version"}));
    assert.match(document.body.textContent!, /9.0.0/);
    assert.doesNotMatch(document.body.textContent!, /stale-version/);
    const readyApi = { updateComponent: async (target: string, action: string) => {
      calls.push([target, action, undefined, undefined]);
      return {...status, component: target === "client" ? "desktop" : "daemon", phase: "ready", target: {version: "9.0.1", commit: "next"}};
    }} as unknown as ClientApi;
    await act(async () => render("remote-c", readyApi));
    const veto = (event: Event) => event.preventDefault();
    window.addEventListener("zotigo:before-update", veto);
    let confirmations = 0;
    window.confirm = () => { confirmations++; return false; };
    const restart = document.querySelectorAll("section button")[1] as HTMLButtonElement;
    await act(async () => restart.click());
    assert.equal(confirmations, 1, "unsaved work must require confirmation before restarting");
    assert.ok(!calls.some(([, action]) => action === "apply"));
    window.confirm = () => { confirmations++; return true; };
    await act(async () => restart.click());
    assert.equal(confirmations, 2);
    assert.ok(calls.some(([target, action]) => target === "client" && action === "apply"));
    window.removeEventListener("zotigo:before-update", veto);
    const offlineApi = {updateComponent: async()=>{throw new Error("fetch failed");}} as unknown as ClientApi;
    await act(async()=>render("offline",offlineApi));
    assert.match(document.body.textContent!,/Unable to read update status/);
    assert.doesNotMatch(document.body.textContent!,/Older installations|manual upgrade/);

  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    dom.window.close();
  }
});


test("reopening updates preserves a running job's terminal state and clears connection errors after refresh",async()=>{
  const dom=new JSDOM('<div id="root"></div>',{url:"https://zotigo.test"});
  const globals={window:dom.window,document:dom.window.document,Event:dom.window.Event,IS_REACT_ACT_ENVIRONMENT:true};
  const previous=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,configurable:true});
  const root=createRoot(document.getElementById("root")!);
  let hosts=[{id:"local",name:"Local",baseUrl:"http://localhost:8766",hasToken:false}];
  const calls:string[]=[];let offline=false;
  const api={updateComponent:async(target:string,action:string)=>{
    calls.push(`${target}:${action}`);
    if(offline && target==="daemon")throw new Error("connection refused");
    return {...status,phase:"completed",checked_at:new Date(0).toISOString(),target:{version:"next",commit:"next"}};
  }} as unknown as ClientApi;
  const render=()=>root.render(<ClientContext.Provider value={{api,kind:"desktop"}}><UpdateSettings hosts={hosts} api={api}/></ClientContext.Provider>);
  try{
    markUpdate("daemon:local",true);markUpdate("client:client",true);
    await act(async()=>render());
    assert.deepEqual(calls,["daemon:status","client:status"],"mount must not reset completed to idle via check while an update owns it");
    await act(async()=>root.render(null));
    offline=true;await act(async()=>render());
    assert.match(document.body.textContent!,/connection refused/);
    offline=false;
    await act(async()=>{markUpdate("daemon:local",false);markUpdate("client:client",false);});
    assert.doesNotMatch(document.body.textContent!,/connection refused/);
    const all=[...document.querySelectorAll<HTMLButtonElement>("button")].find(button=>button.textContent==="Update all")!;
    assert.equal(all.disabled,false,"successful refresh must allow retry after a temporary outage");
    // A failed manual status retry must also recover on the next successful read.
    await act(async()=>root.render(null));
    offline=true;
    await act(async()=>render());
    const retry=[...document.querySelectorAll("section button")].find(b=>b.textContent==="Check for updates") as HTMLButtonElement;
    const before=calls.length;
    await act(async()=>retry.click());
    assert.equal(calls[before],"daemon:status");
    assert.match(document.body.textContent!,/connection refused/);
    offline=false;
    await act(async()=>{markUpdate("daemon:local",true);});
    await act(async()=>{markUpdate("daemon:local",false);});
    assert.doesNotMatch(document.body.textContent!,/connection refused/);
    hosts=[{...hosts[0],baseUrl:"https://remote.example:8766"}];
    await act(async()=>render());
    const picker=document.querySelector<HTMLSelectElement>('[aria-label="Update target"]')!;
    assert.deepEqual([...picker.options].map(option=>option.textContent),["This computer","Default daemon"]);
    const visibleSections=()=>[...document.querySelectorAll("section")].filter(section=>!section.closest("[hidden]"));
    assert.equal(visibleSections().length,1);
    assert.match(visibleSections()[0].textContent!,/Desktop/);
    await act(async()=>{picker.value="daemon:local";picker.dispatchEvent(new dom.window.Event("change",{bubbles:true}));});
    assert.equal(visibleSections().length,1);
    assert.match(visibleSections()[0].textContent!,/Daemon.*Default daemon/);

  } finally {
    await act(async()=>root.unmount());markUpdate("daemon:local",false);markUpdate("client:client",false);
    for(const [key,descriptor] of Object.entries(previous)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);}
    dom.window.close();
  }
});

for (const changed of [false, true]) test("single-card prepare handles 409 and " +
  (changed ? "rejects a different target" : "applies after acknowledgement"),async()=>{
  const dom=new JSDOM('<div id="root"></div>',{url:"https://zotigo.test"});
  const globals={window:dom.window,document:dom.window.document,Event:dom.window.Event,IS_REACT_ACT_ENVIRONMENT:true};
  const previous=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{value,configurable:true});
  const root=createRoot(document.getElementById("root")!);
  const hosts=[{id:"remote",name:"Remote",baseUrl:"https://remote.example:8766",hasToken:true}];
  let daemonState:UpdateStatus={...status,component:"daemon",phase:"idle",target:{version:"1.0.1",commit:"new"},checked_at:new Date().toISOString()};
  let acknowledged=false;
  const api={updateComponent:async(target:string,action:string,_channel?:string,_hostId?:string,interrupt?:boolean)=>{
    if(target!=="daemon") return {...status,component:"desktop",phase:"idle",checked_at:new Date().toISOString()};
    if(action==="prepare"){
      daemonState={...daemonState,phase:"ready"};
      return daemonState;
    }
    if(action==="apply"){
      if(!interrupt){
        // Listener appeared right after prepare finished, before auto-apply landed.
        daemonState={...daemonState,affected_background_tasks:[{session_id:"s9",item_id:"exec-late",session_title:"Fresh watcher"}]};
        if (changed) daemonState.target = {version:"1.0.2",commit:"other"};
        throw new Error("background_tasks_active: confirm interrupt_background_tasks");
      }
      acknowledged=true;
      daemonState={...daemonState,phase:"completed",version:"1.0.1",commit:"new",target:undefined,affected_background_tasks:undefined};
      return daemonState;
    }
    return daemonState;
  }} as unknown as ClientApi;

  try{
    await act(async()=>root.render(<ClientContext.Provider value={{api,kind:"desktop"}}><UpdateSettings hosts={hosts} api={api}/></ClientContext.Provider>));
    // Switch target dropdown to Remote daemon
    const picker=document.querySelector<HTMLSelectElement>('[aria-label="Update target"]')!;
    await act(async()=>{picker.value="remote";picker.dispatchEvent(new dom.window.Event("change",{bubbles:true}));});

    // Click single-card "Update now" (triggers prepare -> auto-apply -> 409 -> confirmation dialog)
    const visibleSection=[...document.querySelectorAll("section")].find(section=>!section.closest("[hidden]"))!;
    const updateBtn=[...visibleSection.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent==="Update now")!;
    await act(async()=>{updateBtn.click();});

    // Confirmation dialog must appear with the newly detected watcher and NO raw error alert.
    const dialog=visibleSection.querySelector('[role="alertdialog"]');
    if (changed) {
      assert.equal(dialog,null);
      assert.match(visibleSection.textContent!,/selected commit changed/);
      assert.equal(acknowledged,false);
      return;
    }
    assert.ok(dialog,"expected confirmation dialog after prepare auto-apply 409");
    assert.match(dialog!.textContent!,/Fresh watcher/);
    assert.equal(visibleSection.querySelector('[role="alert"]'),null);

    // Click "Upgrade and interrupt" -> applies with the acknowledgement and completes.
    const confirmBtn=[...dialog!.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent==="Upgrade and interrupt")!;
    await act(async()=>{confirmBtn.click();});
    assert.equal(acknowledged,true);
    assert.equal(visibleSection.querySelector('[role="alertdialog"]'),null);
  } finally {
    await act(async()=>root.unmount());markUpdate("daemon:remote",false);
    for(const [key,descriptor] of Object.entries(previous)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);}
    dom.window.close();
  }
});

test("a typed client branch checks a pinned local daemon without installing or changing remote hosts", async () => {
  const dom = new JSDOM('<div id="root"></div>', {url:"https://zotigo.test"});
  const globals = {window:dom.window, document:dom.window.document, Event:dom.window.Event, IS_REACT_ACT_ENVIRONMENT:true};
  const saved = Object.keys(globals).map(key => [key,Object.getOwnPropertyDescriptor(globalThis,key)] as const);
  for (const [key,value] of Object.entries(globals)) Object.defineProperty(globalThis,key,{value,configurable:true});
  const root = createRoot(document.getElementById("root")!);
  const hosts = [{id:"local",name:"Local",baseUrl:"http://localhost:8766",hasToken:true},{id:"remote",name:"Remote",baseUrl:"https://remote.test",hasToken:true}];
  let refusePair = false;
  const sources: string[] = [];
  const calls: string[] = [];
  const states = new Map<string,UpdateStatus>();
  const api = {updateComponent: async (target,action,channel,hostId) => {
    calls.push(action);
    const key = hostId ?? target;
    const item: UpdateStatus = states.get(key) ?? {...status, branch_updates:true, component:target==="client"?"desktop":"daemon"};

    if (action === "channel" && channel) {
      sources.push(key + ":" + channel);
      if (key === "local" && refusePair) throw new Error("busy local daemon");
      item.channel = channel;
    }
    if (action === "check") {
      item.checked_ref = "a".repeat(40);
      item.daemon_commit = "b".repeat(40);
      item.target = {version:item.version,commit:target==="client"?item.checked_ref:item.daemon_commit};
    }
    states.set(key,item);
    return {...item};
  }} as ClientApi;
  async function select(label:string,value:string) {
    const picker = document.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
    await act(async()=>{ picker.value=value; picker.dispatchEvent(new Event("change",{bubbles:true})); });
  }
  // React DOM was loaded before this test installed its document.
  Object.assign(dom.window.HTMLInputElement.prototype, { attachEvent() {}, detachEvent() {} });
  const field = () => document.querySelector<HTMLInputElement>(".update-branch-name")!;
  const submit = () => document.querySelector<HTMLButtonElement>(".update-branch button[type=submit]")!;
  async function typeBranch(name: string) {
    await act(async () => {
      field().value = name;
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  try {
    await act(async()=>root.render(<ClientContext.Provider value={{api,kind:"desktop"}}><UpdateSettings hosts={hosts} api={api}/></ClientContext.Provider>));
    await select("Desktop · this computer · Update channel","git");
    assert.equal(submit().disabled, true);
    await typeBranch("https://example.org/sample");
    assert.equal(field().getAttribute("aria-invalid"), "true");
    assert.equal(submit().disabled, true);
    await typeBranch("  topic/ui  ");
    assert.equal(submit().disabled, false);
    assert.ok(!calls.includes("branches"));
    assert.deepEqual(sources,[]);
    await act(async()=>submit().click());
    assert.deepEqual(sources,["client:branch:topic/ui","local:paired:topic/ui"]);
    assert.ok(!calls.some(action=>action==="prepare" || action==="apply"));
    assert.match(document.body.textContent!,/aaaaaaaaaaaa/);
    assert.match(document.body.textContent!,/bbbbbbbbbbbb/);
    assert.match(document.body.textContent!,/Use Update all/);
    await select("Desktop · this computer · Update channel","change");
    assert.equal(field().value, "topic/ui");
    await typeBranch("fix/new-name");
    await act(async()=>field().dispatchEvent(new dom.window.KeyboardEvent("keydown", {key: "Escape", bubbles: true})));
    assert.equal(field(), null);
    assert.equal(sources.length, 2);
    await select("Desktop · this computer · Update channel","development");
    assert.deepEqual(sources.slice(-2),["client:development","local:development"]);
    refusePair = true;
    await select("Desktop · this computer · Update channel","git");
    await typeBranch("topic/ui");
    await act(async()=>submit().click());
    assert.match(document.body.textContent!, /busy local daemon/);
  } finally {
    await act(async()=>root.unmount());
    for (const [key,descriptor] of saved) if (descriptor) Object.defineProperty(globalThis,key,descriptor); else Reflect.deleteProperty(globalThis,key);
    dom.window.close();
  }
});

test("branch wire formats exclude refspecs and untrusted repositories", () => {
  for (const value of ["branch:--help","branch:../foo","branch:a:b","branch:foo/*","paired:","branch:https://host/repo"])
    assert.throws(()=>parseUpdateRequest("channel",value));
  assert.equal(parseUpdateRequest("channel","branch:topic/ui").channel,"branch:topic/ui");
  assert.throws(()=>parseUpdateStatus({...status,branches:["bad ref"]}));
  assert.throws(()=>parseUpdateStatus({...status,channel:"branch:test",target:{version:"1.0.0",commit:"HEAD"}}));
});
