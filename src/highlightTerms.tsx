import type { ReactNode } from "react";

// Keep punctuation literal. Try longer words first when one prefixes another.
export function highlightTerms(text: string, query: string) {
  const terms = query.trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return text;
  const pattern = [...new Set(terms)].sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  // Look ahead so overlapping terms can share characters in a single mark.
  const ranges: { start: number; end: number }[] = [];
  for (const match of text.matchAll(new RegExp("(?=(" + pattern + "))", "giu"))) {
    const start = match.index!;
    const end = start + match[1].length;
    const last = ranges.at(-1);
    if (last && start < last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  const parts: ReactNode[] = [];
  let offset = 0;
  for (const { start, end } of ranges) {
    parts.push(text.slice(offset, start), <mark key={start}>{text.slice(start, end)}</mark>);
    offset = end;
  }
  parts.push(text.slice(offset));
  return parts;
}
