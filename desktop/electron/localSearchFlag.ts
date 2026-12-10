import fs from "node:fs";
import path from "node:path";

/**
 * Local hybrid search flag. On in dev builds. In packaged builds it is off unless
 * `Z8L_LOCAL_SEARCH=1` is set or `<userData>/local-search.json` holds `{"enabled":true}`.
 * With the flag off nothing is spawned and z8l behaves exactly like before.
 */
export function localSearchEnabled(input: { isPackaged: boolean; userDataDir: string; env?: NodeJS.ProcessEnv }): boolean {
  const env = input.env ?? process.env;
  const raw = env.Z8L_LOCAL_SEARCH?.trim().toLowerCase();
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  if (!input.isPackaged) return true;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(input.userDataDir, "local-search.json"), "utf8")) as unknown;
    return Boolean(parsed && typeof parsed === "object" && (parsed as { enabled?: unknown }).enabled === true);
  } catch {
    return false;
  }
}
