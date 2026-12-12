import type { AppUpdatePhase, AppUpdateStatus } from "./desktopApi";
import { formatBytes, formatRate } from "./updateRow.ts";

/** What the sidebar card draws for one updater status. Pure, so the card is tested without a window. */

export type SidebarUpdateAction = "download" | "restart";

export type SidebarUpdateCard = {
  title: string;
  detail: string;
  warn: boolean;
  /** `fraction` is 0 to 1. null means the bar has no honest number, so it slides. */
  bar: { fraction: number | null; label: string } | null;
  button: { label: string; action: SidebarUpdateAction } | null;
};

function knownUpdate(status: AppUpdateStatus): boolean {
  return status.version !== "" && status.version !== status.current;
}

function fraction(status: AppUpdateStatus): number {
  const { percent, transferred, total } = status;
  if (percent !== undefined) return Math.max(0, Math.min(1, percent / 100));
  if (total && total > 0 && transferred !== undefined) return Math.max(0, Math.min(1, transferred / total));
  return 0;
}

/** "42 MB of 118 MB · 3.1 MB/s". Pieces drop out when the updater has not reported them. */
function downloadDetail(status: AppUpdateStatus): string {
  const parts: string[] = [];
  const { transferred, total, percent, bytesPerSecond } = status;
  if (total && total > 0 && transferred !== undefined) {
    parts.push(`${formatBytes(transferred)} of ${formatBytes(total)}`);
  } else if (percent !== undefined) {
    parts.push(`${Math.floor(percent)}%`);
  }
  const rate = bytesPerSecond ? formatRate(bytesPerSecond) : "";
  if (rate) parts.push(rate);
  return parts.join(" · ") || `Version ${status.version}`;
}

const PHASE_RANK: Record<AppUpdatePhase, number> = {
  idle: 0,
  current: 0,
  error: 1,
  available: 2,
  checking: 3,
  downloading: 4,
  verifying: 5,
  ready: 6,
  restarting: 7,
};

/**
 * A download request resolves only when it finishes. A status event can move past that result first
 * (the user already pressed Restart). Keep the newer phase.
 */
export function preferUpdateStatus(current: AppUpdateStatus | null, incoming: AppUpdateStatus): AppUpdateStatus {
  if (!current) return incoming;
  if (PHASE_RANK[current.phase] > PHASE_RANK[incoming.phase]) return current;
  if (current.phase === incoming.phase && current.message && !incoming.message) return current;
  return incoming;
}

/**
 * `pending` is true from the click until the next status arrives, so the card shows a bar at once.
 * Idle, current, and a check that has not found a version stay hidden.
 */
export function sidebarUpdateCard(status: AppUpdateStatus | null, pending = false): SidebarUpdateCard | null {
  if (!status) return null;
  const phase =
    pending && (status.phase === "available" || status.phase === "error")
      ? "checking"
      : pending && status.phase === "ready"
        ? "restarting"
        : status.phase;
  switch (phase) {
    case "available":
      return {
        title: "Update available",
        detail: `Version ${status.version}`,
        warn: false,
        bar: null,
        button: { label: "Update", action: "download" },
      };
    case "checking":
      if (!knownUpdate(status)) return null;
      return {
        title: "Updating",
        detail: `Version ${status.version}`,
        warn: false,
        bar: { fraction: null, label: `Updating to ${status.version}` },
        button: null,
      };
    case "downloading":
      return {
        title: "Updating",
        detail: downloadDetail(status),
        warn: false,
        bar: { fraction: fraction(status), label: `Downloading ${status.version}` },
        button: null,
      };
    case "verifying":
      return {
        title: "Verifying",
        detail: `Version ${status.version}`,
        warn: false,
        bar: { fraction: 1, label: `Verifying ${status.version}` },
        button: null,
      };
    case "ready":
      return {
        title: "Update ready",
        detail: status.message || `Version ${status.version}`,
        warn: Boolean(status.message),
        bar: null,
        button: { label: "Restart", action: "restart" },
      };
    case "restarting":
      return {
        title: "Restarting",
        detail: `Version ${status.version}`,
        warn: false,
        bar: { fraction: null, label: `Installing ${status.version}` },
        button: null,
      };
    case "error":
      if (!knownUpdate(status)) return null;
      return {
        title: "Update failed",
        detail: status.message || "Could not download the update.",
        warn: true,
        bar: null,
        button: { label: "Retry", action: "download" },
      };
    default:
      return null;
  }
}
