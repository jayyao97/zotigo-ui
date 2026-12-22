import { useLocale } from "./i18n";
import { t } from "../shared/i18n/index";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PaletteScope, PaletteSearchResult } from "../shared/zotigod";
import { Folder, FolderPlus, Layers, Search, SquarePen, type LucideIcon } from "lucide-react";
import type { ClientApi, SessionPage, DesktopProject, DesktopWorkspace, DesktopState } from "../shared/clientTypes";
import { searchConversations, searchWorkspaces } from "../shared/searchConversations";
import { mainSessionId } from "../shared/runtimeSwitches";
import { usePalettePages } from "./app/usePalettePages";

const scopes = ["all", "sessions", "messages", "locations"] as const;
const labels = {
  all: "searchPalette.all", sessions: "searchPalette.sessions",
  messages: "searchPalette.messages", locations: "searchPalette.locations",
} as const;
type Hit = PaletteSearchResult["hits"][number];
interface Row {
  key: string;
  title: string;
  context?: string;
  icon?: LucideIcon;
  hit?: Hit;
  action?: string;
  run(): void;
}

function messageSnippet(text: string, query: string) {
  if (!query) return text;
  const match = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu").exec(text);
  if (!match) return text;
  return <>{text.slice(0, match.index)}<mark>{match[0]}</mark>{text.slice(match.index + match[0].length)}</>;
}

export function SearchPalette({ searchPalette, onMessage, onJump, onProject, state, client, onPage, onClose, onSelect, onSelectWorkspace, onNewConversation, onNewProject }: {
  searchPalette?: ClientApi["searchPalette"];
  onJump(hit: Hit): void;
  onProject(project: DesktopProject): void;
  onMessage(hit: { session: string; sequence: number }): void;
  state: DesktopState; client?: ClientApi; onPage?(page: SessionPage): void; onClose(): void; onSelect(id: string): void;
  onSelectWorkspace(workspace: DesktopWorkspace): void; onNewConversation(): void; onNewProject(): void;
}) {
  const locale = useLocale();
  const [tab, setTab] = useState<PaletteScope>("all");
  const scope = searchPalette ? tab : "all";
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const needle = query.trim();
  const term = needle.toLocaleLowerCase();
  const { results, next } = usePalettePages(needle, scope, client?.querySessions, searchPalette, onPage);
  const tail = results?.pages.at(-1);
  const more = !!(tail?.titles?.nextCursor || tail?.search?.nextCursor);
  const failed = results?.failed;
  const loading = results?.loading;
  const unified = !!searchPalette && !!term;
  const first = results?.pages[0]?.search;
  const locations: Row[] = useMemo(() => {
    if (scope === "messages" || scope === "sessions" || (!term && scope === "all")) return [];
    const terms = term.split(/\s+/);
    const projectIDs = new Set(first?.projects);
    const workspaceIDs = new Set(first?.workspaces);
    const projects = state.projects.filter(project => unified ? projectIDs.has(project.id)
      : terms.every(word => project.name.toLocaleLowerCase().includes(word)));
    const workspaces = unified || !term
      ? state.workspaces.filter(w => !term || workspaceIDs.has(w.id)).map(workspace => ({
          workspace, project: state.projects.find(p => p.id === workspace.project_id)?.name,
        }))
      : searchWorkspaces(state.projects, state.workspaces, term);
    const rank = (title: string) => {
      const name = title.toLocaleLowerCase();
      return name === term ? 0 : name.startsWith(term) ? 1 : 2;
    };
    return [
      ...projects.map(project => ({
        key: "project:" + project.id, title: project.name, context: t("app.project"), icon: Layers,
        action: t("searchPalette.openProject"), run: () => onProject(project),
      })),
      ...workspaces.map(({ workspace, project }) => ({
        key: "workspace:" + workspace.id, title: workspace.title, icon: Folder,
        context: [project, t("archives.workspaceLabel")].filter(Boolean).join(" · "),
        action: t("searchPalette.openWorkspace"), run: () => onSelectWorkspace(workspace),
      })),
    ].sort((a, b) => rank(a.title) - rank(b.title));
  }, [term, scope, first, unified, state.projects, state.workspaces, onProject, onSelectWorkspace]);

  const sessions = new Map<string, Row>();
  if (unified) {
    for (const page of results?.pages ?? []) for (const hit of page.search?.hits ?? []) {
      const key = scope === "messages" ? hit.session + ":" + hit.sequence : hit.session;
      if (sessions.has(key)) continue;
      const title = hit.session === mainSessionId ? t("main.name") : hit.title || t("searchPalette.untitled");
      sessions.set(key, {
        key: "session:" + key, title, context: [hit.project, hit.workspace].filter(Boolean).join(" / "),
        hit: hit.sequence ? hit : undefined, run: () => onJump(hit),
      });
    }
  } else if (scope !== "locations" && scope !== "messages") {
    const conversations = client?.querySessions
      ? results?.pages.flatMap(page => page.titles?.conversations ?? []) ?? [] : state.conversations;
    for (const item of searchConversations({ ...state, conversations }, client?.querySessions ? "" : term)) {
      sessions.set(item.id, {
        key: "session:" + item.id, title: item.title, context: item.context, run: () => onSelect(item.id),
      });
    }
  }
  const sessionRows = [...sessions.values()];
  const workspaceGroup = { title: t("searchPalette.locations"), rows: locations };
  const sessionGroup = { title: scope === "messages" ? t("searchPalette.messages") : term ? t("searchPalette.sessions") : t("searchPalette.recentSessions"), rows: sessionRows };
  const groups = locations[0]?.title.toLocaleLowerCase() === term
    ? [workspaceGroup, sessionGroup] : [sessionGroup, workspaceGroup];
  const actions: Row[] = [
    { key: "new-session", title: t("app.newSession"), icon: SquarePen, run: onNewConversation },
    { key: "new-project", title: t("searchPalette.newProject"), icon: FolderPlus, run: onNewProject },
  ];
  if (scope === "all") groups.push({ title: t("searchPalette.quickActions"), rows: actions.filter(a => !term || a.title.toLocaleLowerCase().includes(term)) });
  const rows = groups.flatMap(group => group.rows);
  const count = rows.length;
  const length = [...needle].length;
  const status = length > 256 ? t("searchPalette.tooLong")
    : scope === "messages" && (length < 2 || length > 64) ? t("searchPalette.messageLength")
    : loading ? t("activity.loading") : first?.partial ? t("searchPalette.partial")
    : !count && !failed && results ? t("searchPalette.empty") : "";
  const active = Math.max(0, rows.findIndex(row => row.key === selected));
  const current = rows[active];
  function loadNearBottom() {
    const node = list.current;
    if (more && !loading && !failed && node && node.clientHeight && node.scrollHeight - node.scrollTop - node.clientHeight < 100) next.current();
  }
  useEffect(() => { loadNearBottom(); }, [results]);
  useEffect(() => {
    if (!list.current) return;
    list.current.scrollTop = 0;
  }, [needle, scope]);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.showModal();
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);
  useEffect(() => { dialog.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [active, selected]);
  function choose(index: number, preview = false) {
    const row = rows[index];
    if (!row) return;
    onClose();
    if (preview && row.hit?.sequence) onMessage({ session: row.hit.session, sequence: row.hit.sequence });
    else row.run();
  }
  const placeholder = !searchPalette ? t("searchPalette.searchSessionsOrRunACommand") : t(({
    all: "searchPalette.unified", sessions: "searchPalette.titleQuery",
    messages: "searchPalette.bodyQuery", locations: "searchPalette.locationQuery",
  } as const)[scope]);
  function switchTab(value: PaletteScope) {
    setSelected(null);
    setTab(value);
    dialog.current?.querySelector("input")?.focus();
  }
  return <dialog ref={dialog} className="search-palette" aria-label={placeholder}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === dialog.current) { const rect = dialog.current.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose(); } }}>
    <div className="search-palette-input"><Search size={19} /><input autoFocus value={query} placeholder={placeholder}
      role="combobox" aria-label={placeholder} aria-expanded="true" aria-controls="search-palette-results" aria-autocomplete="list"
      aria-activedescendant={count ? `search-result-${active}` : undefined}
      onChange={(event) => { setQuery(event.target.value); setSelected(null); }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || !count) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const down = event.key === "ArrowDown";
          // Further pages are inserted before any trailing locations or actions.
          const last = rows.indexOf(sessionRows[sessionRows.length - 1]);
          if (down && more && !failed && active <= last && active >= last - 2) {
            if (!loading) next.current();
            if (active === last) return;
          }
          const index = (active + (down ? 1 : count - 1)) % count;
          setSelected(rows[index].key);
        }
        if (event.key === "Enter") { event.preventDefault(); choose(active, event.metaKey || event.ctrlKey); }
      }} />
      <kbd>{t("searchPalette.esc")}</kbd></div>
    <div className="search-palette-panel" id="palette-panel" role={searchPalette ? "tabpanel" : undefined}
      aria-labelledby={searchPalette ? "scope-" + scope : undefined}>
      <div ref={list} onScroll={loadNearBottom} id="search-palette-results" role="listbox" className="search-palette-results">
        {groups.filter(group => group.rows.length).map(group => <div key={group.title} role="group" aria-label={group.title}>
          <div className="search-palette-heading">{group.title}</div>
          {group.rows.map(row => {
            const index = rows.indexOf(row);
            const Icon = row.icon;
            return <div key={row.key} id={`search-result-${index}`} data-index={index} role="option" aria-selected={active === index}
              className="search-palette-row" onMouseMove={() => setSelected(row.key)} onClick={() => choose(index)}>
              {Icon && <Icon size={16} aria-hidden />}
              <div className="search-result-content">
                <div className="search-result-line">
                  <span title={row.title}>{scope === "messages" ? row.title : messageSnippet(row.title, needle)}</span>
                  {row.context && <small title={row.context}>{row.context}</small>}
                </div>
                {row.hit && <div className="search-message-content" title={t("searchPalette.preview")}
                  onClick={event => { event.stopPropagation(); choose(index, true); }}>
                  {scope === "messages" && <span className="search-author">
                    {t(row.hit.sender === "user" ? "archives.user" : "archives.assistant")}
                    {row.hit.createdAt && <time dateTime={row.hit.createdAt}>{new Date(row.hit.createdAt).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })}</time>}
                  </span>}
                  {messageSnippet(row.hit.snippet ?? "", needle)}
                </div>}
              </div>
            </div>;
          })}
        </div>)}
        {status && <p role="status" className="search-palette-empty">{status}</p>}
      </div>
      {failed && <div role="alert" className="search-palette-feedback">
        {t("searchPalette.unavailable")}
        <button type="button" onClick={() => next.current()}>{t("searchPalette.retry")}</button>
      </div>}
    </div>
    {(current || searchPalette) && <footer className="search-palette-footer">
      {searchPalette && <div role="tablist" aria-label={t("searchPalette.scope")} className="search-scopes">
        {scopes.map((value, index) => <button key={value} type="button" role="tab" id={"scope-" + value}
          aria-selected={scope === value} aria-controls="palette-panel" tabIndex={scope === value ? 0 : -1}
          onClick={() => switchTab(value)} onKeyDown={event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              dialog.current?.querySelector("input")?.focus();
              return;
            }
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const nextTab = scopes[(index + (event.key === "ArrowRight" ? 1 : -1) + scopes.length) % scopes.length];
            setTab(nextTab);
            setSelected(null);
            dialog.current?.querySelector<HTMLButtonElement>("#scope-" + nextTab)?.focus();
          }}>{t(labels[value])}</button>)}
      </div>}
      {current && <div className="search-palette-hints">
        {current.hit && <span>{/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"} ↵　{t("searchPalette.preview")}</span>}
        <span>↵　{current.action ?? (current.icon ? current.title : t("work.open"))}</span>
      </div>}
    </footer>}
  </dialog>;
}
