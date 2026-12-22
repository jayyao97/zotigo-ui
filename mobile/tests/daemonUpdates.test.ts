import { test } from "node:test";
import assert from "node:assert/strict";
import type { UpdateStatus } from "@zotigo/shared/updates";
import { ApiError, DaemonClient } from "../src/core/client";
import {
  UPDATE_OUTAGE_MS,
  UpdateCancelled,
  UpdateMismatch,
  UpdateWaitCancelled,
  followUpdate,
  runDaemonUpdate,
  updateButtonAction,
  updatesUnsupported,
  type DaemonUpdateRequest,
} from "../src/core/daemonUpdates";

const base: UpdateStatus = {
  component: "daemon", version: "0.0.5-dev.7", commit: "aaaaaaaaaaaa1", custom: false,
  channel: "development", phase: "idle", checked_at: "2026-12-12T00:00:00Z",
};
const target = { version: "0.0.5-dev.8", commit: "bbbbbbbbbbbb2" };
const done: UpdateStatus = { ...base, ...target, phase: "completed" };
const ready: UpdateStatus = { ...base, target, phase: "ready" };
const offline = () => new TypeError("Network request failed");

type Reply = UpdateStatus | Error | (() => UpdateStatus | Error);
/** A daemon whose answers are scripted per action; replies are consumed in order. */
function daemon(script: { status: Reply[]; prepare?: Reply; apply?: Reply[] }) {
  const calls: string[] = [];
  const timeouts: number[] = [];
  const request: DaemonUpdateRequest = async (action, options) => {
    calls.push(action + (options?.interruptBackgroundTasks ? "!" : ""));
    if (action === "status" && options?.timeout) timeouts.push(options.timeout);
    let next = action === "status" ? script.status.shift()
      : action === "prepare" ? script.prepare
      : action === "apply" ? script.apply?.shift() : undefined;
    if (typeof next === "function") next = next();
    if (!next) throw new Error("unexpected " + action);
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, timeouts, request };
}
function flow(request: DaemonUpdateRequest, { confirm = true, clock = { at: 0 } } = {}) {
  const seen: string[] = [];
  const asked: string[][] = [];
  let pauses = 0;
  return {
    seen, asked,
    options: {
      request,
      confirmInterrupt: async (tasks: { session_id: string }[]) => { asked.push(tasks.map((task) => task.session_id)); return confirm; },
      onStatus: (status: UpdateStatus) => seen.push(status.phase),
      onReconnecting: () => {},
      // Each pause is two seconds of the test clock; an hour means it never gives up.
      pause: async () => {
        clock.at += 2000;
        if (++pauses > 2000) throw new Error("still waiting after 2000 polls");
      },
      now: () => clock.at,
    },
  };
}

test("an available update is prepared, applied and verified", async () => {
  const d = daemon({
    status: [{ ...base, target }, ready, { ...base, target, phase: "applying" }, done],
    prepare: { ...base, target, phase: "preparing" },
    apply: [{ ...base, target, phase: "waiting" }],
  });
  const f = flow(d.request);
  assert.deepEqual(await runDaemonUpdate(f.options), { installed: true, status: done });
  assert.deepEqual(d.calls, ["status", "prepare", "status", "apply", "status", "status"]);
  assert.equal(f.seen.at(-1), "completed");
  assert.deepEqual(f.asked, []);
});

test("a dropped connection or a gateway error during apply is followed, never re-applied", async () => {
  for (const failure of [offline(), new ApiError("Bad gateway", 502, "http_error"), new ApiError("Unavailable", 503, "http_error")]) {
    const d = daemon({ status: [ready, offline(), offline(), done], apply: [failure] });
    let reconnecting = 0;
    const f = flow(d.request);
    assert.deepEqual(await runDaemonUpdate({ ...f.options, onReconnecting: (value) => { if (value) reconnecting++; } }), { installed: true, status: done });
    assert.equal(reconnecting, 2);
    assert.deepEqual(d.calls, ["status", "apply", "status", "status", "status"], String(failure));
  }
});

test("a refusal from the daemon itself is final", async () => {
  for (const failure of [new ApiError("incompatible", 409, "conflict"), new ApiError("forbidden", 403, "forbidden"), new ApiError("unsupported", 501, "not_implemented")]) {
    const d = daemon({ status: [ready], apply: [failure] });
    await assert.rejects(runDaemonUpdate(flow(d.request).options), (error) => error === failure);
    assert.deepEqual(d.calls, ["status", "apply"]);
  }
});

test("waiting for a restarting daemon ends two minutes after it stopped answering, however slow each read", async () => {
  const clock = { at: 0 };
  // Every read times out after its full allowance.
  const request: DaemonUpdateRequest = async (_action, options) => {
    clock.at += options?.timeout ?? 30_000;
    throw offline();
  };
  const timeouts: number[] = [];
  const f = flow(async (action, options) => { timeouts.push(options?.timeout ?? 0); return request(action, options); }, { clock });
  await assert.rejects(followUpdate(f.options, () => true), /two minutes/);
  assert.ok(clock.at <= UPDATE_OUTAGE_MS + 2000 + 10_000, `gave up at ${clock.at} ms`);
  assert.ok(timeouts.every((value) => value > 0 && value <= 10_000), timeouts.join(","));
  // An answer resets the allowance: a long but reachable wait is not an outage.
  const live = daemon({ status: [...Array.from({ length: 100 }, () => ({ ...base, phase: "waiting" as const })), done] });
  assert.deepEqual(await followUpdate(flow(live.request).options, (s) => s.phase === "completed"), done);
});

test("background commands are confirmed before applying, and again if one starts late", async () => {
  const tasks = [{ session_id: "s1", item_id: "i1" }];
  const d = daemon({ status: [{ ...ready, affected_background_tasks: tasks }], apply: [done] });
  const f = flow(d.request);
  await runDaemonUpdate(f.options);
  assert.deepEqual(f.asked, [["s1"]]);
  assert.deepEqual(d.calls, ["status", "apply!"]);

  const declined = daemon({ status: [{ ...ready, affected_background_tasks: tasks }] });
  await assert.rejects(runDaemonUpdate(flow(declined.request, { confirm: false }).options), UpdateCancelled);
  assert.deepEqual(declined.calls, ["status"], "declining never applies");

  const late = daemon({
    status: [ready, { ...ready, affected_background_tasks: [{ session_id: "late", item_id: "i" }] }],
    apply: [new ApiError("busy", 409, "background_tasks_active"), done],
  });
  const g = flow(late.request);
  assert.deepEqual(await runDaemonUpdate(g.options), { installed: true, status: done });
  assert.deepEqual(g.asked, [["late"]]);
  assert.deepEqual(late.calls, ["status", "apply", "status", "apply!"]);
});

test("a completed update on another version is reported, never shown as completed", async () => {
  const d = daemon({ status: [ready], apply: [{ ...done, commit: base.commit }] });
  const f = flow(d.request);
  await assert.rejects(runDaemonUpdate(f.options), UpdateMismatch);
  assert.ok(!f.seen.includes("completed"), f.seen.join(","));
});

test("cancelling while it waits leaves the update prepared", async () => {
  const d = daemon({ status: [ready, ready], apply: [{ ...base, target, phase: "waiting" }] });
  await assert.rejects(runDaemonUpdate(flow(d.request).options), UpdateWaitCancelled);
  const failed = daemon({ status: [ready, { ...base, target, phase: "failed", error: "build failed" }], apply: [{ ...base, target, phase: "waiting" }] });
  await assert.rejects(runDaemonUpdate(flow(failed.request).options), /build failed/);
});

test("leaving the screen stops before any further request or prompt", async () => {
  // The first read returns after the screen went away: nothing is prepared.
  let left = false;
  const late = daemon({ status: [() => { left = true; return { ...base, target }; }] });
  await assert.rejects(runDaemonUpdate({ ...flow(late.request).options, stopped: () => left }), UpdateCancelled);
  assert.deepEqual(late.calls, ["status"]);
  // Left while a late background command is read: no prompt, no apply.
  left = false;
  const f = flow(daemon({ status: [ready, () => { left = true; return { ...ready, affected_background_tasks: [{ session_id: "s", item_id: "i" }] }; }],
    apply: [new ApiError("busy", 409, "background_tasks_active")] }).request);
  await assert.rejects(runDaemonUpdate({ ...f.options, stopped: () => left }), UpdateCancelled);
  assert.deepEqual(f.asked, []);
  // Left while preparing: following stops.
  left = false;
  const preparing = daemon({ status: [{ ...base, target }], prepare: { ...base, target, phase: "preparing" } });
  const g = flow(preparing.request);
  await assert.rejects(runDaemonUpdate({ ...g.options, pause: async () => { left = true; }, stopped: () => left }), UpdateCancelled);
  assert.deepEqual(preparing.calls, ["status", "prepare"]);
});

test("nothing to install does nothing and is not reported as installed", async () => {
  // The update went away before the tap (another client changed the channel).
  const none = daemon({ status: [base] });
  assert.deepEqual(await runDaemonUpdate(flow(none.request).options), { installed: false, status: base });
  assert.deepEqual(none.calls, ["status"]);
});

test("a clear answer while following is reported at once, not as an outage", async () => {
  for (const status of [403, 404, 501]) {
    const d = daemon({ status: [new ApiError("no", status, "x")] });
    await assert.rejects(followUpdate(flow(d.request).options, () => true), (error: ApiError) => { assert.equal(error.status, status, String(error)); return true; });
    assert.deepEqual(d.calls, ["status"]);
  }
});

test("after a lost apply response, a cancelled wait stays prepared; an apply never seen keeps its error", async () => {
  const gateway = new ApiError("Bad gateway", 502, "http_error");
  const cancelled = daemon({ status: [ready, { ...base, target, phase: "waiting" }, ready], apply: [gateway] });
  await assert.rejects(runDaemonUpdate(flow(cancelled.request).options), UpdateWaitCancelled);
  const unseen = daemon({ status: [ready, ready], apply: [gateway] });
  await assert.rejects(runDaemonUpdate(flow(unseen.request).options), (error) => error === gateway);
});

test("the button offers one action per phase", () => {
  assert.equal(updateButtonAction(undefined), undefined);
  assert.equal(updateButtonAction(base), "check");
  assert.equal(updateButtonAction({ ...base, target }), "update");
  assert.equal(updateButtonAction({ ...base, phase: "failed", target }), "update");
  assert.equal(updateButtonAction(ready), "update");
  assert.equal(updateButtonAction({ ...base, phase: "waiting" }), "cancel");
  assert.equal(updateButtonAction({ ...base, phase: "applying" }), undefined);
  assert.ok(updatesUnsupported(new ApiError("x", 501, "not_implemented")));
  assert.ok(updatesUnsupported(new ApiError("x", 404, "http_error")));
  assert.ok(!updatesUnsupported(new ApiError("x", 500, "internal_error")));
});

test("the client reads and drives /updates with the owner token", async () => {
  const requests: { url: string; method?: string; body?: unknown; auth?: string | null }[] = [];
  const client = new DaemonClient({ id: "h", name: "Home", baseUrl: "https://home.test", token: "secret" }, async (url, init) => {
    requests.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init?.headers).get("Authorization") });
    return Response.json({ code: "ok", data: base });
  });
  assert.deepEqual(await client.updates("status"), base);
  await client.updates("channel", { channel: "stable" });
  await client.updates("apply", { interruptBackgroundTasks: true });
  await client.updates("check");
  await client.updates("check", { expectedCommit: "a".repeat(40) });
  assert.deepEqual(requests.map(({ url, method, body }) => [url, method, body]), [
    ["https://home.test/updates", "GET", undefined],
    ["https://home.test/updates", "POST", { action: "channel", channel: "stable" }],
    ["https://home.test/updates", "POST", { action: "apply", interrupt_background_tasks: true }],
    ["https://home.test/updates", "POST", { action: "check" }],
    ["https://home.test/updates", "POST", { action: "check", expected_commit: "a".repeat(40) }],
  ]);
  assert.ok(requests.every((request) => request.auth === "Bearer secret"));
  // A read with a short allowance gives up on a daemon that does not answer.
  const silent = new DaemonClient({ id: "h", name: "Home", baseUrl: "https://home.test", token: "secret" }, (_url, init) =>
    new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
  const started = Date.now();
  await assert.rejects(silent.updates("status", { timeout: 50 }));
  assert.ok(Date.now() - started < 2000);
  const broken = new DaemonClient({ id: "h", name: "Home", baseUrl: "https://home.test", token: "secret" }, async () =>
    Response.json({ code: "ok", data: { version: 1 } }));
  await assert.rejects(broken.updates("status"), /Invalid update status/);
});

test("a mismatch found here keeps the reported state, and is known while the daemon reports it", async () => {
  const { KnownFailures } = await import("../src/core/daemonUpdates");
  // Prepared A; the apply answer already names B (another client re-prepared): still checked against A.
  const other = { version: "0.0.5-dev.9", commit: "cccccccccccc3" };
  const finished = { ...base, ...other, phase: "completed" as const };
  const e = daemon({ status: [ready, finished], apply: [{ ...base, target: other, phase: "waiting" }] });
  const error = await runDaemonUpdate(flow(e.request).options).then(() => undefined, (err) => err);
  assert.ok(error instanceof UpdateMismatch);
  assert.deepEqual(error.status, finished);
  const known = new KnownFailures();
  known.record(error.status, error);
  assert.equal(known.get(finished), error);
  assert.equal(known.get({ ...finished, commit: target.commit }), undefined);
  assert.equal(known.get({ ...finished, phase: "idle" }), undefined);
});

test("a run stopped while a request was in flight stays stopped when the screen returns", async () => {
  // As the screen does: one token per run, set when the screen hides, never cleared.
  const token = { stopped: false };
  let shown = true;
  const d = daemon({
    status: [{ ...base, target }],
    prepare: () => {
      // Hidden and shown again before the prepare answer arrives.
      shown = false; token.stopped = true; shown = true;
      return ready;
    },
    apply: [done],
  });
  await assert.rejects(runDaemonUpdate({ ...flow(d.request).options, stopped: () => token.stopped || !shown }), UpdateCancelled);
  assert.deepEqual(d.calls, ["status", "prepare"], "no apply after the screen came back");
});

test("an update already running elsewhere is not an error to report", async () => {
  const { UpdateAlreadyRunning, KnownFailures } = await import("../src/core/daemonUpdates");
  const d = daemon({ status: [{ ...base, target, phase: "applying" }] });
  await assert.rejects(runDaemonUpdate(flow(d.request).options), UpdateAlreadyRunning);
  assert.deepEqual(d.calls, ["status"]);
  const known = new KnownFailures();
  known.record(done, new Error("x"));
  known.clear();
  assert.equal(known.get(done), undefined);
});

test("branch prepare and activation use the displayed SHA even when versions match", async () => {
  const commit = "b".repeat(40);
  const candidate: UpdateStatus = {...base,channel:"branch:topic/test",target:{version:base.version,commit}};
  const calls:string[]=[];
  const options=flow(async(action,input)=>{
    calls.push(action);
    if(action==="status") return candidate;
    assert.equal(input?.expectedCommit,commit);
    if(action==="prepare") return {...candidate,phase:"ready"};
    return {...candidate,phase:"completed",commit,target:undefined};
  }).options;
  await assert.rejects(runDaemonUpdate({...options,expectedCommit:"a".repeat(40)}),/changed/);
  assert.deepEqual(calls,["status"]);
  assert.equal((await runDaemonUpdate({...options,expectedCommit:commit})).installed,true);
});

test("a replacement branch build cannot inherit the previous update approval", async () => {
  const commit = "a".repeat(40);
  const selected: UpdateStatus = { ...base, channel: "branch:topic", target: { version: base.version, commit } };
  const calls: string[] = [];
  const { options } = flow(async (action) => {
    calls.push(action);
    return action === "status" ? selected : { ...selected, phase: "ready", target: { version: base.version, commit: "b".repeat(40) } };
  });
  await assert.rejects(runDaemonUpdate({ ...options, expectedCommit: commit }), /changed/);
  assert.deepEqual(calls, ["status","prepare"]);
});
