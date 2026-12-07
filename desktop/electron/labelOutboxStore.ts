import fs from "node:fs";
import type { ArchiveIntent, OutboxStorage } from "./labelOutbox.js";

const WRITE_DELAY_MS = 25;

/**
 * The outbox on disk. Writes are coalesced for a few milliseconds (a 500-thread archive is 500 enqueues)
 * and written through a temp file, so a crash never leaves half a file. `flush` writes now, for quit.
 */
export function fileOutboxStorage(file: () => string): OutboxStorage & { flush(): void } {
  let pending: ArchiveIntent[] | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const write = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!pending) return;
    const intents = pending;
    pending = null;
    const target = file();
    try {
      if (intents.length === 0) {
        fs.rmSync(target, { force: true });
        return;
      }
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, intents }), { mode: 0o600 });
      fs.renameSync(tmp, target);
    } catch (error) {
      console.log("[z8l] label outbox write failed:", error instanceof Error ? error.message : String(error));
    }
  };

  return {
    load() {
      try {
        const raw = JSON.parse(fs.readFileSync(file(), "utf8")) as { intents?: unknown };
        return Array.isArray(raw.intents) ? (raw.intents as ArchiveIntent[]) : [];
      } catch {
        return [];
      }
    },
    save(intents) {
      pending = intents;
      if (!timer) timer = setTimeout(write, WRITE_DELAY_MS);
    },
    flush: write,
  };
}
