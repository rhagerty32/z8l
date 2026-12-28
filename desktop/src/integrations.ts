import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi.ts";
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
import { migrateMuseConfig, museConfigured as museHasInbox, type MuseConfig } from "./museConfig.ts";

export { migrateMuseConfig, museSetupMessage, MUSE_PRESETS, type MuseConfig, type MusePreset } from "./museConfig.ts";


export type GrokAuthFailure = {
  /** Hash of the POST URL and key that were rejected. Not the secret. */
  stamp: string;
  detail: string;
};

export type Integrations = {
  grokBot: GrokBotConfig;
  grokAuthFailure: GrokAuthFailure | null;
  muse: MuseConfig;
  museAuthFailure: GrokAuthFailure | null;
};

const DEFAULTS: Integrations = {
  grokBot: {
    enabled: false,
    postUrl: "",
    key: "",
  },
  grokAuthFailure: null,
  muse: {
    enabled: false,
    summariesReplies: false,
    watchUrl: "",
    jobsUrl: "",
    ackUrl: "",
    key: "",
  },
  museAuthFailure: null,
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
        localStorage.setItem(STORAGE_KEY, JSON.stringify(publicIntegrations({ ...parsed, grokBot, grokAuthFailure: asAuthFailure(parsed.grokAuthFailure), muse: migrateMuseConfig(parsed.muse), museAuthFailure: asAuthFailure(parsed.museAuthFailure) })));
      } catch {
        /* ignore */
      }
    }
    return {
      grokBot: { ...grokBot, key: grokBot.key },
      grokAuthFailure: asAuthFailure(parsed.grokAuthFailure),
      muse: migrateMuseConfig(parsed.muse),
      museAuthFailure: asAuthFailure(parsed.museAuthFailure),
    };
  } catch {
    return DEFAULTS;
  }
}

function load(): Integrations {
  const stored = readStored();
  if (isUiPreviewEnv() && isBlankGrok(stored.grokBot)) {
    return { ...stored, grokBot: { ...PREVIEW_GROK }, grokAuthFailure: null };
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

function publicIntegrations(next: Integrations): Integrations {
  return {
    ...next,
    grokBot: { ...next.grokBot, key: "" },
    muse: { ...next.muse, key: "" },
  };
}

function persist(next: Integrations) {
  integrations = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(publicIntegrations(next)));
    // Settings sync watches z8l.integrations. Keys stay stripped.
  } catch {
    /* ignore */
  }
  emit();
}

function saveSecret(kind: "grok" | "muse", key: string) {
  if (isUiPreviewEnv()) return;
  void desktopAPI()?.setPluginSecret?.(kind, key);
}

/** Load Grok and Muse keys from the encrypted files. Call after ui settings restore. */
export async function hydratePluginSecrets(): Promise<void> {
  if (isUiPreviewEnv()) return;
  const api = desktopAPI();
  if (!api?.pluginSecrets || !api.setPluginSecret) return;
  let leftoverGrok = "";
  let leftoverMuse = "";
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Integrations>;
      leftoverGrok = migrateGrokBotConfig(parsed.grokBot).key;
      leftoverMuse = migrateMuseConfig(parsed.muse).key;
    }
  } catch {
    /* ignore */
  }
  let saved = await api.pluginSecrets();
  if (leftoverGrok && !saved.grokKey) saved = await api.setPluginSecret("grok", leftoverGrok);
  if (leftoverMuse && !saved.museKey) saved = await api.setPluginSecret("muse", leftoverMuse);
  const stored = load();
  integrations = {
    ...stored,
    grokBot: { ...stored.grokBot, key: saved.grokKey || leftoverGrok || stored.grokBot.key },
    muse: { ...stored.muse, key: saved.museKey || leftoverMuse || stored.muse.key },
  };
  persist(integrations);
}

export function subscribeIntegrations(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getIntegrations() {
  return integrations;
}

/** Re-read non-secret plugin options after a remote apply. Keys stay in the secret files. */
export function reloadIntegrations() {
  const stored = load();
  integrations = {
    ...stored,
    grokBot: { ...stored.grokBot, key: integrations.grokBot.key },
    muse: { ...stored.muse, key: integrations.muse.key },
  };
  emit();
}

export function useIntegrations() {
  return useSyncExternalStore(subscribeIntegrations, getIntegrations, getIntegrations);
}

export function patchGrokBot(patch: Partial<GrokBotConfig>) {
  const grokBot = { ...integrations.grokBot, ...patch };
  const failure = integrations.grokAuthFailure;
  const grokAuthFailure = failure && failure.stamp === grokBotAuthStamp(grokBot) ? failure : null;
  persist({ ...integrations, grokBot, grokAuthFailure });
  if (patch.key !== undefined) saveSecret("grok", grokBot.key);
}

export function museAuthStamp(config: MuseConfig): string {
  const source = `${config.jobsUrl.trim()}\n${config.key.trim()}`;
  let hash = 5381;
  for (let i = 0; i < source.length; i += 1) {
    hash = Math.imul(hash, 33) ^ source.charCodeAt(i);
  }
  return (hash >>> 0).toString(16);
}

export function patchMuse(patch: Partial<MuseConfig>) {
  const muse = { ...integrations.muse, ...patch };
  const failure = integrations.museAuthFailure;
  const museAuthFailure = failure && failure.stamp === museAuthStamp(muse) ? failure : null;
  persist({ ...integrations, muse, museAuthFailure });
  if (patch.key !== undefined) saveSecret("muse", muse.key);
}

export function museAuthRejection(config: MuseConfig = integrations.muse): string | null {
  const failure = integrations.museAuthFailure;
  if (!failure || failure.stamp !== museAuthStamp(config)) return null;
  return failure.detail;
}

export function rememberMuseAuthRejection(config: MuseConfig, detail: string) {
  persist({
    ...integrations,
    museAuthFailure: { stamp: museAuthStamp(config), detail },
  });
}

export function clearMuseAuthRejection() {
  if (!integrations.museAuthFailure) return;
  persist({ ...integrations, museAuthFailure: null });
}

export function museConfigured(config: MuseConfig = integrations.muse): boolean {
  return museHasInbox(config);
}

export function museReady(config: MuseConfig = integrations.muse): boolean {
  return config.enabled && museConfigured(config);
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
