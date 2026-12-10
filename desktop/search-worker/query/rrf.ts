/** Reciprocal-rank fusion at chunk level (plan §4.3): w_fts/(60 + rank) + w_vec/(60 + rank). */

export type Fused = { id: number; score: number; fts: boolean; vec: boolean };

export function rrf(
  ftsIds: number[],
  vecIds: number[],
  options: { k?: number; wFts?: number; wVec?: number; take?: number } = {},
): Fused[] {
  const k = options.k ?? 60;
  const wFts = options.wFts ?? 1.0;
  const wVec = options.wVec ?? 0.8;
  const take = options.take ?? 50;
  const out = new Map<number, Fused>();
  ftsIds.slice(0, take).forEach((id, index) => {
    const entry = out.get(id) ?? { id, score: 0, fts: false, vec: false };
    entry.score += wFts / (k + index + 1);
    entry.fts = true;
    out.set(id, entry);
  });
  vecIds.slice(0, take).forEach((id, index) => {
    const entry = out.get(id) ?? { id, score: 0, fts: false, vec: false };
    entry.score += wVec / (k + index + 1);
    entry.vec = true;
    out.set(id, entry);
  });
  return [...out.values()].sort((a, b) => b.score - a.score);
}
