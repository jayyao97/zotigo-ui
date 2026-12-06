import type { DisplayItem, ZotigoSession } from "@zotigo/shared/zotigod";
import type { DaemonClient } from "./client";

export interface History {
  items: DisplayItem[];
  prevCursor: string | null;
  session: ZotigoSession | null;
}
/**
 * Recently opened conversations, so reopening one shows its rows at once and
 * then reads only what came after them. Bounded like Desktop's cache (by
 * entries and by bytes) but smaller, for a phone's memory. The byte limit is an
 * eviction budget: the entry just written is kept even if it alone exceeds it. Durable items only:
 * the immutable connection owns the cache, and tokens or transient deltas
 * never enter it.
 */
export const historyCacheLimits = { entries: 20, bytes: 16 * 1024 * 1024, itemsPerEntry: 200 };

interface Entry extends History {
  bytes: number;
}
const histories = new WeakMap<DaemonClient, Map<string, Entry>>();
// The JSON size of an item, measured once per object.
const itemBytes = new WeakMap<DisplayItem, number>();
const encoder = new TextEncoder();
function sizeOf(items: DisplayItem[]): number {
  let total = 0;
  for (const item of items) {
    let size = itemBytes.get(item);
    if (size === undefined) {
      size = encoder.encode(JSON.stringify(item)).byteLength;
      itemBytes.set(item, size);
    }
    total += size;
  }
  return total;
}

/**
 * Keeps about the last `limit` items without cutting a turn in half, which
 * would make every reopen page back for its start. A single long turn is kept
 * whole; the byte budget then evicts other conversations, never this one.
 */
export function trimHistory(history: History, limit = historyCacheLimits.itemsPerEntry): History {
  const { items } = history;
  if (items.length <= limit) return history;
  let start = items.length - limit;
  // Back to the turn's start, then over the user message that opened it.
  // Zotigo writes the message first (user_message, turn_started); imported
  // Codex turns write turn_started first, then a user_message of that turn.
  while (start > 0 && items[start].type !== "turn_started" && items[start].type !== "user_message") start--;
  if (items[start].type === "user_message" && items[start].turn?.id) {
    const turn = items[start].turn!.id;
    while (start > 0 && !(items[start].type === "turn_started" && items[start].turn?.id === turn)) start--;
  }
  if (items[start].type === "turn_started")
    while (start > 0 && items[start - 1].type === "user_message" && !items[start - 1].turn?.id) start--;
  if (start === 0) return history;
  const kept = items.slice(start);
  return {
    ...history,
    items: kept,
    prevCursor: String(Math.max(Number(history.prevCursor) || 0, kept[0].sequence)),
  };
}

export function cachedHistory(client: DaemonClient, id: string): History | undefined {
  if (client.signal.aborted) return;
  const entries = histories.get(client);
  const entry = entries?.get(id);
  if (entry) {
    entries!.delete(id);
    entries!.set(id, entry);
  }
  return entry;
}
export function cacheHistory(client: DaemonClient, id: string, history: History) {
  if (client.signal.aborted || !history.items.length) return;
  const entries = histories.get(client) ?? new Map<string, Entry>();
  const trimmed = trimHistory(history);
  entries.delete(id);
  entries.set(id, { ...trimmed, bytes: sizeOf(trimmed.items) });
  // Oldest first; the entry just written is newest and always kept.
  let total = 0;
  for (const entry of entries.values()) total += entry.bytes;
  for (const [key, entry] of entries) {
    if (key === id) break;
    if (entries.size <= historyCacheLimits.entries && total <= historyCacheLimits.bytes) break;
    entries.delete(key);
    total -= entry.bytes;
  }
  histories.set(client, entries);
}
/** Drops a conversation's cached history, e.g. once its log was replaced. */
export function forgetHistory(client: DaemonClient, id: string) {
  histories.get(client)?.delete(id);
}
