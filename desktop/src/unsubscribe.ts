import { useSyncExternalStore } from "react";
import { pushActionToast } from "./actionToast";
import { desktopAPI } from "./desktopApi";
import type { UnsubscribeTarget } from "./unsubscribeLinks";

const KEY = "z8l.unsubscribed";
const listeners = new Set<() => void>();
let busy = new Set<string>();
let cached: Record<string, number> | null = null;

function read(): Record<string, number> {
  if (cached) return cached;
  try {
    cached = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, number>;
  } catch {
    cached = {};
  }
  return cached;
}

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let snapshot = { done: read(), busy };

function refresh() {
  snapshot = { done: { ...read() }, busy: new Set(busy) };
  emit();
}

/** Which senders were unsubscribed from here, and which request is running. */
export function useUnsubscribeState(senderEmail: string | undefined): { done: boolean; busy: boolean } {
  const state = useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
  const key = senderEmail?.toLowerCase() ?? "";
  return { done: Boolean(key && state.done[key]), busy: Boolean(key && state.busy.has(key)) };
}

/** Run the unsubscribe in the main process and report the outcome in a toast. */
export async function runUnsubscribe(target: UnsubscribeTarget, conversationID: string): Promise<boolean> {
  const api = desktopAPI();
  const key = target.senderEmail.toLowerCase();
  if (!api?.unsubscribe) {
    pushActionToast({ verb: "Unsubscribe needs the desktop app", undoable: false });
    return false;
  }
  if (busy.has(key)) return false;
  busy = new Set(busy).add(key);
  refresh();
  try {
    const result = await api.unsubscribe({
      conversationID,
      messageID: target.messageID,
      bodyLink: target.bodyLink,
    });
    if (result.ok) {
      // Opening a page in the browser is not proof the sender removed us. Only one-click and mailto count as done.
      if (result.method !== "browser") {
        cached = { ...read(), [key]: Date.now() };
        try {
          localStorage.setItem(KEY, JSON.stringify(cached));
        } catch {
          /* private mode: the toast still tells the user */
        }
      }
      pushActionToast({ verb: result.message, undoable: false });
      return true;
    }
    pushActionToast({ verb: result.canceled ? result.message : `Could not unsubscribe. ${result.message}`, undoable: false });
    return false;
  } catch (error) {
    pushActionToast({
      verb: `Could not unsubscribe. ${error instanceof Error ? error.message : "Try again."}`,
      undoable: false,
    });
    return false;
  } finally {
    busy = new Set(busy);
    busy.delete(key);
    refresh();
  }
}
