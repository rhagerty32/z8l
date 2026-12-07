import { candidateMessageIDs, hashTargets, type Hashes, type Ignore } from "./attachmentDedupe.ts";
import { getAttachmentHashes, mergeAttachmentHashes } from "./attachmentHashStore.ts";
import type { FetchAttachmentPayload } from "./desktopApi.ts";
import type { Message } from "./types.ts";

type HashApi = {
  attachmentHashes?: (ids: string[]) => Promise<Record<string, string>>;
  hashAttachments?: (items: FetchAttachmentPayload[]) => Promise<Record<string, string>>;
};

/** A part the main process could not hash (quota backoff, too big, offline) is not asked again for a while. */
const RETRY_AFTER_MS = 5 * 60_000;
const lastAsked = new Map<string, number>();
const inFlight = new Set<string>();

/** Test hook. */
export function resetAttachmentHashing(): void {
  lastAsked.clear();
  inFlight.clear();
}

/**
 * Make sure the hashes this thread needs are known. Saved hashes come from local SQLite first. Only
 * candidates that are still unknown go to the main process, which hashes them quietly in the background.
 * Nothing is requested for a file with no same-size twin in the thread.
 */
export async function ensureThreadHashes(
  messages: Message[],
  api: HashApi | undefined,
  ignore?: Ignore,
  now: () => number = Date.now,
): Promise<void> {
  if (!api) return;
  const ids = candidateMessageIDs(messages, ignore);
  if (ids.length === 0) return;
  if (api.attachmentHashes) {
    try {
      mergeAttachmentHashes(await api.attachmentHashes(ids));
    } catch {
      /* a failed local read just means the background pass runs */
    }
  }
  const known: Hashes = getAttachmentHashes();
  const missing = hashTargets(messages, known, ignore).filter((target) => {
    if (inFlight.has(target.key)) return false;
    const asked = lastAsked.get(target.key);
    return asked === undefined || now() - asked > RETRY_AFTER_MS;
  });
  if (missing.length === 0 || !api.hashAttachments) return;
  for (const target of missing) {
    inFlight.add(target.key);
    lastAsked.set(target.key, now());
  }
  try {
    mergeAttachmentHashes(
      await api.hashAttachments(
        missing.map(({ file, gmailMessageID, partKey }) => ({
          gmailMessageID,
          gmailAttachmentID: file.gmailAttachmentID as string,
          filename: file.filename,
          partKey,
          byteCount: file.byteCount,
          mimeType: file.mimeType,
        })),
      ),
    );
  } catch {
    /* quota or offline: the files simply stay visible */
  } finally {
    for (const target of missing) inFlight.delete(target.key);
  }
}
