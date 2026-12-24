import fs from "node:fs";
import path from "node:path";

/**
 * Values a downloaded build needs. The Google client secret is included because this Desktop client
 * rejects token exchange without it. Google does not treat an installed-app secret as confidential.
 * The Slack secret and the schedule ingest key stay in Supabase and are not in this list.
 */
export const BUNDLED_PUBLIC_KEYS = [
  "GOOGLE_CLIENT_ID",
  "Z8L_GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "Z8L_GOOGLE_CLIENT_SECRET",
  "SUPABASE_URL",
  "Z8L_SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "Z8L_SUPABASE_ANON_KEY",
  "SLACK_CLIENT_ID",
  "Z8L_SLACK_CLIENT_ID",
  "LINEAR_CLIENT_ID",
  "Z8L_LINEAR_CLIENT_ID",
  "GOOGLE_PICKER_API_KEY",
  "Z8L_POSTHOG_KEY",
  "POSTHOG_KEY",
  "Z8L_POSTHOG_HOST",
  "POSTHOG_HOST",
  "VITE_POSTHOG_PROJECT_TOKEN",
  "VITE_POSTHOG_HOST",
] as const;

export type BundledPublicKey = (typeof BUNDLED_PUBLIC_KEYS)[number];

function usable(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;
  if (/YOUR_|REPLACE|your-random/i.test(raw)) return null;
  return raw;
}

export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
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
    out[key] = value;
  }
  return out;
}

/** Environment wins over `desktop/.env`, so a CI secret overrides a checkout file. */
export function collectBundledPublicConfig(
  env: Record<string, string | undefined>,
  dotenvText: string,
): Record<string, string> {
  const fromFile = parseDotEnv(dotenvText);
  const out: Record<string, string> = {};
  for (const key of BUNDLED_PUBLIC_KEYS) {
    const value = usable(env[key]) ?? usable(fromFile[key]);
    if (value) out[key] = value;
  }
  return out;
}

/** Fill keys the process does not already have. A local `.env` stays in charge during development. */
export function assignBundledEnv(env: NodeJS.ProcessEnv, text: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const record = parsed as Record<string, unknown>;
  for (const key of BUNDLED_PUBLIC_KEYS) {
    if (usable(env[key])) continue;
    const value = usable(record[key]);
    if (value) env[key] = value;
  }
}

export function missingPublicValues(values: Record<string, string>): string[] {
  const missing: string[] = [];
  if (!values.GOOGLE_CLIENT_ID && !values.Z8L_GOOGLE_CLIENT_ID) missing.push("GOOGLE_CLIENT_ID");
  if (!values.GOOGLE_CLIENT_SECRET && !values.Z8L_GOOGLE_CLIENT_SECRET) missing.push("GOOGLE_CLIENT_SECRET");
  if (!values.SUPABASE_URL && !values.Z8L_SUPABASE_URL) missing.push("SUPABASE_URL");
  if (!values.SUPABASE_ANON_KEY && !values.Z8L_SUPABASE_ANON_KEY) missing.push("SUPABASE_ANON_KEY");
  if (!values.SLACK_CLIENT_ID && !values.Z8L_SLACK_CLIENT_ID) missing.push("SLACK_CLIENT_ID");
  if (!values.LINEAR_CLIENT_ID && !values.Z8L_LINEAR_CLIENT_ID) missing.push("LINEAR_CLIENT_ID");
  return missing;
}

export function writeReleaseBundle(
  desktopRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): { ok: true } | { ok: false; error: string } {
  let dotenvText = "";
  try {
    dotenvText = fs.readFileSync(path.join(desktopRoot, ".env"), "utf8");
  } catch {
    /* CI has no checkout .env; the Actions secret is the source. */
  }
  const values = collectBundledPublicConfig(env, dotenvText);
  const missing = missingPublicValues(values);
  if (missing.length > 0) {
    return {
      ok: false,
      error: `This release is missing ${missing.join(", ")}. Set those Actions secrets, or desktop/.env for a local build.`,
    };
  }
  const dest = path.join(desktopRoot, "electron-dist", "bundled-config.json");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, `${JSON.stringify(values, null, 2)}\n`);
  return { ok: true };
}
