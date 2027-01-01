/**
 * Newline JSON-RPC over a child process, as Codex `app-server` speaks.
 * Adapted from T3 Code's Codex app-server client (MIT).
 */

import type { ChildProcess } from "node:child_process";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export type JsonRpcClient = {
  request(method: string, params?: unknown): Promise<unknown>;
  notify(method: string, params?: unknown): void;
  onNotification(method: string, handler: (params: unknown) => void): void;
  close(): void;
};

export function attachJsonRpc(child: ChildProcess, timeoutMs = 30_000): JsonRpcClient {
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const notes = new Map<string, (params: unknown) => void>();
  let buffer = "";

  const onData = (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line.trim()) handleLine(line);
      nl = buffer.indexOf("\n");
    }
  };

  const handleLine = (line: string) => {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (typeof message.id === "number" && pending.has(message.id)) {
      const waiter = pending.get(message.id)!;
      pending.delete(message.id);
      if (message.error) {
        const err = message.error as { message?: string };
        waiter.reject(new Error(err.message || "Codex request failed."));
      } else {
        waiter.resolve(message.result);
      }
      return;
    }
    if (typeof message.method === "string" && message.id === undefined) {
      notes.get(message.method)?.(message.params);
    }
  };

  child.stdout?.on("data", onData);

  const write = (payload: unknown) => {
    child.stdin?.write(`${JSON.stringify(payload)}\n`);
  };

  return {
    request(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`${method} timed out.`));
        }, timeoutMs);
        pending.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        write({ jsonrpc: "2.0", id, method, params });
      });
    },
    notify(method, params) {
      write({ jsonrpc: "2.0", method, params });
    },
    onNotification(method, handler) {
      notes.set(method, handler);
    },
    close() {
      child.stdout?.off("data", onData);
      for (const waiter of pending.values()) waiter.reject(new Error("Codex closed."));
      pending.clear();
      try {
        child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    },
  };
}
