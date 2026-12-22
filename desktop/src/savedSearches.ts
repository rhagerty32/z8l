/** Named searches the user pins, beyond the recent-5 list. Local to this Mac. */

const KEY = "z8l.savedSearches";
export const SAVED_SEARCH_LIMIT = 50;

export type SavedSearch = { id: string; name: string; query: string };

function load(): SavedSearch[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedSearch =>
          Boolean(item) &&
          typeof (item as SavedSearch).id === "string" &&
          typeof (item as SavedSearch).name === "string" &&
          typeof (item as SavedSearch).query === "string" &&
          (item as SavedSearch).query.trim().length > 0,
      )
      .slice(0, SAVED_SEARCH_LIMIT);
  } catch {
    return [];
  }
}

function persist(list: SavedSearch[]): SavedSearch[] {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage full/blocked: the in-memory list still returns */
  }
  return list;
}

/** Settings sync watches this localStorage key. */
export const SAVED_SEARCHES_KEY = KEY;

export function listSavedSearches(): SavedSearch[] {
  return load();
}

export function saveSearch(name: string, query: string): SavedSearch[] {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return load();
  const trimmedName = name.trim() || trimmedQuery;
  const rest = load().filter((item) => item.query !== trimmedQuery);
  const entry: SavedSearch = {
    id: `saved-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: trimmedName,
    query: trimmedQuery,
  };
  return persist([entry, ...rest].slice(0, SAVED_SEARCH_LIMIT));
}

export function removeSavedSearch(id: string): SavedSearch[] {
  return persist(load().filter((item) => item.id !== id));
}
