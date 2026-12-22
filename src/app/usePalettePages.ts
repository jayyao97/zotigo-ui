import { useEffect, useRef, useState } from "react";
import type { ClientApi, SessionPage } from "../../shared/clientTypes";
import type { PaletteScope, PaletteSearchResult } from "../../shared/zotigod";

type Page = { titles?: SessionPage; search?: PaletteSearchResult };
type Results = {
  query: string;
  scope: PaletteScope;
  pages: Page[];
  loading: boolean;
  failed: boolean;
};

export function usePalettePages(
  query: string, scope: PaletteScope, titles: ClientApi["querySessions"], search: ClientApi["searchPalette"],
  onPage?: (page: SessionPage) => void,
) {
  const [results, setResults] = useState<Results>();
  const next = useRef<() => void>(() => {});
  // Host-scoped methods may have new wrapper identities on each access.
  // Capture a single host per query. Host changes remount the palette.
  const sources = useRef({ titles, search });
  sources.current = { titles, search };
  const callback = useRef(onPage);
  callback.current = onPage;
  useEffect(() => {
    const { titles, search } = sources.current;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const length = [...query].length;
    const blocked = length > 256 || (scope === "messages" && (length < 2 || length > 64));
    const unified = query ? search : undefined;
    const enabled = !blocked && !!(unified || (titles && scope !== "locations"));
    const data: Results = { query, scope, pages: [], loading: enabled, failed: false };
    const publish = () => setResults({ ...data, pages: [...data.pages] });
    publish();
    if (!enabled) return;

    async function load(cursor?: string) {
      if (!live) return;
      next.current = () => {};
      clearTimeout(timer);
      data.loading = true;
      data.failed = false;
      publish();
      try {
        const page: Page = unified
          ? { search: await unified(query, scope, cursor) }
          : { titles: await titles!({ query, cursor, limit: 12 }) };
        if (!live) return;
        if (page.titles) callback.current?.(page.titles);
        data.pages = cursor ? [...data.pages, page] : [page];
        const after = page.search?.nextCursor ?? page.titles?.nextCursor;
        if (after && after !== cursor) next.current = () => void load(after);
        if (!cursor && page.search?.partial) timer = setTimeout(() => void load(), 5000);
      } catch {
        if (!live) return;
        data.failed = true;
        next.current = () => void load(cursor);
      }
      data.loading = false;
      publish();
    }
    timer = setTimeout(() => void load(), 200);
    return () => { live = false; clearTimeout(timer); next.current = () => {}; };
  }, [query, scope, !!titles, !!search]);
  return { results: results?.query === query && results.scope === scope ? results : undefined, next };
}
