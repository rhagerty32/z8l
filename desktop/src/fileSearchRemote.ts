import { useEffect, useRef, useState } from "react";
import { desktopAPI } from "./desktopApi.ts";
import { canAskGmailForFiles, fileQueryKey } from "./fileSearch.ts";
import type { AppState } from "./store.ts";
import { filesPreview } from "./uiPreview.ts";

/** Wait this long after the last keystroke before asking Gmail. Every ask costs quota. */
export const REMOTE_FILES_DEBOUNCE_MS = 350;
/** A query Gmail already answered is not asked again for this long. */
export const REMOTE_FILES_TTL_MS = 2 * 60_000;

export type RemoteFilesStatus = "idle" | "loading" | "error";

export type RemoteFiles = { status: RemoteFilesStatus; error: string | null };

const IDLE: RemoteFiles = { status: "idle", error: null };

/** Answered queries, newest wins. Module scope so closing and reopening the bar does not re-ask. */
const answered = new Map<string, number>();

export function forgetAnsweredFileSearches(): void {
  answered.clear();
}

/**
 * Older files for the command bar. Local results are already on screen; this asks Gmail for older mail
 * that has a matching file. The main process caches the threads it finds and pushes them, so the new
 * files appear through the normal search over `state` and this hook only reports whether it is waiting.
 */
export function useRemoteFiles(query: string, state: Pick<AppState, "dataMode" | "uiPreview">): RemoteFiles {
  const [remote, setRemote] = useState<RemoteFiles>(IDLE);
  const key = fileQueryKey(query);
  const ask = canAskGmailForFiles(query, state);
  const fresh = ask && Date.now() - (answered.get(key) ?? 0) < REMOTE_FILES_TTL_MS;
  const generation = useRef(0);

  useEffect(() => {
    const gen = ++generation.current;
    const api = desktopAPI();
    if (!ask || fresh || !api?.searchFiles) {
      setRemote(IDLE);
      return;
    }
    setRemote({ status: "loading", error: null });
    const timer = window.setTimeout(() => {
      api
        .searchFiles!({ query: query.trim() })
        .then((result) => {
          if (gen !== generation.current || result.stale) return;
          if (result.error) {
            setRemote({ status: "error", error: result.error });
            return;
          }
          answered.set(key, Date.now());
          setRemote(IDLE);
        })
        .catch((error: unknown) => {
          if (gen !== generation.current) return;
          setRemote({ status: "error", error: error instanceof Error ? error.message : "Couldn’t reach Gmail" });
        });
    }, REMOTE_FILES_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      // A search already out keeps running; its answer is dropped by the generation check.
      generation.current += 1;
    };
    // `query` is the trimmed text of `key`; `fresh` only matters when the key changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ask, fresh]);

  // UI preview: hold the status line open so it can be looked at.
  const forced = filesPreview().remote;
  if (forced !== "off" && key) return { status: forced, error: forced === "error" ? "Preview" : null };
  return remote;
}
