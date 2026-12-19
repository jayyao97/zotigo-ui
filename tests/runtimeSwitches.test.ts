import assert from "node:assert/strict";
import test from "node:test";
import { runtimeSwitches } from "../shared/runtimeSwitches";

const codex = { agent: "codex", model: "astra", reasoning_effort: "high" } as const;
const native = { agent: "zotigo", profile: "local" } as const;

test("an in-flight handoff follows its client and session, independent of view lifetime", async () => {
  const client = {};
  const store = runtimeSwitches(client);
  let release!: () => void;
  let writes = 0;
  const start = () => store.run("a", "Codex", codex, () => {
    writes++;
    return new Promise<void>(resolve => { release = resolve; });
  }, async () => undefined);
  const first = start();
  await start();
  assert.equal(writes, 1);
  assert.equal(runtimeSwitches({}).snapshot().size, 0);
  assert.equal(runtimeSwitches(client).snapshot().get("a")?.phase, "running");
  await store.run("b", "Zotigo", native, async () => { throw Error("busy"); }, async () => codex);
  assert.equal(store.snapshot().get("a")?.phase, "running");
  const snapshots: number[] = [];
  const detach = store.subscribe(() => snapshots.push(store.snapshot().size));
  release();
  await first;
  assert.deepEqual(store.snapshot().get("b"), { phase: "failed", label: "Zotigo", error: "busy" });
  store.dismiss("b");
  detach();
  assert.deepEqual(snapshots, [1, 0]);
});

test("a committed switch survives a lost response without a second write", async () => {
  const store = runtimeSwitches({});
  let writes = 0;
  await store.run("a", "Codex", codex, async () => { writes++; throw Error("offline"); }, async () => codex);
  assert.equal(store.snapshot().size, 0);
  assert.equal(writes, 1);
});

test("a different effort, model or profile cannot confirm a lost switch", async () => {
  const store = runtimeSwitches({});
  for (const [target, actual] of [
    [codex, { ...codex, reasoning_effort: "low" }],
    [codex, { ...codex, model: "other" }],
    [native, { ...native, profile: "other" }],
  ] as const) {
    await store.run("a", "model", target, async () => { throw Error("lost"); }, async () => actual);
    assert.equal(store.snapshot().get("a")?.phase, "failed");
  }
  await store.run("a", "model", native, async () => {
    throw Object.assign(Error("conflict"), { status: 409 });
  }, async () => native);
  assert.equal(store.snapshot().get("a")?.phase, "failed");
});
