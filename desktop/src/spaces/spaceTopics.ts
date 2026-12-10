import type { Conversation } from "../types";

export type SpaceTopic = { label: string; threads: number };

const STOP = new Set(
  "a an and are as at be but by for from has have i in is it its of on or our re fw fwd the this to up we with you your re: fwd: about after all also am any can do does did get got hi hello how if into just let me more new next no not now off out over please quick so some than that them then there these they thing things those thanks thank update updates via was what when where which who will would yes call today tomorrow week meeting notes recap invitation updated accepted declined".split(/\s+/),
);

function words(text: string): string[] {
  return text
    .replace(/^((re|fwd?|fw)\s*:\s*)+/i, "")
    .replace(/[“”"()[\]{}<>|:;,.!?@#*+=~`^\\/]+/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[-'’]+|[-'’]+$/g, ""))
    .filter(Boolean);
}

function phraseKey(tokens: string[]): string {
  return tokens.map((t) => t.toLowerCase()).join(" ");
}

/**
 * Recurring themes across a Space's subjects, all on this Mac. Counts one- to three-word phrases
 * (no stop words at either end) once per thread, prefers longer phrases, and drops a phrase that is
 * inside a kept one with nearly the same count. `&` joins words ("Fees & Rev Share").
 */
export function extractTopics(threads: Conversation[], limit = 6, exclude: string[] = []): SpaceTopic[] {
  const counts = new Map<string, { label: string; threads: number }>();
  const skip = new Set(exclude.map((e) => e.toLowerCase()));
  for (const thread of threads) {
    const tokens = words(thread.localTitle || thread.subject);
    const seen = new Set<string>();
    for (let n = 4; n >= 1; n -= 1) {
      for (let i = 0; i + n <= tokens.length; i += 1) {
        const slice = tokens.slice(i, i + n);
        // Four words only around an ampersand: "Fees & Revenue Share".
        if (n === 4 && !slice.includes("&")) continue;
        const first = slice[0].toLowerCase();
        const last = slice[slice.length - 1].toLowerCase();
        if (STOP.has(first) || STOP.has(last) || first === "&" || last === "&") continue;
        if (slice.some((t) => /^\d+$/.test(t))) continue;
        if (slice.some((t) => t !== "&" && STOP.has(t.toLowerCase()))) continue;
        if (n === 1 && (slice[0].length < 4 || !/^[A-Z]/.test(slice[0]))) continue;
        const key = phraseKey(slice);
        if (skip.has(key) || seen.has(key)) continue;
        seen.add(key);
        const prev = counts.get(key);
        counts.set(key, { label: prev?.label ?? slice.join(" "), threads: (prev?.threads ?? 0) + 1 });
      }
    }
  }
  const labelWords = (label: string) => label.toLowerCase().split(" ").filter((w) => w !== "&");
  const score = (t: { label: string; threads: number }) => t.threads * (1 + 0.35 * (labelWords(t.label).length - 1));
  const ranked = [...counts.values()]
    .filter((t) => t.threads >= 2)
    .sort((a, b) => score(b) - score(a) || a.label.localeCompare(b.label));
  const kept: SpaceTopic[] = [];
  for (const topic of ranked) {
    const mine = labelWords(topic.label);
    // Drop a phrase made only of words in a kept phrase with nearly the same count ("Revenue Share" under "Fees & Revenue Share").
    const covered = kept.some((k) => {
      const theirs = new Set(labelWords(k.label));
      const inside = mine.every((w) => theirs.has(w)) || labelWords(k.label).every((w) => mine.includes(w));
      return inside && Math.abs(k.threads - topic.threads) <= Math.max(2, k.threads * 0.3);
    });
    if (covered) continue;
    kept.push({ label: topic.label[0].toUpperCase() + topic.label.slice(1), threads: topic.threads });
    if (kept.length >= limit) break;
  }
  return kept;
}
