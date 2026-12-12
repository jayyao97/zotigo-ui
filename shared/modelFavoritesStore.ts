import { favoriteKey, type FavoritesChange, type ModelFavorite } from "./modelFavorites";

type Snapshot = {
  items: ModelFavorite[];
  ready: boolean;
  error: "" | "load" | "save";
};

// One store per connection. Reads may overlap a user action, but can never
// overwrite its result.
export function createFavoritesStore(request: (change?: FavoritesChange) => Promise<ModelFavorite[]>) {
  const listeners = new Set<() => void>();
  let state: Snapshot = { items: [], ready: false, error: "" };
  let reading = false;
  let saving = false;
  let revision = 0;

  function publish(next: Snapshot) {
    state = next;
    for (const listener of listeners) listener();
  }

  async function refresh() {
    if (reading || saving) return;
    reading = true;
    const version = revision;
    try {
      const items = await request();
      if (version === revision && (state.error || !state.ready || JSON.stringify(items) !== JSON.stringify(state.items))) {
        publish({ items, ready: true, error: "" });
      }
    } catch {
      if (version === revision) {
        publish({ ...state, error: "load" });
      }
    } finally {
      reading = false;
    }
  }

  async function toggle(item: ModelFavorite) {
    if (!state.ready || saving) return;
    const exists = state.items.some(f => favoriteKey(f) === favoriteKey(item));
    saving = true;
    revision++;
    publish({ ...state, ready: false, error: "" });
    try {
      const items = await request({ action: exists ? "remove" : "add", items: [item] });
      publish({ items, ready: true, error: "" });
    } catch {
      publish({ ...state, ready: true, error: "save" });
    } finally {
      saving = false;
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh, toggle,
  };
}
