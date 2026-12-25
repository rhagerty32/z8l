/**
 * Main-process startup timing. Boot used to serialize every service before
 * `createWindow`, with no measurement of which step cost what. Marks are
 * cheap timestamps; one summary line is logged once deferred services land.
 */

export type StartupTimer = {
  mark: (name: string) => void;
  /** `when-ready 0ms · window-created 42ms (+42) · …` relative to the first mark. */
  summary: () => string;
  report: (label?: string) => void;
};

export function createStartupTimer(
  options: { now?: () => number; log?: (line: string) => void } = {},
): StartupTimer {
  const now = options.now ?? (() => performance.now());
  const log = options.log ?? ((line: string) => console.log(line));
  const marks: { name: string; at: number }[] = [];
  return {
    mark(name) {
      marks.push({ name, at: now() });
    },
    summary() {
      if (marks.length === 0) return "";
      const start = marks[0]!.at;
      return marks
        .map((mark, index) => {
          const total = Math.round(mark.at - start);
          if (index === 0) return `${mark.name} ${total}ms`;
          const delta = Math.round(mark.at - marks[index - 1]!.at);
          return `${mark.name} ${total}ms (+${delta})`;
        })
        .join(" · ");
    },
    report(label = "[z8l startup]") {
      const line = this.summary();
      if (line) log(`${label} ${line}`);
    },
  };
}
