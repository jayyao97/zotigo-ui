import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { t } from "../shared/i18n/index";
import { createFavoritesStore } from "../shared/modelFavoritesStore";
import { useClient } from "./ClientContext";
import { useLocale } from "./i18n";

export { favoriteKey, parseModelFavorites, type ModelFavorite, type ModelFavoritesControl } from "../shared/modelFavorites";

export function useModelFavorites(host: string) {
  const { api } = useClient();
  const store = useMemo(() => createFavoritesStore(change => api.modelFavorites(host, change)), [api, host]);
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    void store.refresh();
    const refresh = () => { if (!document.hidden) void store.refresh(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(timer);
    };
  }, [store]);
  return { ...state, error: state.error && t(`favorites.${state.error}Error`), toggle: store.toggle, refresh: store.refresh };
}

const ModelFavoritesContext = createContext<ReturnType<typeof useModelFavorites> | null>(null);

export function ModelFavoritesProvider({ host, children }: { host: string; children: ReactNode }) {
  const favorites = useModelFavorites(host);
  return <ModelFavoritesContext.Provider value={favorites}>{children}</ModelFavoritesContext.Provider>;
}

export function useSavedModelFavorites() {
  useLocale();
  const favorites = useContext(ModelFavoritesContext);
  if (!favorites) throw new Error(t("modelFavorites.modelFavoritesProviderIsMissing"));
  return favorites;
}
