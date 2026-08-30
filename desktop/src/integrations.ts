import { useSyncExternalStore } from "react";

const STORAGE_KEY = "z8l.integrations";

export const GROK_BOT_DEFAULT_PROMPT = "summarize this and draft a reply";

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

export type Integrations = {
  grokBot: GrokBotConfig;
};

const DEFAULTS: Integrations = {
  grokBot: {
    enabled: false,
    postUrl: "",
    header: "",
    key: "",
  },
};

const listeners = new Set<() => void>();
let integrations: Integrations = load();

function emit() {
  for (const listener of listeners) listener();
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function load(): Integrations {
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
    };
  } catch {
    return DEFAULTS;
  }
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
  persist({
    ...integrations,
    grokBot: { ...integrations.grokBot, ...patch },
  });
}

export function grokBotConfigured(config: GrokBotConfig = integrations.grokBot): boolean {
  return Boolean(config.postUrl.trim() && config.header.trim() && config.key.trim());
}

export function grokBotReady(config: GrokBotConfig = integrations.grokBot): boolean {
  return config.enabled && grokBotConfigured(config);
}
