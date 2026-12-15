import type { Person } from "./types.ts";

/** People you emailed more recently come first. Everyone else stays in name order. */
export function compareRecentPeople(a: Person, b: Person): number {
  const at = typeof a.lastEmailedAt === "string" ? a.lastEmailedAt : "";
  const bt = typeof b.lastEmailedAt === "string" ? b.lastEmailedAt : "";
  if (at !== bt) return at < bt ? 1 : -1;
  const an = a.name ?? "";
  const bn = b.name ?? "";
  if (an === bn) return 0;
  return an < bn ? -1 : 1;
}

/** The few most recent people, without sorting the whole book. */
function topRecent(people: Person[], limit: number): Person[] {
  const top: Person[] = [];
  for (const person of people) {
    let index = top.length;
    while (index > 0 && compareRecentPeople(person, top[index - 1]!) < 0) index -= 1;
    if (index === limit) continue;
    top.splice(index, 0, person);
    if (top.length > limit) top.pop();
  }
  return top;
}

export function rankedPeople(query: string, people: Person[], excluding: Set<string>): Person[] {
  const skipped = new Set([...excluding].map((item) => item.toLowerCase()));
  const candidates: Person[] = [];
  for (const person of people) {
    const email = person.email?.toLowerCase();
    if (!email || skipped.has(email)) continue;
    candidates.push(person);
  }
  const q = query.trim().toLowerCase();
  if (!q) return topRecent(candidates, 8);
  const tokens = q.split(/\s+/).filter(Boolean);
  return candidates
    .map((person) => {
      const rank = rankPerson(person, tokens);
      return rank == null ? null : { rank, person };
    })
    .filter((item): item is { rank: number; person: Person } => Boolean(item))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return compareRecentPeople(a.person, b.person);
    })
    .slice(0, 8)
    .map((item) => item.person);
}

function rankPerson(person: Person, tokens: string[]): number | null {
  const name = (person.name ?? "").toLowerCase();
  const email = (person.email ?? "").toLowerCase();
  let worst = 0;
  for (const token of tokens) {
    const score = tokenRank(token, name, email);
    if (score == null) return null;
    worst = Math.max(worst, score);
  }
  return worst;
}

function tokenRank(token: string, name: string, email: string): number | null {
  if (email === token) return 0;
  if (name === token) return 1;
  if (email.startsWith(token)) return 2;
  if (name.startsWith(token)) return 3;
  if (name.split(/\s+/).some((part) => part.startsWith(token))) return 4;
  if (email.includes(token)) return 5;
  if (name.includes(token)) return 6;
  return null;
}
