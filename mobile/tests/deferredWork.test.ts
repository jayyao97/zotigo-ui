import assert from "node:assert/strict";
import test from "node:test";
import { createDeferredQueue } from "../src/core/deferredWork";

test("deferred work waits for the first frame, runs in small batches and can be cancelled", () => {
  const timers: { run: () => void; ms: number }[] = [];
  const defer = createDeferredQueue({
    perBatch: 2, firstDelay: 150, interval: 24,
    schedule: (run, ms) => { timers.push({ run, ms }); },
  });
  const ran: number[] = [];
  const cancels = [1, 2, 3, 4, 5].map((n) => defer(() => ran.push(n)));
  cancels[2](); // 3 is gone before it runs
  assert.equal(timers.length, 1, "one pending drain, however many are queued");
  assert.equal(timers[0].ms, 150);
  timers.shift()!.run();
  assert.deepEqual(ran, [1, 2], "oldest first, a batch at a time");
  assert.equal(timers[0].ms, 24);
  timers.shift()!.run();
  assert.deepEqual(ran, [1, 2, 4, 5]);
  assert.equal(timers.length, 0, "an empty queue schedules nothing");
  defer(() => ran.push(6));
  assert.equal(timers.length, 1, "new work starts a new drain");
});
