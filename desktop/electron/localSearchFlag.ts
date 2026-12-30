import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicFile.js";

/**
 * Local hybrid search. On unless `<userData>/local-search.json` says `{"enabled":false}`
 * or `Z8L_LOCAL_SEARCH` is `0` / `false`. `Z8L_LOCAL_SEARCH=1` forces it on.
 * With the flag off nothing is spawned and z8l behaves exactly like before.
 *
 * The same file carries the Labs larger-search-model choice (`{"largerModel":true}`), written
 * from the renderer's appPrefs. Main needs it before the renderer loads so the search process
 * spawns with the right model; the renderer re-publishes its pref on launch to repair drift.
 */
export type LocalSearchPref = {
  enabled: boolean;
  /** `Z8L_LOCAL_SEARCH` is set, so Settings cannot change the running value. */
  locked: boolean;
};

type LocalSearchFile = { enabled?: boolean; largerModel?: boolean };

function envOverride(env: NodeJS.ProcessEnv): boolean | null {
  const raw = env.Z8L_LOCAL_SEARCH?.trim().toLowerCase();
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  return null;
}

function readFile(userDataDir: string): LocalSearchFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(userDataDir, "local-search.json"), "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const { enabled, largerModel } = parsed as { enabled?: unknown; largerModel?: unknown };
    return {
      ...(typeof enabled === "boolean" ? { enabled } : {}),
      ...(typeof largerModel === "boolean" ? { largerModel } : {}),
    };
  } catch {
    return {};
  }
}

function writeFile(userDataDir: string, patch: LocalSearchFile): void {
  writeFileAtomic(path.join(userDataDir, "local-search.json"), JSON.stringify({ ...readFile(userDataDir), ...patch }));
}

export function localSearchStatus(input: { userDataDir: string; env?: NodeJS.ProcessEnv }): LocalSearchPref {
  const forced = envOverride(input.env ?? process.env);
  if (forced !== null) return { enabled: forced, locked: true };
  return { enabled: readFile(input.userDataDir).enabled ?? true, locked: false };
}

export function localSearchEnabled(input: { userDataDir: string; env?: NodeJS.ProcessEnv }): boolean {
  return localSearchStatus(input).enabled;
}

/** Persist the Settings choice. An env override still wins until it is unset. */
export function writeLocalSearchEnabled(userDataDir: string, enabled: boolean): void {
  writeFile(userDataDir, { enabled });
}

/** Labs › Larger search model. Default off: the small model stays until the user opts in. */
export function largerSearchModelEnabled(input: { userDataDir: string }): boolean {
  return readFile(input.userDataDir).largerModel ?? false;
}

export function writeLargerSearchModel(userDataDir: string, largerModel: boolean): void {
  writeFile(userDataDir, { largerModel });
}

/**
 * Model folder under `<userData>/models`. Keep in sync with the spec names in
 * search-worker/embed/model.ts (electron/ cannot import across its tsconfig rootDir).
 */
export function searchModelDirName(largerModel: boolean): string {
  return largerModel ? "bge-base-en-v1.5-q8" : "bge-small-en-v1.5-q8";
}
