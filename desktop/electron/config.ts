import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const GMAIL_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/contacts.readonly",
  "https://www.googleapis.com/auth/contacts.other.readonly",
];

/** Only requested when Gmail push is configured. Lets the app pull Gmail's change notifications from Pub/Sub. */
export const PUBSUB_SCOPE = "https://www.googleapis.com/auth/pubsub";

function loadDotEnv() {
  const envPath = path.join(desktopRoot, ".env");
  let text = "";
  try {
    text = fs.readFileSync(envPath, "utf8");
  } catch {
    return;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function readValue(...keys: string[]): string | null {
  loadDotEnv();
  for (const key of keys) {
    const raw = process.env[key]?.trim();
    if (!raw) continue;
    if (raw.includes("YOUR_CLIENT_ID") || raw.includes("YOUR_SLACK") || raw.includes("REPLACE")) continue;
    return raw;
  }
  return null;
}

/**
 * Env candidates for Jev, after `desktop/.env` is loaded into `process.env`
 * when a name is not already set. Resolution order lives in `resolveJevApiKey`:
 * Settings secret, then TYPESAFE_API_KEY, then JEV_API_KEY.
 */
export function jevProcessEnv(): { typesafeApiKey: string | null; jevApiKey: string | null } {
  loadDotEnv();
  return {
    typesafeApiKey: process.env.TYPESAFE_API_KEY ?? null,
    jevApiKey: process.env.JEV_API_KEY ?? null,
  };
}

export const googleConfig = {
  desktopRoot,
  /** The base set, plus Pub/Sub only when push is configured. */
  get scopes(): string[] {
    return pushConfig.isConfigured() ? [...GMAIL_SCOPES, PUBSUB_SCOPE] : [...GMAIL_SCOPES];
  },
  clientID(): string | null {
    return readValue("GOOGLE_CLIENT_ID", "Z8L_GOOGLE_CLIENT_ID");
  },
  clientSecret(): string | null {
    return readValue("GOOGLE_CLIENT_SECRET", "Z8L_GOOGLE_CLIENT_SECRET");
  },
  isConfigured(): boolean {
    return Boolean(this.clientID());
  },
};

const TOPIC_RE = /^projects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/topics\/[A-Za-z][\w.~+%-]{2,254}$/;
const SUBSCRIPTION_RE = /^projects\/([a-z][a-z0-9-]{4,28}[a-z0-9])\/subscriptions\/[A-Za-z][\w.~+%-]{2,254}$/;

/**
 * Gmail push (optional). When unset the app polls history.list every 60 seconds and nothing else.
 * Both names must point at the same Google Cloud project as the OAuth client.
 */
export const pushConfig = {
  topic(): string | null {
    const raw = readValue("GMAIL_PUSH_TOPIC", "Z8L_GMAIL_PUSH_TOPIC");
    return raw && TOPIC_RE.test(raw) ? raw : null;
  },
  subscription(): string | null {
    const raw = readValue("GMAIL_PUSH_SUBSCRIPTION", "Z8L_GMAIL_PUSH_SUBSCRIPTION");
    return raw && SUBSCRIPTION_RE.test(raw) ? raw : null;
  },
  isConfigured(): boolean {
    const topic = this.topic();
    const subscription = this.subscription();
    if (!topic || !subscription) return false;
    return TOPIC_RE.exec(topic)![1] === SUBSCRIPTION_RE.exec(subscription)![1];
  },
};

function envTruthy(key: string): boolean {
  const raw = process.env[key]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/** Login-free sample mailbox for nightly UI polish. No OAuth or Gmail traffic. */
export const uiPreviewConfig = {
  isEnabled(): boolean {
    return envTruthy("Z8L_UI_PREVIEW");
  },
};

export const scheduleConfig = {
  workerURL(): string | null {
    const raw = readValue("SCHEDULE_WORKER_URL", "Z8L_SCHEDULE_WORKER_URL");
    if (!raw) return null;
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:") return null;
      if (url.username || url.password) return null;
      return url.origin;
    } catch {
      return null;
    }
  },
  ingestKey(): string | null {
    return readValue("SCHEDULE_INGEST_KEY", "Z8L_SCHEDULE_INGEST_KEY");
  },
  isConfigured(): boolean {
    return Boolean(this.workerURL() && this.ingestKey());
  },
};

export const slackConfig = {
  clientID(): string | null {
    return readValue("SLACK_CLIENT_ID", "Z8L_SLACK_CLIENT_ID");
  },
  clientSecret(): string | null {
    return readValue("SLACK_CLIENT_SECRET", "Z8L_SLACK_CLIENT_SECRET");
  },
  isConfigured(): boolean {
    return Boolean(this.clientID() && this.clientSecret());
  },
};
