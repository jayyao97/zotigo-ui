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
import type { Schedule } from "../shared/schedules";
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
  const replacements = { window: dom.window, document: dom.window.document, Node: dom.window.Node, Event: dom.window.Event, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, HTMLTextAreaElement: dom.window.HTMLTextAreaElement, HTMLSelectElement: dom.window.HTMLSelectElement, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true };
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
    const sections = [...document.querySelectorAll<HTMLElement>(".schedule-project")];
    assert.deepEqual(sections.map(section => section.querySelector("h2")?.textContent), ["Project One", "Other workspaces"]);
    assert.deepEqual([...sections[0].querySelectorAll("h3")].map(node => node.textContent), ["Main"]);
    assert.equal(sections[1].querySelector("h3")?.textContent, "w-gone");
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
    let openedPage = 0;
    await act(async () => root.render(<SessionSchedules key="again" client={client} sessionId="s1" active onOpenSchedules={() => { openedPage++; }} />));
    await flush();
    const titles = [...document.querySelectorAll(".session-schedule strong")].map(node => node.textContent);
    assert.deepEqual(titles, ["Into me", "Created here"]);
    await act(async () => click(document.querySelector(".session-schedule")!));
    assert.equal(openedPage, 1);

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
