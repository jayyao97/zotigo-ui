import { useEffect, useState } from "react";
import { ChartColumn, CheckCircle2, ChevronDown, CircleAlert, CircleDashed, CircleMinus, FileCheck2, Inbox, ListChecks, Search } from "lucide-react";
import type { ClientApi } from "../shared/clientTypes";
import { anchor, mentionTokens } from "../shared/attention";
import { TaskLabel } from "./TaskLabel";
import { t } from "../shared/i18n";
import { mainQuery, taskCards, taskHighlight, taskLabelKey, type TaskCard } from "../shared/mainAgent";
import { useMainDate } from "./MainDate";
import { TaskActions, destinations, taskTitle, useDecisions, useExpandedTasks } from "./TaskActions";
import { TaskDetails } from "./TaskDetails";

type Client = Pick<ClientApi, "mainOverview" | "decideTask">;

const groups = ["attention","progress","results","closed"] as const;

// Keep the most informative matching session visible when only one fits.
function matchingSession(names: string[], label: string, terms: string[]) {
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

export function TaskPanel({client, active, selected, main, draft, onReference, onOpen, onReport, sessionTitle}: {
  client: Client; active: boolean; selected?: string; main: boolean; draft: string;
  onReference: (id: string, title: string, remove: boolean) => void;
  onOpen: (session: string) => void; onReport: (page: "board" | "usage") => void;
  sessionTitle: (id: string) => string | undefined;
}) {
  const {today} = useMainDate();
  const [data, setData] = useState<{cards: TaskCard[]; partial: Set<string>; editable: boolean}>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<string[]>(["results", "closed"]);
  const expanded = useExpandedTasks();
  const decisions = useDecisions(client);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: number;
    async function poll() {
      try {
        if (document.hidden) return;
        const range = mainQuery("board", today, 7);
        const [board, alerts] = await Promise.all([client.mainOverview(range), client.mainOverview({view: "attention"})]);
        if (!live) return;
        // Never let a partial alert receipt replace a complete multi-session task.
        const cards = new Map(taskCards(board, range).map(c => [c.id, c]));
        const partial = new Set<string>();
        for (const card of taskCards(alerts)) {
          const current = cards.get(card.id);
          if (!current || (card.current?.version ?? 0) > (current.current?.version ?? 0)) {
            cards.set(card.id, card);
            partial.add(card.id);
          }
        }
        setData({cards: [...cards.values()], partial, editable: !!board.taskActions});
        setError("");
      } catch (e) {
        if (live) setError(String(e));
      } finally {
        if (live) timer = window.setTimeout(poll, 15000);
      }
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [active, client, today, decisions.revision]);

  const filter = query.trim().toLowerCase();
  const terms = filter.split(/\s+/);
  const cards = data?.cards.map(card => {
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
  const mentioned = new Set(mentionTokens(draft).map(token => token.href));
  const changed = data?.cards.find(c => c.id === decisions.changed);
  return <section className="task-panel" aria-label={t("panel.tasks")}>
    {(error || decisions.error) && <p role="alert">{decisions.error || error}</p>}
    {changed && !error && <div className="task-change" role="status">
      <span>{t("panel.updated")} · {taskTitle(changed)}</span>
      {changed.current?.state === "closed" && <button type="button" disabled={decisions.busy}
        title={t("panel.manage")} onClick={() => void decisions.decide(changed, "reopen")}>{t("panel.reopen")}</button>}
    </div>}
    <div className="task-rail">
      <div className="task-panel-tools">
        <label><Search size={14}/><input type="search" aria-label={t("panel.filter")} placeholder={t("panel.filter")}
          value={query} onChange={event => setQuery(event.target.value)}/></label>
        <button type="button" aria-label={t("panel.openBoard")} title={t("panel.openBoard")} onClick={() => onReport("board")}><ListChecks size={16}/></button>
        <button type="button" aria-label={t("usage.title")} title={t("usage.title")} onClick={() => onReport("usage")}><ChartColumn size={16}/></button>
      </div>
      <small className="task-scope">{t("panel.scope")}</small>
      {!cards?.length && !error && <p role="status">{t(!cards ? "panel.loading" : filter ? "main.noMatches" : "main.noItems")}</p>}
      {groups.map(group => {
        const rows = cards?.filter(({card}) => card.column === group);
        if (!rows?.length) return null;
        const open = !!filter || !collapsed.includes(group);
        return <div key={group} data-status={group}>
          <button type="button" className="task-group" aria-expanded={open} disabled={!!filter}
            onClick={() => setCollapsed(open ? [...collapsed, group] : collapsed.filter(g => g !== group))}>
            <ChevronDown size={13}/>{t(`main.group.${group}`)}<span>{rows.length}</span>
          </button>
          {open && rows.map(({card: c, ids, names}) => {
            const label = taskTitle(c);
            const statusKey = taskLabelKey(c);
            const status = t(statusKey);
            const verified = statusKey === "main.verdict.verified";
            const Icon = c.current?.completed || statusKey === "panel.autoDone" ? CheckCircle2
              : group === "attention" ? CircleAlert : group === "progress" ? CircleDashed
              : group === "closed" ? CircleMinus : verified ? FileCheck2 : Inbox;
            const goal = c.current?.goal || label;
            const display = filter && !terms.every(term => label.toLowerCase().includes(term))
              ? [goal, taskHighlight(c)?.title].find(text => text && terms.every(term => text.toLowerCase().includes(term))) || label
              : label;
            const open = expanded.ids.includes(c.id);
            const partial = data?.partial.has(c.id);
            const session = matchingSession(names, display, terms);
            const context = !open && session && (session !== display || ids.length > 1)
              ? { name: session, more: ids.length - 1 } : undefined;
            return <div key={c.id} className="task-entry" data-expanded={open}>
              <div className="task-panel-row" data-current={selected && ids.includes(selected)}>
                <span className="task-status"><Icon size={15} aria-hidden /></span>
                <button type="button" className="task-go" title={[goal, ...names, status].join("\n")}
                  aria-expanded={open} onClick={() => expanded.toggle(c.id)}>
                  <TaskLabel context={context} label={display} query={filter} created={c.created} status={status} compactStatus={verified && !open} expanded={open}/>
                </button>
                <div className="task-row-actions">
                  <TaskActions card={c} alertClient={partial ? client : undefined} sessionTitle={sessionTitle} onOpen={onOpen}
                    decisions={data?.editable && !error ? decisions : undefined}
                    onReference={onReference} referenced={main && mentioned.has(anchor({task: c.id}))} removable/>
                </div>
              </div>
              {open && <TaskDetails key={c.current?.version} card={c} partial={partial} client={client} onOpen={onOpen} sessionTitle={sessionTitle}/>}
            </div>;
          })}
        </div>;
      })}
    </div>
  </section>;
}
