const RECENT_KEY = "z8l.commandPaletteRecent";

export const PALETTE_RECENT_LIMIT = 4;

export type ScoreField = {
  text: string;
  /** How much this field should weigh against the title. */
  weight?: number;
  /** Keep match indexes so the title can highlight them. */
  highlight?: boolean;
};

export function paletteContextLabel(count: number, title: string): string {
  if (count > 1) return `${count} threads`;
  const trimmed = title.trim();
  return trimmed || "This thread";
}

export function readPaletteRecent(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, PALETTE_RECENT_LIMIT);
  } catch {
    return [];
  }
}

export function rememberPaletteCommand(id: string) {
  if (!id || typeof localStorage === "undefined") return;
  const next = [id, ...readPaletteRecent().filter((item) => item !== id)].slice(0, PALETTE_RECENT_LIMIT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage can be full or blocked. The palette still runs the command.
  }
}

/** Commands the user ran lately sort ahead of equally good matches. Most recent first. */
export function recentRank(recent: string[], id: string): number {
  const index = recent.indexOf(id);
  return index < 0 ? recent.length : index;
}

function wordStart(hay: string, index: number): boolean {
  return index === 0 || !/[a-z0-9]/.test(hay[index - 1] ?? "");
}

/** Fuzzy / abbreviation match. Indexes point at the original text. */
export function fuzzyMatch(text: string, query: string): { score: number; indexes: number[] } | null {
  const hay = text.toLowerCase();
  const needle = query.trim().toLowerCase();
  if (!needle) return { score: 1, indexes: [] };
  if (!hay) return null;

  const words = hay.split(/[^a-z0-9]+/).filter(Boolean);
  const initials = words.map((word) => word[0] ?? "").join("");
  const abbreviation = needle.length > 1 && initials.startsWith(needle);
  if (abbreviation) {
    const indexes: number[] = [];
    let seen = 0;
    for (let i = 0; i < hay.length && seen < needle.length; i++) {
      if (!wordStart(hay, i) || hay[i] !== needle[seen]) continue;
      indexes.push(i);
      seen += 1;
    }
    if (seen === needle.length) {
      let score = 28 + needle.length * 6;
      if (initials === needle) score += 16;
      if (words.includes(needle)) score += 20;
      return { score, indexes };
    }
  }

  const at = hay.indexOf(needle);
  if (at < 0) return null;
  const indexes = Array.from({ length: needle.length }, (_, offset) => at + offset);
  let score = 12 + needle.length * 4;
  if (hay === needle) score += 30;
  else if (at === 0) score += 16;
  if (wordStart(hay, at)) score += 10;
  if (words.includes(needle)) score += 20;
  return { score, indexes };
}

/** Every whitespace-separated token must match some field. */
export function scoreFields(fields: ScoreField[], query: string): { score: number; indexes: number[] } | null {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { score: 1, indexes: [] };

  let score = 0;
  const indexes = new Set<number>();
  for (const token of tokens) {
    let best = 0;
    let highlighted: number[] | null = null;
    for (const field of fields) {
      const hit = fuzzyMatch(field.text, token);
      if (!hit) continue;
      const weighted = hit.score * (field.weight ?? 1);
      if (weighted > best) best = weighted;
      if (field.highlight) highlighted = hit.indexes;
    }
    if (best <= 0) return null;
    score += best;
    if (highlighted) {
      for (const index of highlighted) indexes.add(index);
    }
  }
  return { score, indexes: [...indexes].sort((a, b) => a - b) };
}

/**
 * Palette score for one mail row.
 * Equal title matches share a score, so the palette can put the newer thread first.
 * A body-only row keeps its index order. A floor of 40 keeps that group visible.
 */
export function mailRowScore(titleScore: number, index: number, hasTitleMatch: boolean): number {
  if (titleScore > 0) return titleScore;
  const base = hasTitleMatch ? 0 : 40;
  return base - index * 0.001;
}
