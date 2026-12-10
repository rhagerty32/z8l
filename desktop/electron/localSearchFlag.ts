import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.js";

/**
 * Local hybrid search. On unless `<userData>/local-search.json` says `{"enabled":false}`
 * or `Z8L_LOCAL_SEARCH` is `0` / `false`. `Z8L_LOCAL_SEARCH=1` forces it on.
 * With the flag off nothing is spawned and z8l behaves exactly like before.
 */
export type LocalSearchPref = {
  enabled: boolean;
  /** `Z8L_LOCAL_SEARCH` is set, so Settings cannot change the running value. */
  locked: boolean;
};

function envOverride(env: NodeJS.ProcessEnv): boolean | null {
  const raw = env.Z8L_LOCAL_SEARCH?.trim().toLowerCase();
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  return null;
}

function fileEnabled(userDataDir: string): boolean | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(userDataDir, "local-search.json"), "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const enabled = (parsed as { enabled?: unknown }).enabled;
    return typeof enabled === "boolean" ? enabled : null;
  } catch {
    return null;
  }
}

export function localSearchStatus(input: { userDataDir: string; env?: NodeJS.ProcessEnv }): LocalSearchPref {
  const forced = envOverride(input.env ?? process.env);
  if (forced !== null) return { enabled: forced, locked: true };
  return { enabled: fileEnabled(input.userDataDir) ?? true, locked: false };
}

export function localSearchEnabled(input: { userDataDir: string; env?: NodeJS.ProcessEnv }): boolean {
  return localSearchStatus(input).enabled;
}

/** Persist the Settings choice. An env override still wins until it is unset. */
export function writeLocalSearchEnabled(userDataDir: string, enabled: boolean): void {
  writeFileAtomic(path.join(userDataDir, "local-search.json"), JSON.stringify({ enabled }));
}
