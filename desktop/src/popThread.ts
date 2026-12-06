import { desktopAPI } from "./desktopApi";

/** Conversation id when this window was opened as a thread pop-out. */
export function popThreadQuery(): string | null {
  if (typeof window === "undefined") return null;
  const id = new URLSearchParams(window.location.search).get("pop")?.trim();
  return id || null;
}

/** Open the thread in a window that has no sidebar or inbox list. */
export function popOutThread(conversationID: string) {
  const id = conversationID.trim();
  if (!id) return;
  void desktopAPI()?.popThread?.(id);
}
