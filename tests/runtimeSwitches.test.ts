import assert from "node:assert/strict";
import test from "node:test";
import { handoffExplanation, handoffOptions, handoffTarget, handoffTargetLabel, runtimeFailureText, runtimeSwitches, stripHandoff } from "../shared/runtimeSwitches";
import { parseHandoffPreview, parseMainSettings, parseRuntimeSwitch } from "../shared/mainAgentWire";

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
  assert.deepEqual(store.snapshot().get("b"), { phase: "failed", label: "Zotigo", target: native, error: "busy" });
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

const preview = {
  mode: "summary", visible_messages: 42, has_existing_summary: false, revision: "rev", operation_id: "op",
  source: native, target: codex, source_label: "Local profile", target_label: "Codex",
} as const;

test("handoff choices bind the resolved model and the one-time preview to a single request", () => {
  const settings = { enabled: true, review_enabled: false, initial_profile: "", review_profile: "", current_profile: "" };
  assert.equal(parseMainSettings(settings).runtime_handoff_choice, undefined);
  assert.equal(parseMainSettings({ ...settings, runtime_handoff_choice: true }).runtime_handoff_choice, true);
  assert.throws(() => parseMainSettings({ ...settings, runtime_handoff_choice: "true" }));
  assert.deepEqual(parseHandoffPreview(preview), preview);
  const detailed = { ...preview, target: native, target_label: "Zotigo · local · provider" };
  assert.equal(handoffTargetLabel("Zotigo · Work", detailed), "Zotigo · Work — Zotigo · local · provider");
  assert.equal(handoffTargetLabel("Zotigo · local", detailed), detailed.target_label);
  assert.equal(parseHandoffPreview({ ...preview, source: { agent: "zotigo" } }).target_label, "Codex");
  assert.throws(() => parseHandoffPreview({ ...preview, target: { agent: "zotigo", profile: "" } }));
  for (const change of [{ operation_id: "" }, { revision: null }, { visible_messages: -1 }, { mode: "other" }]) {
    assert.throws(() => parseHandoffPreview({ ...preview, ...change }));
  }
  assert.deepEqual(handoffOptions(preview).map(o => o.strategy), ["source", "target", "existing_context"]);
  assert.match(handoffOptions(preview)[0].detail, /Local profile/);
  for (const { strategy } of handoffOptions(preview)) {
    const target = handoffTarget(preview, strategy);
    assert.deepEqual(parseRuntimeSwitch(target), { ...codex, handoff: { strategy, operation_id: "op", revision: "rev" } });
    assert.deepEqual(stripHandoff(target), codex);
  }
  assert.throws(() => parseRuntimeSwitch({ ...native, handoff: null }));
  assert.throws(() => parseRuntimeSwitch({ ...native, handoff: { strategy: "source" } }));
  assert.throws(() => handoffTarget(preview, "direct"));
  assert.deepEqual(parseRuntimeSwitch(native), native);
  const direct = { ...preview, mode: "direct", visible_messages: 1, has_existing_summary: true } as const;
  assert.deepEqual(handoffOptions(direct), []);
  assert.match(handoffExplanation(direct, false), /existing summary and 1 text message\./);
  assert.match(handoffExplanation(direct, true, true, false), /remind you/);
  assert.doesNotMatch(handoffExplanation(direct, true, true, false), /reviews/);
  assert.throws(() => handoffTarget(direct, "source"));
  assert.equal(handoffTarget(direct, "direct").handoff?.strategy, "direct");
});

test("main handoff uses the confirmed background recipients over a separate settings read", () => {
  const background = { summaries: false, reviews: true, reminders: true, label: "Global · review.example" };
  const p = parseHandoffPreview({ ...preview, background });
  const copy = handoffExplanation(p, true, false, false);
  assert.match(copy, /Background review.*Reminder decisions.*review\.example/);
  assert.doesNotMatch(copy, /Session summaries/);
  assert.doesNotMatch(handoffExplanation(p, false), /review\.example/);
  assert.throws(() => parseHandoffPreview({ ...preview, background: { ...background, label: "" } }));
  const off = parseHandoffPreview({ ...preview, background: { summaries: false, reviews: false, reminders: false } });
  assert.doesNotMatch(handoffExplanation(off, true, true, true), /remind you|reviews/);
});

test("only known handoff failures expose safe recovery details and retain the chosen target", async () => {
  const store = runtimeSwitches({});
  const target = handoffTarget(preview, "target");
  const run = (message: string) => store.run("a", "Codex", target, async () => { throw Error(message); }, async () => native);
  for (const [message, reason] of [
    ["handoff_failed: provider", "failed"], ["handoff_failed: sensitive", "failed"], ["handoff_changed: sensitive", "changed"],
    ["handoff_pending: sensitive", "pending"], ["handoff_cancelled: sensitive", "cancelled"], ["sensitive", "unknown"],
    ["handoff_blocked: watches", "blocked"], ["handoff_blocked: sensitive", "blocked"],
  ]) {
    await run(message);
    const failed = store.snapshot().get("a");
    assert.ok(failed?.phase === "failed");
    assert.equal(failed.reason, reason);
    assert.equal(failed.target, target);
    assert.doesNotMatch(failed.error + runtimeFailureText(failed), /sensitive/);
    if (message.endsWith("provider")) assert.match(failed.error, /model service/);
    if (message.endsWith("watches")) assert.match(runtimeFailureText(failed), /callbacks and watches/);
  }
});

test("a later confirmed session refresh clears a lost response, never a newer attempt", async () => {
  const store = runtimeSwitches({});
  const lost = () => store.run("a", "Codex", handoffTarget(preview, "target"), async () => { throw Error("offline"); }, async () => native);
  await lost();
  const first = store.snapshot().get("a");
  assert.equal(first?.phase, "failed");
  await store.reconcile("a", first, codex, async () => ({ ...codex, runtime_switching: true }));
  assert.equal(store.snapshot().get("a"), first);
  await store.reconcile("a", first, codex, async () => ({ ...codex, reasoning_effort: "low" }));
  assert.equal(store.snapshot().get("a"), first);
  await store.reconcile("a", first, codex, async () => { await lost(); return codex; });
  const second = store.snapshot().get("a");
  assert.equal(second?.phase, "failed");
  assert.notEqual(second, first);
  await store.reconcile("a", second, codex, async () => codex);
  assert.equal(store.snapshot().size, 0);
});

test("cancellation targets a single in-flight operation, never overwriting the commit or a newer request", async () => {
  const store = runtimeSwitches({});
  const target = handoffTarget(preview, "source");
  let complete!: () => void;
  const run = () => store.run("a", "Codex", target, () => new Promise<void>(resolve => { complete = resolve; }), async () => native);
  const first = run();
  let requests = 0;
  let finish!: () => void;
  const cancel = (operation: string) => store.cancel("a", operation, async () => {
    requests++;
    await new Promise<void>(resolve => { finish = resolve; });
    throw Error("too late");
  });
  await cancel("wrong");
  const cancelling = cancel("op");
  await cancel("op");
  assert.equal(requests, 1);
  complete();
  await first;
  const second = run();
  finish();
  await cancelling;
  assert.deepEqual(store.snapshot().get("a"), { phase: "running", label: "Codex", operationId: "op" });
  complete();
  await second;
  assert.equal(store.snapshot().size, 0);
});
