/**
 * Spreads costly native view creation over frames. Opening a conversation
 * mounts dozens of selectable paragraphs at once; creating all their UIKit
 * text views in the same frame blocked the main thread for about half a
 * second. Work queued here starts after the first frame has been shown and
 * runs a few items per frame, oldest first (the newest rows mount first in
 * the inverted list, so they upgrade first).
 */
export function createDeferredQueue({
  perBatch,
  firstDelay,
  interval,
  schedule = (run, ms) => setTimeout(run, ms),
}: {
  perBatch: number;
  firstDelay: number;
  interval: number;
  schedule?: (run: () => void, milliseconds: number) => unknown;
}) {
  const queue = new Set<() => void>();
  let pending = false;
  const drain = () => {
    let count = 0;
    for (const run of queue) {
      if (count++ >= perBatch) break;
      queue.delete(run);
      run();
    }
    if (queue.size) schedule(drain, interval);
    else pending = false;
  };
  /** Queues `run`; the returned function cancels it if it has not run yet. */
  return (run: () => void): (() => void) => {
    const entry = () => run();
    queue.add(entry);
    if (!pending) {
      pending = true;
      schedule(drain, firstDelay);
    }
    return () => {
      queue.delete(entry);
    };
  };
}

export const deferNativeText = createDeferredQueue({ perBatch: 3, firstDelay: 150, interval: 24 });
