import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, MoreHorizontal, Plus } from "lucide-react";
import { anchor } from "../shared/attention";
import type { ClientApi } from "../shared/clientTypes";
import { t } from "../shared/i18n";
import { taskCards, taskHighlight, type MainOverview, type TaskCard, type TaskDecision } from "../shared/mainAgent";
import { workLink } from "../shared/workLinks";

export function taskTitle(card: TaskCard) {
  return card.current?.title || card.current?.goal || taskHighlight(card)?.title || t("desk.task");
}

// An active revision can be awaiting dispatch. Historical sessions remain
// reachable from the jump menu, but must not label the current revision.
export function destinations(card: TaskCard, scope: "navigation" | "row" = "navigation") {
  const current = [...new Set(card.events.flatMap(e => e.target ? [e.target] : []))];
  if (current.length || (scope === "row" && card.current?.state === "active")) return current;
  return card.targets ?? [];
}

export function useExpandedTasks() {
  const [ids, setIds] = useState<string[]>([]);
  return { ids, toggle: (id: string) => setIds(prev => prev.includes(id) ? prev.filter(key => key !== id) : [...prev, id]) };
}

export function useDecisions(client: Partial<Pick<ClientApi, "decideTask">>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [changed, setChanged] = useState<string>();
  useEffect(() => {
    if (!changed) return;
    const timer = window.setTimeout(() => setChanged(undefined), 8000);
    return () => window.clearTimeout(timer);
  }, [changed]);
  async function decide(card: TaskCard, action: TaskDecision) {
    if (!client.decideTask || !card.current || busy) return;
    setChanged(undefined);
    setBusy(true);
    setError("");
    try {
      await client.decideTask({task_id: card.id, task_version: card.current.version, action});
      setChanged(card.id);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      refresh(n => n + 1);
    }
  }
  return {busy, error, revision, decide, changed};
}

type Choice = { id: string; label: string; select: () => void };

// Keep the menu outside scrolling rails and board columns.
function TaskMenu({ label, choices, hint, children, className, busy }: {
  label: string; choices: Choice[] | (() => Promise<Choice[]>); busy?: boolean; hint?: string; children: React.ReactNode; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [resolved, setResolved] = useState<Choice[] | null>();
  const options = typeof choices === "function" ? resolved : choices;
  // Resolve only on explicit open. Parent polls recreate callbacks, and must
  // neither start duplicate requests nor steal focus from a menu item.
  const resolve = useEffectEvent(() => typeof choices === "function" ? choices() : undefined);
  useEffect(() => {
    if (!open) return;
    let live = true;
    resolve()?.then(items => {
      if (!live) return;
      if (items.length === 1) { dismiss(); items[0].select(); }
      else setResolved(items);
    }, () => { if (live) setResolved(null); });
    return () => { live = false; };
  }, [open]);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const menu = popup.current;
    const button = trigger.current;
    if (!open || !menu || !button) return;
    const rect = button.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 8;
    menu.style.left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8)) + "px";
    menu.style.top = Math.max(8, below >= menu.offsetHeight ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4) + "px";
    if (!menu.contains(document.activeElement) || menu === document.activeElement) {
      (menu.querySelector("button") ?? menu).focus({ preventScroll: true });
    }
  }, [open, options?.length]);
  useLayoutEffect(() => {
    const menu = popup.current;
    const button = trigger.current;
    if (!open || !menu || !button) return;
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node) && !button.contains(event.target as Node)) setOpen(false);
    };
    const scroll = (event: Event) => {
      if ((event.target as Node).contains(button)) dismiss();
    };
    const close = () => setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
      close();
    };
  }, [open]);
  return <>
    <button ref={trigger} type="button" className={className} title={label} aria-label={label}
      aria-haspopup="menu" aria-expanded={open} aria-disabled={busy}
      onClick={() => { if (!busy) { setResolved(undefined); setOpen(!open); } }}>{children}</button>
    {open && createPortal(<div className="task-action-menu" role="menu" tabIndex={-1} aria-label={label} ref={popup}
      onKeyDown={event => {
        const items = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        if (!items.length && event.key !== "Escape" && event.key !== "Tab") return;
        switch (event.key) {
          case "Escape": dismiss(); break;
          case "Tab": dismiss(); return;
          case "ArrowDown": items[(index + 1) % items.length].focus(); break;
          case "ArrowUp": items[(index + items.length - 1) % items.length].focus(); break;
          case "Home": items[0].focus(); break;
          case "End": items[items.length - 1].focus(); break;
          default: return;
        }
        event.preventDefault();
        event.stopPropagation();
      }}>
      {!options?.length && <p role="status">{t(options === null ? "work.unavailable" : options ? "panel.noTargets" : "usage.loading")}</p>}
      {options?.map(choice => <button type="button" role="menuitem" tabIndex={-1} key={choice.id}
        onClick={() => { dismiss(); choice.select(); }}>{choice.label}</button>)}
      {hint && <p>{hint}</p>}
    </div>, document.body)}
  </>;
}

export type TaskNavigation = {
  onOpen: (id: string) => void;
  sessionTitle?: (id: string) => string | undefined;
};

export function targetLabels(card: TaskCard, sessionTitle?: TaskNavigation["sessionTitle"]) {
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

export function TaskActions({ card, alertClient, onOpen, sessionTitle, decisions, referenced, onReference, removable }: TaskNavigation & {
  card: TaskCard; alertClient?: Pick<ClientApi, "mainOverview">; decisions?: ReturnType<typeof useDecisions>; referenced: boolean;
  onReference?: (id: string, title: string, remove: boolean) => void; removable?: boolean;
}) {
  const title = taskTitle(card);
  const ids = destinations(card);
  const choices = (source: TaskCard) => targetLabels(source, sessionTitle).map(target => ({
    ...target, select: () => onOpen(target.id),
  }));
  const partial = alertClient && card.current;
  const jump = ids.length ? t("main.openTarget", { title }) : t("panel.allTargets") + " · " + title;
  const reference = t(referenced ? removable ? "panel.remove" : "desk.referenced" : "desk.referenceTask");
  const actions: TaskDecision[] = card.current?.state === "active" ? ["complete", "close"]
    : card.current?.state === "closed" ? ["reopen"] : [];
  return <>
    {card.current && onReference && workLink(anchor({ task: card.id })) && <button className="task-panel-ref"
      type="button" aria-pressed={referenced} disabled={referenced && !removable} title={reference}
      aria-label={reference + " · " + title} onClick={() => onReference(card.id, title, referenced)}>
      {referenced ? <Check size={16}/> : <Plus size={16}/>}
    </button>}
    {!partial && ids.length === 1 && <button type="button" className="task-jump" aria-label={jump} title={jump}
      onClick={() => onOpen(ids[0])}><ArrowUpRight size={16}/></button>}
    {(ids.length > 1 || partial) && <TaskMenu className="task-jump" label={jump}
      key={"jump-" + card.current?.version} choices={partial ? async () => {
        const full = completeCard(card, await alertClient.mainOverview({view: "task", task: card.id}));
        if (!full) throw new Error(t("work.unavailable"));
        return choices(full);
      } : choices(card)}>
      <ArrowUpRight size={16}/>
    </TaskMenu>}
    {decisions && actions.length > 0 && <TaskMenu busy={decisions.busy} key={card.current?.version}
      className="task-more" label={t("panel.more", { title })} hint={t("panel.manage")}
      choices={actions.map(id => ({id, label: t(`panel.${id}`), select: () => void decisions.decide(card, id)}))}>
      <MoreHorizontal size={16}/>
    </TaskMenu>}
  </>;
}
