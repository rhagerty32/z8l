import { useSyncExternalStore } from "react";
import { grokPreviewMode, isUiPreviewEnv } from "./uiPreview";

const STORAGE_KEY = "z8l.integrations";

export const GROK_BOT_DEFAULT_PROMPT = "summarize this and draft a reply";
export const GROK_BOT_DEFAULT_HEADER = "X-Api-Key";

const HEADER_TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const BLOCKED_HEADERS = new Set(["host", "content-length", "transfer-encoding"]);

function stripHeaderName(raw: string): string {
  let name = raw.trim();
  const colon = name.indexOf(":");
  if (colon >= 0) name = name.slice(0, colon).trim();
  return name;
}

function isLegalHeaderName(name: string): boolean {
  return Boolean(name) && name.length <= 64 && HEADER_TOKEN.test(name) && !BLOCKED_HEADERS.has(name.toLowerCase());
}

/** cursor.com, api2.cursor.sh, origin.cursor.com, and other Cursor hosts. */
export function isCursorAutomationUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, "");
    return host === "cursor.com" || host.endsWith(".cursor.com") || host === "cursor.sh" || host.endsWith(".cursor.sh");
  } catch {
    return false;
  }
}

/** Strip quotes, `Authorization:`, and repeated `Bearer` so a pasted secret is just the token. */
export function webhookSecretToken(rawKey: string): string {
  let key = rawKey.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  key = key.replace(/^authorization\s*:\s*/i, "").trim();
  while (/^bearer\s+/i.test(key)) {
    key = key.replace(/^bearer\s+/i, "").trim();
  }
  return key;
}

/** Cursor / Agent Hub secrets (`crsr_…`) after stripping a pasted Bearer prefix. */
export function looksLikeBearerKey(key: string): boolean {
  return /^crsr_[A-Za-z0-9_-]+/.test(webhookSecretToken(key));
}

/**
 * Trim and drop a trailing `: value`. Empty or illegal names become X-Api-Key.
 * Valid names (including Authorization) are kept as typed — never rewritten on disk.
 */
export function normalizeGrokBotHeader(raw: string): string {
  const name = stripHeaderName(raw);
  if (!isLegalHeaderName(name)) return GROK_BOT_DEFAULT_HEADER;
  return name;
}

/**
 * Header + value for the POST. Cursor hosts always get Authorization: Bearer
 * (leftover X-Api-Key is ignored). Never persists. Bearer is added once.
 */
export function resolveGrokBotAuth(rawHeader: string, rawKey: string, url = ""): { header: string; value: string } {
  const token = webhookSecretToken(rawKey);
  const name = stripHeaderName(rawHeader);
  const typed = isLegalHeaderName(name) ? name : "";
  const useBearer =
    isCursorAutomationUrl(url) || typed.toLowerCase() === "authorization" || looksLikeBearerKey(token);
  if (useBearer) return { header: "Authorization", value: `Bearer ${token}` };
  return { header: typed || GROK_BOT_DEFAULT_HEADER, value: token };
}

export const GROK_BOT_PROMPT_EXAMPLES: { label: string; prompt: string }[] = [
  { label: "Summarize + draft", prompt: GROK_BOT_DEFAULT_PROMPT },
  { label: "Action items", prompt: "read this thread and list action items, owners, and due dates if any" },
  { label: "Catch me up", prompt: "read this thread and brief me like I am catching up after being away" },
  { label: "Latest decision", prompt: "read this thread and tell me the latest status, decisions, and what is still open" },
  { label: "Draft a follow-up", prompt: "read this thread and draft a polite follow-up I can send" },
  { label: "Unanswered questions", prompt: "read this thread and list unanswered questions" },
  { label: "Risks and blockers", prompt: "read this thread and flag risks, blockers, and anything that needs a decision" },
  { label: "Clearer last reply", prompt: "read this thread and rewrite the last message more clearly, keeping the same intent" },
];

export type GrokBotConfig = {
  enabled: boolean;
  postUrl: string;
  header: string;
  key: string;
};

export type GrokAuthFailure = {
  /** Hash of the POST URL and key that were rejected. Not the secret. */
  stamp: string;
  detail: string;
};

export type Integrations = {
  grokBot: GrokBotConfig;
  grokAuthFailure: GrokAuthFailure | null;
};

const DEFAULTS: Integrations = {
  grokBot: {
    enabled: false,
    postUrl: "",
    header: "",
    key: "",
  },
  grokAuthFailure: null,
};

/** UI preview: header button + modal without walking Settings. */
const PREVIEW_GROK: GrokBotConfig = {
  enabled: true,
  postUrl: "https://preview.z8l.app/grok-bot",
  header: "X-Api-Key",
  key: "preview",
};

function isBlankGrok(config: GrokBotConfig): boolean {
  return !config.enabled && !config.postUrl.trim() && !config.key.trim();
}

/** Stable id for the saved URL and key. Used to forget a 401 after either one changes. */
export function grokBotAuthStamp(config: GrokBotConfig): string {
  const source = `${config.postUrl.trim()}\n${webhookSecretToken(config.key)}`;
  let hash = 5381;
  for (let i = 0; i < source.length; i += 1) {
    hash = Math.imul(hash, 33) ^ source.charCodeAt(i);
  }
  return (hash >>> 0).toString(16);
}

function asAuthFailure(value: unknown): GrokAuthFailure | null {
  if (!value || typeof value !== "object") return null;
  const stamp = asString((value as { stamp?: unknown }).stamp);
  const detail = asString((value as { detail?: unknown }).detail);
  if (!stamp || !detail) return null;
  return { stamp, detail };
}

const listeners = new Set<() => void>();
let integrations: Integrations = load();

function emit() {
  for (const listener of listeners) listener();
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readStored(): Integrations {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<Integrations>;
    const grok = (parsed.grokBot ?? {}) as Partial<GrokBotConfig>;
    return {
      grokBot: {
        enabled: grok.enabled === true,
        postUrl: asString(grok.postUrl),
        header: asString(grok.header),
        key: asString(grok.key),
      },
      grokAuthFailure: asAuthFailure(parsed.grokAuthFailure),
    };
  } catch {
    return DEFAULTS;
  }
}

function load(): Integrations {
  const stored = readStored();
  if (isUiPreviewEnv() && isBlankGrok(stored.grokBot)) {
    return { grokBot: { ...PREVIEW_GROK }, grokAuthFailure: null };
  }
  return stored;
}

/** UI-preview ?grok= overrides — call at render time, do not persist. */
export function previewGrokBot(config: GrokBotConfig = integrations.grokBot): GrokBotConfig {
  if (!isUiPreviewEnv()) return config;
  const mode = grokPreviewMode();
  if (mode === "unconfigured") {
    return { enabled: true, postUrl: "", header: "", key: "" };
  }
  if (mode === "off") {
    return { ...PREVIEW_GROK, enabled: false };
  }
  if (isBlankGrok(config)) return { ...PREVIEW_GROK };
  return config;
}

function persist(next: Integrations) {
  integrations = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  emit();
}

export function subscribeIntegrations(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getIntegrations() {
  return integrations;
}

export function useIntegrations() {
  return useSyncExternalStore(subscribeIntegrations, getIntegrations, getIntegrations);
}

export function patchGrokBot(patch: Partial<GrokBotConfig>) {
  const grokBot = { ...integrations.grokBot, ...patch };
  const failure = integrations.grokAuthFailure;
  const grokAuthFailure = failure && failure.stamp === grokBotAuthStamp(grokBot) ? failure : null;
  persist({ grokBot, grokAuthFailure });
}

/** The saved key was rejected. Empty once the URL or key changes. */
export function grokAuthRejection(config: GrokBotConfig = integrations.grokBot): string | null {
  const failure = integrations.grokAuthFailure;
  if (!failure || failure.stamp !== grokBotAuthStamp(config)) return null;
  return failure.detail;
}

export function rememberGrokAuthRejection(config: GrokBotConfig, detail: string) {
  persist({
    ...integrations,
    grokAuthFailure: { stamp: grokBotAuthStamp(config), detail },
  });
}

export function clearGrokAuthRejection() {
  if (!integrations.grokAuthFailure) return;
  persist({ ...integrations, grokAuthFailure: null });
}

export function grokBotConfigured(config: GrokBotConfig = integrations.grokBot): boolean {
  return Boolean(config.postUrl.trim() && config.key.trim());
}

export function grokBotReady(config: GrokBotConfig = integrations.grokBot): boolean {
  return config.enabled && grokBotConfigured(config);
}
