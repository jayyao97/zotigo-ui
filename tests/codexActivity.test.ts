import assert from "node:assert/strict";
import test from "node:test";
import { codexActivity } from "../shared/codexActivity";
import { setLocale } from "../shared/i18n/index";
import { buildToolRenderProjection, historicalToolSummary } from "../shared/sessionDisplay";
import type { DisplayItem } from "../shared/zotigod";

const web = { codex_activity: true, name: "codex.webSearch", arguments: "{}" };
const completed = { status: "completed" };
const url = "https://adventofcode.com/2026/day/4";

test("completion adds the web target, preserves the full URL, and rounds only the summary", () => {
  const activity = codexActivity(web, { json: { ...completed, action: "openPage", url, duration_ms: 2755 } })!;
  assert.equal(activity.label, "Opened page adventofcode.com/2026/day/4");
  assert.equal(activity.duration, "2.8s");
  assert.deepEqual(activity.fields, [["URL", url], ["Status", "Completed"], ["Duration", "2755 ms"]]);
  assert.equal(JSON.parse(activity.copy).url, url);
  assert.equal(codexActivity(web, undefined, true)?.label, "Web activity · Running");
});

test("actions use localized labels and retain targets from the call", () => {
  setLocale("zh-CN");
  try {
    const search = { ...web, arguments: JSON.stringify({ action: "search", query: "测试" }) };
    assert.equal(codexActivity(search, { json: completed })?.label, "已搜索网页 测试");
    const find = codexActivity(web, { json: { ...completed, action: "findInPage", pattern: "关键词", url } })!;
    assert.equal(find.label, "已在页内查找 关键词");
    assert.equal(find.fields[0][1], url);
    assert.equal(codexActivity({ codex_activity: true, name: "codex.imageView" }, { json: { ...completed, file: "task.png" } })?.label, "已查看图片 task.png");
    assert.equal(codexActivity({ codex_activity: true, name: "codex.sleep" }, { json: { ...completed, duration_ms: 5000 } })?.duration, "5秒");
    const items = [{ content: [web, search].map(tool_call => ({ type: "tool_call", tool_call })) }] as DisplayItem[];
    assert.equal(historicalToolSummary(items), "2 项 Codex 活动");
  } finally {
    setLocale("en");
  }
});

test("unknown activities tolerate malformed input without claiming success or using the shell renderer", () => {
  const call = { codex_activity: true, name: "codex.futureCommand", arguments: "{" };
  const failed = codexActivity(call, { is_error: true, json: { action: "inspect", status: "failed", duration_ms: -1, secret: "hidden" } })!;
  assert.equal(failed.label, "Codex activity futureCommand · inspect · Failed");
  assert.equal(failed.icon, "tool");
  assert.equal(failed.duration, "");
  assert.doesNotMatch(failed.copy, /hidden/);
  assert.match(codexActivity(web, { json: { status: "exit_status_unknown" } })!.label, /Status unknown/);
  for (const name of ["sleep", "shell", "read_file", "webSearch"]) assert.equal(codexActivity({ name }), undefined);
});

test("MCP tools with a codex prefix keep their text and media", () => {
  assert.equal(codexActivity({ name: "codex.lookup" }, { text: "real output" }), undefined);
});

test("a late status correction retains provisional activity details without merging unrelated tool results", () => {
  for (const activity of [true, false]) {
    const rows = [
      { id: "call", content: [{ type: "tool_call", tool_call: { ...web, id: "web", codex_activity: activity } }] },
      { id: "pending", content: [{ type: "tool_result", tool_result: { tool_call_id: "web",
        json: { action: "openPage", url, duration_ms: 3200, status: "exit_status_unknown" } } }] },
      { id: "final", content: [{ type: "tool_result", tool_result: { tool_call_id: "web", json: { status: "completed" } } }] },
    ].map((row, i) => ({ ...row, type: "assistant_message", sequence: i + 1, created_at: "now" })) as DisplayItem[];
    const result = buildToolRenderProjection(rows).resultsByCall.get("call:0");
    if (activity) {
      const card = codexActivity(web, result)!;
      assert.equal(card.label, "Opened page adventofcode.com/2026/day/4");
      assert.equal(card.duration, "3.2s");
    } else {
      assert.deepEqual(result?.json, { status: "completed" });
    }
  }
});
