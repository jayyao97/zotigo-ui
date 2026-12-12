export type ModelFavorite =
  | { agent: "codex"; model: string; reasoningEffort: string }
  | { agent: "zotigo"; profile: string };

export interface ModelFavoritesControl {
  items: ModelFavorite[];
  ready?: boolean;
  error?: string;
  select: (favorite: ModelFavorite) => void;
}

export function favoriteKey(favorite: ModelFavorite): string {
  return favorite.agent === "codex"
    ? JSON.stringify([favorite.agent, favorite.model, favorite.reasoningEffort])
    : JSON.stringify([favorite.agent, favorite.profile]);
}

export function parseModelFavorites(raw: string | null): ModelFavorite[] {
  try {
    return normalizeFavorites(JSON.parse(raw ?? "[]"));
  } catch { return []; }
}

function normalizeFavorites(values: unknown): ModelFavorite[] {
  if (!Array.isArray(values)) return [];
  const result = new Map<string, ModelFavorite>();
  for (const value of values) {
    if (!value || typeof value !== "object") continue;
    let favorite: ModelFavorite;
    if (value.agent === "codex" && typeof value.model === "string" && value.model.trim()
        && (value.reasoningEffort === undefined || typeof value.reasoningEffort === "string")) {
      favorite = { agent: "codex", model: value.model, reasoningEffort: value.reasoningEffort ?? "" };
    } else if (value.agent === "zotigo" && typeof value.profile === "string" && value.profile.trim()) {
      favorite = { agent: "zotigo", profile: value.profile };
    } else continue;
    result.set(favoriteKey(favorite), favorite);
  }
  return [...result.values()];
}

export type FavoritesChange = { action: "add" | "remove"; items: ModelFavorite[] };

export function parseFavoritesResponse(data: unknown): ModelFavorite[] {
  if (!data || typeof data !== "object" || !("items" in data) || !Array.isArray(data.items)) {
    throw new Error("Invalid favorites response");
  }
  const items = normalizeFavorites(data.items);
  if (items.length !== data.items.length) throw new Error("Invalid favorite");
  return items;
}

export function parseFavoritesChange(data: unknown): FavoritesChange {
  const items = parseFavoritesResponse(data);
  const action = (data as FavoritesChange).action;
  if ((action === "add" || action === "remove") && items.length === 1) {
    return { action, items };
  }
  throw new Error("Invalid favorites change");
}
