import assert from "node:assert/strict";
import test from "node:test";
import {
  emitConversationHeaderAction,
  listenConversationHeaderActions,
} from "../src/features/conversation/headerActions";

test("header taps for a route with no mounted screen are ignored", () => {
  // The header renders before the screen subscribes; an early tap is a no-op.
  assert.doesNotThrow(() => emitConversationHeaderAction("missing", "search"));
});

test("a header tap reaches only its own conversation, and not after it leaves", () => {
  const a: string[] = [];
  const b: string[] = [];
  const stopA = listenConversationHeaderActions("route-a", (action) => a.push(action));
  const stopB = listenConversationHeaderActions("route-b", (action) => b.push(action));
  emitConversationHeaderAction("route-b", "details");
  assert.deepEqual(a, []);
  assert.deepEqual(b, ["details"]);
  stopB();
  emitConversationHeaderAction("route-b", "search");
  assert.deepEqual(b, ["details"], "a removed screen hears nothing");
  // An old screen's cleanup must not remove a newer listener for the same key.
  const stale = listenConversationHeaderActions("route-a", () => {});
  const fresh: string[] = [];
  listenConversationHeaderActions("route-a", (action) => fresh.push(action));
  stale();
  stopA();
  emitConversationHeaderAction("route-a", "search");
  assert.deepEqual(fresh, ["search"]);
});
