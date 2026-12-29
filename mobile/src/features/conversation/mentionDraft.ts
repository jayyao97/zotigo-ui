import { mentionTokens } from "@zotigo/shared/attention";

// The native text input only edits prose and skills. Work links are separate
// removable controls, but their original positions are part of the sent draft.
export function mentionDraft(text: string) {
  let value = "",
    last = 0;
  const tokens = mentionTokens(text).map((token) => {
    value += text.slice(last, token.from);
    // insertMention supplies a single space after each link.
    last = token.to + Number(text[token.to] === " ");
    return { ...token, offset: value.length, end: last };
  });
  value += text.slice(last);

  function rawCaret(position: number) {
    let result = Math.min(position, value.length);
    for (const token of tokens) {
      if (token.offset > position) break;
      result += token.end - token.from;
    }
    return result;
  }

  function visibleCaret(position: number) {
    let result = position;
    for (const token of tokens) {
      if (token.from >= position) break;
      result -= Math.min(position, token.end) - token.from;
    }
    return result;
  }

  function edit(next: string) {
    if (!tokens.length) return next;
    if (next === value) return text;
    let start = 0,
      suffix = 0;
    const limit = Math.min(value.length, next.length);
    while (start < limit && value[start] === next[start]) start++;
    // Two different emoji can share their first UTF-16 code unit. Never
    // reinsert a preserved link between the halves of a surrogate pair.
    if (start > 0 && /[\uD800-\uDBFF]/.test(next[start - 1])) start--;
    while (suffix < limit - start && value.at(-1 - suffix) === next.at(-1 - suffix)) suffix++;
    // Replacing a selection spanning links preserves those links in order.
    // The only action that deletes a link is its own remove control.
    const end = value.length - suffix;
    const preserved = tokens
      .filter((token) => token.offset > start && token.offset <= end)
      .map((token) => text.slice(token.from, token.end))
      .join("");
    return (
      text.slice(0, rawCaret(start)) + preserved + next.slice(start, next.length - suffix) + text.slice(rawCaret(end))
    );
  }

  function remove(index: number) {
    const token = tokens[index];
    return text.slice(0, token.from) + text.slice(token.end);
  }
  return { value, tokens, rawCaret, visibleCaret, edit, remove };
}

// Qualify only ambiguous titles. Keep the distinguishing part visible even
// when a long chip label is truncated.
export function referenceLabels(rows: { label: string; href: string }[]) {
  const counts = new Map<string, number>();
  for (const { label } of rows) counts.set(label, (counts.get(label) ?? 0) + 1);
  const keys = rows.map(({ href }) => {
    const [id, sequence] = href.replace(/^#(?:session-sess|task-task)_/, "").split("/");
    return (href.startsWith("#task-") ? "T" : "S") + "#" + id.slice(-6) + (sequence ? "/" + sequence : "");
  });
  return rows.map(({ label }, i) => {
    if (counts.get(label) === 1) return label;
    const key = keys[i];
    return (keys.indexOf(key) === keys.lastIndexOf(key) ? key : key + " (" + (i + 1) + ")") + " · " + label;
  });
}
