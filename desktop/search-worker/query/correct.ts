/**
 * Typo tolerance: bounded Levenshtein correction of a free-text term against
 * indexed vocabulary (subject / sender tokens). Only runs when FTS found
 * almost nothing, so the common path pays nothing.
 */

export function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]!);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Best correction for `term` in `vocab`, or null. Same first letter, distance 1 (short) or 2. */
export function correctTerm(term: string, vocab: Iterable<string>): string | null {
  const t = term.toLowerCase();
  if (t.length < 4) return null;
  const max = t.length <= 5 ? 1 : 2;
  let best: string | null = null;
  let bestDist = max + 1;
  for (const word of vocab) {
    if (word[0] !== t[0] || word === t) continue;
    const d = levenshtein(t, word, max);
    if (d < bestDist) {
      bestDist = d;
      best = word;
      if (d === 1 && t.length <= 5) break;
    }
  }
  return bestDist <= max ? best : null;
}
