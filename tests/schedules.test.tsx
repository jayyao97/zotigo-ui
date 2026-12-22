import { installDialogMethods } from "./support/dialog";
import "./support/domBeforeReact";
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

import { createSchedule, deleteSchedule, listSchedules, runSchedule, setDaemonBaseUrl, updateSchedule } from "../backend/zotigod";
import { formatChannelOrigin } from "../shared/channelOrigin";
import type { ClientApi, DesktopProject, DesktopWorkspace } from "../shared/clientTypes";
import { setLocale } from "../shared/i18n/index";
import { describeScheduleFrequency, frequencyCron, frequencyTiming, parseCronFrequency, scheduleFrequency, toLocalDateTimeInput, type RecurringFrequency } from "../shared/scheduleFrequency";
import type { Schedule, ScheduleUpdateInput } from "../shared/schedules";
import { canEnableCompleted, completedPageFor, groupSchedules, latestRun, newestRuns } from "../shared/scheduleList";
import { ClientContext } from "../src/ClientContext";
import { SchedulesPage, SessionSchedules } from "../src/schedules/SchedulesPage";

test("schedule presets compile to cron and parse back", () => {
  const presets: RecurringFrequency[] = [
    { kind: "hourly", minute: 5 },
    { kind: "daily", hour: 9, minute: 30 },
    { kind: "weekdays", hour: 18, minute: 0 },
    { kind: "weekly", day: 1, hour: 8, minute: 15 },
    { kind: "weekly", day: 0, hour: 23, minute: 59 },
  ];
  assert.deepEqual(presets.map(frequencyCron), ["5 * * * *", "30 9 * * *", "0 18 * * 1-5", "15 8 * * 1", "59 23 * * 0"]);
  for (const preset of presets) assert.deepEqual(parseCronFrequency(frequencyCron(preset)), preset);
  for (const custom of ["*/15 * * * *", "0 9 1 * *", "0 9 * * 1,3", "60 9 * * *", "0 24 * * *", "0 9 * * 7", "0 9 * *"]) {
    assert.deepEqual(parseCronFrequency(custom), { kind: "cron", expression: custom });
  }
  assert.deepEqual(parseCronFrequency("  0   9 * * 1-5 "), { kind: "weekdays", hour: 9, minute: 0 });
  assert.equal(frequencyCron({ kind: "cron", expression: " 0  9 * * * " }), "0 9 * * *");
  assert.deepEqual(frequencyTiming({ kind: "daily", hour: 7, minute: 0 }, "Asia/Shanghai"), { cron: "0 7 * * *", timezone: "Asia/Shanghai" });
  const at = new Date(2030, 4, 6, 7, 8);
  assert.deepEqual(frequencyTiming({ kind: "once", at: toLocalDateTimeInput(at) }, "UTC"), { at: at.toISOString() });
  assert.deepEqual(scheduleFrequency({ at: at.toISOString() }), { kind: "once", at: "2030-05-06T07:08" });
  assert.deepEqual(scheduleFrequency({ cron: "0 9 * * *" }), { kind: "daily", hour: 9, minute: 0 });
});

test("schedule frequency renders presets in words and custom cron raw", () => {
  setLocale("en");
  assert.equal(describeScheduleFrequency({ cron: "0 9 * * 1-5", timezone: "UTC" }, "UTC"), "Weekdays at 09:00");
  assert.equal(describeScheduleFrequency({ cron: "5 * * * *", timezone: "UTC" }, "UTC"), "Hourly at :05");
  assert.equal(describeScheduleFrequency({ cron: "30 8 * * 1", timezone: "Asia/Shanghai" }, "UTC"), "Every Monday at 08:30 (Asia/Shanghai)");
  assert.equal(describeScheduleFrequency({ cron: "*/15 * * * *", timezone: "UTC" }, "UTC"), "Cron */15 * * * * (UTC)");
  setLocale("zh-CN");
  try {
    assert.equal(describeScheduleFrequency({ cron: "0 9 * * *", timezone: "UTC" }, "UTC"), "每天 09:00");
  } finally { setLocale("en"); }
});

test("scheduled user messages are labelled with the schedule title", () => {
  setLocale("en");
  assert.equal(formatChannelOrigin({ source: "schedule", conversation_name: "Daily digest", external_message_id: "sch_1", actor: { id: "sch_1", role: "automation" } }), "Scheduled task · Daily digest");
  setLocale("zh-CN");
  try {
    assert.equal(formatChannelOrigin({ source: "schedule", conversation_name: "日报", actor: { id: "sch_1", role: "automation" } }), "定时任务 · 日报");
  } finally { setLocale("en"); }
});

test("schedule API client uses the public endpoints and validates results", async () => {
  const requests: Array<{ line: string; body: string }> = [];
  let status = 404;
  let payload: unknown = {};
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      requests.push({ line: `${request.method} ${request.url}`, body });
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(payload));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert(address && typeof address !== "string");
  setDaemonBaseUrl(`http://127.0.0.1:${address.port}`);
  const row = { id: "sch_1", workspace_id: "w", target: "new_session", title: "Digest", prompt: "Summarize", cron: "0 9 * * *", timezone: "UTC", agent: "zotigo", profile: "default", state: "active", next_run_at: "2030-01-01T09:00:00Z", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", policy: "hidden", runs: [{ at: "2026-01-02T09:00:00Z", status: "started", session_id: "s2" }] };
  try {
    assert.equal(await listSchedules(), null);
    status = 200; payload = { items: [row] };
    const [schedule] = (await listSchedules({ sessionId: "s/1" }))!;
    assert.equal(requests.at(-1)?.line, "GET /schedules?session_id=s%2F1");
    assert.equal("policy" in schedule, false);
    assert.deepEqual(schedule.runs, [{ at: "2026-01-02T09:00:00Z", status: "started", session_id: "s2" }]);
    await listSchedules();
    assert.equal(requests.at(-1)?.line, "GET /schedules");
    payload = row;
    await createSchedule({ workspace_id: "w", title: "Digest", prompt: "Summarize", cron: "0 9 * * *", timezone: "UTC" });
    assert.equal(requests.at(-1)?.line, "POST /schedules");
    assert.deepEqual(JSON.parse(requests.at(-1)!.body), { workspace_id: "w", title: "Digest", prompt: "Summarize", cron: "0 9 * * *", timezone: "UTC" });
    await updateSchedule("sch/1", { state: "paused" });
    assert.equal(requests.at(-1)?.line, "PATCH /schedules/sch%2F1");
    assert.deepEqual(JSON.parse(requests.at(-1)!.body), { state: "paused" });
    payload = { at: "2026-01-03T00:00:00Z", manual: true, status: "queued" };
    assert.deepEqual(await runSchedule("sch_1"), { at: "2026-01-03T00:00:00Z", manual: true, status: "queued" });
    assert.equal(requests.at(-1)?.line, "POST /schedules/sch_1/run");
    payload = { ok: true };
    await deleteSchedule("sch_1");
    assert.equal(requests.at(-1)?.line, "DELETE /schedules/sch_1");
    payload = { items: [{ ...row, state: "unknown" }] };
    await assert.rejects(listSchedules());
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

function installDom() {
  const dom = new JSDOM("<!doctype html><html><body><div id=root></div></body></html>", { pretendToBeVisual: true, url: "http://localhost/" });
  installDialogMethods(dom);
  const replacements = { window: dom.window, document: dom.window.document, Node: dom.window.Node, Event: dom.window.Event, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, HTMLTextAreaElement: dom.window.HTMLTextAreaElement, HTMLSelectElement: dom.window.HTMLSelectElement, KeyboardEvent: dom.window.KeyboardEvent, navigator: dom.window.navigator,
    // The runtime menu restores focus on the next frame.
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true };
  const previous = Object.fromEntries(Object.keys(replacements).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, { configurable: true, value, writable: true });
  return () => {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
    dom.window.close();
  };
}

const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const click = (element: Element) => element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
function button(container: ParentNode, label: string) {
  const result = [...container.querySelectorAll<HTMLButtonElement>("button")].find(value => value.textContent?.trim() === label);
  assert.ok(result, `button ${label}`);
  return result;
}

function schedule(values: Partial<Schedule>): Schedule {
  return { id: "sch", workspace_id: "w1", target: "new_session", title: "Task", prompt: "Do it", cron: "0 9 * * *", timezone: "UTC", state: "active", created_at: "", updated_at: "", runs: [], ...values };
}

test("schedule ordering uses run timestamps even when the automatic run was recorded last", () => {
  const manual = { at: "2026-01-01T09:00:03+08:00", manual: true, status: "started" as const };
  const automatic = { at: "2026-01-01T01:00:00Z", status: "failed" as const };
  const delayed = schedule({ id: "late", state: "completed", runs: [manual, automatic] });
  const other = schedule({ state: "completed", runs: [{ ...automatic, at: "2026-01-01T01:00:01Z" }] });
  const { completed } = groupSchedules([other, delayed]);
  assert.deepEqual(completed, [delayed, other]);
  assert.deepEqual(newestRuns(delayed), [manual, automatic]);
  assert.equal(latestRun(delayed), manual);
  assert.deepEqual(delayed.runs, [manual, automatic]);
  assert.equal(completedPageFor(completed, "missing"), undefined);
});

test("only completed tasks with remaining timing can be enabled directly", () => {
  const now = Date.parse("2026-02-02T10:00:00Z");
  const future = schedule({ state: "completed", cron: undefined, at: "2026-02-02T10:00:01Z" });
  assert.ok(canEnableCompleted(future, now));
  assert.ok(canEnableCompleted(schedule({ state: "completed" }), now));
  assert.equal(canEnableCompleted(future, now + 1000), false);
  assert.equal(canEnableCompleted({ ...future, state: "paused" }, now), false);
});

test("Scheduled page groups schedules and drives pause, run, and delete", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  const projects: DesktopProject[] = [{ id: "p1", name: "Project One", created_at: "", updated_at: "" }];
  const workspaces: DesktopWorkspace[] = [{ id: "w1", project_id: "p1", title: "Main", root_path: "/w1", status: "ready", created_at: "", updated_at: "" }];
  let items: Schedule[] = [
    schedule({ id: "a", title: "Morning digest", runs: [{ at: "2026-01-01T09:00:00Z", status: "failed", error: "profile missing" }, { at: "2026-01-02T09:00:00Z", status: "started", session_id: "run-session" }] }),
    schedule({ id: "b", title: "Session ping", target: "this_session", session_id: "s1", cron: "*/30 * * * *", state: "paused", paused_reason: "session archived" }),
    schedule({ id: "c", workspace_id: "w-gone", title: "Orphan" }),
  ];
  const calls: string[] = [];
  const opened: string[] = [];
  const client = {
    listSchedules: async () => items,
    createSchedule: async () => { throw new Error("unexpected"); },
    updateSchedule: async (id: string, input: { state?: string }) => { calls.push(`update ${id} ${input.state}`); items = items.map(item => item.id === id ? { ...item, state: input.state as Schedule["state"] } : item); return items[0]; },
    runSchedule: async (id: string) => { calls.push(`run ${id}`); return { at: "2026-01-03T00:00:00Z", status: "started" as const }; },
    deleteSchedule: async (id: string) => { calls.push(`delete ${id}`); items = items.filter(item => item.id !== id); },
  };
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api: client as unknown as ClientApi, kind: "web" }}>
      <SchedulesPage client={client} projects={projects} workspaces={workspaces} conversations={[]} bindings={[]} favorites={{ favorites: [], add: () => {}, remove: () => {} } as never} agents={[]}
        sessionTitle={id => id === "s1" ? "Release thread" : undefined} onOpenSession={async id => { opened.push(id); }} />
    </ClientContext.Provider>));
    await flush();
    assert.equal(document.querySelector(".schedule-group h2")?.textContent, "Recurring 3");
    assert.deepEqual([...document.querySelectorAll(".schedule-location")].map(node => node.textContent),
      ["Project One / Main", "Project One / Main", "Other workspaces / w-gone"]);
    const digest = document.querySelector<HTMLElement>('[aria-label="Morning digest"]')!;
    assert.match(digest.textContent ?? "", /Daily at 09:00/);
    assert.match(digest.textContent ?? "", /New session each run/);
    assert.match(digest.textContent ?? "", /Last run/);
    const ping = document.querySelector<HTMLElement>('[aria-label="Session ping"]')!;
    assert.match(ping.textContent ?? "", /Cron \*\/30 \* \* \* \* \(UTC\)/);
    assert.match(ping.textContent ?? "", /Paused: session archived/);
    assert.equal(button(ping, "Run now").disabled, true);
    await act(async () => click(button(ping, "Release thread")));
    assert.deepEqual(opened, ["s1"]);

    await act(async () => click(button(digest, "Run history (2)")));
    const runs = [...digest.querySelectorAll(".schedule-runs li")];
    assert.match(runs[0].textContent ?? "", /Started/);
    assert.match(runs[1].textContent ?? "", /Failed.*profile missing/);
    await act(async () => click(button(runs[0] as HTMLElement, "run-session")));
    assert.deepEqual(opened, ["s1", "run-session"]);

    await act(async () => click(button(digest, "Pause")));
    await flush();
    assert.ok(button(document.querySelector('[aria-label="Morning digest"]')!, "Resume"));
    await act(async () => click(button(document.querySelector('[aria-label="Morning digest"]')!, "Run now")));
    await flush();
    assert.match(document.querySelector(".schedules-status")?.textContent ?? "", /Started a run of “Morning digest”/);
    await act(async () => click(button(document.querySelector('[aria-label="Orphan"]')!, "Delete")));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.match(dialog.textContent ?? "", /Orphan/);
    await act(async () => click(button(dialog, "Delete")));
    await flush();
    assert.deepEqual(calls, ["update a paused", "run a", "delete c"]);
    assert.equal(document.querySelector('[aria-label="Orphan"]'), null);
    assert.equal(document.querySelector('[role="dialog"]'), null);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("Scheduled separates upcoming and paused tasks from paginated completed tasks", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  const once = (title: string, day: number) => schedule({ id: title, title, cron: undefined, at: new Date(Date.UTC(2026, 0, day)).toISOString() });
  let items = [
    once("Later", 3), schedule({ title: "Daily" }), { ...once("Paused", 1), state: "paused" as const }, once("Soon", 2),
    ...Array.from({ length: 21 }, (_, index) => ({
      ...once("Done " + index, 21 - index), state: "completed" as const,
      runs: [{ at: new Date(Date.UTC(2026, 1, index + 1)).toISOString(), status: "started" as const }],
    })),
  ];
  const titles = () => [...document.querySelectorAll(".schedule-card strong")].map(node => node.textContent);
  const client = {
    listSchedules: async () => items, createSchedule: async () => schedule({}), updateSchedule: async () => schedule({}),
    deleteSchedule: async (id: string) => { items = items.filter(item => item.id !== id); },
    runSchedule: async () => ({ at: "", status: "started" as const }),
  };
  try {
    await act(async () => root.render(<SchedulesPage client={client} projects={[]} workspaces={[]} conversations={[]} bindings={[]}
      favorites={{} as never} agents={[]} sessionTitle={() => undefined} onOpenSession={async () => {}} />));
    await flush();
    assert.deepEqual(titles(), ["Daily", "Soon", "Later", "Paused"]);
    assert.equal(document.querySelector(".schedule-group:last-child h2")?.textContent, "One-time 3");
    await act(async () => click(button(document, "Completed 21")));
    assert.equal(titles().length, 20);
    assert.equal(titles()[0], "Done 20");
    await act(async () => click(document.querySelector('[aria-label="Next page"]')!));
    assert.deepEqual(titles(), ["Done 0"]);
    await act(async () => click(button(document, "Delete")));
    await act(async () => click(button(document.querySelector('[role="dialog"]')!, "Delete")));
    await flush();
    assert.equal(titles().length, 20);
    assert.equal(document.querySelector(".schedules-pagination"), null);
    await act(async () => click(button(document, "Current 4")));
    assert.deepEqual(titles(), ["Daily", "Soon", "Later", "Paused"]);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("Scheduled page shows the empty state and session panel lists only related schedules", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  let items: Schedule[] = [];
  const client = { listSchedules: async () => items };
  try {
    await act(async () => root.render(<SessionSchedules client={client} sessionId="s1" active onOpenSchedules={() => {}} />));
    await flush();
    assert.equal(document.querySelector(".session-schedules"), null);
    items = [schedule({ id: "a", title: "Into me", target: "this_session", session_id: "s1" }), schedule({ id: "b", title: "Created here", created_by_session_id: "s1" }), schedule({ id: "c", title: "Elsewhere" })];
    let openedId: string | undefined;
    await act(async () => root.render(<SessionSchedules key="again" client={client} sessionId="s1" active onOpenSchedules={id => { openedId = id; }} />));
    await flush();
    const titles = [...document.querySelectorAll(".session-schedule strong")].map(node => node.textContent);
    assert.deepEqual(titles, ["Into me", "Created here"]);
    await act(async () => click(document.querySelector(".session-schedule")!));
    assert.equal(openedId, "a");

    items = [];
    await act(async () => root.render(<SchedulesPage key="empty" client={{ ...client, createSchedule: async () => schedule({}), updateSchedule: async () => schedule({}), deleteSchedule: async () => {}, runSchedule: async () => ({ at: "", status: "started" }) }}
      projects={[]} workspaces={[]} conversations={[]} bindings={[]} favorites={{} as never} agents={[]} sessionTitle={() => undefined} onOpenSession={async () => {}} />));
    await flush();
    assert.match(document.querySelector(".schedules-empty")?.textContent ?? "", /ask the agent in a session/);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

function type(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : element instanceof window.HTMLSelectElement ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new window.Event(element instanceof window.HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

test("a session link focuses the right history page and rescheduling explicitly re-enables the task", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  let items = Array.from({ length: 21 }, (_, index) => schedule({
    id: String(index), title: "Task " + index, cron: undefined, timezone: undefined,
    at: new Date(Date.UTC(2025, 0, index + 1)).toISOString(), state: "completed", target: "this_session", session_id: "s1",
  }));
  const updates: ScheduleUpdateInput[] = [];
  const client = {
    listSchedules: async () => items, createSchedule: async () => schedule({}),
    updateSchedule: async (id: string, input: ScheduleUpdateInput) => {
      updates.push(input);
      items = items.map(item => item.id === id ? { ...item, ...input } : item);
      return items[0];
    },
    deleteSchedule: async () => {}, runSchedule: async () => ({ at: "", status: "started" as const }),
  };
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api: client as unknown as ClientApi, kind: "web" }}>
      <SchedulesPage initialScheduleId="0" client={client} projects={[]} workspaces={[]} conversations={[]} bindings={[]}
        favorites={{} as never} agents={[]} sessionTitle={() => undefined} onOpenSession={async () => {}} />
    </ClientContext.Provider>));
    await flush();
    assert.equal(document.activeElement?.getAttribute("aria-label"), "Task 0");
    assert.equal(document.querySelector(".schedules-pagination span")?.textContent, "2 / 2");
    await act(async () => click(button(document, "Edit")));
    await act(async () => type(document.querySelector("textarea")!, "New prompt"));
    await act(async () => click(button(document, "Save")));
    await flush();
    assert.deepEqual(updates, [{ prompt: "New prompt" }]);
    await act(async () => click(button(document, "Edit")));
    await act(async () => type(document.querySelector('input[type="datetime-local"]')!, "2099-01-02T10:15"));
    await act(async () => click(button(document, "Save and enable")));
    await flush();
    assert.deepEqual(updates[1], { at: new Date(2099, 0, 2, 10, 15).toISOString(), state: "active" });
    assert.equal(button(document, "Current 1").getAttribute("aria-pressed"), "true");
    assert.equal(document.querySelector(".schedule-card strong")?.textContent, "Task 0");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("an open schedule editor preserves drafts across completion and never silently retries a raced update", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  let item = schedule({ at: "2026-01-02T00:00:00Z", cron: undefined, target: "this_session", session_id: "s1" });
  const updates: ScheduleUpdateInput[] = [];
  const client = {
    listSchedules: async () => [item], createSchedule: async () => item,
    updateSchedule: async (_id: string, input: ScheduleUpdateInput) => {
      updates.push(input);
      item = { ...item, state: "completed", ...input };
      return item;
    },
    deleteSchedule: async () => {}, runSchedule: async () => ({ at: "", status: "started" as const }),
  };
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api: client as unknown as ClientApi, kind: "web" }}>
      <SchedulesPage client={client} projects={[]} workspaces={[]} conversations={[]} bindings={[]}
        favorites={{} as never} agents={[]} sessionTitle={() => undefined} onOpenSession={async () => {}} />
    </ClientContext.Provider>));
    await flush();
    const openAndEdit = async (time: string) => {
      await act(async () => click(button(document, "Edit")));
      await act(async () => type(document.querySelector('input[type="datetime-local"]')!, time));
    };
    await openAndEdit("2099-01-02T10:15");
    await act(async () => click(button(document, "Save")));
    await flush();
    assert.deepEqual(updates, [{ at: new Date(2099, 0, 2, 10, 15).toISOString() }]);
    assert.match(document.body.textContent!, /finished while you were editing/);
    await act(async () => click(button(document, "Save and enable")));
    await flush();
    assert.deepEqual(updates[1], { state: "active" });

    // A user who leaves that prompt can still enable the saved time from history.
    await openAndEdit("2099-01-02T12:00");
    await act(async () => click(button(document, "Save")));
    await flush();
    await act(async () => click(button(document, "Cancel")));
    await act(async () => click(button(document, "Completed 1")));
    await act(async () => click(button(document, "Enable")));
    await flush();
    assert.deepEqual(updates[3], { state: "active" });
    assert.equal(button(document, "Current 1").getAttribute("aria-pressed"), "true");

    await openAndEdit("2099-01-03T11:30");
    item = { ...item, state: "completed" };
    await act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
    await flush();
    await act(async () => click(button(document, "Save and enable")));
    await flush();
    assert.deepEqual(updates[4], { at: new Date(2099, 0, 3, 11, 30).toISOString(), state: "active" });
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("schedule form creates a preset cron and edits only changed fields", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  const workspaces: DesktopWorkspace[] = [{ id: "w1", project_id: "p1", title: "Main", root_path: "/w1", status: "ready", created_at: "", updated_at: "" }];
  const items: Schedule[] = [schedule({ id: "a", title: "Weekly sync", cron: "0 9 * * 1", target: "this_session", session_id: "s1" })];
  const created: unknown[] = [];
  const updated: unknown[] = [];
  const client = {
    listSchedules: async () => items,
    createSchedule: async (input: unknown) => { created.push(input); return items[0]; },
    updateSchedule: async (id: string, input: unknown) => { updated.push([id, input]); return items[0]; },
    runSchedule: async () => ({ at: "", status: "started" as const }),
    deleteSchedule: async () => {},
  };
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api: client as unknown as ClientApi, kind: "web" }}>
      <SchedulesPage client={client} projects={[{ id: "p1", name: "Project One", created_at: "", updated_at: "" }]} workspaces={workspaces}
        conversations={[{ id: "c1", project_id: "p1", workspace_id: "w1", title: "Release thread", created_at: "", updated_at: "" }]}
        bindings={[{ conversation_id: "c1", daemon_session_id: "s1", created_at: "" }]}
        favorites={{ favorites: [] } as never} agents={[]} sessionTitle={() => undefined} onOpenSession={async () => {}} />
    </ClientContext.Provider>));
    await flush();
    await act(async () => click(button(document, "New schedule")));
    let dialog = document.querySelector<HTMLFormElement>("form.schedule-dialog")!;
    const fields = () => [...dialog.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input:not([type=radio]), textarea, select")];
    await act(async () => { type(fields()[0], "Standup notes"); type(dialog.querySelector("textarea")!, "Summarize yesterday"); });
    await act(async () => type(dialog.querySelector<HTMLSelectElement>(".schedule-frequency select")!, "weekdays"));
    await act(async () => type(dialog.querySelector<HTMLInputElement>('input[type="time"]')!, "08:30"));
    await act(async () => click(dialog.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]));
    const session = [...dialog.querySelectorAll("select")].find(select => [...select.options].some(option => option.value === "s1"))!;
    await act(async () => type(session, "s1"));
    await act(async () => { dialog.requestSubmit(); });
    await flush();
    assert.deepEqual(created, [{ title: "Standup notes", prompt: "Summarize yesterday", cron: "30 8 * * 1-5", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, session_id: "s1" }]);
    assert.equal(document.querySelector("form.schedule-dialog"), null);

    await act(async () => click(button(document.querySelector('[aria-label="Weekly sync"]')!, "Edit")));
    dialog = document.querySelector<HTMLFormElement>("form.schedule-dialog")!;
    assert.equal(dialog.querySelector<HTMLSelectElement>(".schedule-frequency select")!.value, "weekly");
    assert.equal(dialog.querySelector<HTMLInputElement>('input[type="time"]')!.value, "09:00");
    await act(async () => type(fields()[0], "Weekly sync v2"));
    await act(async () => { dialog.requestSubmit(); });
    await flush();
    assert.deepEqual(updated, [["a", { title: "Weekly sync v2" }]]);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("editing a new-session schedule can change its runtime, and only a change is sent", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  const workspaces: DesktopWorkspace[] = [{ id: "w1", project_id: "p1", title: "Main", root_path: "/w1", status: "ready", created_at: "", updated_at: "" }];
  const items: Schedule[] = [schedule({ id: "a", title: "Pricing", cron: "0 8 * * *", target: "new_session", agent: "codex", model: "gpt-6.2-sol", reasoning_effort: "high" })];
  const updated: unknown[] = [];
  const agents = [{ id: "codex", label: "Codex", availability: "available", models: [
    { id: "gpt-6.2-sol", display_name: "Sol", supported_reasoning_efforts: ["high"] },
    { id: "gpt-6.2-astra", display_name: "Astra", supported_reasoning_efforts: ["high"] },
  ] }] as never;
  const client = {
    listSchedules: async () => items,
    createSchedule: async () => items[0],
    updateSchedule: async (id: string, input: unknown) => { updated.push([id, input]); return items[0]; },
    runSchedule: async () => ({ at: "", status: "started" as const }),
    deleteSchedule: async () => {},
    getProfiles: async () => ({ default_profile: "default", profiles: [] }),
  };
  const favorites = { items: [{ agent: "codex", model: "gpt-6.2-astra", reasoningEffort: "high" }] } as never;
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api: client as unknown as ClientApi, kind: "web" }}>
      <SchedulesPage client={client} projects={[{ id: "p1", name: "Project One", created_at: "", updated_at: "" }]} workspaces={workspaces}
        conversations={[]} bindings={[]} favorites={favorites} agents={agents} sessionTitle={() => undefined} onOpenSession={async () => {}} />
    </ClientContext.Provider>));
    await flush();
    const edit = async () => {
      await act(async () => click(button(document.querySelector('[aria-label="Pricing"]')!, "Edit")));
      await flush();
      return document.querySelector<HTMLFormElement>("form.schedule-dialog")!;
    };
    let dialog = await edit();
    const trigger = () => dialog.querySelector<HTMLButtonElement>('[aria-label^="Runtime settings:"]')!;
    assert.match(trigger().getAttribute("aria-label")!, /Sol/);
    await act(async () => { dialog.requestSubmit(); });
    await flush();
    assert.deepEqual(updated, [["a", {}]]);

    dialog = await edit();
    await act(async () => click(trigger()));
    await act(async () => click(document.querySelector<HTMLButtonElement>('[role="menuitemradio"]')!));
    await act(async () => { dialog.requestSubmit(); });
    await flush();
    assert.deepEqual(updated[1], ["a", { agent: "codex", model: "gpt-6.2-astra", reasoning_effort: "high" }]);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("editing a Zotigo schedule names a profile, survives Escape in the menu, and retries profiles", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  const workspaces: DesktopWorkspace[] = [{ id: "w1", project_id: "p1", title: "Main", root_path: "/w1", status: "ready", created_at: "", updated_at: "" }];
  const items: Schedule[] = [schedule({ id: "z", title: "Research", target: "new_session", agent: "zotigo", profile: "research" })];
  const updated: unknown[] = [];
  let profileReads = 0;
  let label = "First label";
  const client = {
    listSchedules: async () => items,
    createSchedule: async () => items[0],
    updateSchedule: async (id: string, input: unknown) => { updated.push([id, input]); return items[0]; },
    runSchedule: async () => ({ at: "", status: "started" as const }),
    deleteSchedule: async () => {},
    getProfiles: async () => {
      // The list loads the workspace label first. The editor fails once and retries.
      if (++profileReads === 3) throw new Error("offline");
      return { default_profile: "balanced", profiles: [{ name: "balanced", provider: "p", model: "m" }, { name: "research", display_name: label, provider: "p", model: "m" }] };
    },
  };
  const agents = [{ id: "zotigo", label: "Zotigo", availability: "available", models: [] }] as never;
  try {
    await act(async () => root.render(<ClientContext.Provider value={{ api: client as unknown as ClientApi, kind: "web" }}>
      <SchedulesPage client={client} projects={[{ id: "p1", name: "Project One", created_at: "", updated_at: "" }]} workspaces={workspaces}
        conversations={[]} bindings={[]} favorites={{ items: [] } as never} agents={agents} sessionTitle={() => undefined} onOpenSession={async () => {}} />
    </ClientContext.Provider>));
    await flush();
    assert.match(document.querySelector(".schedule-runtime")!.textContent ?? "", /Zotigo · First label/);
    label = "Lab";
    await act(async () => { document.dispatchEvent(new window.Event("visibilitychange")); });
    await flush();
    assert.match(document.querySelector(".schedule-runtime")!.textContent ?? "", /Zotigo · Lab/);
    await act(async () => click(button(document.querySelector('[aria-label="Research"]')!, "Edit")));
    await flush();
    const dialog = document.querySelector<HTMLFormElement>("form.schedule-dialog")!;
    assert.match(dialog.textContent ?? "", /Could not load profiles/);
    await act(async () => click(button(dialog, "Retry")));
    await flush();
    assert.doesNotMatch(dialog.textContent ?? "", /Could not load profiles/);

    // Type a draft, then open the menu and press Escape: only the menu closes.
    const title = dialog.querySelector<HTMLInputElement>("input")!;
    await act(async () => type(title, "Research v2"));
    const trigger = dialog.querySelector<HTMLButtonElement>('[aria-label^="Runtime settings:"]')!;
    const openProfiles = async () => {
      // The menu remembers the custom pane; open it fresh from the trigger.
      if (trigger.getAttribute("aria-expanded") !== "true") await act(async () => click(trigger));
      // With no favorites the menu may already show the custom rows.
      const custom = [...document.querySelectorAll("button")].find(value => value.textContent === "Custom");
      if (custom) await act(async () => click(custom));
      await act(async () => click(document.querySelector('[data-runtime-section="profile"]')!));
    };
    await openProfiles();
    const menu = document.querySelector(".runtime-settings-submenu")!;
    // No "workspace default": an empty profile would keep the saved one.
    assert.deepEqual([...menu.querySelectorAll('[role="menuitemradio"]')].map(item => item.textContent), ["balanced", "Lab"]);
    const escape = async () => {
      await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    };
    // The first Escape closes the profile list and returns focus to its row.
    await escape();
    assert.equal(document.querySelector(".runtime-settings-submenu"), null);
    assert.equal(document.activeElement, document.querySelector('[data-runtime-section="profile"]'));
    // Each further Escape closes one more level, never the dialog.
    for (let level = 0; level < 3 && document.querySelector(".runtime-settings-menu"); level++) await escape();
    assert.equal(document.querySelector(".runtime-settings-menu"), null);
    assert.ok(document.querySelector("form.schedule-dialog"), "the dialog stays open");
    assert.equal(title.value, "Research v2");

    await openProfiles();
    await act(async () => click(button(document.querySelector(".runtime-settings-submenu")!, "balanced")));
    await act(async () => { dialog.requestSubmit(); });
    await flush();
    assert.deepEqual(updated, [["z", { title: "Research v2", agent: "zotigo", profile: "balanced" }]]);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a schedule runtime cannot switch to Zotigo until a profile can be named", async () => {
  setLocale("en");
  const restore = installDom();
  const root = createRoot(document.querySelector("#root")!);
  const workspaces: DesktopWorkspace[] = [{ id: "w1", project_id: "p1", title: "Main", root_path: "/w1", status: "ready", created_at: "", updated_at: "" }];
  const items: Schedule[] = [schedule({ id: "c", title: "Codex job", target: "new_session", agent: "codex", model: "m1", reasoning_effort: "high" })];
  const updated: unknown[] = [];
  let profiles: { name: string; provider: string; model: string }[] = [];
  const client = {
    listSchedules: async () => items,
    createSchedule: async () => items[0],
    updateSchedule: async (id: string, input: unknown) => { updated.push([id, input]); return items[0]; },
    runSchedule: async () => ({ at: "", status: "started" as const }),
    deleteSchedule: async () => {},
    getProfiles: async () => ({ default_profile: "", profiles }),
  };
  const agents = [
    { id: "zotigo", label: "Zotigo", availability: "available", models: [] },
    { id: "codex", label: "Codex", availability: "available", models: [{ id: "m1", display_name: "M1", supported_reasoning_efforts: ["high"] }] },
  ] as never;
  const render = () => act(async () => root.render(<ClientContext.Provider value={{ api: client as unknown as ClientApi, kind: "web" }}>
    <SchedulesPage client={client} projects={[{ id: "p1", name: "Project One", created_at: "", updated_at: "" }]} workspaces={workspaces}
      conversations={[]} bindings={[]} favorites={{ items: [] } as never} agents={agents} sessionTitle={() => undefined} onOpenSession={async () => {}} />
  </ClientContext.Provider>));
  const agentChoice = async (label: string) => {
    const dialog = document.querySelector<HTMLFormElement>("form.schedule-dialog")!;
    const trigger = dialog.querySelector<HTMLButtonElement>('[aria-label^="Runtime settings:"]')!;
    if (trigger.getAttribute("aria-expanded") !== "true") await act(async () => click(trigger));
    const custom = [...document.querySelectorAll("button")].find(value => value.textContent === "Custom");
    if (custom) await act(async () => click(custom));
    await act(async () => click(document.querySelector('[data-runtime-section="agent"]')!));
    return button(document.querySelector(".runtime-settings-submenu")!, label);
  };
  try {
    await render();
    await flush();
    await act(async () => click(button(document.querySelector('[aria-label="Codex job"]')!, "Edit")));
    await flush();
    // No profiles to name: Zotigo cannot be chosen, so no bare {agent} is sent.
    assert.equal((await agentChoice("Zotigo")).disabled, true);
    await act(async () => click(button(document.querySelector(".dialog-cancel")!.parentElement!, "Cancel")));

    profiles = [{ name: "balanced", provider: "p", model: "m" }];
    await act(async () => click(button(document.querySelector('[aria-label="Codex job"]')!, "Edit")));
    await flush();
    const zotigo = await agentChoice("Zotigo");
    assert.equal(zotigo.disabled, false);
    await act(async () => click(zotigo));
    await act(async () => { document.querySelector<HTMLFormElement>("form.schedule-dialog")!.requestSubmit(); });
    await flush();
    assert.deepEqual(updated, [["c", { agent: "zotigo", profile: "balanced" }]]);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});
