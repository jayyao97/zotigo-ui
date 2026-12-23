import { highlightTerms } from "../highlightTerms";
import { createPortal } from "react-dom";
import {
  useLayoutEffect,
  useRef,
  createContext,
  useState,
  useMemo,
  useSyncExternalStore,
  useEffect,
  useContext,
} from "react";
import { Bookmark, X, Check, Clock, BookmarkCheck, Undo2 } from "lucide-react";
import {
  resumeText,
  isText,
  Personal,
  caption,
  anchor,
  localKey,
  inbox,
  emptyIndex,
  filters,
  insertMention,
  mentionOptionTitle,
  shortMentionTitle,
  mentionQuery,
  type MentionScope,
  references,
  dueTime,
  type Filter,
  type Entry,
} from "../../shared/attention";
import { t } from "../../shared/i18n";
import type { ClientApi } from "../../shared/clientTypes";
import type { DisplayItem } from "../../shared/zotigod";
import type { WorkLink } from "../../shared/workLinks";

export function useDesk(client: ClientApi, scope: string, active: boolean, enabled: boolean) {
  const key = localKey(scope);
  const personal = useMemo(
    () =>
      new Personal(
        {
          get: async (k) => localStorage.getItem(k),
          set: async (k, v) => localStorage.setItem(k, v),
          exclusive: async (name, write) => {
            if (navigator.locks) await navigator.locks.request(name, write);
            else await write();
          },
        },
        key,
      ),
    [key],
  );
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) void personal.reload();
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [personal, key]);
  const marks = useSyncExternalStore(personal.subscribe, personal.snapshot);
  const [index, set] = useState(emptyIndex),
    [error, fail] = useState(false),
    [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    let live = true,
      pending = false;
    const refresh = async () => {
      if (pending) return;
      tick(Date.now());
      if (!enabled) return;
      pending = true;
      try {
        const data = await client.attention();
        if (live) {
          set(data);
          fail(false);
        }
      } catch {
        if (live) fail(true);
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [client, active, enabled]);
  const agenda = inbox(index, marks, now);
  const link = agenda.resume?.to;
  const [excerpt, setExcerpt] = useState("");
  const id = link && "session" in link ? link.session : "";
  const seq = link && "session" in link ? link.sequence : undefined;
  useEffect(() => {
    setExcerpt("");
    if (!active || !id || !seq) return;
    let live = true;
    const timer = setTimeout(
      () =>
        void client.getSessionItemWindow(id, seq).then(
          (d) => {
            if (live) setExcerpt(resumeText(d.items, seq));
          },
          () => {},
        ),
      200,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, id, seq, active]);
  return { personal, marks, index, error, excerpt, ...agenda };
}
type Desk = ReturnType<typeof useDesk>;
export const Marker = createContext<{ desk: Desk; retry: (id: string) => void } | null>(null);
export function Mark({ session, item }: { session: string; item: DisplayItem }) {
  const context = useContext(Marker);
  if (!context || !isText(item)) return null;
  const id = anchor({ session, sequence: item.sequence });
  return <BookmarkMenu key={id} id={id} desk={context.desk} />;
}

function BookmarkMenu({ id, desk }: { id: string; desk: Desk }) {
  const [open, set] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const saved = !!desk.marks.pins[id];
  const point = desk.marks.resume === id;
  const later = desk.marks.until[id] > Date.now();
  const Icon = saved || point ? BookmarkCheck : Bookmark;
  const label = t(saved ? "desk.bookmarkSaved" : point ? "desk.bookmarkResume" : "desk.bookmark");
  function close() {
    set(false);
    trigger.current?.focus({ preventScroll: true });
  }
  function choose(action: Parameters<Personal["change"]>[0]) {
    close();
    void desk.personal.change(action, id);
  }
  useLayoutEffect(() => {
    if (!open) return;
    const box = menu.current!;
    const button = trigger.current!;
    const r = button.getBoundingClientRect();
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8)) + "px";
    const top = r.bottom + box.offsetHeight + 12 <= innerHeight ? r.bottom + 4 : r.top - box.offsetHeight - 4;
    box.style.top = Math.max(8, top) + "px";
    box.querySelector("button")?.focus({ preventScroll: true });
    function outside(e: Event) {
      if (e.target instanceof Node && (button.contains(e.target) || box.contains(e.target))) return;
      set(false);
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside);
    window.addEventListener("blur", outside);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("resize", outside);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside);
      window.removeEventListener("blur", outside);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", outside);
    };
  }, [open]);
  return (
    <span className="desk-mark">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => set(!open)}
      >
        <Icon size={15} />
      </button>
      {open &&
        createPortal(
          <div
            className="bookmark-menu"
            role="group"
            aria-label={label}
            ref={menu}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                e.preventDefault();
                close();
              }
              if (e.key === "Tab") {
                const buttons = e.currentTarget.querySelectorAll("button");
                if (e.target === buttons[e.shiftKey ? 0 : buttons.length - 1]) close();
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const items = [...e.currentTarget.querySelectorAll("button")];
                const delta = e.key === "ArrowDown" ? 1 : -1;
                items[
                  (items.indexOf(document.activeElement as HTMLButtonElement) + items.length + delta) %
                    items.length
                ]?.focus();
              }
            }}
          >
            <button type="button" onClick={() => choose(saved ? "done" : "save")}>
              {saved ? <Check size={16} /> : <Bookmark size={16} />} {t(saved ? "desk.done" : "desk.save")}
            </button>
            <button
              type="button"
              title={later ? undefined : t("desk.laterHint")}
              onClick={() => choose(later ? "now" : "saveLater")}
            >
              {later ? <Undo2 size={16} /> : <Clock size={16} />} {t(later ? "desk.now" : "desk.saveLater")}
            </button>
            <hr />
            <button type="button" onClick={() => choose(point ? "clear" : "resume")}>
              <BookmarkCheck size={16} /> {t(point ? "desk.clear" : "desk.point")}
            </button>
          </div>,
          document.body,
        )}
    </span>
  );
}
type Show = (link: WorkLink) => void;
function Line({ e, desk, show }: { e: Entry; desk: Desk; show: Show }) {
  const later = !!dueTime(e);
  return (
    <div className="desk-line">
      <button className="desk-title" title={e.title} onClick={() => show(e.to)}>
        <small>
          {caption(e)} {e.kind === "resume" && desk.excerpt ? e.title : dueTime(e)}
        </small>
        <span>{(e.kind === "resume" && desk.excerpt) || e.title}</span>
      </button>
      {e.kind === "resume"
        ? desk.marks.resume && (
            <button
              aria-label={t("desk.clear")}
              title={t("desk.clear")}
              onClick={() => void desk.personal.change("clear", e.key)}
            >
              <X size={15} />
            </button>
          )
        : e.kind !== "change" && (
            <>
              <button
                aria-label={t(later ? "desk.now" : "desk.hour")}
                title={t(later ? "desk.now" : "desk.hour")}
                onClick={() => void desk.personal.change(later ? "now" : "later", e.key)}
              >
                {later ? <Undo2 size={15} /> : <Clock size={15} />}
              </button>
              {(e.kind === "saved" || e.kind === "decision") && (
                <button
                  aria-label={t("desk.done")}
                  title={t("desk.done")}
                  onClick={() => void desk.personal.change("done", e.key)}
                >
                  <Check size={15} />
                </button>
              )}
            </>
          )}
    </div>
  );
}
export function ActivityDesk({
  desk,
  filter,
  set,
  show,
}: {
  desk: Desk;
  filter: Filter;
  set: (v: Filter) => void;
  show: Show;
}) {
  const entries = filter === "later" ? desk.later : desk.due;
  return (
    <div className="desk">
      <div className="desk-tabs">
        {filters.map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => set(f)}>
            {t(`desk.${f}`)}
            {f === "due" && desk.due.length ? " " + desk.due.length : ""}
          </button>
        ))}
      </div>
      {(filter === "due" || filter === "later") && (
        <>
          <small>
            {t(
              desk.personal.failed
                ? "desk.failed"
                : desk.error
                  ? "desk.error"
                  : desk.index.partial
                    ? "desk.partial"
                    : "desk.device",
            )}
          </small>
          {filter === "later" && <p>{t(entries.length ? "desk.laterInfo" : "desk.laterEmpty")}</p>}
          {filter !== "later" && !entries.length && <p>{t("desk.empty")}</p>}
          {entries.map((e) => (
            <Line key={e.key} {...{ e, desk, show }} />
          ))}
        </>
      )}
    </div>
  );
}
export function Overview({
  desk,
  show,
  all,
  batch,
}: {
  desk: Desk;
  show: Show;
  all: (f: Filter) => void;
  batch: () => void;
}) {
  const [open, set] = useState(true);
  return (
    <div className="desk overview">
      <div className="desk-top">
        <button aria-expanded={open} onClick={() => set(!open)}>
          {open ? "⌄" : "›"} {t("desk.today")} · {t("desk.due")} {desk.due.length}
        </button>
        <button onClick={batch}>{t("desk.batch")}</button>
      </div>
      {open && (
        <>
          {(desk.error || desk.personal.failed || desk.index.partial) && (
            <small>{t(desk.error ? "desk.error" : desk.personal.failed ? "desk.failed" : "desk.partial")}</small>
          )}
          <div className="desk-grid">
            {desk.resume && <Line e={desk.resume} desk={desk} show={show} />}
            {desk.due.slice(0, 2).map((e) => (
              <Line key={e.key} {...{ e, desk, show }} />
            ))}
            {desk.index.changes.slice(0, 2).map((e) => (
              <Line key={e.key} {...{ e, desk, show }} />
            ))}
          </div>
          <div className="desk-more">
            <button onClick={() => all("due")}>
              {t("desk.all")} · {t("desk.due")}
            </button>
            <button onClick={() => all("unread")}>{t("desk.changes")} ↗</button>
          </div>
        </>
      )}
    </div>
  );
}
export function Mentions({
  client,
  prompt,
  caret,
  onChange,
}: {
  client: ClientApi;
  prompt: string;
  caret: number;
  onChange: (text: string, caret: number) => void;
}) {
  const m = mentionQuery(prompt, caret);
  const menu = useRef<HTMLDivElement>(null);
  const [index, set] = useState<typeof emptyIndex>();
  const [highlight, select] = useState<string>();
  const [dismissed, dismiss] = useState(false);
  useEffect(() => dismiss(false), [prompt, caret]);
  const term = dismissed ? undefined : m?.query;
  const [scope, setScope] = useState<MentionScope>("all");
  useLayoutEffect(() => {
    set(undefined);
    select(undefined);
    if (term === undefined) { setScope("all"); return; }
    let live = true;
    const timer = setTimeout(
      () =>
        void client.attention(term.trim()).then(
          (v) => {
            if (live) set(v);
          },
          () => { if (live) set(emptyIndex); },
        ),
      180,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term, client]);
  const pending = term !== undefined && !index;
  const visible = !!(m && !dismissed && index?.links.length);
  const results = visible && index ? references(index.links, scope) : [];
  const selected = Math.max(
    0,
    results.findIndex((e) => e.key === highlight),
  );
  useLayoutEffect(() => {
    menu.current?.querySelector('.mention-option[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selected, scope, index]);
  function choose(e: Entry) {
    if (!m) return;
    const next = insertMention(prompt, m, e);
    onChange(next.text, next.caret);
  }
  useLayoutEffect(() => {
    if (!pending && !visible) return;
    const form = menu.current?.closest<HTMLFormElement>("form.composer");
    if (!form) return;
    function keys(e: KeyboardEvent) {
      if (
        e.isComposing || e.keyCode === 229 ||
        e.shiftKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        !(e.target instanceof Element) ||
        !e.target.closest("form.composer [contenteditable=true], form.composer textarea")
      )
        return;
      if (!pending && !results.length && e.key !== "Escape") return;
      if (e.key === "Escape") {
        dismiss(true);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (results.length) select(results[(selected + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length].key);
      } else if ((e.key === "Tab" || e.key === "Enter") && results[selected]) choose(results[selected]);
      else if (e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
    }
    form.addEventListener("keydown", keys, true);
    return () => form.removeEventListener("keydown", keys, true);
  });
  if (pending) return <div hidden ref={menu} />;
  if (!visible) return null;
  const labels = results.map(e => mentionOptionTitle(e, term ?? "") || caption(e));
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return (
    <div ref={menu} className="desk desk-mentions" aria-label={t("desk.mention")}>
      <div className="mention-filters" role="group" aria-label={t("desk.mention")}>
        {(["all", "session", "task"] as const).map(value => (
          <button key={value} type="button" aria-pressed={scope === value}
            onMouseDown={event => event.preventDefault()}
            onClick={() => {
              setScope(value);
              select(undefined);
              menu.current?.closest("form.composer")?.querySelector<HTMLElement>('[contenteditable=true],textarea')?.focus();
            }}>
            {t(value === "all" ? "searchPalette.all" : value === "session" ? "desk.session" : "desk.task")}
          </button>
        ))}
      </div>
      <div className="mention-options" key={scope}>
        {!results.length && <small>{t("searchPalette.empty")}</small>}
        {results.map((e, i) => {
          const full = shortMentionTitle(e.title) || caption(e);
          const label = counts.get(labels[i])! > 1 ? full : labels[i];
          const status = e.status && t(e.status === "awaiting" ? "desk.awaiting" : `work.status.${e.status}`);
          return (
            <button className="mention-option" type="button" key={e.key} title={e.title}
              aria-label={[caption(e), full, status].filter(Boolean).join(" · ")}
              aria-pressed={i === selected} onMouseDown={event => event.preventDefault()} onClick={() => choose(e)}>
              {scope === "all" && <small>{caption(e)}</small>}
              <span>{highlightTerms(label, term ?? "")}</span>
              {status && <small className={e.status === "attention" ? "needs-attention" : undefined}>{status}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
