import test from "node:test";
import assert from "node:assert/strict";
import {
  Personal,
  parseIndex,
  inbox,
  localKey,
  anchor,
  mentionQuery,
  insertMention,
  references,
  incoming,
  dispatchIssues,
  lastPoint,
} from "../shared/attention";
import { workLink } from "../shared/workLinks";
import type { DisplayItem } from "../shared/zotigod";
const row: DisplayItem = {
  id: "x",
  type: "user_message",
  command: { text: "original" },
  sequence: 4,
  created_at: "",
};
const data = {
  pending: [
    { kind: "input", session: "sess_a", title: "A", sequence: 1 },
    { kind: "approval", session: "sess_a", title: "A", sequence: 2 },
    { kind: "decision", task: "task_a", version: 1, evidence: "a", title: "Task" },
  ],
  links: [
    { session: "sess_a", title: "Private title", through: 6, unread: true },
    { task: "task_a", title: "Task" },
  ],
};
function fixture() {
  const map = new Map<string, string>();
  return {
    map,
    open: (scope = "one") =>
      new Personal(
        {
          get: async (k) => map.get(k) ?? null,
          set: async (k, v) => {
            map.set(k, v);
          },
        },
        localKey(scope),
      ),
  };
}
test("independent read, decision, saved and snoozed states survive reload without storing text", async () => {
  const { open, map } = fixture(),
    store = open();
  const index = parseIndex(data);
  const [first, second, third] = index.pending;
  const key = anchor({ session: "sess_a", sequence: 4 });
  await Promise.all([
    store.change("later", first.key),
    store.change("done", third.key),
    store.change("save", key),
    store.change("resume", key),
  ]);
  const next = open();
  await next.change("last", "#session-sess_b/3");
  const list = inbox(index, next.snapshot(), Date.now());
  assert.deepEqual(
    list.due.map((v) => v.key),
    [second.key, key],
  );
  assert.equal(list.resume?.key, key);
  assert.equal(list.later.length, 1);
  assert.equal(inbox(index, next.snapshot(), Date.now() + 3600001).due.length, 3);
  assert.ok(!JSON.stringify([...map]).includes("Private"));
  const resolved = parseIndex({ pending: [], links: [] });
  assert.equal(inbox(resolved, next.snapshot(), Date.now()).due.length, 1);
  assert.equal(inbox(index, open("two").snapshot(), Date.now()).due.length, 3);
  const fresh = parseIndex({ ...data, pending: [{ ...data.pending[2], evidence: "new" }] });
  assert.equal(inbox(fresh, next.snapshot(), Date.now()).due.length, 2);
  await next.change("done", key);
  await next.change("clear", key);
  assert.equal(inbox(resolved, next.snapshot(), Date.now()).resume?.key, "#session-sess_b/3");
  assert.equal(inbox(resolved, next.snapshot(), Date.now()).due.length, 0);
});
test("references keep suffixes and distinguish historical text from navigable targets", () => {
  const prompt = "check @ori tomorrow";
  const m = mentionQuery(prompt, 10)!;
  const [hit] = references([], "sess_a", [row], m.query);
  const result = insertMention(prompt, m, hit);
  assert.equal(result.text, "check @[original](#session-sess_a/4)  tomorrow");
  assert.deepEqual(workLink(anchor(hit.to)), { session: "sess_a", sequence: 4 });
  assert.equal(mentionQuery("x@example.org", 13), undefined);
  assert.equal(
    references(
      [],
      "sess_a",
      [{ ...row, command: undefined, content: [{ type: "reasoning", text: "private" }] }],
      "",
    ).length,
    0,
  );
  assert.equal(
    parseIndex({ pending: [], links: [{ session: "sess_a/3", title: "smuggled" }] }).links.length,
    0,
  );
});
test("new reports aggregate without changing reading position; paging cannot increment it", () => {
  const report = {
    ...row,
    type: "assistant_message" as const,
    content: [{ type: "text" as const, text: "result" }],
    id: "main_report_a",
    sequence: 6,
  };
  const rows = [row, report, { ...report, id: "main_inbox_b", sequence: 7 }];
  assert.equal(incoming(rows, 5), 2);
  assert.equal(incoming(rows, 7), 0);
  assert.equal(lastPoint("sess_main_agent", rows)?.sequence, 4);
});
test("only explicit dispatch failures offer isolated retry drafts", () => {
  const fail = {
    ...row,
    type: "assistant_message" as const,
    content: ["create_session", "shell", "send_session_message"].map((name, i) => ({
      type: "tool_result",
      tool_result: { tool_name: name, is_error: i !== 2, tool_call_id: String(i) },
    })),
  };
  assert.deepEqual(
    dispatchIssues([fail]).map((e) => e.key),
    ["0"],
  );
});

import { resumeText } from "../shared/attention";
test("resume shows the user's own preceding words only for a visible target", () => {
  const reply = {
    ...row,
    sequence: 5,
    type: "assistant_message" as const,
    content: [{ type: "text" as const, text: "ok" }],
  };
  const later = { ...row, sequence: 6, command: { text: "different goal" } };
  assert.equal(resumeText([row, reply, later], 5), "original");
  assert.equal(resumeText([row, later], 5), "");
});

test("two windows preserve bookmarks, decisions and positions across stale snapshots", async () => {
  let raw: string | null = null;
  let lock = Promise.resolve();
  const storage = {
    get: async () => raw,
    set: async (_: string, value: string) => { raw = value; },
    exclusive: (_: string, write: () => Promise<void>) => (lock = lock.then(write)),
  };
  const a = new Personal(storage, "host"), b = new Personal(storage, "host");
  const first = "#session-sess_a/1", next = "#session-sess_b/2";
  await Promise.all([a.change("save", first), b.change("last", next)]);
  await a.change("done", "decision");
  await b.change("resume", next);
  await a.change("clear", first);
  await b.reload();
  assert.deepEqual(a.snapshot(), b.snapshot());
  assert.ok(b.snapshot().pins[first]);
  assert.equal(b.snapshot().last, next);
  assert.equal(b.snapshot().until.decision, -1);
  assert.equal(b.snapshot().resume, next);
  raw = null;
  await a.reload();
  assert.deepEqual(a.snapshot(), { pins: {}, until: {} });
});

test("cold-start Main follow respects the saved ordinary session until a manual scroll", async () => {
  const { open } = fixture();
  const old = "#session-sess_a/3", main = "#session-sess_main_agent/5";
  await open().change("last", old);
  const restored = open();
  await restored.change("follow", main);
  assert.equal(restored.snapshot().last, old);
  await restored.change("last", main);
  assert.equal(restored.snapshot().last, main);
});

test("an incomplete live index keeps valid requests and flags the missing sources", () => {
  const partial = parseIndex({ ...data, partial: true });
  assert.equal(partial.partial, true);
  assert.deepEqual(partial.pending, parseIndex(data).pending);
  assert.equal(parseIndex(data).partial, undefined);
});

test("a fresh bookmark can go straight to Later and returns exactly once at the deadline", async () => {
  const { open } = fixture();
  const store = open();
  const key = anchor({ session: "sess_a", sequence: 17 });
  const index = parseIndex({ pending: [], links: [] });
  await store.change("saveLater", key);
  const restored = open();
  await restored.change("last", "#session-sess_b/4");
  const marks = restored.snapshot();
  const deadline = marks.until[key];
  assert.ok(marks.pins[key] && deadline >= marks.pins[key] + 3600000);
  assert.equal(inbox(index, marks, deadline - 1).due.length, 0);
  assert.equal(inbox(index, marks, deadline - 1).later[0].key, key);
  assert.equal(inbox(index, marks, deadline).later.length, 0);
  assert.deepEqual(inbox(index, marks, deadline).due.map(e => e.key), [key]);
  await restored.change("now", key);
  assert.equal(inbox(index, restored.snapshot(), Date.now()).due.length, 1);
  await restored.change("done", key);
  assert.equal(inbox(index, restored.snapshot(), deadline).due.length, 0);
});
