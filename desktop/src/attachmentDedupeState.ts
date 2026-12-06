import { createContext, useContext, useEffect, useMemo } from "react";
import {
  hashTargets,
  markDuplicates,
  uniqueFilesInMessages,
  type DedupeIndex,
  type Ignore,
  type ThreadFile,
} from "./attachmentDedupe.ts";
import { ensureThreadHashes } from "./attachmentHashing.ts";
import { useAttachmentHashes } from "./attachmentHashStore.ts";
import { desktopAPI } from "./desktopApi.ts";
import type { Message } from "./types.ts";

/** What a thread hands down to its bubbles, Files view and popovers. */
export type DedupeContextValue = {
  index: DedupeIndex;
  /** "Maya" for "Same file Maya sent Nov 30". */
  firstName: (email: string) => string;
  /** "Maya Chen", or "You". */
  label: (email: string) => string;
};

export const DedupeContext = createContext<DedupeContextValue>({
  index: new Map(),
  firstName: (email) => email,
  label: (email) => email,
});

export const useDedupe = () => useContext(DedupeContext);

/**
 * The dedupe index for one thread. Hashes load when the thread opens: saved ones from SQLite, and
 * only the unknown same-size candidates are hashed in the background.
 */
export function useThreadDedupe(messages: Message[], ignore: Ignore): DedupeIndex {
  const hashes = useAttachmentHashes();
  const index = useMemo(() => markDuplicates(messages, hashes, ignore), [messages, hashes, ignore]);
  const pending = useMemo(
    () =>
      hashTargets(messages, hashes, ignore)
        .map((target) => target.key)
        .join("\n"),
    [messages, hashes, ignore],
  );
  useEffect(() => {
    if (!pending) return;
    void ensureThreadHashes(messages, desktopAPI() ?? undefined, ignore);
    // `pending` changes exactly when the set of unhashed candidates does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);
  return index;
}

/** Each distinct file once, with how many times it was sent. */
export function useUniqueFiles(messages: Message[], ignore: Ignore): ThreadFile[] {
  const hashes = useAttachmentHashes();
  return useMemo(() => uniqueFilesInMessages(messages, markDuplicates(messages, hashes, ignore), ignore), [messages, hashes, ignore]);
}

const REVEAL_EVENT = "z8l-reveal-attachment";

/** Ask the open thread to scroll to a message and flash one attachment. */
export function revealAttachment(messageID: string, attachmentID: string): void {
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: { messageID, attachmentID } }));
}

export function onRevealAttachment(handler: (messageID: string, attachmentID: string) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ messageID: string; attachmentID: string }>).detail;
    handler(detail.messageID, detail.attachmentID);
  };
  window.addEventListener(REVEAL_EVENT, listener);
  return () => window.removeEventListener(REVEAL_EVENT, listener);
}
