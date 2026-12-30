/**
 * Which threads the Settings › Thread list › Customize preview shows.
 *
 * With an account signed in, the preview is the mailbox list itself — the same
 * threads, in the same order — so a layout is judged on real senders, subjects
 * and times. The UI-preview shell and a signed-out (or still empty) mailbox
 * fall back to the sample threads in ThreadRowEditor. Everything stays local:
 * the preview reads the store the list already loaded and sends nothing.
 */

/** Rows the preview renders at most. The rest would only cost scroll paint. */
export const PREVIEW_ROW_CAP = 60;

export function previewUsesRealThreads(input: {
  hasAccount: boolean;
  uiPreview: boolean;
  listedCount: number;
}): boolean {
  return input.hasAccount && !input.uiPreview && input.listedCount > 0;
}

/**
 * The preview rows for a Randomize seed. Seed 0 is the list as it stands;
 * each press after that deterministically shuffles, so Randomize can surface
 * threads from deeper in the mailbox. Capped after the shuffle.
 */
export function previewThreads<T>(listed: readonly T[], seed: number, cap: number = PREVIEW_ROW_CAP): T[] {
  if (seed <= 0) return listed.slice(0, cap);
  const pool = [...listed];
  // Same deterministic shuffle the sample threads use, so a seed is stable.
  let state = seed * 2654435761 + 97;
  const rand = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, cap);
}
