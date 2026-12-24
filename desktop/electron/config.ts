import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assignBundledEnv } from "./bundledConfig.js";
import { parsePosthogConfig, type PosthogConfig } from "./posthog.js";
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

/** Filters, forwarding addresses, and mark-new-mail-read. Sign-in asks for this with the other Gmail scopes. */
export const GMAIL_SETTINGS_SCOPE = "https://www.googleapis.com/auth/gmail.settings.basic";

const GMAIL_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
  GMAIL_SETTINGS_SCOPE,
  "https://www.googleapis.com/auth/contacts.readonly",
  "https://www.googleapis.com/auth/contacts.other.readonly",
  // Calendar invites: the day view around an invite and Yes / Maybe / No (calendarApi.CALENDAR_EVENTS_SCOPE).
  // Google's consent screen lets people untick it; then z8l reads the stored grant and offers it again
  // from the invite card. Accounts that signed in before this get the same incremental ask.
  "https://www.googleapis.com/auth/calendar.events",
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
  if (text) {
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
  loadBundledConfig();
}

/** A downloaded build has no checkout `.env`. The release writes this file next to the compiled main. */
function loadBundledConfig() {
  const bundled = path.join(path.dirname(fileURLToPath(import.meta.url)), "bundled-config.json");
  try {
    assignBundledEnv(process.env, fs.readFileSync(bundled, "utf8"));
  } catch {
    /* dev builds, and releases that failed closed before packaging */
  }
}

export function googleMissingClientMessage(): string {
  const packaged = Boolean(process.resourcesPath) && !process.defaultApp;
  if (packaged) return "This build has no Google client ID, so sign-in cannot start.";
  return "Add a Desktop OAuth client ID to desktop/.env (GOOGLE_CLIENT_ID). Copy desktop/.env.example, then restart npm run dev.";
}

function readValue(...keys: string[]): string | null {
  loadDotEnv();
  for (const key of keys) {
    const raw = process.env[key]?.trim();
    if (!raw) continue;
    if (raw.includes("YOUR_CLIENT_ID") || raw.includes("YOUR_SLACK") || raw.includes("YOUR_PICKER") || raw.includes("REPLACE")) continue;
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
  /** Browser key for the folder picker. Creating the app's own folder does not need it. */
  pickerApiKey(): string | null {
    return readValue("GOOGLE_PICKER_API_KEY");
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

/** PostHog product analytics (optional, public phc_ project key only). Absent, no events are sent. */
export const posthogConfig = {
  get(): PosthogConfig | null {
    return parsePosthogConfig(readValue("Z8L_POSTHOG_KEY", "POSTHOG_KEY", "VITE_POSTHOG_PROJECT_TOKEN", "VITE_POSTHOG_KEY"), readValue("Z8L_POSTHOG_HOST", "POSTHOG_HOST", "VITE_POSTHOG_HOST"));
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

function normalizeWorkerURL(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    const path = url.pathname.replace(/\/$/, "");
    return path && path !== "/" ? `${url.origin}${path}` : url.origin;
  } catch {
    return null;
  }
}

export const scheduleConfig = {
  /** Explicit worker URL, or the Supabase function derived from the public project URL. */
  workerURL(): string | null {
    const raw = readValue("SCHEDULE_WORKER_URL", "Z8L_SCHEDULE_WORKER_URL");
    if (raw) return normalizeWorkerURL(raw);
    const relay = relayConfig.get();
    return relay ? `${relay.functionsUrl}/scheduled-mail` : null;
  },
  isConfigured(): boolean {
    return Boolean(this.workerURL());
  },
};

export const linearConfig = {
  clientID(): string | null {
    return readValue("LINEAR_CLIENT_ID", "Z8L_LINEAR_CLIENT_ID");
  },
  /** Dev only. A downloaded build exchanges the code through the Supabase function. */
  clientSecret(): string | null {
    return readValue("LINEAR_CLIENT_SECRET", "Z8L_LINEAR_CLIENT_SECRET");
  },
  isConfigured(): boolean {
    return Boolean(this.clientID() && (this.clientSecret() || relayConfig.get()));
  },
};

export const slackConfig = {
  clientID(): string | null {
    return readValue("SLACK_CLIENT_ID", "Z8L_SLACK_CLIENT_ID");
  },
  /** Dev only. A downloaded build exchanges the code through the Supabase function. */
  clientSecret(): string | null {
    return readValue("SLACK_CLIENT_SECRET", "Z8L_SLACK_CLIENT_SECRET");
  },
  isConfigured(): boolean {
    return Boolean(this.clientID() && (this.clientSecret() || relayConfig.get()));
  },
};
