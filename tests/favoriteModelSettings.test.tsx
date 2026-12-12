import type { FavoritesChange, ModelFavorite } from "../shared/modelFavorites";
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FavoriteModelSettings } from "../src/FavoriteModelSettings";
import { ModelFavoritesProvider, useSavedModelFavorites } from "../src/modelFavorites";
import { ClientContext } from "../src/ClientContext";
import type { ClientApi } from "../shared/clientTypes";

test("settings add and remove persisted favorites and update mounted consumers without changing a session", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "https://zotigo.test" });
  const replacements = { window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(replacements).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const root = createRoot(document.getElementById("root")!);
  let requestedDirectory: string | undefined;
  let refreshedCatalog: unknown;
  let refreshCount = 0;
  let failRefresh = false;
  const hosts = new Map<string, ModelFavorite[]>();
  const api = {
    modelFavorites: async (host: string, change?: FavoritesChange) => {
      if (change) hosts.set(host, change.action === "remove" ? [] : change.items);
      return hosts.get(host) ?? [];
    },
    getAgents: async () => ({ agents: [{ id: "codex", label: "Codex" }] }),
    prepareCodex: async () => {
      if (failRefresh) throw new Error("model-list-test-failure");
      refreshCount++;
      return { id: "codex", label: "Codex", models: [{ id: "model-a", display_name: "Model A", is_default: true, supported_reasoning_efforts: ["medium", "high"] }, ...(refreshCount > 3 ? [{ id: "model-b", display_name: "Model B", is_default: false, supported_reasoning_efforts: ["medium"] }] : [])] };
    },
    getDesktopState: async () => ({ selectedWorkspaceId: "workspace", workspaces: [{ id: "workspace", root_path: "/workspace" }] }),
    getProfiles: async (directory?: string) => { requestedDirectory = directory; return { profiles: [], default_profile: "" }; },
  } as unknown as ClientApi;
  function Consumer() { const { items } = useSavedModelFavorites(); return <output>{JSON.stringify(items)}</output>; }
  const onCodexRefresh = (catalog: unknown) => { refreshedCatalog = catalog; };
  const render = async (host: string) => { await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "web" }}><ModelFavoritesProvider key={host} host={host}><FavoriteModelSettings hostName={host} onCodexRefresh={onCodexRefresh} /><Consumer /></ModelFavoritesProvider></ClientContext.Provider>)); };
  try {
    const legacy = JSON.stringify([{ agent: "zotigo", profile: "old" }]);
    localStorage.setItem("zotigo.model-favorites.v1:local", legacy);
    await render("local");
    assert.equal(document.querySelector("output")!.textContent, "[]");
    assert.equal(hosts.size, 0);
    assert.equal(requestedDirectory, "/workspace");
    const add = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => add.click());
    assert.match(document.querySelector("output")!.textContent!, /model-a/);
    assert.equal(add.disabled, true);
    assert.match(JSON.stringify(hosts.get("local")), /medium/);
    assert.equal(localStorage.getItem("zotigo.model-favorites.v1:local"), legacy);
    await render("remote");
    assert.equal(document.querySelector("output")!.textContent, "[]");
    await render("local");
    assert.match(document.querySelector("output")!.textContent!, /model-a/);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label^="Remove favorite"]')!.click());
    assert.equal(document.querySelector("output")!.textContent, "[]");
    assert.deepEqual(hosts.get("local"), []);
    const refresh = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Refresh models")!;
    await act(async () => refresh.click());
    assert.equal(refreshCount, 4);
    assert.match(JSON.stringify(refreshedCatalog), /model-b/);
    assert.ok([...document.querySelectorAll("option")].some((option) => option.value === "model-b"));
    assert.match(document.querySelector('[role="status"]')!.textContent!, /refreshed/);
    const lastCatalog = refreshedCatalog;
    failRefresh = true;
    await act(async () => refresh.click());
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /model-list-test-failure/);
    assert.equal(refreshedCatalog, lastCatalog);
    assert.equal(refresh.disabled, false);
    let nativeAttempts = 0;
    api.getAgents = async () => {
      if (nativeAttempts++ === 0) throw new Error("temporary-catalog-failure");
      return { default_agent: "zotigo", agents: [{ id: "zotigo", label: "Zotigo", availability: "available", capabilities: { profiles: true, models: false, steering: true, approvals: true } }] };
    };
    await render("native-only");
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /temporary-catalog-failure/);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === "Retry")!.click());
    assert.equal(document.querySelector('[role="alert"]'), null);
    assert.equal([...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === "Refresh models")!.disabled, true);
    assert.match(document.querySelector('.settings-favorite-fields')!.textContent!, /Zotigo/);
    const nativeCatalog = await api.getAgents();
    api.getAgents = async () => ({ ...nativeCatalog, unavailable_agents: [{ id: "codex", label: "Codex", availability: "unavailable", reason: "Codex executable missing", capabilities: { profiles: false, models: false, steering: false, approvals: false } }] });
    api.getProfiles = async () => ({ profiles: [{ name: "native-profile" }], default_profile: "native-profile" }) as Awaited<ReturnType<ClientApi["getProfiles"]>>;
    api.prepareCodex = async () => { throw new Error("must not prepare an unavailable runtime"); };
    await render("codex-missing");
    assert.match(document.querySelector('[role="alert"]')!.textContent!, /Codex executable missing/);
    assert.match(document.querySelector('.settings-favorite-fields')!.textContent!, /native-profile/);
    assert.equal(document.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled, false);

  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of Object.entries(previous)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); }
    dom.window.close();
  }
});
