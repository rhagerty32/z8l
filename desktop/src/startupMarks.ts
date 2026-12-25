/**
 * Startup marks, so boot work can be measured instead of guessed at.
 * Marks land in the Performance timeline (`z8l:<name>`, visible in DevTools)
 * and cost nothing when nobody is looking. Names are the boot phases:
 * boot-start, ui-settings, main-imported, first-render, shell-ready.
 */

type MarkSink = {
  mark: (name: string) => void;
  measure?: (name: string, startMark: string, endMark: string) => void;
};

function sink(): MarkSink | null {
  try {
    return typeof performance !== "undefined" && typeof performance.mark === "function"
      ? performance
      : null;
  } catch {
    return null;
  }
}

export function startupMark(name: string, perf: MarkSink | null = sink()): void {
  try {
    perf?.mark(`z8l:${name}`);
  } catch {
    /* a duplicate or unsupported mark must never break boot */
  }
}

export function startupMeasure(
  name: string,
  start: string,
  end: string,
  perf: MarkSink | null = sink(),
): void {
  try {
    perf?.measure?.(`z8l:${name}`, `z8l:${start}`, `z8l:${end}`);
  } catch {
    /* start mark missing (partial boot): nothing to measure */
  }
}
