import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseRelayConfig, type RelayConfig } from "./relayConfig.js";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const GMAIL_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/contacts.readonly",
  "https://www.googleapis.com/auth/contacts.other.readonly",
];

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

export const googleConfig = {
  desktopRoot,
  /** The sign-in scopes. Always exactly this set, for every user, whatever is in .env or Settings. */
  get scopes(): string[] {
    return [...GMAIL_SCOPES];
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

/**
 * Default Gmail push: Gmail -> Pub/Sub -> Supabase Edge Function -> private Realtime channel -> this app.
 * Needs only public values (the Supabase project URL and its anon key). Absent, the app just polls.
 */
export const relayConfig = {
  get(): RelayConfig | null {
    return parseRelayConfig(readValue("Z8L_SUPABASE_URL", "SUPABASE_URL"), readValue("Z8L_SUPABASE_ANON_KEY", "SUPABASE_ANON_KEY"));
  },
};

function envTruthy(key: string): boolean {
  const raw = process.env[key]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/** Login-free shell for nightly UI polish. No OAuth or Gmail traffic. */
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
      const path = url.pathname.replace(/\/$/, "");
      return path && path !== "/" ? `${url.origin}${path}` : url.origin;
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
