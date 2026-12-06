import test from "node:test";
import assert from "node:assert/strict";
import { cachedHistory, cacheHistory, historyCacheLimits, trimHistory } from "../src/core/historyCache";
import { DaemonClient } from "../src/core/client";
import { Timeline } from "../src/core/timeline";
import type { DisplayItem } from "@zotigo/shared/zotigod";
const client = () =>
  new DaemonClient(
    { id: "home", name: "Home", baseUrl: "https://home.test", token: "secret" },
    async () => {
      throw new Error("Unexpected network request");
    },
  );
const item = (sequence: number, type = "assistant_message", text = ""): DisplayItem =>
  ({ id: String(sequence), sequence, type, created_at: "", ...(text ? { content: [{ type: "text", text }] } : {}) }) as DisplayItem;
// Turns of 50 items: a user message, a turn start, 47 replies and a completion.
const turns = (count: number) =>
  Array.from({ length: count * 50 }, (_, i) => {
    const offset = i % 50;
    const type = offset === 0 ? "user_message" : offset === 1 ? "turn_started" : offset === 49 ? "turn_completed" : "assistant_message";
    return item(i + 1, type);
  });
const history = (items: DisplayItem[]) => ({ items, session: null, prevCursor: null });

test("trimming keeps about 200 items and never cuts a turn in half", () => {
  const trimmed = trimHistory(history(turns(5)));
  // 250 items: the cut at 51 is a user message, so the whole turn from 51 stays.
  assert.equal(trimmed.items[0].sequence, 51);
  assert.equal(trimmed.items[0].type, "user_message");
  assert.equal(trimmed.prevCursor, "51");
  // A cut inside a turn moves back to the turn's user message.
  const shifted = trimHistory(history(turns(5).slice(10)));
  assert.equal(shifted.items[0].sequence, 51);
  // Short histories are untouched.
  const short = history(turns(2));
  assert.equal(trimHistory(short), short);
});

test("trimming keeps imported Codex turns whole, whose start comes before the user message", () => {
  // Codex order: turn_started, then a user_message carrying the turn's ID.
  const codex = Array.from({ length: 251 }, (_, i) => {
    const offset = i % 50;
    const turn = { id: `t${Math.floor(i / 50)}` };
    const type = offset === 0 ? "turn_started" : offset === 1 ? "user_message" : offset === 49 ? "turn_completed" : "assistant_message";
    return { ...item(i + 1, type), ...(offset < 2 ? { turn } : {}) } as DisplayItem;
  });
  // 251 items: the cut lands on 52, t1's user message, and moves back to
  // its turn_started at 51 instead of dropping it.
  assert.equal(codex[251 - 200].type, "user_message");
  const trimmed = trimHistory(history(codex));
  assert.equal(trimmed.items[0].type, "turn_started");
  assert.equal(trimmed.items[0].sequence, 51);
});

test("a cached conversation hydrates at once with its paging boundary", () => {
  const c = client();
  cacheHistory(c, "s", history(turns(5)));
  const state = new Timeline(c, "s").snapshot();
  assert.equal(state.items.length, 200);
  assert.equal(state.items[0].sequence, 51);
  assert.equal(state.more, true);
  assert.equal(cachedHistory(c, "s")?.prevCursor, "51");
  assert.deepEqual(state.previews, []);
});

test("the cache is connection isolated and evicts the least recently used by count", () => {
  const a = client(), b = client();
  for (let i = 1; i <= historyCacheLimits.entries; i++) cacheHistory(a, String(i), history(turns(1)));
  assert.equal(cachedHistory(b, "1"), undefined);
  cachedHistory(a, "1");
  cacheHistory(a, "new", history(turns(1)));
  assert.equal(cachedHistory(a, "2"), undefined, "the oldest unused entry goes");
  assert.ok(cachedHistory(a, "1"), "a recently read entry stays");
  assert.ok(cachedHistory(a, "new"));
  a.dispose();
  assert.equal(cachedHistory(a, "1"), undefined);
});

test("the cache evicts by bytes but always keeps the entry just written", () => {
  const c = client();
  const large = (seed: number) => history([item(seed, "assistant_message", "x".repeat(6 * 1024 * 1024))]);
  cacheHistory(c, "a", large(1));
  cacheHistory(c, "b", large(2));
  cacheHistory(c, "c", large(3));
  // 18 MB is over the 16 MB budget: the oldest goes.
  assert.equal(cachedHistory(c, "a"), undefined);
  assert.ok(cachedHistory(c, "b"));
  assert.ok(cachedHistory(c, "c"));
  const huge = history([item(9, "assistant_message", "x".repeat(20 * 1024 * 1024))]);
  cacheHistory(c, "huge", huge);
  assert.ok(cachedHistory(c, "huge"), "one oversized conversation still reopens from the cache");
});

test("reopening with cached rows does not announce connecting at once", async () => {
  const { showsConnecting } = await import("../src/core/timeline");
  assert.equal(showsConnecting("loading", true, false), false, "cached rows refresh quietly");
  assert.equal(showsConnecting("loading", true, true), true, "a slow reconnect is announced");
  assert.equal(showsConnecting("loading", false, false), true, "with nothing shown it appears at once");
  assert.equal(showsConnecting("connected", false, true), false);
});
