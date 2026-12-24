import { taskCards, taskHighlight, type MainOverview, type TaskCard } from "./mainAgent";

// An active revision can be awaiting dispatch. Historical sessions remain
// reachable from the jump menu, but must not label the current revision.
export function destinations(card: TaskCard, scope: "navigation" | "row" = "navigation") {
  const current = [...new Set(card.events.flatMap(e => e.target ? [e.target] : []))];
  if (current.length || (scope === "row" && card.current?.state === "active")) return current;
  return card.targets ?? [];
}

// Keep the most informative matching session visible when only one fits.
export function matchingSession(names: string[], label: string, terms: string[]) {
  if (names.length < 2 || !terms[0]) return names[0];
  const title = label.toLowerCase();
  const missing = terms.filter(term => !title.includes(term));
  let best = names[0];
  let coverage = -1;
  for (const name of names) {
    const text = name.toLowerCase();
    if (terms.every(term => text.includes(term))) return name;
    const count = missing.filter(term => text.includes(term)).length;
    if (count > coverage) {
      best = name;
      coverage = count;
    }
  }
  return best;
}

type Lookup = (id: string) => string | undefined;

export function taskRows(cards: TaskCard[], sessionTitle: Lookup | undefined, filter: string, workspaceTitle?: Lookup) {
  const terms = filter.trim().toLowerCase().split(/\s+/);
  return cards.flatMap(card => {
    const ids = destinations(card, "row");
    const highlight = taskHighlight(card);
    const label = card.current?.title || card.current?.goal || highlight?.title || "";
    // Resolve only execution targets. A receipt title describes the work, not the session.
    const origins = ids.flatMap(id => {
      const title = sessionTitle?.(id)?.trim();
      const session = title && title !== id ? title : undefined;
      const workspace = workspaceTitle?.(id)?.trim();
      const parts = workspace ? [workspace] : [];
      if (session && session !== workspace && (!workspace || session !== label)) parts.push(session);
      return parts.length ? [{ id, parts, name: parts.join(" / ") }] : [];
    });
    // Keep the displayed source aligned with the status and summary. Search
    // can still select a better match without reordering the navigation menu.
    const primary = origins.findIndex(origin => origin.id === highlight?.target);
    if (primary > 0) origins.unshift(...origins.splice(primary, 1));
    const names = origins.map(origin => origin.name);
    if (filter) {
      const text = [label, card.current?.goal, highlight?.title, ...names].join(" ").toLowerCase();
      if (!terms.every(term => text.includes(term))) return [];
    }
    const name = matchingSession(names, label, terms);
    const context = name && (name !== label || ids.length > 1)
      ? { ...origins[names.indexOf(name)], more: ids.length - 1 } : undefined;
    return [{ card, ids, names, context }];
  });
}

export type TaskRow = ReturnType<typeof taskRows>[number];

export function targetLabels(card: TaskCard, sessionTitle?: (id: string) => string | undefined) {
  const labels = destinations(card).map(id => ({
    id, label: sessionTitle?.(id) || card.events.find(e => e.target === id)?.title || id,
  }));
  return labels.map(({id, label}) => ({
    id, label: labels.some(other => other.id !== id && other.label === label) ? label + " · " + id : label,
  }));
}

// Alerts can omit successful executions. Only combine receipts for the exact
// version that was shown when the user chose the row.
export function completeCard(card: TaskCard, data: MainOverview) {
  return taskCards(data).find(candidate => candidate.id === card.id && candidate.current?.version === card.current?.version);
}
