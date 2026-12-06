import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, DaemonClient } from "../src/core/client";
import { catalogRecoveryKey, changeFrequencyKind, parseClock, parseRunAt, runAtText, runtimeInput, sameRuntime, scheduleRuntimeChoice } from "../src/core/scheduleForm";

const connection = { id: "a", name: "Home", baseUrl: "https://home.test", token: "secret-a" };
const ok = (data: unknown) => Response.json({ code: "ok", data });

test("schedules: an older daemon is unsupported, not an error, and runs default to empty", async () => {
  const requests: { url: string; method?: string; body?: string }[] = [];
  let supported = false;
  const client = new DaemonClient(connection, async (url, init) => {
    requests.push({ url: String(url), method: init?.method, body: init?.body as string | undefined });
    if (!supported) return Response.json({ code: "not_found", message: "no" }, { status: 404 });
    return ok({ items: [{ id: "s1", workspace_id: "w", target: "new_session", title: "T", prompt: "P", state: "active", created_at: "", updated_at: "" }] });
  });
  assert.equal(await client.listSchedules(), null);
  supported = true;
  const items = await client.listSchedules({ sessionId: "s/1" });
  assert.deepEqual(items?.[0].runs, []);
  assert.equal(new URL(requests[1].url).search, "?session_id=s%2F1");
});

test("schedule mutations use the public routes and never repeat a run", async () => {
  const calls: string[] = [];
  const client = new DaemonClient(connection, async (url, init) => {
    calls.push(`${init?.method ?? "GET"} ${new URL(String(url)).pathname}`);
    return ok({ at: "", status: "started" });
  });
  await client.updateSchedule("a b", { state: "paused" });
  await client.runSchedule("a b");
  await client.deleteSchedule("a b");
  assert.deepEqual(calls, ["PATCH /schedules/a%20b", "POST /schedules/a%20b/run", "DELETE /schedules/a%20b"]);
});

test("frequency presets keep the chosen time and typed clocks are validated", () => {
  assert.deepEqual(changeFrequencyKind({ kind: "daily", hour: 22, minute: 30 }, "weekly"), { kind: "weekly", day: 1, hour: 22, minute: 30 });
  assert.deepEqual(changeFrequencyKind({ kind: "daily", hour: 7, minute: 5 }, "hourly"), { kind: "hourly", minute: 5 });
  assert.equal(changeFrequencyKind({ kind: "weekdays", hour: 8, minute: 0 }, "cron").kind, "cron");
  assert.deepEqual(parseClock("9:05"), { hour: 9, minute: 5 });
  assert.equal(parseClock("24:00"), undefined);
  assert.equal(parseClock("12:6"), undefined);
});

test("a one-time run is typed in full, in local time, and never as a bare date", () => {
  // Typed character by character the space must survive; only complete
  // values become a frequency.
  assert.equal(parseRunAt("2026-12-31"), undefined);
  assert.equal(parseRunAt("2026-12-31 "), undefined);
  assert.equal(parseRunAt("2026-12-31 9:0"), undefined);
  assert.equal(parseRunAt("2026-12-31 9:05"), "2026-12-31T09:05");
  assert.equal(parseRunAt("2026-02-30 09:00"), undefined);
  assert.equal(parseRunAt("2026-12-31 24:00"), undefined);
  assert.equal(runAtText("2026-12-31T09:05"), "2026-12-31 09:05");
});

test("a daemon that predates a route answers with plain text and still counts as unsupported", async () => {
  const client = new DaemonClient(connection, async () => new Response("404 page not found\n", { status: 404 }));
  assert.equal(await client.listSchedules(), null);
  await assert.rejects(client.createSchedule({ title: "t", prompt: "p", workspace_id: "w" }), (error: unknown) =>
    error instanceof ApiError && error.status === 404 && error.message === "404 page not found");
});

test("picking the preset already in use keeps its date, day and time", () => {
  const once = { kind: "once", at: "2027-01-02T03:04" } as const;
  assert.equal(changeFrequencyKind(once, "once"), once);
  const weekly = { kind: "weekly", day: 5, hour: 8, minute: 15 } as const;
  assert.equal(changeFrequencyKind(weekly, "weekly"), weekly);
});

test("a saved new-session runtime round-trips through the picker", () => {
  const codex = { target: "new_session", agent: "codex", model: "gpt-6.2-astra", reasoning_effort: "high" } as const;
  const choice = scheduleRuntimeChoice(codex);
  assert.deepEqual(choice, { agent: "codex", model: "gpt-6.2-astra", reasoningEffort: "high" });
  assert.deepEqual(runtimeInput(choice!), { agent: "codex", model: "gpt-6.2-astra", reasoning_effort: "high" });
  assert.deepEqual(runtimeInput({ agent: "zotigo", profile: "" }), { agent: "zotigo" });
  // A schedule that delivers into a session has no runtime of its own.
  assert.equal(scheduleRuntimeChoice({ ...codex, target: "this_session" }), undefined);
  assert.equal(sameRuntime(choice, { agent: "codex", model: "gpt-6.2-astra", reasoningEffort: "high" }), true);
  assert.equal(sameRuntime(choice, { agent: "codex", model: "gpt-6.2-sol", reasoningEffort: "high" }), false);
});

test("the catalog is read again once schedules turn supported, not on every poll", () => {
  // Skipped (null) while unsupported; each poll's new list keeps the same key,
  // so the effect fires once and a slow read is not restarted.
  assert.equal(catalogRecoveryKey(null, null), "idle");
  assert.equal(catalogRecoveryKey([], null), "recover");
  assert.equal(catalogRecoveryKey([{ id: "a" }], null), "recover");
  assert.equal(catalogRecoveryKey([], undefined), "idle");
  assert.equal(catalogRecoveryKey([], { projects: [] }), "idle");
});
