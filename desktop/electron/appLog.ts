import fs from "node:fs";
import path from "node:path";
import { format } from "node:util";

/**
 * A log file for the packaged app. Before this, 150 console.* calls went
 * nowhere a user could attach to a bug report, so "it feels buggy" left no
 * evidence. Console output is teed to <userData>/logs/z8l.log with simple
 * size rotation; nothing leaves the machine.
 */

export const LOG_MAX_BYTES = 5 * 1024 * 1024;
export const LOG_KEEP = 3;

export type FileLogger = {
  file: string;
  write(level: string, args: unknown[]): void;
};

export function createFileLogger(dir: string, maxBytes = LOG_MAX_BYTES): FileLogger {
  const file = path.join(dir, "z8l.log");
  let bytes = 0;
  try {
    fs.mkdirSync(dir, { recursive: true });
    bytes = fs.statSync(file).size;
  } catch {
    bytes = 0;
  }
  const rotate = () => {
    try {
      for (let i = LOG_KEEP - 1; i >= 1; i -= 1) {
        const from = i === 1 ? file : `${file}.${i - 1}`;
        const to = `${file}.${i}`;
        if (fs.existsSync(from)) fs.renameSync(from, to);
      }
    } catch {
      /* rotation is best-effort; appending still works */
    }
    bytes = 0;
  };
  return {
    file,
    write(level, args) {
      try {
        const line = `${new Date().toISOString()} [${level}] ${format(...args)}\n`;
        if (bytes + line.length > maxBytes) rotate();
        fs.appendFileSync(file, line, { mode: 0o600 });
        bytes += line.length;
      } catch {
        /* logging must never crash the app */
      }
    },
  };
}

let installed = false;

/** Tee console.log/warn/error to the log file. Idempotent. Returns the log path. */
export function installAppLog(dir: string): string {
  const logger = createFileLogger(dir);
  if (!installed) {
    installed = true;
    for (const level of ["log", "warn", "error"] as const) {
      const original = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        logger.write(level, args);
        original(...args);
      };
    }
  }
  return logger.file;
}

/**
 * Main-process safety net: log uncaught exceptions and unhandled rejections
 * instead of dying silently (or, for rejections, with no trace at all).
 * The app keeps running; state on disk is already durable by design.
 */
export function installCrashHandlers(
  log: (level: string, args: unknown[]) => void = (l, a) => console[l as "log" | "warn" | "error"](...a),
  /** Opt-in crash reporting hook. Wrapped: a reporting failure must not take the app down. */
  onCrash?: (kind: "uncaughtException" | "unhandledRejection", error: unknown) => void,
): void {
  const report = (kind: "uncaughtException" | "unhandledRejection", error: unknown) => {
    try {
      onCrash?.(kind, error);
    } catch {
      /* crash reporting is best-effort */
    }
  };
  process.on("uncaughtException", (error) => {
    log("error", ["[z8l] uncaught exception in main:", error]);
    report("uncaughtException", error);
  });
  process.on("unhandledRejection", (reason) => {
    log("error", ["[z8l] unhandled rejection in main:", reason]);
    report("unhandledRejection", reason);
  });
}
