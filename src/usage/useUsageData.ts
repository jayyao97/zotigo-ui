import { useEffect, useState } from "react";
import type { UsageResult } from "../../shared/usage";

export const usagePollMilliseconds = 60_000;

interface CacheEntry { value: UsageResult<unknown>; at: number }

// Results stay in memory for the window's lifetime so returning to the page
// or switching back to a previous time zone renders immediately. Entries are
// keyed by host; a host whose address or credentials change is discarded.
const cache = new Map<string, CacheEntry>();
const cacheLimit = 64;
let allGeneration = 0;
const hostGenerations = new Map<string, number>();
const generation = (host: string) => `${allGeneration}:${hostGenerations.get(host) ?? 0}`;
const cacheKey = (host: string, key: string) => `${host}\u0000${key}`;

/**
 * Drops cached usage for one host, or every host when omitted. Requests that
 * were already in flight for it are ignored when they return.
 */
export function discardUsageCache(host?: string): void {
  if (host === undefined) { allGeneration++; cache.clear(); return; }
  hostGenerations.set(host, (hostGenerations.get(host) ?? 0) + 1);
  for (const key of [...cache.keys()]) if (key.startsWith(`${host}\u0000`)) cache.delete(key);
}

function remember(key: string, value: UsageResult<unknown>): void {
  cache.delete(key);
  cache.set(key, { value, at: Date.now() });
  while (cache.size > cacheLimit) cache.delete(cache.keys().next().value!);
}

export interface UsageState<T> {
  result?: UsageResult<T>;
  error?: string;
  loading: boolean;
}

/**
 * Loads a usage query keyed by host and parameters. It refetches on key
 * change, on `revision` change, and every minute while the document is
 * visible; the cached or previous result stays visible during the request.
 */
export function useUsageQuery<T>(host: string, query: string | null, load: () => Promise<UsageResult<T>>, revision: number): UsageState<T> {
  const key = query === null ? null : cacheKey(host, query);
  // The state records its host so a render after a host switch never shows the previous machine's numbers.
  const [state, setState] = useState<UsageState<T> & { host: string }>(() => {
    const cached = key ? cache.get(key) : undefined;
    return { host, result: cached?.value as UsageResult<T> | undefined, loading: Boolean(key) };
  });
  useEffect(() => {
    if (!key) { setState({ host, loading: false }); return; }
    const cached = cache.get(key);
    setState(current => ({ host, result: (cached?.value as UsageResult<T> | undefined) ?? (current.host === host ? current.result : undefined), loading: true }));
    // Every request, including polls, uses the loader captured for this key.
    let latest = 0;
    let active = true;
    const run = () => {
      const id = ++latest;
      const started = generation(host);
      void load().then(value => {
        if (!active || id !== latest) return;
        if (generation(host) !== started) { setState({ host, loading: false }); return; }
        remember(key, value);
        setState({ host, result: value, loading: false });
      }, (error: unknown) => {
        if (!active || id !== latest) return;
        if (generation(host) !== started) { setState({ host, loading: false }); return; }
        setState(current => ({ ...current, error: error instanceof Error ? error.message : String(error), loading: false }));
      });
    };
    run();
    let timer: ReturnType<typeof setInterval> | undefined;
    const schedule = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
      if (document.visibilityState === "visible") timer = setInterval(run, usagePollMilliseconds);
    };
    const visibility = () => {
      // Catch up on return when the data is older than one poll interval.
      const cached = cache.get(key);
      if (document.visibilityState === "visible" && (!cached || Date.now() - cached.at >= usagePollMilliseconds)) run();
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", visibility);
    return () => { active = false; if (timer) clearInterval(timer); document.removeEventListener("visibilitychange", visibility); };
  }, [host, key, revision]);

  if (state.host !== host) return { loading: Boolean(key) };
  return { result: state.result, error: state.error, loading: state.loading };
}
