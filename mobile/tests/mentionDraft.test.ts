import test from "node:test";
import assert from "node:assert/strict";
import { appendWorkMention, mentionQuery, insertMention } from "@zotigo/shared/attention";
import { insertSkillCommand, skillCommandQuery } from "@zotigo/shared/skillCommands";
import { mentionDraft, referenceLabels } from "../src/features/conversation/mentionDraft";

const session = "@[Navigation](#session-sess_demo) ";
const task = "@[Follow up](#task-task_second) ";

test("the composer keeps the exact Markdown in the draft and deletes only the selected reference", () => {
  const base = "Compare ";
  const text = appendWorkMention(base, { session: "sess_demo" }, "Navigation");
  const next = appendWorkMention(text, { task: "task_second" }, "Follow up");
  assert.equal(appendWorkMention(next, { session: "sess_demo" }, "Renamed"), next);
  const draft = mentionDraft(next);
  assert.equal(draft.value, base);
  assert.deepEqual(
    draft.tokens.map((t) => t.label),
    ["Navigation", "Follow up"],
  );
  assert.equal(draft.remove(0), base + task);
  assert.equal(draft.remove(1), base + session);
  assert.equal(draft.edit(base + "please"), base + session + task + "please");
  assert.equal(mentionDraft(draft.edit("")).value, "");
  assert.equal(draft.edit(""), session + task);
});

test("editing around references retains surrounding prose, link order and regular Markdown", () => {
  const link = "[reference](https://example.com)";
  const text = "Start " + session + "and " + task + link;
  const draft = mentionDraft(text);
  assert.equal(draft.edit(draft.value), text);
  assert.equal(draft.edit("Start 🪴 and " + link), "Start " + session + "🪴 and " + task + link);
  assert.equal(draft.edit("Start revised " + link), "Start " + session + "revised " + task + link);
  assert.equal(draft.edit("👋 " + draft.value), "👋 " + text);
  assert.equal(mentionDraft(text).edit(""), session + task);
  assert.equal(mentionDraft("😀 " + session + "old").edit("😎 new"), session + "😎 new");
  assert.equal(mentionDraft("@[untrusted](#session-sess_review_x)").tokens.length, 0);
});

test("the native caret is translated before inserting skills and mentions in the middle of a draft", () => {
  const before = "你好 👋 ";
  const text = before + session + "/doc tail " + task;
  const draft = mentionDraft(text);
  const caret = draft.rawCaret(before.length + 4);
  const query = skillCommandQuery(text.slice(0, caret))!;
  const next = insertSkillCommand(text, query, caret, "docs");
  assert.equal(next, before + session + "[$docs]  tail " + task);
  const after = mentionDraft(next);
  assert.equal(after.visibleCaret(caret + next.length - text.length), (before + "[$docs] ").length);
  const edited = after.edit(after.value + "@abc");
  const m = mentionQuery(edited, edited.length)!;
  const inserted = insertMention(edited, m, { title: "Source", to: { session: "sess_demo", sequence: 12 } });
  const withMessage = mentionDraft(inserted.text);
  assert.equal(withMessage.visibleCaret(inserted.caret), after.value.length);
  assert.equal(withMessage.rawCaret(after.value.length), inserted.caret);
  assert.equal(withMessage.remove(2), next);
});

test("ambiguous chip titles distinguish tasks, sessions, messages and shared ID suffixes", () => {
  const rows = ["#session-sess_a123456", "#session-sess_b123456", "#session-sess_b123456/5", "#task-task_123456"].map(
    (href) => ({ href, label: "Review" }),
  );
  const labels = referenceLabels([...rows, { href: "#session-sess_c", label: "Build" }]);
  assert.equal(new Set(labels).size, 5);
  assert.equal(labels[4], "Build");
});
