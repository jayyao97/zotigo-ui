import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { installDialogMethods } from "./support/dialog";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ClientApi } from "../shared/clientTypes";
import type { MainRuntime, MainSettingsChange } from "../shared/mainAgent";
import { mainSessionId, type HandoffPreview } from "../shared/runtimeSwitches";
import { MainAgentSettings } from "../src/MainAgentSettings";
import { ModelFavoritesProvider } from "../src/modelFavorites";
import { ClientContext } from "../src/ClientContext";
import { RuntimeHandoffDialog } from "../src/RuntimeHandoff";

const dom = new JSDOM('<div id="root"></div>', { url: "https://zotigo.test" });
test.before(() => {
  installDialogMethods(dom);
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
});
test.after(() => dom.window.close());
const target: MainRuntime = { agent: "codex", model: "astra", reasoning_effort: "high" };
const preview: HandoffPreview = {
  mode: "summary", source: { agent: "zotigo", profile: "work" }, target,
  source_label: "Zotigo · work · model.example", target_label: "Codex · astra · high",
  visible_messages: 20, has_existing_summary: true, revision: "v1", operation_id: "attempt1",
};

async function click(selector: string) {
  const element = document.querySelector<HTMLElement>(selector);
  assert.ok(element, selector);
  await act(async () => element.click());
}

test("short transfers require a successful preview, even when the first preview fails", async () => {
  const root = createRoot(document.querySelector("#root")!);
  const writes: MainRuntime[] = [];
  let previews = 0;
  const api = { previewSessionRuntime: async () => {
    if (++previews === 1) throw new Error("sensitive provider response");
    return { ...preview, mode: "direct", visible_messages: 4 };
  } } as unknown as ClientApi;
  const request = { id: "session", label: "astra", target, choice: true };
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "desktop" }}>
      <RuntimeHandoffDialog request={request} onConfirm={value => writes.push(value)} onClose={() => {}} />
    </ClientContext.Provider>));
    assert.doesNotMatch(document.body.textContent!, /sensitive/);
    await click(".dialog-submit");
    assert.equal(writes.length, 0);
    assert.equal(document.querySelectorAll("input[type=radio]").length, 0);
    assert.match(document.body.textContent!, /4 text messages/);
    await click(".dialog-submit");
    assert.deepEqual(writes, [{ ...target, handoff: { strategy: "direct", revision: "v1", operation_id: "attempt1" } }]);
  } finally {
    await act(async () => root.unmount());
  }
});

test("Main Agent retries preserve the target, use a fresh preview, and never silently switch methods", async () => {
  const root = createRoot(document.querySelector("#root")!);
  const writes: MainRuntime[] = [];
  const reads: unknown[] = [];
  const api = {
    modelFavorites: async () => [],
    mainOverview: async () => ({ events: [], turns: [] }),
    getProfiles: async () => ({ profiles: [] }),
    getAgents: async () => ({ agents: [{ id: "codex", models: [{ id: "astra", supported_reasoning_efforts: ["high"] }] }] }),
    previewSessionRuntime: async (session: string, selection: MainRuntime) => {
      reads.push([session, selection]);
      return { ...preview, operation_id: "attempt" + reads.length };
    },
    mainSettings: async (change?: MainSettingsChange) => {
      if (change && "switch_runtime" in change) {
        writes.push(change.switch_runtime);
        throw new Error("handoff_failed: provider");
      }
      return { enabled: true, initial_profile: "", current_profile: "work", current_runtime: preview.source,
        runtime_selection: true, runtime_handoff_choice: true, review_profile: "", review_enabled: true, inbox_enabled: true };
    },
  } as unknown as ClientApi;
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api, kind: "web" }}>
      <ModelFavoritesProvider host="fixture"><MainAgentSettings hostId="fixture" hostName="Fixture" /></ModelFavoritesProvider>
    </ClientContext.Provider>));
    const picker = document.querySelector<HTMLSelectElement>('[aria-label="Switch runtime"]')!;
    await act(async () => {
      picker.value = "0";
      picker.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    const selection = () => document.querySelector<HTMLInputElement>("input[type=radio]:checked")?.value;
    assert.equal(selection(), "source");
    assert.match(document.querySelector("dialog")!.textContent!, /new main model will decide/);
    await click('input[value="target"]');
    assert.equal(writes.length, 0);
    await click(".dialog-submit");
    assert.equal(document.querySelector("dialog"), null);
    assert.ok(document.querySelector(".handoff-notice details"));
    await click(".handoff-recovery button:nth-child(2)");
    assert.equal(selection(), "target");
    assert.equal(writes.length, 1);
    await click(".dialog-cancel");
    await click(".handoff-recovery button:first-child");
    assert.equal(selection(), "source");
    await click('input[value="existing_context"]');
    await click(".dialog-submit");
    assert.deepEqual(writes.map(value => value.handoff), [
      { strategy: "target", revision: "v1", operation_id: "attempt1" },
      { strategy: "existing_context", revision: "v1", operation_id: "attempt3" },
    ]);
    assert.deepEqual(reads, Array(3).fill([mainSessionId, target]));
  } finally {
    await act(async () => root.unmount());
  }
});
