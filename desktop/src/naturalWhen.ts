import { laterToday, nextWeekMorning, thisWeekend, tomorrowMorning } from "./snooze.ts";

export type ParsedWhen = {
  at: Date;
  label: string;
};

const DAY_INDEX: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const DAY_WORD =
  "sun|sunday|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday";

function atClock(base: Date, hour: number, minute: number): Date {
  const next = new Date(base);
  next.setHours(hour, minute, 0, 0);
  return next;
}

function nextWeekday(now: Date, day: number, hour: number, minute: number): Date {
  const next = atClock(now, hour, minute);
  const delta = (day - now.getDay() + 7) % 7;
  next.setDate(now.getDate() + delta);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 7);
  return next;
}

function parseClock(raw: string): { hour: number; minute: number } | null {
  const match = raw.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3];
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute > 59) return null;
  if (!meridiem && !match[2]) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }
  return { hour, minute };
}

function formatClockLabel(hour: number, minute: number): string {
  const date = new Date();
  date.setHours(hour, minute, 0, 0);
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function relativeLabel(amount: number, unit: "minute" | "hour" | "day"): string {
  const name = amount === 1 ? unit : `${unit}s`;
  return `In ${amount} ${name}`;
}

function futureClock(now: Date, hour: number, minute: number, dayOffset = 0): Date {
  const next = atClock(now, hour, minute);
  next.setDate(next.getDate() + dayOffset);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next;
}

/** Turn a short phrase into a future time. Returns null when it is not a time. */
export function parseNaturalWhen(input: string, now = new Date()): ParsedWhen | null {
  const text = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return null;

  if (text === "later" || text === "later today") {
    return { at: laterToday(now), label: "Later today" };
  }
  if (text === "tomorrow" || text === "tomorrow morning" || text === "tmr" || text === "tmrw") {
    return { at: tomorrowMorning(now), label: "Tomorrow" };
  }
  if (text === "tomorrow afternoon") {
    const at = new Date(now);
    at.setDate(at.getDate() + 1);
    at.setHours(14, 0, 0, 0);
    return { at, label: "Tomorrow afternoon" };
  }
  if (text === "tomorrow evening" || text === "tomorrow night") {
    const at = new Date(now);
    at.setDate(at.getDate() + 1);
    at.setHours(text.endsWith("night") ? 20 : 18, 0, 0, 0);
    return { at, label: text.endsWith("night") ? "Tomorrow night" : "Tomorrow evening" };
  }
  if (text === "weekend" || text === "this weekend") {
    return { at: thisWeekend(now), label: "This weekend" };
  }
  if (text === "next week") {
    return { at: nextWeekMorning(now), label: "Next week" };
  }
  if (text === "next monday" || text === "monday" || text === "mon") {
    return { at: nextWeekday(now, 1, 8, 0), label: "Monday" };
  }

  const relative = text.match(
    /^(?:in\s+)?(\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/,
  );
  if (relative) {
    const amount = Number(relative[1]);
    if (!Number.isFinite(amount) || amount < 1 || amount > 999) return null;
    const token = relative[2];
    const unit = token.startsWith("m") ? "minute" : token.startsWith("h") ? "hour" : "day";
    const ms = unit === "minute" ? 60_000 : unit === "hour" ? 3_600_000 : 86_400_000;
    return { at: new Date(now.getTime() + amount * ms), label: relativeLabel(amount, unit) };
  }

  const dayClock = text.match(
    new RegExp(`^(today|tomorrow|${DAY_WORD})\\s+(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)$`),
  );
  if (dayClock) {
    const clock = parseClock(dayClock[2]);
    if (!clock) return null;
    const dayWord = dayClock[1];
    if (dayWord === "today") {
      return { at: futureClock(now, clock.hour, clock.minute), label: `Today ${formatClockLabel(clock.hour, clock.minute)}` };
    }
    if (dayWord === "tomorrow") {
      const at = atClock(now, clock.hour, clock.minute);
      at.setDate(at.getDate() + 1);
      return { at, label: `Tomorrow ${formatClockLabel(clock.hour, clock.minute)}` };
    }
    const day = DAY_INDEX[dayWord];
    if (day == null) return null;
    const at = nextWeekday(now, day, clock.hour, clock.minute);
    const name = dayWord.slice(0, 1).toUpperCase() + dayWord.slice(1, 3);
    return { at, label: `${name} ${formatClockLabel(clock.hour, clock.minute)}` };
  }

  const bareDay = DAY_INDEX[text];
  if (bareDay != null) {
    const name = text.slice(0, 1).toUpperCase() + text.slice(1, 3);
    return { at: nextWeekday(now, bareDay, 8, 0), label: name };
  }

  const clock = parseClock(text);
  if (clock) {
    const at = futureClock(now, clock.hour, clock.minute);
    return { at, label: formatClockLabel(clock.hour, clock.minute) };
  }

  return null;
}
