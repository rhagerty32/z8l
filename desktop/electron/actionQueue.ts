import type { OutboxStorage, ArchiveIntent } from "./labelOutbox.js";
import type { SendOutboxStorage } from "./sendOutbox.js";
import type { QueuedSendRecord } from "./types.js";

export const ACTION_QUEUE_KINDS = ["archive", "star", "unstar", "read", "unread", "send"] as const;
export type ActionQueueKind = (typeof ACTION_QUEUE_KINDS)[number];

export type ActionQueueRow = {
  id: string;
  kind: ActionQueueKind;
  payload: unknown;
  idempotencyKey: string;
  createdAt: number;
  attempts: number;
  nextAttemptAt: number;
  status: "pending" | "failed";
  error?: string;
};

export type ActionQueueStore = {
  loadActionRows(): ActionQueueRow[];
  saveActionRows(rows: ActionQueueRow[]): void;
};

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;

export function actionBackoffMs(attempt: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1));
}

export function createActionQueue(store: ActionQueueStore, now: () => number = () => Date.now()) {
  const read = () => store.loadActionRows();
  const write = (rows: ActionQueueRow[]) => store.saveActionRows(rows);

  return {
    enqueue(input: { id: string; kind: ActionQueueKind; payload: unknown; idempotencyKey: string }): ActionQueueRow {
      const rows = read();
      const existing = rows.find((row) => row.idempotencyKey === input.idempotencyKey && row.status === "pending");
      if (existing) return existing;
      const row: ActionQueueRow = {
        id: input.id,
        kind: input.kind,
        payload: input.payload,
        idempotencyKey: input.idempotencyKey,
        createdAt: now(),
        attempts: 0,
        nextAttemptAt: now(),
        status: "pending",
      };
      write([...rows.filter((item) => item.idempotencyKey !== input.idempotencyKey), row]);
      return row;
    },
    pending(): ActionQueueRow[] {
      return read().filter((row) => row.status === "pending");
    },
    failed(): ActionQueueRow[] {
      return read().filter((row) => row.status === "failed");
    },
    async replay(
      send: (row: ActionQueueRow) => Promise<{ ok: true } | { ok: false; permanent?: boolean; error: string }>,
    ): Promise<void> {
      const rows = read();
      const next: ActionQueueRow[] = [];
      for (const row of rows) {
        if (row.status !== "pending") {
          next.push(row);
          continue;
        }
        if (row.nextAttemptAt > now()) {
          next.push(row);
          continue;
        }
        const result = await send(row);
        if (result.ok) continue;
        const attempts = row.attempts + 1;
        if (result.permanent) {
          next.push({ ...row, attempts, status: "failed", error: result.error });
        } else {
          next.push({
            ...row,
            attempts,
            nextAttemptAt: now() + actionBackoffMs(attempts),
            error: result.error,
          });
        }
      }
      write(next);
    },
  };
}

export function sqliteLabelOutboxStorage(io: {
  load(): ArchiveIntent[];
  save(rows: ArchiveIntent[]): void;
}): OutboxStorage {
  return {
    load: () => io.load(),
    save: (intents) => io.save(intents),
  };
}

export function sqliteSendOutboxStorage(io: {
  load(): QueuedSendRecord[];
  save(rows: QueuedSendRecord[]): void;
}): SendOutboxStorage {
  return {
    load: () => io.load(),
    save: (records) => io.save(records),
  };
}
