import type { GmailUsage } from "./desktopApi";

export type ProfileKind = "nav" | "list" | "gmail" | "forward";

export type ProfileSample = {
  at: number;
  kind: ProfileKind;
  name: string;
  ms: number;
  detail: string;
};

const STORAGE_KEY = "z8l.profile";
const MAX_SAMPLES = 400;

let enabled = false;
let samples: ProfileSample[] = [];

export function profileEnabled(): boolean {
  return enabled;
}

export function profileStart(): void {
  enabled = true;
  samples = [];
  try {
    localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    /* private mode */
  }
  console.log("[z8l profile] on. Switch mailboxes, then run z8lProfile.report().");
}

export function profileStop(): void {
  enabled = false;
  if (typeof document !== "undefined") document.getElementById("z8l-profile-live")?.remove();
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

function showProfile(text: string): void {
  if (typeof document === "undefined") return;
  const el = document.getElementById("z8l-profile-live") ?? document.createElement("pre");
  el.id = "z8l-profile-live";
  el.setAttribute("role", "status");
  el.setAttribute("aria-label", "z8l profile");
  el.textContent = text;
  el.style.cssText =
    "position:fixed;z-index:80;left:12px;bottom:12px;margin:0;max-width:440px;white-space:pre-wrap;background:#111;color:#fff;font:12px ui-monospace,monospace;padding:10px 12px;border-radius:8px;pointer-events:none";
  if (!el.parentElement) document.body.appendChild(el);
}

export function profileNote(kind: ProfileKind, name: string, ms: number, detail = ""): void {
  if (!enabled) return;
  const sample: ProfileSample = { at: Date.now(), kind, name, ms, detail };
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
  const text = summarizeProfile(samples);
  showProfile(text);
  if (kind === "list" && name === "patch") return;
  const extra = detail ? ` ${detail}` : "";
  console.log(`[z8l profile] ${kind} ${name} ${ms.toFixed(1)} ms${extra}`);
}

export function profileSamples(): readonly ProfileSample[] {
  return samples;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function line(label: string, values: number[]): string {
  if (values.length === 0) return `${label}: none`;
  const total = values.reduce((sum, value) => sum + value, 0);
  const max = Math.max(...values);
  return `${label}: ${values.length}  min ${Math.min(...values).toFixed(1)} ms  median ${median(values).toFixed(1)} ms  max ${max.toFixed(1)} ms  total ${total.toFixed(1)} ms`;
}

/** Text report for the samples taken since the last start. */
export function summarizeProfile(rows: readonly ProfileSample[]): string {
  const nav = rows.filter((row) => row.kind === "nav").map((row) => row.ms);
  const rebuilds = rows.filter((row) => row.kind === "list" && row.name === "rebuild").map((row) => row.ms);
  const patches = rows.filter((row) => row.kind === "list" && row.name === "patch").map((row) => row.ms);
  const forwards = rows.filter((row) => row.kind === "forward").map((row) => row.ms);
  const gmail = rows.filter((row) => row.kind === "gmail");
  const lines = [
    line("Switch paint", nav),
    line("List rebuild", rebuilds),
    line("List patch", patches),
    line("Forward index scan", forwards),
    gmail.length === 0 ? "Gmail: none" : `Gmail samples: ${gmail.length}`,
  ];
  for (const row of gmail) lines.push(`  ${row.name}: ${row.detail}`);
  return lines.join("\n");
}

export function profileReport(): string {
  const text = summarizeProfile(samples);
  console.log(text);
  return text;
}

/** Units and in-flight calls one second after a mailbox switch. */
export function profileGmailSwitch(name: string): void {
  if (!enabled) return;
  void import("./desktopApi").then(({ desktopAPI }) => {
    const read = desktopAPI()?.gmailUsage;
    if (!read) return;
    void read().then((before) => {
      window.setTimeout(() => {
        void read().then((after) => {
          profileNote("gmail", name, 1000, gmailDetail(before, after));
        });
      }, 1000);
    });
  });
}

function gmailDetail(before: GmailUsage, after: GmailUsage): string {
  const delta = after.units - before.units;
  const sign = delta >= 0 ? "+" : "";
  const jobs = after.jobs.map((job) => `${job.state} ${job.label} ${job.units}`).join("; ");
  const work = jobs || "no calls in flight";
  return `${sign}${delta} units over 1s, minute total ${after.units} of ${after.cap}. ${work}`;
}

export function installProfile(): void {
  const api = {
    start: profileStart,
    stop: profileStop,
    report: profileReport,
  };
  window.z8lProfile = api;
  try {
    if (localStorage.getItem(STORAGE_KEY) === "1") profileStart();
  } catch {
    /* private mode */
  }
}

declare global {
  interface Window {
    z8lProfile?: {
      start: () => void;
      stop: () => void;
      report: () => string;
    };
  }
}
