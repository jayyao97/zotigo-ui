import assert from "node:assert/strict";
import test from "node:test";
import { memoizeByKey } from "../src/core/memoizeByKey";

test("memoized work runs once per key and evicts the least recently used", () => {
  const calls: string[] = [];
  const memo = memoizeByKey((key) => { calls.push(key); return { key }; }, 2);
  const first = memo("a");
  assert.equal(memo("a"), first, "a repeat returns the same object");
  memo("b");
  memo("a"); // a is now the most recent
  memo("c"); // evicts b
  memo("a");
  memo("b");
  assert.deepEqual(calls, ["a", "b", "c", "b"]);
});
