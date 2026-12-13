import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Folder, Layers, MessageCircle, RefreshCw, Search } from "lucide-react";
import { archiveAction, archiveGroups, archiveIndex, archiveKey, archiveName, archiveTabs, archiveTime, needsConfirm, restoreInfo, type ArchiveItem, type ArchiveTab } from "../shared/archives";
import { ArchiveManager, historyPage, successLabel } from "../shared/archiveManager";
import { t } from "../shared/i18n/index";
import { useClient } from "./ClientContext";
import { SettingsPageHeader } from "./SettingsPageHeader";


const icons = { workspace: Layers, session: MessageCircle, project: Folder };

export function ArchiveSettings({ host, picker, onChanged, onOpen }: {
  host: string;
  picker: ReactNode;
  onChanged?: () => void;
  onOpen?: (item: ArchiveItem) => void;
}) {
  const { api } = useClient();
  const [manager] = useState(() => new ArchiveManager(() => api.listArchives(host), async step => {
    await api.restoreArchive(host, step.kind, step.id);
    onChanged?.();
  }));
  const { items, loading, busy, error, retry, success } = useSyncExternalStore(manager.subscribe, manager.snapshot);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<ArchiveTab>("all");
  const [target, setTarget] = useState<ArchiveItem>();
  const [selected, setSelected] = useState<ArchiveItem[]>([]);
  const [limit, setLimit] = useState(100);
  const dialog = useRef<HTMLDialogElement>(null);
  const index = useMemo(() => archiveIndex(items), [items]);
  const groups = archiveGroups(items, tab, query);
  const info = target && restoreInfo(target, index, selected);
  const disabled = loading || busy;
  useEffect(() => { void manager.refresh(); }, [manager]);
  useEffect(() => {
    if (target) dialog.current?.showModal();
    else if (dialog.current?.open) dialog.current.close();
  }, [target]);
  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(manager.dismiss, 7000);
    return () => clearTimeout(timer);
  }, [manager, success]);

  function choose(item: ArchiveItem) {
    if (!item.detached && !needsConfirm(item)) void manager.restore(item);
    else { setSelected([]); setTarget(item); }
  }
  let left = limit;
  return <div className="archives">
    <SettingsPageHeader title={t("archives.title")} subtitle={t("archives.scope")}>
      <fieldset disabled={busy}>{picker}</fieldset>
    </SettingsPageHeader>
    <div className="archives-tools">
      <div className="archives-tabs">{archiveTabs.map(key => <button key={key} aria-pressed={tab === key} onClick={() => { setLimit(100); setTab(key); }}>{t(`archives.${key}`)}</button>)}</div>
      <label><Search size={16}/><input type="search" value={query} aria-label={t("archives.search")} placeholder={t("archives.search")}
        onKeyDown={event => { if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); } }}
        onChange={event => { setLimit(100); setQuery(event.target.value); }}/></label>
      <button disabled={disabled} aria-label={t("archives.refresh")} title={t("archives.refresh")} onClick={manager.refresh}><RefreshCw size={16}/></button>
    </div>
    {disabled && <p role="status">{t(busy ? "archives.busy" : "archives.load")}</p>}
    {error && <div role="alert">{error} <button disabled={disabled} onClick={() => retry ? void manager.restore(retry.target, [], retry) : void manager.refresh()}>{t(retry ? "archives.retry" : "app.retry2")}</button></div>}
    {success && <div role="status">{successLabel(success)} {onOpen && <button disabled={busy} onClick={() => onOpen(success)}>{t("archives.open")}</button>}</div>}
    {groups.map(group => {
      const rows = group.data.slice(0, Math.max(0, left));
      left -= group.data.length;
      if (!rows.length) return null;
      return <section key={group.title}><h2>{group.title}</h2><div className="archives-group">
        {rows.map(item => {
          const Icon = icons[item.kind];
          return <div className="archives-row" key={archiveKey(item)}>
            <Icon size={17}/><div><strong>{archiveName(item)}</strong><small>{index.subtitle(item)}</small></div>
            <time title={new Date(item.at).toLocaleString()}>{archiveTime(item.at, group.earlier)}</time>
            <button disabled={disabled} onClick={() => choose(item)} aria-label={archiveAction(item) + " " + archiveName(item)}>{archiveAction(item)}</button>
          </div>;
        })}
      </div></section>;
    })}
    {left < 0 && <button onClick={() => setLimit(limit + 100)}>{t("archives.more")}</button>}
    {!groups.length && !disabled && !error && <p className="archives-empty">{query || tab !== "all" ? <>{t("archives.noMatch")} <button onClick={() => { setQuery(""); setTab("all"); }}>{t("archives.clear")}</button></> : t("archives.empty")}</p>}
    <p>{t("archives.foot")}</p>
    <dialog ref={dialog} aria-labelledby="archive-dialog-title" onCancel={() => setTarget(undefined)}>
      {target && info && <>
        <h3 id="archive-dialog-title">{target.detached ? archiveName(target) : info.title}</h3>
        {target.detached ? <ArchiveHistory host={host} id={target.id}/> : <>
          <p>{info.body}</p>
          {target.kind === "project" && index.children.get(target.id)?.map(w => <label key={w.id}>
            <input type="checkbox" checked={selected.includes(w)} onChange={event => setSelected(event.target.checked ? [...selected, w] : selected.filter(s => s !== w))}/>
            {w.name} <small>{index.impact(w.id)}</small>
          </label>)}
        </>}
        <footer><button onClick={() => setTarget(undefined)}>{t(target.detached ? "archives.close" : "app.cancel")}</button>
          {!target.detached && <button className="dialog-submit" onClick={() => { setTarget(undefined); void manager.restore(target, selected); }}>{info.label}</button>}</footer>
      </>}
    </dialog>
  </div>;
}

function ArchiveHistory({ host, id }: { host: string; id: string }) {
  const { api } = useClient();
  const [page, setPage] = useState<Awaited<ReturnType<typeof historyPage>>>();
  const [before, setBefore] = useState<number>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void historyPage(() => api.archiveHistory(host, id, before)).then(next => {
      if (current) setPage(prev => ({ ...next, messages: [...next.messages, ...(prev?.messages ?? [])] }));
    }, err => { if (current) setError(String(err)); });
    return () => { current = false; };
  }, [host, api, id, before]);
  return <><p>{t("archives.historyInfo")}</p>
    {error && <p role="alert">{error}</p>}
    {page?.before && <button disabled={before === page.before} onClick={() => setBefore(page.before)}>{t("archives.older")}</button>}
    {page && !page.messages.length && <p>{t("archives.unknown")}</p>}
    {page?.messages.map(m => <article key={m.id}><strong>{t(m.assistant ? "archives.assistant" : "archives.user")}</strong><p>{m.text}</p></article>)}</>;
}
