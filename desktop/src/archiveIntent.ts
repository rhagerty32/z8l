import type { Mailbox } from "./types";

/**
 * Which way "Archive / Restore" goes for a set of threads, decided once for the whole set.
 *
 * `actions().archive(id)` toggles per thread: an Inbox thread is archived, an Archive thread is restored.
 * Applied to a mixed selection that restores the archived ones while archiving the rest, which is never
 * what pressing E on a selection means. The direction follows the threads that can still be archived;
 * only when every one of them is already archived does the same key restore them.
 */
export type ArchivePlan = { direction: "archive" | "restore" | "none"; ids: string[] };

export function planArchive(items: { id: string; mailbox: Mailbox }[]): ArchivePlan {
  const actionable = items.filter((item) => item.mailbox !== "trash");
  const toArchive = actionable.filter((item) => item.mailbox !== "archive");
  if (toArchive.length > 0) return { direction: "archive", ids: toArchive.map((item) => item.id) };
  const toRestore = actionable.filter((item) => item.mailbox === "archive");
  if (toRestore.length > 0) return { direction: "restore", ids: toRestore.map((item) => item.id) };
  return { direction: "none", ids: [] };
}

/** An accidental double tap must not undo itself. Opposite moves on one thread this close together are ignored. */
export const FLIP_GUARD_MS = 350;

export class ArchiveFlipGuard {
  private last = new Map<string, { direction: "archive" | "restore"; at: number }>();

  /** True when this move would immediately reverse the previous one on the same thread. */
  shouldSkip(id: string, direction: "archive" | "restore", now: number): boolean {
    const prior = this.last.get(id);
    return Boolean(prior && prior.direction !== direction && now - prior.at < FLIP_GUARD_MS);
  }

  note(id: string, direction: "archive" | "restore", now: number): void {
    this.last.set(id, { direction, at: now });
    if (this.last.size > 200) {
      for (const [key, value] of this.last) if (now - value.at > FLIP_GUARD_MS) this.last.delete(key);
    }
  }
}
