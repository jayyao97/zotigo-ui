/**
 * A small least-recently-used memo for pure, deterministic work keyed by a
 * string, such as parsing a message's Markdown. Reopening a conversation
 * remounts every row; with this the second render reuses the first one's
 * results instead of parsing again.
 */
export function memoizeByKey<T>(compute: (key: string) => T, limit: number): (key: string) => T {
  const entries = new Map<string, T>();
  return (key) => {
    const hit = entries.get(key);
    if (hit !== undefined || entries.has(key)) {
      entries.delete(key);
      entries.set(key, hit as T);
      return hit as T;
    }
    const value = compute(key);
    entries.set(key, value);
    if (entries.size > limit) entries.delete(entries.keys().next().value!);
    return value;
  };
}
