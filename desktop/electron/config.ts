import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseRelayConfig, type RelayConfig } from "./relayConfig.js";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function firstExisting(candidates: string[]): string {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return candidates.find(Boolean) ?? "";
}

/** Dev builds keep helpers next to the source. Release builds copy them into the app Resources. */
export function helperBinary(name: string): string {
  const resources = typeof process.resourcesPath === "string" ? process.resourcesPath : "";
  return firstExisting([
    path.join(desktopRoot, "helpers", name),
    resources ? path.join(resources, "helpers", name) : "",
  ]);
}

/** Dev builds read the repo icon set. Release builds copy it into the app Resources. */
export function bundledAppIcon(name: string): string {
  const resources = typeof process.resourcesPath === "string" ? process.resourcesPath : "";
  return firstExisting([
    path.join(desktopRoot, "..", "Resources", "AppIcons", name),
    resources ? path.join(resources, "AppIcons", name) : "",
  ]);
}

const GMAIL_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/contacts.readonly",
  "https://www.googleapis.com/auth/contacts.other.readonly",
];

function envFiles(): string[] {
  const files = [path.join(desktopRoot, ".env")];
  // A packaged app has no checkout `.env`. `defaultApp` is set for `electron .` and `npm run dev`.
  const packaged = Boolean(process.resourcesPath) && !process.defaultApp;
  if (packaged && process.platform === "darwin") {
    files.push(path.join(os.homedir(), "Library/Application Support/z8l-desktop/.env"));
  }
  return files;
}

function loadDotEnv() {
  let text = "";
  for (const envPath of envFiles()) {
    try {
      text += `${fs.readFileSync(envPath, "utf8")}\n`;
    } catch {
      /* missing file */
    }
  }
  if (!text) return;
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
