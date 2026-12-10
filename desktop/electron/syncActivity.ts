/**
 * One syncing indicator for everything the first sync and its follow-ups do. Gmail's own pull owns
 * the label while it runs (it has the real fraction, and `firstSync` keys off it). Background work
 * that is part of syncing (the calendar fetch, the calendar-invite backfill) shows under the same
 * label and bar once Gmail is done, so the window never says "All caught up" while invites are
 * still being found, and never needs a second spinner.
 */
export type BackgroundSync = { label: string; done: number; total: number };
export type SyncIndicator = { label: string; fraction: number };

/** Smallest bar the window draws, so a task that just started is still visible. */
const MIN_FRACTION = 0.02;

export function combineSyncIndicator(mail: SyncIndicator, background: Iterable<BackgroundSync>): SyncIndicator {
  if (mail.label) return mail;
  let label = "";
  let done = 0;
  let total = 0;
  for (const task of background) {
    if (!task.label) continue;
    if (!label) label = task.label;
    const t = Math.max(1, task.total, task.done);
    done += Math.min(t, Math.max(0, task.done));
    total += t;
  }
  if (!label) return { label: "", fraction: 0 };
  const fraction = total > 0 ? done / total : 0;
  return { label, fraction: Math.min(0.99, Math.max(MIN_FRACTION, fraction)) };
}

/** Background tasks by name, in start order. */
export class BackgroundSyncs {
  private readonly tasks = new Map<string, BackgroundSync>();

  /** Set or clear one task. True when the set of running tasks changed (started or ended). */
  set(name: string, task: BackgroundSync | null): boolean {
    if (!task) return this.tasks.delete(name);
    const had = this.tasks.has(name);
    this.tasks.set(name, task);
    return !had;
  }

  get size(): number {
    return this.tasks.size;
  }

  values(): IterableIterator<BackgroundSync> {
    return this.tasks.values();
  }

  clear(): void {
    this.tasks.clear();
  }
}
