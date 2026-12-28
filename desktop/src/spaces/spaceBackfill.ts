import type { Space, SpaceBackfill, SpaceRules } from "./spaceTypes";

/**
 * Two-stage build.
 *  Stage 1, instant: match the Space against mail.sqlite already in memory. No network, no spinner.
 *  Stage 2, quiet: background-priority Gmail searches for the Space's people and rules, one page at a
 *  time, resumable across quits; then Calendar; then on-device topics. Threads arrive as headers and
 *  snippets only, so the 7-day body rule (electron/bodyCull.ts) is untouched.
 */

/**
 * Stable keys for the rules a history pass covers. Exclusions are keys too:
 * removing an exclusion widens the Space, and the threads it kept out were
 * never fetched, so that removal must trigger a fresh pass (see
 * newRuleKeys). Removing an include rule never needs one.
 */
export function rulesKey(rules: SpaceRules): string[] {
  return [
    ...rules.domains.map((d) => `d:${d}`),
    ...rules.emails.map((e) => `e:${e}`),
    ...rules.keywordRules.map((r) => `${r.kind[0]}:${r.value.toLowerCase()}`),
    ...rules.exclusions.map((x) => `x:${x.toLowerCase()}`),
  ].sort();
}

/** Rule keys not covered by the last finished history pass. */
export function newRuleKeys(space: Pick<Space, "rules" | "backfill">): string[] {
  const covered = new Set(space.backfill.coveredKey);
  const current = rulesKey(space.rules);
  const fresh = current.filter((key) => !covered.has(key));
  // An exclusion that was covered and is now gone: every include query
  // must re-run, because the old pass never fetched what it excluded.
  const currentSet = new Set(current);
  const exclusionRemoved = space.backfill.coveredKey.some(
    (key) => key.startsWith("x:") && !currentSet.has(key),
  );
  if (!exclusionRemoved) return fresh;
  return [...new Set([...fresh, ...current.filter((key) => !key.startsWith("x:"))])];
}

/** Gmail label search spells `/` and spaces as `-`. */
export function gmailLabelTerm(name: string): string {
  return `label:${name.trim().toLowerCase().replace(/[\s/]+/g, "-").replace(/[^a-z0-9_&.-]/g, "")}`;
}

function quote(value: string): string {
  return `"${value.replace(/"/g, "")}"`;
}

/** At most this many addresses per query, so the query stays well under Gmail's length limit. */
export const TERMS_PER_QUERY = 6;

/**
 * Gmail queries for the given rule keys (all keys when omitted). People rules go in groups as
 * `{from:x to:x cc:x}`; keyword rules get their own queries. Exclusions ride along as `-from:`.
 */
export function historyQueries(rules: SpaceRules, keys?: string[], opts?: { newerThanDays?: number }): string[] {
  const want = new Set(keys ?? rulesKey(rules));
  const people: string[] = [];
  for (const d of rules.domains) if (want.has(`d:${d}`)) people.push(d);
  for (const e of rules.emails) if (want.has(`e:${e}`)) people.push(e);
  // Exclusions deliberately do not ride along as `-from:`: Gmail negation
  // is thread-level, so it would also drop threads the local judge admits
  // through another, non-excluded member. Fetch the superset; the judge
  // (spaceMatch) applies exclusions per address.
  const minus = "";
  const days = opts?.newerThanDays;
  const window = days && Number.isInteger(days) && days > 0 ? `newer_than:${days}d` : "";
  const queries: string[] = [];
  for (let i = 0; i < people.length; i += TERMS_PER_QUERY) {
    const group = people.slice(i, i + TERMS_PER_QUERY).flatMap((p) => [`from:${p}`, `to:${p}`, `cc:${p}`]);
    queries.push([`{${group.join(" ")}}`, minus, window].filter(Boolean).join(" "));
  }
  for (const rule of rules.keywordRules) {
    if (!want.has(`${rule.kind[0]}:${rule.value.toLowerCase()}`)) continue;
    const term = rule.kind === "label" ? gmailLabelTerm(rule.value) : rule.kind === "subject" ? `subject:${quote(rule.value)}` : quote(rule.value);
    queries.push([term, minus, window].filter(Boolean).join(" "));
  }
  return queries;
}

/** Queries still to run: new rules not yet started, plus any with a saved page token. */
export function pendingQueries(space: Pick<Space, "rules" | "backfill">): string[] {
  const keys = newRuleKeys(space);
  const fresh = historyQueries(space.rules, keys);
  const cursors = space.backfill.cursors;
  // After an exclusion removal the same query text must run again even
  // though a finished cursor exists for it: the old pass fetched less.
  const current = new Set(rulesKey(space.rules));
  const exclusionRemoved = space.backfill.coveredKey.some(
    (key) => key.startsWith("x:") && !current.has(key),
  );
  if (exclusionRemoved) return fresh;
  return fresh.filter((q) => cursors[q] !== "");
}

export function startLocal(backfill: SpaceBackfill, now: number): SpaceBackfill {
  return { ...backfill, status: "local", startedAt: now, finishedAt: undefined };
}

/** Stage 1 done. Goes to history when Gmail has anything new to search, else straight to done. */
function coveredKeys(space: { rules: Space["rules"] }): string[] {
  return rulesKey(space.rules);
}

export function finishLocal(space: Pick<Space, "rules" | "backfill">, found: number, ms: number, now: number): SpaceBackfill {
  const base = { ...space.backfill, localFound: found, localMs: Math.max(0, Math.round(ms)) };
  if (pendingQueries({ ...space, backfill: base }).length === 0) {
    return { ...base, status: "done", coveredKey: coveredKeys(space), finishedAt: now };
  }
  return { ...base, status: "history" };
}

/** One Gmail page came back. `next` is "" when that query has no more pages. */
export function recordPage(backfill: SpaceBackfill, query: string, next: string, found: number): SpaceBackfill {
  return { ...backfill, cursors: { ...backfill.cursors, [query]: next }, historyFound: backfill.historyFound + Math.max(0, found) };
}

/** Every query finished: remember what was covered, forget the cursors. */
export function finishHistory(space: Pick<Space, "rules" | "backfill">, meetings: number, now: number): SpaceBackfill {
  return { ...space.backfill, status: "done", coveredKey: coveredKeys(space), cursors: {}, finishedAt: now, meetingsMatched: meetings };
}

/** Quit mid-pass: on launch, local/history resume from the saved cursors; nothing restarts from page one. */
export function resumeStatus(backfill: SpaceBackfill): SpaceBackfill {
  if (backfill.status === "local" || backfill.status === "history" || backfill.status === "paused") return { ...backfill, status: "history" };
  return backfill;
}

/** "Re-run backfill": rebuild from scratch. Cursors and coverage reset; long-term details stay. */
export function resetBackfill(backfill: SpaceBackfill): SpaceBackfill {
  return { status: "idle", coveredKey: [], cursors: {}, historyFound: 0, meetingsMatched: backfill.meetingsMatched };
}

export type BuildStage = { id: "local" | "gmail" | "calendar" | "topics"; state: "done" | "run" | "wait" };

/** The four rows in the "Building this Space" rail and the overall percent. */
export function buildStages(space: Pick<Space, "rules" | "backfill">, calendar: { granted: boolean; done: boolean }): { stages: BuildStage[]; percent: number } {
  const b = space.backfill;
  const localDone = b.status !== "idle" && b.status !== "local";
  const all = historyQueries(space.rules, newRuleKeys(space)).length || 1;
  const finished = Object.values(b.cursors).filter((c) => c === "").length;
  const started = Object.values(b.cursors).filter((c) => c !== "").length;
  const gmailDone = b.status === "done";
  const gmailFrac = gmailDone ? 1 : Math.min(0.95, (finished + started * 0.5) / all);
  const calDone = gmailDone || calendar.done || !calendar.granted;
  const stages: BuildStage[] = [
    { id: "local", state: localDone ? "done" : "run" },
    { id: "gmail", state: gmailDone ? "done" : localDone ? "run" : "wait" },
    { id: "calendar", state: calDone && gmailDone ? "done" : "wait" },
    { id: "topics", state: gmailDone ? "done" : "wait" },
  ];
  const percent = Math.round((localDone ? 25 : 5) + gmailFrac * 45 + (calDone && gmailDone ? 15 : calendar.done ? 15 : 0) + (gmailDone ? 15 : 0));
  return { stages, percent: Math.min(100, percent) };
}

export function isBuilding(backfill: SpaceBackfill): boolean {
  return backfill.status === "local" || backfill.status === "history";
}
