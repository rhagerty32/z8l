import { secretFile } from "../secretFile.js";
import { userDataDir } from "../paths.js";
import path from "node:path";
import type { AiKeyKind } from "./types.js";
import { last4 } from "./types.js";

function keyPath(kind: AiKeyKind): () => string {
  const names: Record<AiKeyKind, string> = {
    openai: "ai-openai.bin",
    anthropic: "ai-anthropic.bin",
    gemini: "ai-gemini.bin",
    "openai-compat": "ai-compat.bin",
  };
  return () => path.join(userDataDir(), names[kind]);
}

const stores: Record<AiKeyKind, ReturnType<typeof secretFile>> = {
  openai: secretFile(keyPath("openai")),
  anthropic: secretFile(keyPath("anthropic")),
  gemini: secretFile(keyPath("gemini")),
  "openai-compat": secretFile(keyPath("openai-compat")),
};

export function loadAiKey(kind: AiKeyKind): string {
  return stores[kind].load()?.trim() ?? "";
}

export function saveAiKey(kind: AiKeyKind, value: string): void {
  stores[kind].save(value);
}

export function clearAiKey(kind: AiKeyKind): void {
  stores[kind].clear();
}

export function aiKeyLast4(kind: AiKeyKind): string {
  return last4(loadAiKey(kind));
}

export function hasAiKey(kind: AiKeyKind): boolean {
  return Boolean(loadAiKey(kind));
}

export function clearAllAiKeys(): void {
  for (const kind of Object.keys(stores) as AiKeyKind[]) clearAiKey(kind);
}

export function loadAiKeys(): Partial<Record<AiKeyKind, string>> {
  const keys: Partial<Record<AiKeyKind, string>> = {};
  for (const kind of Object.keys(stores) as AiKeyKind[]) {
    const value = loadAiKey(kind);
    if (value) keys[kind] = value;
  }
  return keys;
}
