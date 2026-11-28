import { pushActionToast } from "./actionToast.ts";
import { desktopAPI } from "./desktopApi.ts";
import { canCopyThreadLink, latestLinkableMessage, messageLink, threadLink } from "./mailLinks.ts";
import type { Conversation, Message } from "./types";

/** Session cache for ids fetched lazily, so a second copy never spends quota. Keyed by message id. */
const fetched = new Map<string, string>();

async function write(url: string, label: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    pushActionToast({ verb: `Copied ${label}`, undoable: false });
    return true;
  } catch {
    pushActionToast({ verb: `Could not copy ${label}`, undoable: false, tone: "error" });
    return false;
  }
}

export function copyThreadLink(conversation: Conversation | undefined | null): Promise<boolean> {
  const url = conversation && canCopyThreadLink(conversation) ? threadLink(conversation.gmailThreadID) : null;
  if (!url) {
    pushActionToast({ verb: "No Gmail link for this thread", undoable: false, tone: "error" });
    return Promise.resolve(false);
  }
  return write(url, "thread link");
}

/** The Message-ID is stored by the metadata sync. A message without one costs a single 20-unit fetch, once. */
export async function copyMessageLink(conversationID: string, message: Message | null | undefined): Promise<boolean> {
  if (!message) {
    pushActionToast({ verb: "No message to link", undoable: false, tone: "error" });
    return false;
  }
  let id: string | null | undefined = message.rfcMessageID ?? fetched.get(message.id);
  if (!id) {
    try {
      id = (await desktopAPI()?.messageRfcID?.(conversationID, message.id)) ?? null;
    } catch {
      id = null;
    }
    if (id) fetched.set(message.id, id);
  }
  const url = messageLink(id);
  if (!url) {
    pushActionToast({ verb: "No message link available yet", undoable: false, tone: "error" });
    return false;
  }
  return write(url, "message link");
}

export function copyLatestMessageLink(conversationID: string, messages: Message[]): Promise<boolean> {
  return copyMessageLink(conversationID, latestLinkableMessage(messages));
}
