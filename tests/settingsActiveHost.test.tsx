import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import type { ClientApi } from "../shared/clientTypes";
import type { HostProfile } from "../shared/hosts";
import { ClientContext } from "../src/ClientContext";
import { ModelFavoritesProvider } from "../src/modelFavorites";
import type { MainSettings, MainSettingsChange } from "../shared/mainAgent";
import { SettingsPage } from "../src/SettingsPage";
import { MainAgentSettings } from "../src/MainAgentSettings";
import { UpdateSettings } from "../src/UpdateSettings";
import type { UsageActivity } from "../shared/usage";
import { discardUsageCache } from "../src/usage/useUsageData";

const hosts: HostProfile[] = [
  { id: "local", name: "Local", baseUrl: "http://localhost:8766", hasToken: true },
  { id: "remote", name: "Remote", baseUrl: "https://remote.test", hasToken: true },
];

// Every request went to one host; a plain function avoids narrowing the arrays.
function only(requests: Array<string | undefined>, host: string): boolean { return requests.length > 0 && requests.every(value => value === host); }

const totals = (total: number) => ({ total, input: total, output: 0, cacheInput: 0, cacheRead: 0, cacheWrite: 0, turns: 1 });
function activity(host: string): UsageActivity {
  return { range: totals(100), allTime: totals(100), days: [], trackingSince: "2026-01-01T00:00:00Z", peakDay: null,
    currentStreakDays: 0, longestStreakDays: 0, byModel: [{ model: `${host}-only`, runtime: "codex", ...totals(100) }] };
}
const updateStatus = (component: string) => ({ component, version: "1.0.0", commit: "abc", custom: false, channel: "stable", checked_at: new Date().toISOString(), phase: "idle" });

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
  const replacements = { window: dom.window, document: dom.window.document, Node: dom.window.Node, Event: dom.window.Event, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), navigator: dom.window.navigator, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(replacements).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
  return { dom, restore() {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  } };
}

test("host-scoped settings pages start on the workbench host", async () => {
  const { dom, restore } = installDom();
  discardUsageCache();
  const restored: string[] = [];
  const modelHosts: Array<string | undefined> = [];
  const usageHosts: Array<string | undefined> = [];
  const sessionLimits: number[] = [];
  let delayRemote = false;
  let holdFilteredRefresh = false;
  let finishPoll!: () => void;
  const pollGate = new Promise<void>(resolve => { finishPoll = resolve; });
  const api = {
    listArchives: async (host: string) => restored.includes(host) ? [] : [{ kind: "session", id: "same-id", name: host + " archived", at: 1234 }],
    restoreArchive: async (host: string) => { restored.push(host); },
    getAgents: async () => ({ agents: [] }),
    getProfiles: async () => ({ profiles: [] }),
    getModelSettings: async (hostId?: string) => { modelHosts.push(hostId); return { revision: "r", default_profile: "", profiles: [] }; },
    getUsageActivity: async (query: { model?: string }, hostId: string) => {
      usageHosts.push(hostId);
      if (holdFilteredRefresh && query.model === "remote-only") await new Promise<void>(() => {});
      if (delayRemote && hostId === "remote") {
        await pollGate;
        return { supported: true, data: activity("late-remote") };
      }
      return { supported: true, data: activity(hostId) };
    },
    getUsageSessions: async (query: { limit: number }, hostId: string) => {
      usageHosts.push(hostId); sessionLimits.push(query.limit);
      return { supported: true, data: { nextCursor: "next", sessions: [{ sessionId: `${hostId}-session`, title: `${hostId} work`, availability: "available", models: [`${hostId}-only`], channelTurns: 0, lastCompletedAt: "", ...totals(100) }] } };
    },
    updateComponent: async (target: string) => updateStatus(target),
    setActiveHost: async () => { throw new Error("Settings must not switch the workbench host"); },
  } as unknown as ClientApi;
  const root = createRoot(document.getElementById("root")!);
  const opened: string[] = [];
  const render = (initialPage: "models" | "usage", profiles = hosts) => root.render(<ClientContext.Provider value={{ api, kind: "desktop" }}><ModelFavoritesProvider host="remote">
    <SettingsPage key={initialPage} activeHost="remote" initialPage={initialPage} updateApi={api} hosts={profiles} hostName="Remote" onSync={() => {}} syncing={false} syncStatus="" syncError="" translationLanguage="en" onTranslationLanguageChange={() => {}} translationProfile="" onTranslationProfileChange={() => {}} thinkingDisplay="expanded" onThinkingDisplayChange={() => {}} onManageHosts={() => {}} onOpenSession={id => opened.push(id)} onBack={() => {}} />
  </ModelFavoritesProvider></ClientContext.Provider>);
  const choose = async (label: string, value: string) => {
    const picker = document.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
    await act(async () => { picker.value = value; picker.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
    return picker;
  };
  try {
    await act(async () => render("models"));
    assert.equal(document.querySelector<HTMLSelectElement>('[aria-label="Host to configure"]')!.value, "remote");
    assert.deepEqual(modelHosts, ["remote"]);

    const openPage = (title: string) => act(async () => [...document.querySelectorAll<HTMLButtonElement>("nav button")].find(b => b.textContent === title)!.click());
    await openPage("Archive management");
    assert.match(document.body.textContent!, /remote archived/);
    await choose("Host to configure", "local");
    assert.doesNotMatch(document.body.textContent!, /remote archived/);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Restore local archived"]')!.click());
    assert.deepEqual(restored, ["local"]);
    assert.doesNotMatch(document.body.textContent!, /local archived/);
    await openPage("Versions and updates");
    assert.equal(document.querySelector<HTMLSelectElement>('[aria-label="Update target"]')!.value, "remote");
    assert.match(document.querySelector(".settings-page-header p")!.textContent ?? "", /remote\.test/);

    await act(async () => render("usage"));
    const picker = document.querySelector<HTMLSelectElement>('[aria-label="Host to view"]')!;
    const modelFilter = () => document.querySelector<HTMLSelectElement>('[aria-label="Model"]')!;
    const modelOptions = () => [...modelFilter().options].map(option => option.value).filter(Boolean);
    const openable = () => [...document.querySelectorAll<HTMLButtonElement>("button.usage-session-row")].map(row => row.textContent);
    assert.equal(picker.value, "remote");
    assert.ok(only(usageHosts, "remote"));
    assert.deepEqual(modelOptions(), ["remote-only"]);
    assert.equal(openable().length, 1, "the workbench host's sessions open");
    await choose("Model", "remote-only");
    assert.equal(modelFilter().value, "remote-only");

    await act(async () => document.querySelector<HTMLButtonElement>(".usage-load-more")!.click());
    assert.equal(sessionLimits.at(-1), 40);
    // Returning to a visible page starts a catch-up poll when the cache is empty.
    usageHosts.length = 0;
    discardUsageCache("remote");
    delayRemote = true;
    await act(async () => document.dispatchEvent(new dom.window.Event("visibilitychange")));
    assert.ok(only(usageHosts, "remote"));
    usageHosts.length = 0;
    sessionLimits.length = 0;
    picker.focus();
    await choose("Host to view", "local");
    delayRemote = false;
    await act(async () => finishPoll());
    assert.equal(document.activeElement, picker, "the picker stays mounted and focused while switching");
    assert.ok(only(usageHosts, "local"), "usage queries address the chosen host");
    assert.equal(modelFilter().value, "", "a model filter from another host is cleared");
    assert.deepEqual(modelOptions(), ["local-only"], "another host's models are not listed");
    assert.ok(sessionLimits.every(limit => limit === 20), "loaded pages reset");
    assert.match(document.querySelector(".usage-header")!.textContent ?? "", /This computer/);
    assert.doesNotMatch(document.querySelector(".usage-settings")!.textContent ?? "", /remote work/);
    assert.deepEqual(openable(), [], "sessions of a host the workbench is not showing do not open");

    await choose("Host to view", "remote");
    assert.deepEqual(modelOptions(), ["remote-only"]);
    await act(async () => document.querySelector<HTMLButtonElement>("button.usage-session-row")!.click());
    assert.deepEqual(opened, ["remote-session"]);
    holdFilteredRefresh = true;
    await choose("Model", "remote-only");
    assert.deepEqual(modelOptions(), ["remote-only"], "the late poll did not populate the filtered remote cache");

    await act(async () => render("usage", [{ ...hosts[0], baseUrl: "https://daemon.test" }, hosts[1]]));
    await choose("Host to view", "local");
    assert.equal(picker.selectedOptions[0].textContent, "Default daemon");
    assert.match(document.querySelector(".usage-header p")!.textContent ?? "", /Default daemon/);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("settings fall back to the default connection and map it to its update machine", async () => {
  const { restore } = installDom();
  const api = {
    getAgents: async () => ({ agents: [] }),
    getProfiles: async () => ({ profiles: [] }),
    getModelSettings: async () => ({ revision: "r", default_profile: "", profiles: [] }),
    updateComponent: async (target: string) => updateStatus(target),
  } as unknown as ClientApi;
  const root = createRoot(document.getElementById("root")!);
  try {
    // A workbench host that was just removed falls back to the default connection.
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "web" }}><ModelFavoritesProvider host="local">
      <SettingsPage activeHost="removed" initialPage="models" updateApi={api} hosts={hosts} hostName="Removed" onSync={() => {}} syncing={false} syncStatus="" syncError="" translationLanguage="en" onTranslationLanguageChange={() => {}} translationProfile="" onTranslationProfileChange={() => {}} thinkingDisplay="expanded" onThinkingDisplayChange={() => {}} onManageHosts={() => {}} onBack={() => {}} />
    </ModelFavoritesProvider></ClientContext.Provider>));
    const modelPicker = document.querySelector<HTMLSelectElement>('[aria-label="Host to configure"]')!;
    assert.equal(modelPicker.value, "local");
    assert.equal(modelPicker.selectedOptions[0].textContent, "Serving host", "Web names the default connection after the serving host");

    // A default connection to another machine is updated separately from this client.
    const remoteDefault: HostProfile[] = [{ id: "local", name: "Local", baseUrl: "https://daemon.test", hasToken: true }, hosts[1]];
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "desktop" }}><UpdateSettings api={api} hosts={remoteDefault} activeHost="local" /></ClientContext.Provider>));
    assert.equal(document.querySelector<HTMLSelectElement>('[aria-label="Update target"]')!.value, "daemon:local");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("Main Agent reminders require summaries and stay hidden on legacy hosts", async () => {
  const { dom, restore } = installDom();
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
  const root = createRoot(document.querySelector("#root")!);
  const changes: MainSettingsChange[] = [];
  const mount = async (host: string, config: Partial<MainSettings>) => {
    let settings: MainSettings = { enabled: true, current_profile: "", initial_profile: "", review_profile: "work", review_enabled: false,
      context_enabled: true, context_profile: "work", runtime_selection: true, inbox_supported: true, inbox_enabled: false, ...config };
    const api = {
      getProfiles: async () => ({ profiles: [] }),
      getAgents: async () => ({ agents: [{ id: "codex", models: [{ id: "astra", supported_reasoning_efforts: ["high"] }] }] }),
      modelFavorites: async () => [],
      mainOverview: async () => ({ events: [], turns: [] }),
      mainSettings: async (change?: MainSettingsChange) => {
        if (change) {
          changes.push(change);
          settings = { ...settings, ...change };
          if (!settings.context_enabled) settings.inbox_enabled = false;
        }
        return settings;
      },
    } as unknown as ClientApi;
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "web" }}>
      <ModelFavoritesProvider host={host}><MainAgentSettings key={host} hostId={host} hostName={host} /></ModelFavoritesProvider>
    </ClientContext.Provider>));
  };
  const toggle = (title: string) => [...document.querySelectorAll<HTMLInputElement>(".main-switch")]
    .find(input => input.closest("label")?.textContent?.includes(title));
  try {
    await mount("local", { context_enabled: false, current_runtime: { agent: "zotigo", profile: "work" } });
    const reminders = toggle("Highlight important updates")!;
    const summaries = toggle("Update session summaries")!;
    assert.equal(reminders.disabled, true);
    await act(async () => summaries.click());
    assert.equal(reminders.disabled, false);
    assert.equal(reminders.checked, false);
    await act(async () => reminders.click());
    assert.equal(reminders.checked, true);
    const picker = document.querySelector<HTMLSelectElement>('[aria-label="Switch runtime"]')!;
    await act(async () => {
      picker.value = "0";
      picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    assert.match(document.querySelector("dialog")?.textContent ?? "", /new main model will decide/);
    await act(async () => document.querySelector<HTMLButtonElement>(".dialog-cancel")!.click());
    await act(async () => summaries.click());
    assert.equal(reminders.checked, false);
    assert.equal(reminders.disabled, true);
    await mount("remote", { inbox_supported: undefined, inbox_enabled: undefined });
    assert.equal(toggle("Highlight important updates"), undefined);
    assert.deepEqual(changes, [{ context_enabled: true }, { inbox_enabled: true }, { context_enabled: false }]);
    await mount("new", {});
    assert.equal(toggle("Highlight important updates")?.disabled, true);
    assert.match(document.body.textContent ?? "", /Open the main conversation once/);
    await mount("restored", { inbox_enabled: true });
    await act(async () => toggle("Highlight important updates")!.click());
    assert.deepEqual(changes.at(-1), { inbox_enabled: false });
  } finally { await act(async () => root.unmount()); restore(); }
});

test("before first open Main Agent uses the conversation picker without switching a session", async () => {
  const { dom, restore } = installDom();
  let exits = 0;
  let finishSave!: () => void;
  const pendingSave = new Promise<void>(resolve => { finishSave = resolve; });
  const root = createRoot(document.querySelector("#root")!);
  const changes: MainSettingsChange[] = [];
  let settings: MainSettings = { enabled: false, choose_initial_approval: true, current_profile: "", initial_profile: "", runtime_selection: true,
    review_enabled: false, review_profile: "" };
  const api = {
    getDaemonFeatures: async () => ["main_agent_settings"],
    modelFavorites: async () => [{ agent: "codex", model: "astra", reasoningEffort: "high" }],
    mainOverview: async () => ({ events: [], turns: [], tasks: {} }),
    mainSettings: async (change?: MainSettingsChange) => {
      if (change) {
        changes.push(change);
        if ("initial_profile" in change && change.initial_profile === "") await pendingSave;
        settings = { ...settings, initial_codex: undefined, ...change };
        if (settings.enabled) settings.choose_initial_approval = false;
      }
      return settings;
    },
    getProfiles: async (_directory: unknown, scope: string) => {
      assert.equal(scope, "global");
      return { default_profile: "work", profiles: [{ name: "work", model: "example" }] };
    },
    getAgents: async () => ({ agents: [{ id: "codex", models: [
      { id: "astra", display_name: "Astra", is_default: true, supported_reasoning_efforts: ["medium", "high"] },
    ] }] }),
  } as unknown as ClientApi;
  const click = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    assert.ok(button, selector);
    await act(async () => button.click());
  };
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "desktop" }}>
      <ModelFavoritesProvider host="local">
        <SettingsPage activeHost="local" updateApi={api} hosts={hosts} hostName="Local" onSync={() => {}} syncing={false}
          syncStatus="" syncError="" translationLanguage="en" onTranslationLanguageChange={() => {}} translationProfile=""
          onTranslationProfileChange={() => {}} thinkingDisplay="expanded" onThinkingDisplayChange={() => {}}
          onManageHosts={() => {}} onBack={() => exits++} />
      </ModelFavoritesProvider>
    </ClientContext.Provider>));
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("nav button")].find(b => b.textContent === "Main Agent")!.click());
    const trigger = ".settings-row .runtime-settings-trigger";
    assert.equal(document.querySelector(trigger)?.textContent, "Global default");
    await click(trigger);
    await click(".runtime-favorite button");
    assert.deepEqual(changes, [{ initial_codex: { model: "astra", reasoning_effort: "high" } }]);
    await click(trigger);
    await click(".runtime-settings-row");
    await click('[data-runtime-section="thinking"]');
    await click('.runtime-settings-submenu button[aria-checked="false"]');
    assert.deepEqual(changes.at(-1), { initial_codex: { model: "astra", reasoning_effort: "medium" } });
    await click('[data-runtime-section="agent"]');
    await click('.runtime-settings-submenu button[aria-checked="false"]');
    assert.deepEqual(changes.at(-1), { initial_profile: "" });
    await act(async () => finishSave());
    assert.ok(document.activeElement?.closest(".runtime-settings-menu"), "the picker regains focus after saving");
    await click('[data-runtime-section="profile"]');
    await click('.runtime-settings-submenu button[aria-checked="false"]');
    assert.deepEqual(changes.at(-1), { initial_profile: "work" });
    const escape = () => act(async () => {
      window.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    await escape();
    assert.equal(document.querySelector(".runtime-settings-submenu"), null);
    await escape();
    await escape();
    assert.equal(document.activeElement, document.querySelector(trigger));
    assert.equal(exits, 0);
    await escape();
    assert.equal(exits, 1);
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    assert.equal(document.querySelector<HTMLSelectElement>('[aria-label="Initial Main Agent access"]')?.value, "bypass_permissions");
    const before = changes.length;
    await click(".main-switch");
    assert.match(document.querySelector("dialog")?.textContent ?? "", /without asking for approval/);
    await click(".dialog-cancel");
    assert.equal(changes.length, before);
    await click(".main-switch");
    await click(".dialog-submit");
    assert.deepEqual(changes.at(-1), { enabled: true, initial_approval_policy: "bypass_permissions" });
    assert.equal(document.querySelector('[aria-label="Initial Main Agent access"]'), null);
  } finally { await act(async () => root.unmount()); restore(); }
});
