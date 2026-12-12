import assert from "node:assert/strict";
import test from "node:test";
import { createFavoritesStore } from "../shared/modelFavoritesStore";
import { parseFavoritesResponse, type ModelFavorite } from "../shared/modelFavorites";

const a = { agent: "zotigo", profile: "project" } as const;
const b = { agent: "codex", model: "example", reasoningEffort: "high" } as const;

test("initial load reads the daemon without writing and accepts an empty list", async () => {
  let reads = 0;
  const store = createFavoritesStore(async change => {
    assert.equal(change, undefined);
    if (++reads === 1) return parseFavoritesResponse({});
    return reads === 2 ? [] : [b];
  });
  await Promise.all([store.refresh(), store.refresh()]);
  assert.deepEqual(store.snapshot(), { ready: false, items: [], error: "load" });
  await store.refresh();
  assert.deepEqual(store.snapshot(), { ready: true, items: [], error: "" });
  await store.refresh();
  assert.deepEqual(store.snapshot().items, [b]);
});

test("late reads cannot undo a change and failed saves retain the daemon list", async () => {
  let finish!: (items: ModelFavorite[]) => void;
  let initial = true;
  const store = createFavoritesStore(async change => {
    if (initial) { initial = false; return [a]; }
    if (!change) return new Promise<ModelFavorite[]>(resolve => { finish = resolve; });
    if (change.action === "remove") throw new Error("offline");
    assert.deepEqual(change, { action: "add", items: [b] });
    return [a, b];
  });
  await store.refresh();
  const late = store.refresh();
  await store.toggle(b);
  finish([a]);
  await late;
  assert.deepEqual(store.snapshot().items, [a, b]);
  await store.toggle(a);
  assert.deepEqual(store.snapshot(), { ready: true, items: [a, b], error: "save" });
});
