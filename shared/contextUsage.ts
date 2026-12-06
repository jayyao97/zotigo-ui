import type { ZotigoSession } from "./zotigod";

type ContextUsage = NonNullable<ZotigoSession["context_usage"]>;

/**
 * The daemon always sends `context_usage`, as `{status: "unavailable"}` when a
 * session's usage is unknown (a new conversation, or a profile it cannot
 * resolve). Clients show usage only when it has a positive window and token
 * count; Desktop's parser drops the rest the same way.
 */
export function usableContextUsage(value: unknown): ContextUsage | undefined {
  if (!value || typeof value !== "object") return undefined;
  const usage = value as Partial<ContextUsage> & { status?: string };
  if (usage.status === "unavailable") return undefined;
  if (typeof usage.tokens !== "number" || !Number.isFinite(usage.tokens) || usage.tokens < 0) return undefined;
  if (typeof usage.window !== "number" || !Number.isFinite(usage.window) || usage.window <= 0) return undefined;
  const { status: _status, ...rest } = usage as ContextUsage & { status?: string };
  return rest;
}
