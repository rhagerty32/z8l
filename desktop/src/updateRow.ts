import type { AppUpdateStatus } from "./desktopApi";

/** What Settings › General › Updates draws for one updater status. Pure, so the wording is tested without a window. */

export type UpdateButtonAction = "check" | "install" | null;

export type UpdateRowView = {
  note: string;
  /** Draws the note in the warning color. */
  warn: boolean;
  /** `fraction` is 0 to 1. null means the bar has no honest number (restarting), so it sits full. */
  bar: { fraction: number | null; label: string } | null;
  button: { label: string; action: UpdateButtonAction; primary: boolean; disabled: boolean };
};

const UNITS = ["B", "KB", "MB", "GB"] as const;

/** 1000-based, like Finder. "42 MB", "1.2 GB", "840 KB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  let unit = 0;
  let value = bytes;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  if (unit === 0) return "1 KB";
  const digits = value >= 100 || unit === 1 ? 0 : value >= 10 ? 0 : 1;
  const text = digits === 0 ? String(Math.round(value)) : value.toFixed(digits).replace(/\.0$/, "");
  return `${text} ${UNITS[unit]}`;
}

export function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "";
  if (bytesPerSecond < 1000 * 1000) return `${Math.max(1, Math.round(bytesPerSecond / 1000))} KB/s`;
  const mb = bytesPerSecond / (1000 * 1000);
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB/s`;
}

/** "Downloading 0.1.9 · 42 MB of 118 MB · 3.1 MB/s". Pieces drop out when the updater hasn't reported them. */
export function downloadingNote(status: AppUpdateStatus): string {
  const parts = [`Downloading ${status.version}`];
  const { transferred, total, percent, bytesPerSecond } = status;
  if (total && total > 0 && transferred !== undefined) {
    parts.push(`${formatBytes(transferred)} of ${formatBytes(total)}`);
  } else if (percent !== undefined) {
    parts.push(`${Math.floor(percent)}%`);
  }
  const rate = bytesPerSecond ? formatRate(bytesPerSecond) : "";
  if (rate) parts.push(rate);
  return parts.join(" · ");
}

function fraction(status: AppUpdateStatus): number {
  const { percent, transferred, total } = status;
  if (percent !== undefined) return Math.max(0, Math.min(1, percent / 100));
  if (total && total > 0 && transferred !== undefined) return Math.max(0, Math.min(1, transferred / total));
  return 0;
}

const CHECK = (disabled = false, label = "Check for updates") =>
  ({ label, action: "check" as const, primary: false, disabled });

/**
 * `pending` is true from the click until the first status comes back, so the row never looks idle
 * while a check is already on its way.
 */
export function updateRowView(status: AppUpdateStatus | null, pending = false): UpdateRowView {
  const packaged = status?.packaged === true;
  if (!status) {
    return {
      note: pending ? "Checking for updates…" : "Release builds can update from GitHub",
      warn: false,
      bar: null,
      button: pending ? { label: "Checking…", action: null, primary: false, disabled: true } : CHECK(true),
    };
  }
  const phase =
    pending && (status.phase === "idle" || status.phase === "current" || status.phase === "error" || status.phase === "available")
      ? "checking"
      : status.phase;
  switch (phase) {
    case "checking":
      return {
        note: "Checking for updates…",
        warn: false,
        bar: null,
        button: { label: "Checking…", action: null, primary: false, disabled: true },
      };
    case "available":
      return {
        note: `Version ${status.version} is available`,
        warn: false,
        bar: null,
        button: { label: "Update", action: "check", primary: true, disabled: !packaged },
      };
    case "downloading":
      return {
        note: downloadingNote(status),
        warn: false,
        bar: { fraction: fraction(status), label: `Downloading ${status.version}` },
        button: { label: "Downloading…", action: null, primary: false, disabled: true },
      };
    case "verifying":
      return {
        note: `Verifying ${status.version}…`,
        warn: false,
        bar: { fraction: 1, label: `Verifying ${status.version}` },
        button: { label: "Verifying…", action: null, primary: false, disabled: true },
      };
    case "ready":
      return {
        note: status.message
          ? status.message
          : `${status.version} is ready · z8l restarts to finish updating`,
        warn: Boolean(status.message),
        bar: null,
        button: { label: "Restart to update", action: "install", primary: true, disabled: false },
      };
    case "restarting":
      return {
        note: `Restarting to install ${status.version}…`,
        warn: false,
        bar: { fraction: null, label: `Installing ${status.version}` },
        button: { label: "Restarting…", action: null, primary: false, disabled: true },
      };
    case "error":
      return {
        note: status.message || "Couldn't check for updates.",
        warn: true,
        bar: null,
        button: packaged ? CHECK(false, "Retry") : CHECK(true),
      };
    case "current":
      return {
        note: status.current ? `z8l is up to date · Version ${status.current}` : "z8l is up to date",
        warn: false,
        bar: null,
        button: CHECK(!packaged),
      };
    default:
      return {
        note: packaged ? `Version ${status.current}` : "Release builds can update from GitHub",
        warn: false,
        bar: null,
        button: CHECK(!packaged),
      };
  }
}
