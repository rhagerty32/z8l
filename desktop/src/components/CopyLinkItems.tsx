import { Link2 } from "lucide-react";
import { copyLatestMessageLink, copyMessageLink, copyThreadLink } from "../copyLinks";
import { canCopyThreadLink, MESSAGE_LINK_NOTE, THREAD_LINK_NOTE } from "../mailLinks";
import { getBinding } from "../shortcuts";
import type { Conversation, Message } from "../types";
import { MenuItem } from "./ContextMenu";

/** Thread and message link actions for a menu. `message` is one message, or null for "the newest message in the thread". */
export function CopyLinkItems({
  conversation,
  messages,
  message,
  onDone,
}: {
  conversation: Conversation;
  messages: Message[];
  message: Message | null;
  onDone: () => void;
}) {
  const run = (fn: () => Promise<boolean>) => {
    onDone();
    void fn();
  };
  const threadOK = canCopyThreadLink(conversation);
  return (
    <>
      <MenuItem
        icon={<Link2 size={14} strokeWidth={1.75} />}
        shortcut={getBinding("copyThreadLink")}
        disabled={!threadOK}
        onClick={() => run(() => copyThreadLink(conversation))}
      >
        Copy thread link
      </MenuItem>
      <MenuItem
        icon={<Link2 size={14} strokeWidth={1.75} />}
        disabled={messages.length === 0}
        onClick={() =>
          run(() => (message ? copyMessageLink(conversation.id, message) : copyLatestMessageLink(conversation.id, messages)))
        }
      >
        {message ? "Copy message link" : "Copy link to latest message"}
      </MenuItem>
      <div className="menu-note" data-copy-link-note="">
        {THREAD_LINK_NOTE} {MESSAGE_LINK_NOTE}
      </div>
    </>
  );
}
