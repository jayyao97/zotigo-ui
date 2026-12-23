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

export function taskRows(cards: TaskCard[], sessionTitle: (id: string) => string | undefined, filter: string) {
  const terms = filter.split(/\s+/);
  return cards.map(card => {
    const ids = destinations(card, "row");
    // Only catalog titles identify conversations. A receipt title describes the work.
    const names = ids.flatMap(id => {
      const name = sessionTitle(id)?.trim();
      return name && name !== id ? [name] : [];
    });
    return { card, ids, names };
  }).filter(({card, names}) => {
    if (!filter) return true;
    const text = [card.current?.title, card.current?.goal, taskHighlight(card)?.title, ...names].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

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
