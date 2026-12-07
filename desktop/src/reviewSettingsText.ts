import { minutesOfDay, normalizeEmail, zoneLabel, type QuietHours } from "./reviewWindow.ts";

// Text helpers used only by Settings > Review Window. They live here so the lazy settings chunk
// carries them instead of the startup bundle.

/**
 * Split a typed or pasted member list on commas, semicolons, and whitespace.
 * `Name <a@b.co>` keeps only the address. Anything that is not an address comes back in `invalid`.
 */
export function parseMemberInput(raw: string): { emails: string[]; invalid: string[] } {
  const emails: string[] = [];
  const invalid: string[] = [];
  const angle = raw.replace(/[^<>,;]*<([^<>\s]+)>/g, " $1 ");
  for (const part of angle.split(/[\s,;]+/)) {
    const token = part.replace(/^["'(<]+|[>"')]+$/g, "").replace(/^mailto:/i, "");
    if (!token) continue;
    if (isEmailAddress(token)) {
      const email = normalizeEmail(token);
      if (!emails.includes(email)) emails.push(email);
    } else invalid.push(token);
  }
  return { emails, invalid };
}

export function isEmailAddress(value: string): boolean {
  return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/.test(value.trim());
}

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Mon–Fri", "Mon, Wed, Fri", "Every day", "Weekends". Days are 0 = Sunday. */
export function describeDays(days: number[]): string {
  const set = [...new Set(days.filter((day) => day >= 0 && day <= 6))].sort((a, b) => a - b);
  if (set.length === 0) return "No days";
  if (set.length === 7) return "Every day";
  if (set.length === 2 && set[0] === 0 && set[1] === 6) return "Weekends";
  // Walk Mon..Sun so a Sat+Sun+Mon run reads naturally.
  const order = [1, 2, 3, 4, 5, 6, 0].filter((day) => set.includes(day));
  const runs: number[][] = [];
  const position = (day: number) => (day === 0 ? 6 : day - 1);
  for (const day of order) {
    const run = runs[runs.length - 1];
    if (run && position(day) === position(run[run.length - 1]!) + 1) run.push(day);
    else runs.push([day]);
  }
  return runs
    .map((run) => (run.length >= 3 ? `${DAY_SHORT[run[0]!]}–${DAY_SHORT[run[run.length - 1]!]}` : run.map((day) => DAY_SHORT[day]).join(", ")))
    .join(", ");
}

function clock12(hhmm: string): string | null {
  const minutes = minutesOfDay(hhmm);
  if (minutes === null) return null;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/** One-line summary for Settings, such as "Sends wait until Mon–Fri, 8:00 AM–6:00 PM MT." */
export function quietHoursSummary(quiet: QuietHours, timeZone: string, now = new Date()): string {
  if (!quiet.enabled) return "Automatic sends go out whenever their timer ends.";
  if (quiet.days.length === 0) return "No days are selected, so automatic sends wait until you pick one.";
  const start = clock12(quiet.start);
  const end = clock12(quiet.end);
  if (!start || !end) return "Pick a start and end time.";
  if (quiet.start === quiet.end) return `Sends wait until ${describeDays(quiet.days)}, any time ${zoneLabel(now, timeZone)}.`;
  return `Sends wait until ${describeDays(quiet.days)}, ${start}–${end} ${zoneLabel(now, timeZone)}.`;
}

