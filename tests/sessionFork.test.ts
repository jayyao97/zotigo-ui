import assert from "node:assert/strict";
import test from "node:test";
import { hasUnresolvedTurnItems, orderLateTurnItems } from "../shared/sessionDisplay";
import { createForkRequestId, sessionTurnActions } from "../shared/sessionFork";
import type { DisplayItem, DisplayItemType } from "../shared/zotigod";

test("fork request IDs work on HTTP without randomUUID", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  const browserCrypto = { getRandomValues: crypto.getRandomValues.bind(crypto) };
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: browserCrypto });
  try {
    const ids = Array.from({ length: 100 }, () => createForkRequestId());
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) assert.match(id, /^fork-[0-9a-f]{32}$/);
  } finally {
    Object.defineProperty(globalThis, "crypto", descriptor);
  }
});

function item(sequence: number, type: DisplayItemType, turnId?: string, text?: string): DisplayItem {
  return { id: String(sequence), sequence, type, created_at: new Date(0).toISOString(),
    turn: turnId ? { id: turnId } : undefined, content: text ? [{ type: "text", text }] : undefined };
}

test("only completed turns have a footer, copying the final response without progress messages", () => {
  const actions = sessionTurnActions([
    item(1, "turn_started", "a"), item(2, "assistant_message", "a", "First"),
    item(3, "assistant_message", "a", "Second"), item(4, "turn_completed", "a"),
    item(5, "user_message"), item(6, "turn_started", "b"), item(7, "assistant_message", "b", "Working"),
  ]);
  assert.equal(actions.size, 1);
  assert.deepEqual(actions.get("3"), { turnId: "a", latest: false, text: "Second" });
  assert.equal(actions.has("7"), false);
});

test("synced Codex user message does not erase turn boundary; hidden tool-only message does not steal footer", () => {
  const actions = sessionTurnActions([
    item(1, "turn_started", "a"), item(2, "user_message", "a", "question"),
    item(3, "assistant_message", "a", "Answer"), item(4, "assistant_message", "a"), item(5, "turn_completed", "a"),
  ]);
  assert.deepEqual(actions.get("3"), { turnId: "a", latest: true, text: "Answer" });
});

test("standalone reports keep copy and fork on the preceding answer", () => {
  const items = [
    item(1, "turn_started", "a"), item(2, "assistant_message", undefined, "I’ll check."),
    item(3, "turn_completed", "a"), item(4, "assistant_message", undefined, "Build passed."),
  ];
  assert.deepEqual([...sessionTurnActions(items)], [
    ["2", { turnId: "a", latest: true, text: "I’ll check." }],
  ]);
  assert.equal(sessionTurnActions([items[0], items[2], items[3]]).size, 0);
  const synced = item(5, "assistant_message", "a", "Synced answer");
  assert.deepEqual([...sessionTurnActions([...items, synced])], [
    ["5", { turnId: "a", latest: true, text: "Synced answer" }],
  ]);
});

test("failed, incomplete and paginated turns cannot be forked", () => {
  assert.equal(sessionTurnActions([item(1, "assistant_message", "a", "Partial"), item(2, "turn_completed", "a")]).size, 0);
  const actions = sessionTurnActions([item(1, "turn_started", "a"), item(2, "assistant_message", "a", "Partial"), item(3, "turn_failed", "a")]);
  assert.equal(actions.size, 0);
});

test("progress between tool calls never owns actions until the final response completes", () => {
  const items = [
    item(1, "turn_started", "a"), item(2, "assistant_message", "a", "Checking"),
    { ...item(3, "assistant_message", "a"), content: [{ type: "tool_call" }] },
    { ...item(4, "assistant_message", "a"), content: [{ type: "tool_result" }] },
    item(5, "assistant_message", "a", "Still checking"),
    { ...item(6, "assistant_message", "a"), content: [{ type: "tool_call" }] },
    { ...item(7, "assistant_message", "a"), content: [{ type: "tool_result" }] },
    item(8, "assistant_message", "a", "Final answer"),
  ];
  for (let length = 1; length <= items.length; length++) {
    assert.equal(sessionTurnActions(items.slice(0, length)).size, 0);
  }
  const actions = sessionTurnActions([...items, item(9, "turn_completed", "a")]);
  assert.deepEqual([...actions.entries()], [["8", { turnId: "a", latest: true, text: "Final answer" }]]);
});

test("synced answers cannot steal the latest fork even when a correction follows them", () => {
  const recent = [item(5, "turn_started", "b"), item(6, "assistant_message", "b", "Current"), item(7, "turn_completed", "b")];
  const late = item(8, "assistant_message", "a", "Older");
  const corrected = { ...item(9, "turn_completed", "a"), id: "codex-turn-finished-a-completed" };
  const previous = [item(1, "turn_started", "a"), item(2, "turn_interrupted", "a")];
  for (const extra of [[], [corrected]]) {
    const page = [...recent, late, ...extra];
    assert.equal(hasUnresolvedTurnItems(page), false);
    assert.deepEqual(orderLateTurnItems(page), recent);
    assert.deepEqual([...sessionTurnActions(page)], [["6", { turnId: "b", latest: true, text: "Current" }]]);
  }
  const ordered = orderLateTurnItems([...previous, ...recent, late, corrected]);
  assert.deepEqual([...sessionTurnActions(ordered)], [
    ["8", { turnId: "a", latest: false, text: "Older" }],
    ["6", { turnId: "b", latest: true, text: "Current" }],
  ]);
});
