import test from "node:test";
import assert from "node:assert/strict";
import type { DisplayItem, SessionItemsResponse } from "@zotigo/shared/zotigod";
import { DaemonClient } from "../src/core/client";
import { Timeline, type TimelineSnapshot } from "../src/core/timeline";

const connection = {
  id: "a",
  name: "Home",
  baseUrl: "https://home.test",
  token: "secret",
};
const session = { id: "s", state: "running", live: true, created_at: "" };
const item = (
  sequence: number,
  type: DisplayItem["type"] = "assistant_message",
): DisplayItem => ({
  id: `i${sequence}`,
  sequence,
  type,
  created_at: "",
  content: [{ type: "text", text: "Saved" }],
});
const page = (
  items: DisplayItem[],
  prev_cursor = "",
): SessionItemsResponse => ({
  items,
  prev_cursor,
  next_cursor: "",
  has_more: !!prev_cursor,
});
const json = (data: unknown) => Response.json({ code: "ok", data });
function streamBody() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    response: () =>
      new Response(body, { headers: { "Content-Type": "text/event-stream" } }),
    emit: (type: string, data: unknown) =>
      controller.enqueue(
        new TextEncoder().encode(
          `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`,
        ),
      ),
    /** An SSE comment, like the daemon's heartbeat. */
    comment: () => controller.enqueue(new TextEncoder().encode(": heartbeat\n\n")),
    close: () => {
      if (!cancelled) controller.close();
    },
    cancelled: () => cancelled,
  };
}
function waitFor(
  timeline: Timeline,
  predicate: (state: TimelineSnapshot) => boolean,
) {
  if (predicate(timeline.snapshot())) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error("Timeline condition timed out"));
    }, 2500);
    const off = timeline.subscribe(() => {
      if (predicate(timeline.snapshot())) {
        clearTimeout(timer);
        off();
        resolve();
      }
    });
  });
}

test("an empty Main Agent opens without a cursor and resumes after its first durable item", async () => {
  const first = streamBody(), second = streamBody();
  const queries: string[] = [];
  const client = new DaemonClient(connection, async url => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) return json(page([]));
    if (parsed.pathname.endsWith("/events")) {
      queries.push(parsed.search);
      return queries.length === 1 ? first.response() : second.response();
    }
    return json({ ...session, id: "sess_main_agent" });
  });
  const timeline = new Timeline(client, "sess_main_agent");
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    assert.deepEqual(queries, [""]);
    first.emit("item", item(1));
    await waitFor(timeline, s => s.items.length === 1);
    first.close();
    await waitFor(timeline, s => s.status === "connected" && queries.length === 2);
    assert.deepEqual(queries, ["", "?after=1"]);
  } finally {
    timeline.stop();
    await running;
  }
});

test("Timeline.start resumes from durable cursor and clears uncommitted preview on reconnect", async () => {
  const first = streamBody(),
    second = streamBody();
  const cursors: string[] = [];
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) return json(page([item(10)]));
    if (parsed.pathname.endsWith("/events")) {
      cursors.push(parsed.searchParams.get("after")!);
      return cursors.length === 1 ? first.response() : second.response();
    }
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    first.emit("item", item(11));
    first.emit("delta", {
      item_id: "unfinished",
      role: "assistant",
      part_type: "text",
      delta: "Temporary preview",
    });
    await waitFor(timeline, (s) => s.previews.length === 1);
    first.close();
    await waitFor(
      timeline,
      (s) => s.status === "connected" && cursors.length === 2,
    );
    assert.deepEqual(cursors, ["10", "11"]);
    assert.equal(timeline.snapshot().previews.length, 0);
    assert.deepEqual(
      timeline.snapshot().items.map((i) => i.sequence),
      [10, 11],
    );
  } finally {
    timeline.stop();
    second.close();
    await running;
  }
});

test("Timeline.stop cancels a pending reader and finishes without waiting for another server event", async () => {
  const stream = streamBody();
  let requestSignal: AbortSignal | undefined;
  const client = new DaemonClient(connection, async (url, init) => {
    if (url.includes("/items?")) return json(page([item(1)]));
    if (url.includes("/events?")) {
      requestSignal = init?.signal ?? undefined;
      return stream.response();
    }
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  await waitFor(timeline, (s) => s.status === "connected");
  // Let start() enter reader.read() before stopping. The mock deliberately leaves the body
  // open on request abort, as native transports can deliver abort separately from body closure.
  await new Promise<void>((resolve) => setImmediate(resolve));
  timeline.stop();
  const finished = await Promise.race([
    running.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 150)),
  ]);
  const cancelled = stream.cancelled();
  if (!cancelled) stream.close();
  await running;
  assert.equal(requestSignal?.aborted, true);
  assert.equal(finished, true, "stop must release a pending reader");
  assert.equal(cancelled, true);
  assert.equal(timeline.snapshot().status, "offline");
});

test("Timeline.start backfills beyond recent page to recover pending approval in the active turn", async () => {
  const stream = streamBody();
  const before: Array<string | null> = [];
  const started: DisplayItem = {
    ...item(1, "turn_started"),
    turn: { id: "turn-a" },
  };
  const approval: DisplayItem = {
    ...item(2, "approval_request"),
    approval: {
      id: "approval-a",
      turn_id: "turn-a",
      pending: [{ tool_call_id: "tool-a" }],
    },
  };
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const cursor = parsed.searchParams.get("before");
      before.push(cursor);
      return json(
        cursor === null
          ? page([item(5), item(6)], "5")
          : cursor === "5"
            ? page([approval, item(3)], "2")
            : page([started]),
      );
    }
    if (parsed.pathname.endsWith("/events")) return stream.response();
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const publishedPages: number[][] = [];
  let lastItems = timeline.snapshot().items;
  const unsubscribe = timeline.subscribe(() => {
    const items = timeline.snapshot().items;
    if (items !== lastItems) publishedPages.push(items.map(i => i.sequence));
    lastItems = items;
  });
  const running = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    assert.deepEqual(before, [null, "5", "2"]);
    assert.deepEqual(publishedPages, [[5, 6], [1, 2, 3, 5, 6]], "recovery pages prepend once, avoiding intermediate layout jumps");
    assert.deepEqual([...timeline.pending().approvals], ["approval-a"]);
    assert.deepEqual(
      timeline.snapshot().items.map((i) => i.sequence),
      [1, 2, 3, 5, 6],
    );
  } finally {
    unsubscribe();
    timeline.stop();
    stream.close();
    await running;
  }
});

test("pending older-page response is ignored after stop", async () => {
  const stream = streamBody();
  let resolveOlder!: (response: Response) => void;
  let requestedOlder!: () => void;
  const requested = new Promise<void>((resolve) => {
    requestedOlder = resolve;
  });
  const oldResponse = new Promise<Response>((resolve) => {
    resolveOlder = resolve;
  });
  const started: DisplayItem = {
    ...item(5, "turn_started"),
    turn: { id: "current-turn" },
  };
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      if (parsed.searchParams.has("before")) {
        requestedOlder();
        return oldResponse;
      }
      return json(page([started, item(6)], "5"));
    }
    if (parsed.pathname.endsWith("/events")) return stream.response();
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  await waitFor(timeline, (s) => s.status === "connected");
  const older = timeline.older();
  await requested;
  assert.equal(timeline.snapshot().loadingOlder, true);
  timeline.stop();
  resolveOlder(json(page([item(1), item(2)])));
  await older;
  stream.close();
  await running;
  assert.deepEqual(
    timeline.snapshot().items.map((i) => i.sequence),
    [5, 6],
  );
  assert.equal(timeline.snapshot().loadingOlder, false);
  assert.equal(timeline.snapshot().status, "offline");
});

test("session refresh failure releases an already opened event body", async () => {
  const stream = streamBody();
  let sessionReads = 0;
  const client = new DaemonClient(connection, async (url) => {
    if (url.includes("/items?")) return json(page([item(1)]));
    if (url.includes("/events?")) return stream.response();
    if (++sessionReads > 1)
      return Response.json(
        { code: "unauthorized", message: "Expired" },
        { status: 401 },
      );
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  try {
    await timeline.start();
    assert.equal(timeline.snapshot().status, "offline");
    assert.equal(stream.cancelled(), true);
  } finally {
    timeline.stop();
    stream.close();
  }
});

test("late stream response from a stopped run cannot replace the current reader", async () => {
  const stale = streamBody(),
    current = streamBody();
  let releaseStale!: (response: Response) => void;
  let firstRequested!: () => void;
  const requested = new Promise<void>((resolve) => {
    firstRequested = resolve;
  });
  const lateResponse = new Promise<Response>((resolve) => {
    releaseStale = resolve;
  });
  let streams = 0;
  const client = new DaemonClient(connection, async (url) => {
    if (url.includes("/items?")) return json(page([item(1)]));
    if (url.includes("/events?")) {
      if (++streams === 1) {
        firstRequested();
        return lateResponse;
      }
      return current.response();
    }
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const oldRun = timeline.start();
  await requested;
  const currentRun = timeline.start();
  await waitFor(timeline, (s) => s.status === "connected" && streams === 2);
  releaseStale(stale.response());
  await oldRun;
  timeline.stop();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const cancelled = current.cancelled();
  if (!cancelled) current.close();
  await currentRun;
  assert.equal(stale.cancelled(), true);
  assert.equal(
    cancelled,
    true,
    "stop must cancel the new reader even after the stale response arrived",
  );
});

test("a reopened conversation reads only what came after its cached rows, without gaps", async () => {
  const stream = streamBody();
  const requests: string[] = [];
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const after = parsed.searchParams.get("after");
      requests.push(after ? `after ${after}` : `latest ${parsed.searchParams.get("before") ?? ""}`.trim());
      // Over a page arrived while away: the tail is read forward in pages.
      if (after === "2") return json({ ...page([item(3), item(4), item(5)]), next_cursor: "5" });
      if (after === "5") return json(page([item(6, "turn_completed"), item(7)]));
      return json(page([]));
    }
    if (parsed.pathname.endsWith("/events")) {
      requests.push(`events ${parsed.searchParams.get("after") ?? ""}`.trim());
      return stream.response();
    }
    return json(session);
  });
  const previous = new Timeline(client, "s");
  previous.accept({ type: "item", item: item(1, "turn_completed") });
  previous.accept({ type: "item", item: item(2) });
  previous.stop();
  const timeline = new Timeline(client, "s");
  assert.deepEqual(timeline.snapshot().items.map((i) => i.sequence), [1, 2]);
  const running = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    assert.deepEqual(requests.filter((r) => !r.startsWith("events")), ["after 2", "after 5"]);
    assert.deepEqual(timeline.snapshot().items.map((i) => i.sequence), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(timeline.snapshot().more, false);
  } finally {
    timeline.stop();
    await running;
  }
});

test("a reopened conversation reports one error when the tail and the session reads both fail", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const client = new DaemonClient(connection, async (url) => {
      if (url.includes("/items?")) return Response.json({ code: "x", message: "items failed" }, { status: 500 });
      return Response.json({ code: "x", message: "session failed" }, { status: 500 });
    });
    const previous = new Timeline(client, "s");
    previous.accept({ type: "item", item: item(1, "turn_completed") });
    previous.stop();
    const timeline = new Timeline(client, "s");
    await timeline.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(timeline.snapshot().status, "offline");
    assert.ok(timeline.snapshot().error);
    assert.deepEqual(unhandled, [], "the other failure must not escape");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("a cache ahead of a replaced, shorter history is dropped and the conversation loads afresh", async () => {
  const stream = streamBody();
  const requests: string[] = [];
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const after = parsed.searchParams.get("after");
      requests.push(after ? `after ${after}` : "latest");
      if (after) return json(page([]));
      return json(page([item(1, "turn_started"), item(2, "turn_completed")]));
    }
    if (parsed.pathname.endsWith("/events")) {
      requests.push(`events ${parsed.searchParams.get("after")}`);
      return stream.response();
    }
    return json({ ...session, latest_item_sequence: 2 });
  });
  const previous = new Timeline(client, "s");
  for (const n of [1, 2, 3, 4, 5]) previous.accept({ type: "item", item: item(n, n === 5 ? "turn_completed" : "assistant_message") });
  previous.stop();
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    assert.deepEqual(timeline.snapshot().items.map((i) => i.sequence), [1, 2], "no rows of the old history remain");
    assert.deepEqual(requests, ["after 5", "latest", "events 2"], "events resume from the new history's end");
  } finally {
    timeline.stop();
    await running;
  }
});

test("a history emptied on the daemon never brings its old cache back", async () => {
  let log: DisplayItem[] = [];
  let latest = 0;
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const after = Number(parsed.searchParams.get("after") ?? 0);
      return json(page(log.filter((i) => i.sequence > after)));
    }
    if (parsed.pathname.endsWith("/events")) return streamBody().response();
    return json({ ...session, latest_item_sequence: latest });
  });
  const first = new Timeline(client, "s");
  for (const n of [1, 2, 3, 4, 5]) first.accept({ type: "item", item: item(n) });
  first.stop();
  // The daemon's history is replaced by an empty one; the user opens and leaves.
  const emptied = new Timeline(client, "s");
  const run = emptied.start();
  await waitFor(emptied, (s) => s.status === "connected");
  assert.deepEqual(emptied.snapshot().items, []);
  emptied.stop();
  await run;
  // New history arrives; reopening must show all of it and none of the old.
  log = [1, 2, 3, 4, 5, 6].map((n) => ({ ...item(n), id: `new${n}` }));
  latest = 6;
  const reopened = new Timeline(client, "s");
  assert.deepEqual(reopened.snapshot().items, [], "nothing of the old history is cached");
  const again = reopened.start();
  try {
    await waitFor(reopened, (s) => s.status === "connected");
    assert.deepEqual(reopened.snapshot().items.map((i) => i.id), ["new1", "new2", "new3", "new4", "new5", "new6"]);
  } finally {
    reopened.stop();
    await again;
  }
});

test("a rewind seen by the session read forgets the cache even when the tail read fails", async () => {
  let log: DisplayItem[] = [];
  let latest = 0;
  let failTail = true;
  let releaseTail!: () => void;
  const tailGate = new Promise<void>((resolve) => { releaseTail = resolve; });
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const after = parsed.searchParams.get("after");
      if (after && failTail) {
        // The session read answers first, then the tail fails.
        await tailGate;
        return Response.json({ code: "unavailable", message: "tail failed" }, { status: 503 });
      }
      return json(page(log.filter((i) => i.sequence > Number(after ?? 0))));
    }
    if (parsed.pathname.endsWith("/events")) return streamBody().response();
    const reply = json({ ...session, latest_item_sequence: latest });
    setTimeout(releaseTail, 5);
    return reply;
  });
  const first = new Timeline(client, "s");
  for (const n of [1, 2, 3, 4, 5]) first.accept({ type: "item", item: item(n) });
  first.stop();
  // The daemon's history was emptied; this open sees the rewind, then the
  // tail fails. The rewind wins: the (empty) history loads afresh.
  const failing = new Timeline(client, "s");
  const failingRun = failing.start();
  await waitFor(failing, (s) => s.status === "connected");
  assert.deepEqual(failing.snapshot().items, [], "no old rows stay on screen");
  failing.stop();
  await failingRun;
  // New history arrives; a third open must show all of it and none of the old.
  failTail = false;
  log = [1, 2, 3, 4, 5, 6].map((n) => ({ ...item(n), id: `new${n}` }));
  latest = 6;
  const reopened = new Timeline(client, "s");
  assert.deepEqual(reopened.snapshot().items, [], "nothing of the old history is cached");
  const run = reopened.start();
  try {
    await waitFor(reopened, (s) => s.status === "connected");
    assert.deepEqual(reopened.snapshot().items.map((i) => i.id), ["new1", "new2", "new3", "new4", "new5", "new6"]);
  } finally {
    reopened.stop();
    await run;
  }
});

test("a tail read that fails before the session read reports a rewind still forgets the cache", async () => {
  let log: DisplayItem[] = [];
  let latest = 0;
  let failTail = true;
  let releaseSession!: () => void;
  const sessionGate = new Promise<void>((resolve) => { releaseSession = resolve; });
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const after = parsed.searchParams.get("after");
      if (after && failTail) {
        // The tail fails first; the session read answers afterwards.
        setTimeout(releaseSession, 5);
        return Response.json({ code: "unavailable", message: "tail failed" }, { status: 503 });
      }
      return json(page(log.filter((i) => i.sequence > Number(after ?? 0))));
    }
    if (parsed.pathname.endsWith("/events")) return streamBody().response();
    if (failTail) await sessionGate;
    return json({ ...session, latest_item_sequence: latest });
  });
  const first = new Timeline(client, "s");
  for (const n of [1, 2, 3, 4, 5]) first.accept({ type: "item", item: item(n) });
  first.stop();
  const opened = new Timeline(client, "s");
  const run = opened.start();
  try {
    // The rewind wins over the tail error: the history loads afresh (empty).
    await waitFor(opened, (s) => s.status === "connected");
    assert.deepEqual(opened.snapshot().items, []);
  } finally {
    opened.stop();
    await run;
  }
  failTail = false;
  log = [1, 2, 3, 4, 5, 6].map((n) => ({ ...item(n), id: `new${n}` }));
  latest = 6;
  const reopened = new Timeline(client, "s");
  assert.deepEqual(reopened.snapshot().items, [], "nothing of the old history is cached");
  const again = reopened.start();
  try {
    await waitFor(reopened, (s) => s.status === "connected");
    assert.deepEqual(reopened.snapshot().items.map((i) => i.id), ["new1", "new2", "new3", "new4", "new5", "new6"]);
  } finally {
    reopened.stop();
    await again;
  }
});

test("an old tail page released after the new history is shown changes nothing and reads no further", async () => {
  const afters: string[] = [];
  let releaseTail!: () => void;
  const tailGate = new Promise<void>((resolve) => { releaseTail = resolve; });
  const fresh = [1, 2].map((n) => ({ ...item(n), id: `new${n}` }));
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const after = parsed.searchParams.get("after");
      if (after) {
        // The old history's tail, held until the new one is on screen.
        afters.push(after);
        await tailGate;
        return json({ ...page([item(6)]), next_cursor: "6" });
      }
      return json(page(fresh));
    }
    if (parsed.pathname.endsWith("/events")) return streamBody().response();
    return json({ ...session, latest_item_sequence: 2 });
  });
  const first = new Timeline(client, "s");
  for (const n of [1, 2, 3, 4, 5]) first.accept({ type: "item", item: item(n) });
  first.stop();
  const timeline = new Timeline(client, "s");
  const changes: number[] = [];
  timeline.subscribe(() => changes.push(timeline.snapshot().items.length));
  const run = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    assert.deepEqual(timeline.snapshot().items.map((i) => i.id), ["new1", "new2"]);
    const published = changes.length;
    releaseTail();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(timeline.snapshot().items.map((i) => i.id), ["new1", "new2"], "the old page is not applied");
    assert.deepEqual(afters, ["5"], "no next page is requested");
    assert.equal(changes.length, published, "nothing is published");
  } finally {
    timeline.stop();
    await run;
  }
});

test("a failed session read stops the tail read that was still paging", async () => {
  const afters: string[] = [];
  let releaseTail!: () => void;
  const tailGate = new Promise<void>((resolve) => { releaseTail = resolve; });
  const client = new DaemonClient(connection, async (url, init) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const after = parsed.searchParams.get("after")!;
      afters.push(after);
      await tailGate;
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const next = Number(after) + 1;
      // A few more pages at most, so a missing stop fails rather than hangs.
      return json({ ...page([item(next)]), next_cursor: next < 13 ? String(next) : "" });
    }
    return Response.json({ code: "forbidden", message: "session failed" }, { status: 403 });
  });
  const previous = new Timeline(client, "s");
  previous.accept({ type: "item", item: item(10) });
  previous.stop();
  const timeline = new Timeline(client, "s");
  await timeline.start();
  assert.equal(timeline.snapshot().status, "offline");
  releaseTail();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(afters, ["10"], "no page is requested after the failure");
});

test("a first open with no cache still reads the latest page and recovers the current turn", async () => {
  const stream = streamBody();
  const requests: string[] = [];
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const before = parsed.searchParams.get("before") || "latest";
      requests.push(before);
      if (before === "latest") return json(page([item(8), item(9)], "8"));
      if (before === "8") return json(page([item(6, "turn_started"), item(7)], "6"));
      return json(page([]));
    }
    if (parsed.pathname.endsWith("/events")) return stream.response();
    return json(session);
  });
  const timeline = new Timeline(client, "fresh");
  const running = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    assert.deepEqual(requests, ["latest", "8"]);
    assert.deepEqual(timeline.snapshot().items.map((i) => i.sequence), [6, 7, 8, 9]);
    assert.equal(timeline.snapshot().more, true);
  } finally {
    timeline.stop();
    await running;
  }
});

test("steering boundaries retain streamed output order without changing durable sequence", async () => {
  const { orderDisplayInputs, ephemeralDisplayItems, appendDisplayDelta, anchorPromptTimeline, capturePromptTimelineAnchor } = await import("@zotigo/shared/sessionDisplay");
  const timeline = new Timeline(new DaemonClient(connection, async () => { throw new Error("No network expected"); }), "ordering");
  const input: DisplayItem = { id: "steer", created_at: "", sequence: 2, type: "steering_message", role: "user" };
  const output: DisplayItem = { id: "answer", created_at: "", sequence: 3, type: "assistant_message", before_input_id: "steer" };
  const previews = ephemeralDisplayItems(appendDisplayDelta([], { item_id: "answer", role: "assistant", part_type: "text", delta: "Earlier answer", before_input_id: "steer" }, []));
  assert.deepEqual(orderDisplayInputs([input, ...previews]).map(item => item.id), ["answer", "steer"]);
  timeline.accept({ type: "item", item: input });
  timeline.accept({ type: "item", item: output });
  assert.deepEqual(timeline.snapshot().items.map(item => item.sequence), [2, 3]);
  assert.deepEqual(orderDisplayInputs(timeline.snapshot().items).map(item => item.id), ["answer", "steer"]);
  // A queued input is absent from the timeline and must not reserve its previews.
  const anchors = new Map();
  anchors.set("steer", capturePromptTimelineAnchor(1, ["answer"], anchors));
  assert.deepEqual(anchorPromptTimeline([input, ...previews], anchors).map(item => item.id), ["answer", "steer"]);
});

test("runtime updates are negotiated and live usage updates without an extra session fetch", async () => {
  const stream = streamBody();
  let sessionReads = 0;
  const client = new DaemonClient(connection, async (url, init) => {
    if (url.includes("/items?") || url.includes("/events?")) {
      assert.equal(new Headers(init?.headers).get("X-Zotigo-Runtime-Updates"), "true");
    }
    if (url.includes("/items?")) return json(page([item(10)]));
    if (url.includes("/events?")) return stream.response();
    sessionReads++;
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    const baseline = sessionReads;
    stream.emit("item", { ...item(11, "model_usage_updated"), context_usage: { tokens: 12000, window: 100000 } });
    await waitFor(timeline, s => s.session?.context_usage?.tokens === 12000);
    assert.equal(sessionReads, baseline);
    timeline.accept({ type: "item", item: { ...item(9, "model_usage_updated"), context_usage: { tokens: 100, window: 100000 } } });
    assert.equal(timeline.snapshot().session?.context_usage?.tokens, 12000);
  } finally {
    timeline.stop();
    await running;
  }
});

test("an in-flight session refresh cannot overwrite a newer usage event, including compaction", async () => {
  const stream = streamBody();
  let release: (() => void) | undefined;
  let defer = false;
  const client = new DaemonClient(connection, async url => {
    if (url.includes("/items?")) return json(page([item(10)]));
    if (url.includes("/events?")) return stream.response();
    if (defer) await new Promise<void>(resolve => { release = resolve; });
    return json({ ...session, model: "fresh-model", context_usage: { tokens: 90000, window: 100000 } });
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    defer = true;
    const refresh = timeline.refreshSession();
    timeline.accept({ type: "item", item: { ...item(11, "model_usage_updated"), context_usage: { tokens: 10000, window: 100000 } } });
    release!();
    await refresh;
    assert.equal(timeline.snapshot().session?.context_usage?.tokens, 10000);
    assert.equal(timeline.snapshot().session?.model, "fresh-model");
  } finally {
    release?.();
    timeline.stop();
    await running;
  }
});

test("a stream that goes silent past the heartbeat limit is reconnected from the durable cursor", async () => {
  // Like a connection lost on a network change: it neither closes nor sends.
  const silent = streamBody(),
    next = streamBody();
  const cursors: string[] = [];
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) return json(page([item(10)]));
    if (parsed.pathname.endsWith("/events")) {
      cursors.push(parsed.searchParams.get("after")!);
      return cursors.length === 1 ? silent.response() : next.response();
    }
    return json(session);
  });
  const timeline = new Timeline(client, "s", 50);
  const running = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    silent.emit("item", item(11));
    await waitFor(timeline, (s) => s.items.length === 2);
    await waitFor(timeline, () => cursors.length === 2);
    assert.deepEqual(cursors, ["10", "11"]);
    assert.ok(silent.cancelled(), "the silent stream is released");
    await waitFor(timeline, (s) => s.status === "connected");
    assert.equal(timeline.snapshot().error, "", "a routine reconnect is not shown as an error");
  } finally {
    timeline.stop();
    next.close();
    await running;
  }
});

test("heartbeats keep a quiet stream open", async () => {
  const stream = streamBody();
  let opened = 0;
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) return json(page([item(10)]));
    if (parsed.pathname.endsWith("/events")) {
      opened++;
      return stream.response();
    }
    return json(session);
  });
  const timeline = new Timeline(client, "s", 80);
  const running = timeline.start();
  try {
    await waitFor(timeline, (s) => s.status === "connected");
    for (let i = 0; i < 4; i++) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      stream.comment();
    }
    assert.equal(opened, 1);
  } finally {
    timeline.stop();
    stream.close();
    await running;
  }
});

test("old synced tools wait for manual pagination without pulling in history on open", async () => {
  const { orderLateTurnItems } = await import("@zotigo/shared/sessionDisplay");
  const stream = streamBody();
  const requests: Array<string | null> = [];
  const previous = { id: "old" };
  const tools: DisplayItem[] = [
    { ...item(7), turn: previous, content: [{ type: "tool_call", tool_call: { id: "wait", name: "codex.sleep", codex_activity: true } }] },
    { ...item(8), turn: previous, content: [{ type: "tool_result", tool_result: { tool_call_id: "wait", tool_name: "codex.sleep" } }] },
  ];
  const client = new DaemonClient(connection, async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/items")) {
      const before = parsed.searchParams.get("before");
      requests.push(before);
      return json(before ? page([
        { ...item(1, "turn_started"), turn: previous },
        { ...item(2, "turn_completed"), turn: previous },
      ]) : page([
        { ...item(4, "turn_completed"), turn: { id: "partial" } },
        { ...item(5, "turn_started"), turn: { id: "current" } },
        item(6), ...tools,
      ], "4"));
    }
    if (parsed.pathname.endsWith("/events")) return stream.response();
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const sequences = () => orderLateTurnItems(timeline.snapshot().items).map(i => i.sequence);
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    assert.deepEqual(requests, [null]);
    assert.deepEqual(sequences(), [4, 5, 6]);
    await timeline.older();
    assert.deepEqual(requests, [null, "4"]);
    assert.deepEqual(sequences(), [1, 7, 8, 2, 4, 5, 6]);
  } finally {
    timeline.stop();
    stream.close();
    await running;
  }
});

test("a profile change and a completed handoff both supersede an older session read", async () => {
  const stream = streamBody();
  let release: (() => void) | undefined;
  let model = "original";
  const client = new DaemonClient(connection, async url => {
    if (url.includes("/items?")) return json(page([item(10)]));
    if (url.includes("/events?")) return stream.response();
    const snapshot = { ...session, model };
    if (model === "stale") await new Promise<void>(resolve => { release = resolve; });
    return json(snapshot);
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    for (const source of ["profile_changed", "completion"]) {
      model = "stale";
      const pending = timeline.refreshSession();
      model = source;
      if (source === "profile_changed")
        timeline.accept({ type: "item", item: item(11, "profile_changed") });
      else await timeline.refreshSession({ force: true });
      await waitFor(timeline, s => s.session?.model === source);
      release!();
      await pending;
      assert.equal(timeline.snapshot().session?.model, source);
    }
  } finally {
    release?.();
    timeline.stop();
    await running;
  }
});

test("a new turn supersedes a delayed pausing snapshot of the previous turn", async () => {
  const stream = streamBody();
  let release: (() => void) | undefined;
  let state = "running";
  const client = new DaemonClient(connection, async url => {
    if (url.includes("/items?")) return json(page([item(10, "turn_started")]));
    if (url.includes("/events?")) return stream.response();
    const snapshot = { ...session, state };
    if (state === "pausing") await new Promise<void>(resolve => { release = resolve; });
    return json(snapshot);
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    state = "pausing";
    const pending = timeline.refreshSession();
    state = "paused";
    timeline.accept({ type: "item", item: item(11, "turn_interrupted") });
    state = "running";
    timeline.accept({ type: "item", item: item(12, "turn_started") });
    release!();
    await pending;
    await waitFor(timeline, s => s.session?.state === "running");
  } finally {
    release?.();
    timeline.stop();
    await running;
  }
});

test("replaying many turns coalesces detail reads and ignores an obsolete error", async () => {
  const stream = streamBody();
  let rejectRead: ((error: Error) => void) | undefined;
  let replaying = false;
  let reads = 0;
  const client = new DaemonClient(connection, async url => {
    if (url.includes("/items?")) return json(page([item(10)]));
    if (url.includes("/events?")) return stream.response();
    if (!replaying) return json(session);
    reads++;
    if (reads === 1) await new Promise<void>((_, reject) => { rejectRead = reject; });
    return json({ ...session, model: "read-" + reads });
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    replaying = true;
    for (let i = 11; i <= 50; i++)
      timeline.accept({ type: "item", item: item(i, i % 2 ? "turn_started" : "turn_completed") });
    assert.equal(reads, 1);
    rejectRead!(new Error("obsolete request"));
    await waitFor(timeline, s => s.session?.model === "read-2");
    assert.equal(reads, 2);
    assert.equal(timeline.snapshot().error, "");
  } finally {
    rejectRead?.(new Error("stopped"));
    timeline.stop();
    await running;
  }
});

test("a successful reconnect supersedes errors from an earlier session read", async () => {
  const first = streamBody(), second = streamBody();
  let streams = 0;
  let delayNextRead = false;
  let rejectRead: ((error: Error) => void) | undefined;
  const client = new DaemonClient(connection, async url => {
    if (url.includes("/items?")) return json(page([item(10)]));
    if (url.includes("/events?")) return ++streams === 1 ? first.response() : second.response();
    if (delayNextRead) {
      delayNextRead = false;
      await new Promise<void>((_, reject) => { rejectRead = reject; });
    }
    return json(session);
  });
  const timeline = new Timeline(client, "s");
  const running = timeline.start();
  try {
    await waitFor(timeline, s => s.status === "connected");
    delayNextRead = true;
    const pending = timeline.refreshSession();
    first.close();
    await waitFor(timeline, s => s.status === "connected" && streams === 2);
    rejectRead!(new Error("obsolete timeout"));
    await pending;
    assert.equal(timeline.snapshot().error, "");
  } finally {
    rejectRead?.(new Error("stopped"));
    timeline.stop();
    second.close();
    await running;
  }
});
