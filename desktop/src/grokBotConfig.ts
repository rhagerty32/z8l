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

/** The exact header z8l sends. Grok Bot routine webhooks authenticate with `Authorization: Bearer <key>`. */
export function grokBotAuthorization(rawKey: string): string {
  return `Bearer ${webhookSecretToken(rawKey)}`;
}

/**
 * Older builds had a Header field next to Key. Fold it into the key: a saved
 * `Authorization: Bearer X` header (the full line Grok Bot's panel shows) becomes the key X when the
 * Key field is empty. A key that was pasted with `Bearer` or quotes is cleaned. Header is dropped.
 */
export function migrateGrokBotConfig(raw: unknown): GrokBotConfig {
  const grok = (raw && typeof raw === "object" ? raw : {}) as { enabled?: unknown; postUrl?: unknown; header?: unknown; key?: unknown };
  let key = webhookSecretToken(asString(grok.key));
  if (!key) {
    const header = asString(grok.header).trim();
    const colon = header.indexOf(":");
    if (colon >= 0 && header.slice(colon + 1).trim()) key = webhookSecretToken(header);
  }
  return { enabled: grok.enabled === true, postUrl: asString(grok.postUrl).trim(), key };
}

/** The setup message Ryan copies into a Grok Bot. Exact text. */
export const GROK_BOT_SETUP_MESSAGE =
  'Create a routine called "z8l webhook" with a webhook trigger. Each POST comes from my z8l mail app with an email thread and a prompt. Open the thread in my connected Gmail and do what the prompt says. Never send anything yourself; bring any reply to me as a draft card. Then give me the webhook URL and where to copy the secret.';

export type GrokBotPreset = { id: string; label: string; detail: string; prompt: string };

/** Quick actions in the thread popover. Every prompt keeps the bot from sending anything itself. */
export const GROK_BOT_PRESETS: GrokBotPreset[] = [
  {
    id: "reply",
    label: "Draft a reply",
    detail: "A reply to review. Nothing is sent.",
    prompt: "read this thread and draft a reply for me to review. Do not send it.",
  },
  {
    id: "summarize",
    label: "Summarize",
    detail: "Where it stands, in a few lines.",
    prompt: "read this thread and summarize it: the latest status, decisions, and what is still open",
  },
  {
    id: "actions",
    label: "Extract action items",
    detail: "Tasks, owners and due dates.",
    prompt: "read this thread and list action items, owners, and due dates if any",
  },
  {
    id: "follow-up",
    label: "Create follow-up",
    detail: "A polite nudge to review.",
    prompt: "read this thread and draft a polite follow-up for me to review. Do not send it.",
  },
  {
    id: "catch-up",
    label: "Catch me up",
    detail: "A quick brief after time away.",
    prompt: "read this thread and brief me like I am catching up after being away",
  },
];

export type GrokBotConfig = {
  enabled: boolean;
  postUrl: string;
  key: string;
};

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}
