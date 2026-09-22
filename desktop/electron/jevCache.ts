import fs from "node:fs";
import path from "node:path";
import { cacheHit, type JevInsight } from "./jevCore.js";

export type JevCache = {
  get(messageId: string, bodyHash: string): JevInsight | null;
  put(entry: JevInsight): void;
};

export function createMemoryJevCache(): JevCache {
  const entries = new Map<string, JevInsight>();
  return {
    get(messageId, bodyHash) {
      const entry = entries.get(messageId) ?? null;
      return cacheHit(entry, messageId, bodyHash) ? entry : null;
    },
    put(entry) {
      entries.set(entry.messageId, entry);
    },
  };
}

export function createFileJevCache(filePath: string): JevCache {
  let entries: Record<string, JevInsight> | null = null;

  function load(): Record<string, JevInsight> {
    if (entries) return entries;
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as { entries?: unknown };
      const next: Record<string, JevInsight> = {};
      if (raw?.entries && typeof raw.entries === "object") {
        for (const [id, value] of Object.entries(raw.entries as Record<string, JevInsight>)) {
          if (!value || typeof value !== "object") continue;
          if (typeof value.messageId !== "string" || typeof value.bodyHash !== "string") continue;
          next[id] = value;
        }
      }
      entries = next;
    } catch {
      entries = {};
    }
    return entries;
  }

  function save(): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify({ entries: load() }), { mode: 0o600 });
  }

  return {
    get(messageId, bodyHash) {
      const entry = load()[messageId] ?? null;
      return cacheHit(entry, messageId, bodyHash) ? entry : null;
    },
    put(entry) {
      load()[entry.messageId] = entry;
      save();
    },
  };
}
