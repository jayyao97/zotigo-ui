import { installDialogMethods } from "./support/dialog";
import { dom } from "./support/domBeforeReact";
import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ModelSettings } from "../src/ModelSettings";
import { ClientContext } from "../src/ClientContext";
import type { ClientApi } from "../shared/clientTypes";
import { profileLabel, parseModelSettingsChange, type ModelSettingsChange, type ModelSettings as Settings } from "../shared/modelSettings";

test("model settings retain keys by default, explicitly clear them, test drafts and keep failed drafts", async()=>{
  const settings:Settings={supports_display_name:true,web_search:{provider:"deepseek",has_tavily_key:true,has_deepseek_key:true},revision:"revision-1",defaults:{context_window:200000,max_output_tokens:120000},default_profile:"gpt-5.6-sol",profiles:[{name:"gpt-5.6-sol",provider:"deepseek",model:"example",base_url:"",thinking_level:"",context_window:0,max_output_tokens:null,mode:"",has_api_key:true}]};
  const changes:ModelSettingsChange[]=[];let tested=0;let fail=false;
  const api={getModelSettings:async(host?:string)=>{assert.equal(host,"selected-host");return settings;},updateModelSettings:async(change:ModelSettingsChange,host?:string)=>{assert.equal(host,"selected-host");changes.push(change);if(fail)throw new Error("conflict");return settings;},testModelSettings:async(_change:ModelSettingsChange,host?:string)=>{assert.equal(host,"selected-host");tested++;return {ok:true};}} as unknown as ClientApi;
  document.body.innerHTML='<div id="root"></div>';
  const root=createRoot(document.getElementById("root")!);
  const click=async(text:string)=>{const button=[...document.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent===text);assert.ok(button,`missing ${text}`);await act(async()=>button.click());};
  try {
    await act(async()=>root.render(<ClientContext.Provider value={{api,kind:"web"}}><ModelSettings hostId="selected-host"/></ClientContext.Provider>));
    const search = document.querySelector<HTMLSelectElement>("form select")!;
    assert.equal(search.value,"deepseek");
    const keys = () => [...document.querySelectorAll<HTMLInputElement>(".model-search-settings input[type=password]")].map(input => input.getAttribute("aria-label"));
    // Only the provider in use shows its key, and nothing waits to be saved.
    assert.deepEqual(keys(), ["DeepSeek API key"]);
    assert.equal(document.querySelector(".model-search-settings button[type=submit]"), null);
    // Enter in the only password field submits the form even with Save hidden.
    const searchForm = document.querySelector<HTMLFormElement>(".model-search-settings form")!;
    await act(async()=>searchForm.requestSubmit());
    assert.equal(changes.length, 0, "an unchanged form is not saved");
    const deepSeekKey = document.querySelector<HTMLInputElement>('[aria-label="DeepSeek API key"]')!;
    await act(async()=>{
      deepSeekKey.focus();
      // The prototype setter bypasses React's value tracker, as typing does.
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,"value")!.set!.call(deepSeekKey,"new-key");
      deepSeekKey.dispatchEvent(new dom.window.Event("input",{bubbles:true}));
    });
    await act(async()=>searchForm.requestSubmit());
    assert.deepEqual(changes.shift(),{revision:"revision-1",action:"web_search",web_search:{provider:"deepseek",deepseek_key:"new-key"}}, "a changed form still saves on Enter");
    assert.equal(document.querySelector(".model-search-settings button[type=submit]"), null);
    const clearDeepSeek = document.querySelector<HTMLButtonElement>('[aria-label="Clear saved DeepSeek API key"]');
    assert.ok(clearDeepSeek);
    await act(async()=>clearDeepSeek.click());
    assert.equal(document.querySelector<HTMLInputElement>('[aria-label="DeepSeek API key"]')!.disabled, true);
    assert.match(document.querySelector(".model-search-settings")!.textContent!, /removed when you save/);
    await act(async()=>{ search.value="tavily"; search.dispatchEvent(new dom.window.Event("change",{bubbles:true})); });
    // The pending clear stays visible after switching away from DeepSeek.
    assert.deepEqual(keys(), ["Tavily API key", "DeepSeek API key"]);
    await click("Save");
    assert.deepEqual(changes.shift(),{revision:"revision-1",action:"web_search",web_search:{provider:"tavily",deepseek_key:""}});
    assert.equal(document.querySelector(".model-search-settings button[type=submit]"), null, "a successful save resets the draft even if the host returns the same revision");
    assert.deepEqual(keys(), ["DeepSeek API key"], "the host still reports DeepSeek, so its key is shown again");
    // The host name is shown by the settings page header around this panel.
    await click("Edit");
    assert.equal(document.querySelector<HTMLSelectElement>("form select")!.value,"deepseek");
    assert.equal(document.querySelector<HTMLInputElement>("form input")!.value,"gpt-5.6-sol");
    assert.equal(document.querySelector<HTMLInputElement>('input[type=password]')!.value,"");
    assert.match(document.body.textContent!,/200,000/);
    assert.match(document.body.textContent!,/120,000/);
    const displayName = document.querySelector<HTMLInputElement>('input[placeholder="gpt-5.6-sol"]')!;
    assert.equal(document.querySelector<HTMLInputElement>("form input")!.disabled, true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(displayName, "工作模型");
      displayName.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    const limits=[...document.querySelectorAll<HTMLInputElement>('input[type=number]')];
    assert.equal(limits[0].value, "");assert.equal(limits[0].placeholder,"200,000");
    assert.equal(limits[1].value, "");assert.equal(limits[1].placeholder,"120,000");
    await click("Test connection");assert.equal(tested,1);assert.match(document.body.textContent!,/test passed/);assert.equal(changes.length,0);
    await click("Save");assert.equal(changes[0].api_key,undefined);assert.equal(changes[0].revision,"revision-1");
    const saved = parseModelSettingsChange(changes[0]);
    assert.equal(saved.profile.name, "gpt-5.6-sol");
    assert.equal(saved.profile.display_name, "工作模型");
    assert.equal(parseModelSettingsChange({...saved, profile:{...saved.profile, display_name:""}}).profile.display_name, "");
    await click("Edit");await act(async()=>document.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    await click("Save");assert.equal(changes[1].api_key,"");
    await click("Edit");fail=true;await click("Save");assert.ok(document.querySelector("form"));assert.match(document.querySelector('[role=alert]')!.textContent!,/conflict/);
    await click("Cancel");await click("Add model");assert.equal(document.querySelector<HTMLInputElement>("form input")!.disabled,false);
  } finally {
    await act(async()=>root.unmount());
  }
});

test("model deletion confirms the selected profile and keeps failed requests in the dialog", async () => {
  installDialogMethods(dom);
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById("root")!);
  const profile = { name: "primary", provider: "openai", model: "example", base_url: "", thinking_level: "", context_window: 0, max_output_tokens: null, mode: "", has_api_key: true };
  const target = { ...profile, name: "secondary" };
  const settings: Settings = {
    revision: "r1", default_profile: profile.name, profiles: [profile, target],
    web_search: { provider: "deepseek", has_tavily_key: false, has_deepseek_key: true },
  };
  const changes: ModelSettingsChange[] = [];
  let rejectDelete!: (error: Error) => void;
  const api = {
    getModelSettings: async () => settings,
    updateModelSettings: async (change: ModelSettingsChange) => {
      changes.push(change);
      if (changes.length === 1) return new Promise<Settings>((_, reject) => { rejectDelete = reject; });
      return { ...settings, revision: "r2", profiles: [profile] };
    },
  } as unknown as ClientApi;
  const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]");
  const cancel = () => dialog()!.dispatchEvent(new dom.window.Event("cancel", { cancelable: true }));
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "web" }}><ModelSettings /></ClientContext.Provider>));
    const [primary, secondary] = [...document.querySelectorAll<HTMLButtonElement>(".model-settings-row button")].filter(b => b.textContent === "Delete");
    assert.equal(primary.disabled, true);
    assert.ok(primary.title);
    assert.equal(secondary.title, "");
    assert.ok(document.querySelector(".model-search-settings"));
    await act(async () => secondary.click());
    assert.match(dialog()!.textContent!, /Delete model profile\?.*secondary/);
    assert.equal(document.activeElement?.textContent, "Cancel");
    await act(async () => { cancel(); });
    assert.equal(dialog(), null);
    await act(async () => secondary.click());
    await act(async () => dialog()!.querySelector<HTMLButtonElement>(".dialog-cancel")!.click());
    assert.equal(dialog(), null);
    assert.equal(changes.length, 0);

    secondary.focus();
    await act(async () => secondary.click());
    const confirm = dialog()!.querySelector<HTMLButtonElement>(".dialog-submit.destructive")!;
    await act(async () => confirm.click());
    assert.equal(confirm.disabled, true);
    assert.equal(dialog()!.getAttribute("closedby"), "none");
    await act(async () => { cancel(); confirm.click(); });
    const pending = dialog()!;
    await act(async () => {
      pending.close();
      pending.dispatchEvent(new dom.window.Event("close"));
    });
    assert.equal(dialog(), pending);
    assert.deepEqual(changes, [{ action: "delete", profile: target, revision: "r1" }]);
    // Native close is queued, so the request may fail before the event is delivered.
    pending.close();
    await act(async () => rejectDelete(new Error("Delete failed")));
    await act(async () => { pending.dispatchEvent(new dom.window.Event("close")); });
    assert.equal(dialog()!.querySelector('[role="alert"]')?.textContent, "Delete failed");
    assert.equal(dialog()!.getAttribute("closedby"), "closerequest");
    assert.equal(document.activeElement, dialog()!.querySelector(".dialog-cancel"));
    await act(async () => { cancel(); });
    assert.equal(document.activeElement, secondary);
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /Reload/);
    await act(async () => secondary.click());
    assert.equal(dialog()!.querySelector('[role="alert"]'), null);
    await act(async () => dialog()!.querySelector<HTMLButtonElement>(".dialog-submit")!.click());
    assert.equal(dialog(), null);
    assert.equal(secondary.isConnected, false);
    assert.equal(primary.disabled, false);
  } finally {
    await act(async () => root.unmount());
  }
});

test("profile labels fall back to keys and distinguish duplicates", () => {
  const profiles = [{name:"work"}, {name:"dev", display_name:"work"}];
  assert.equal(profileLabel("work", profiles), "work (work)");
  assert.equal(profileLabel("dev", profiles), "work (dev)");
  assert.equal(profileLabel("legacy", [{name:"legacy"}]), "legacy");
  assert.equal(profileLabel("removed", profiles), "removed");
  const labels = [...profiles, { name: "other", display_name: "work (dev)" }];
  assert.equal(new Set(labels.map(p => profileLabel(p.name, labels))).size, labels.length);
  assert.equal(profileLabel("dev", [{ name: "dev", display_name: "Global default" }], "Global default"), "Global default (dev)");
});

test("model changes reject malformed data and forward only known fields",()=>{
  assert.throws(()=>parseModelSettingsChange({action:"save"}));
  const data=parseModelSettingsChange({revision:"r",action:"create",arbitrary:"discard",profile:{name:"new",provider:"openai",model:"example",base_url:"",thinking_level:"",context_window:0,max_output_tokens:null,mode:"",has_api_key:false,api_key:"do-not-forward"}});
  assert.equal(data.api_key,undefined);assert.ok(!JSON.stringify(data).includes("do-not-forward"));assert.ok(!JSON.stringify(data).includes("arbitrary"));
});

test("model settings display and preserve saved thinking levels, including max and unknown values", async () => {
  document.body.innerHTML = '<div id="root"></div>';
  const root = createRoot(document.getElementById("root")!);
  const click = async (text: string) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === text);
    assert.ok(button, `missing ${text}`);
    await act(async () => button.click());
  };
  try {
    for (const [provider, level] of [["openai", "max"], ["openai", "disabled"], ["anthropic", "future-level"], ["gemini", "high"], ["deepseek", "disabled"]]) {
      const profile = { name: "saved", provider, model: "example", base_url: "", thinking_level: level, context_window: 0, max_output_tokens: null, mode: "", has_api_key: true };
      const settings: Settings = { revision: "r", default_profile: "saved", profiles: [profile] };
      const changes: ModelSettingsChange[] = [];
      const api = {
        getModelSettings: async () => settings,
        updateModelSettings: async (change: ModelSettingsChange) => { changes.push(change); return settings; },
      } as unknown as ClientApi;
      await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "web" }}><ModelSettings /></ClientContext.Provider>));
      await click("Edit");
      assert.equal(document.querySelector('input[placeholder="saved"]'), null, "old daemon hides the display name field");
      const select = document.querySelector<HTMLSelectElement>("details select")!;
      assert.equal(select.value, level);
      assert.equal(select.selectedOptions[0].textContent, level);
      if (provider !== "openai") assert.ok(![...select.options].some(option => option.value === "max"));
      await click("Save");
      assert.equal(changes[0].profile.thinking_level, level);
    }
  } finally {
    await act(async () => root.unmount());
  }
});

test("model settings show the actual load failure and allow retry", async () => {
  document.body.innerHTML = '<div id="root"></div>';
  let fail = true;
  const api = { getModelSettings: async () => {
    if (fail) throw new Error("invalid configuration field types");
    return { revision: "r", default_profile: "", profiles: [] };
  } } as unknown as ClientApi;
  const root = createRoot(document.getElementById("root")!);
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "web" }}><ModelSettings /></ClientContext.Provider>));
    assert.match(document.body.textContent!, /invalid configuration field types/);
    assert.doesNotMatch(document.body.textContent!, /update the daemon/);
    fail = false;
    const reload = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Reload");
    assert.ok(reload);
    await act(async () => reload.click());
    assert.doesNotMatch(document.body.textContent!, /invalid configuration field types/);
    assert.match(document.body.textContent!, /Add model/);
  } finally {
    await act(async () => root.unmount());
  }
});
