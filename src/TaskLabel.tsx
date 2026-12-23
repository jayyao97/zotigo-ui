import { shortMentionTitle } from "../shared/attention";
import { getLocale } from "../shared/i18n";

// Older assignments can have only a multi-sentence goal. Keep enough context
// to distinguish similar tasks, including matches in later clauses.
export function taskListTitle(label: string, query = "") {
  const full = shortMentionTitle(label);
  const terms = query.toLowerCase().split(/\s+/);
  const matches = (part: string) => terms.every(term => part.toLowerCase().includes(term));
  if (matches(label) && !matches(full)) return label;
  const compact = full.replace(/\b([0-9a-f]{6})[0-9a-f]{12,}([0-9a-f]{4})\b/gi, "$1…$2");
  const text = matches(full) && !matches(compact) ? full : compact;
  const first = text.match(/^(.{8,}?)(?:[。！？；]|[.!?;]\s|[，,]\s*)/)?.[1];
  if (first && text.length > 24 && matches(first)) return first + "…";
  return text;
}

export function TaskLabel({label, query, status, created, expanded, compactStatus, context}: {
  context?: { name: string; more: number };
  label: string; query?: string; status: string; created: string; expanded?: boolean; compactStatus?: boolean;
}) {
  const time = new Date(created);
  const state = compactStatus ? <span className="sr-only">{status}</span> : <small>{status}</small>;
  return <>
    <span>{expanded ? label : taskListTitle(label, query)}</span>
    {!context && state}
    <time dateTime={created}>{time.toLocaleString(getLocale(), time.toDateString() === new Date().toDateString()
      ? {hour: "2-digit", minute: "2-digit"} : {month: "short", day: "numeric"})}</time>
    {context && <span className="task-context">
      <span className="task-session">{context.name}</span>
      {context.more > 0 && <span>+{context.more}</span>}
      {state}
    </span>}
  </>;
}
