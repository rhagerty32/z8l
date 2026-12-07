import { useSyncExternalStore } from "react";
import { grokPreviewMode, isUiPreviewEnv } from "./uiPreview.ts";

const STORAGE_KEY = "z8l.integrations";

export const GROK_BOT_DEFAULT_PROMPT = "summarize this and draft a reply";
export {
  GROK_BOT_PRESETS,
  GROK_BOT_SETUP_MESSAGE,
  grokBotAuthorization,
  migrateGrokBotConfig,
  webhookSecretToken,
  type GrokBotConfig,
  type GrokBotPreset,
} from "./grokBotConfig.ts";
import { migrateGrokBotConfig, webhookSecretToken, type GrokBotConfig } from "./grokBotConfig.ts";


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
    key: "",
  },
  grokAuthFailure: null,
};

/** UI preview: header button + modal without walking Settings. */
const PREVIEW_GROK: GrokBotConfig = {
  enabled: true,
  postUrl: "https://preview.z8l.app/grok-bot",
  key: "crsr_preview_key",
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
    const grokBot = migrateGrokBotConfig(parsed.grokBot);
    const legacy = parsed.grokBot as { header?: unknown } | undefined;
    if (legacy && "header" in legacy) {
      // Write the migrated shape back so the old Header never lingers on disk.
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parsed, grokBot }));
      } catch {
        /* ignore */
      }
    }
    return {
      grokBot,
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
    return { enabled: true, postUrl: "", key: "" };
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
