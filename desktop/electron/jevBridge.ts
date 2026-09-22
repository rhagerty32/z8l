import { jevProcessEnv } from "./config.js";
import { createFileJevCache } from "./jevCache.js";
import { createJevClassifier, type JevClassifyInput, type JevClassifyResult } from "./jevClient.js";
import { resolveJevApiKey, type JevKeySource } from "./jevCore.js";
import { jevTokenStore } from "./jevToken.js";
import { jevCachePath } from "./paths.js";

export type { JevKeySource };

export type JevStatus = {
  configured: boolean;
  source: JevKeySource | null;
};

function resolvedKey() {
  return resolveJevApiKey({
    settings: jevTokenStore.load(),
    ...jevProcessEnv(),
  });
}

let classifier: ReturnType<typeof createJevClassifier> | null = null;

function client() {
  if (!classifier) {
    classifier = createJevClassifier({
      apiKey: () => resolvedKey().key,
      cache: createFileJevCache(jevCachePath()),
    });
  }
  return classifier;
}

export function jevStatus(): JevStatus {
  const resolved = resolvedKey();
  return { configured: Boolean(resolved.key), source: resolved.source };
}

export function jevSetKey(key: string): JevStatus {
  const trimmed = String(key ?? "").trim();
  if (!trimmed) jevTokenStore.clear();
  else jevTokenStore.save(trimmed);
  return jevStatus();
}

function asString(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export function normalizeJevPayload(payload: unknown): JevClassifyInput[] {
  if (!payload || typeof payload !== "object") return [];
  const record = payload as { messages?: unknown; selfEmail?: unknown };
  if (!Array.isArray(record.messages)) return [];
  const self = typeof record.selfEmail === "string" ? record.selfEmail.trim().toLowerCase() : "";
  const inputs: JevClassifyInput[] = [];
  for (const item of record.messages.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const message = item as Record<string, unknown>;
    if (typeof message.messageId !== "string" || !message.messageId.trim()) continue;
    const from = asString(message.from, 320);
    inputs.push({
      messageId: message.messageId.trim(),
      from,
      subject: asString(message.subject, 500),
      body: asString(message.body, 20_000),
      htmlBody: typeof message.htmlBody === "string" ? message.htmlBody.slice(0, 20_000) : undefined,
      quotedBody: typeof message.quotedBody === "string" ? message.quotedBody.slice(0, 8_000) : undefined,
      signatureBody: typeof message.signatureBody === "string" ? message.signatureBody.slice(0, 2_000) : undefined,
      sentByMe: message.sentByMe === true || (self !== "" && from.trim().toLowerCase() === self),
    });
  }
  return inputs;
}

export function jevCached(payload: unknown): JevClassifyResult {
  return client().cached(normalizeJevPayload(payload));
}

export function jevClassify(payload: unknown): Promise<JevClassifyResult> {
  return client().classify(normalizeJevPayload(payload));
}
