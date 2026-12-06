import { useState } from "react";
import { createPortal } from "react-dom";
import { AtSign, EyeClosed, Link2, Type, Users } from "lucide-react";
import {
  copyLatestMessageLink,
  copyMessageLink,
  copyText,
  copyThreadLink,
  recipientEmailsForCopy,
  senderEmailForCopy,
} from "../copyLinks";
import { canCopyThreadLink, MESSAGE_LINK_NOTE, THREAD_LINK_NOTE } from "../mailLinks";
import type { Conversation, Message } from "../types";
import { MenuDivider, MenuItem } from "./ContextMenu";

const LINK_NOTE = `${THREAD_LINK_NOTE} ${MESSAGE_LINK_NOTE}`;

function LinkNote() {
  const [tip, setTip] = useState<{ left: number; top: number; above: boolean } | null>(null);

  const show = (event: { currentTarget: HTMLElement }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const above = rect.top > 96;
    setTip({
      left: Math.min(Math.max(12, rect.left + rect.width / 2), window.innerWidth - 12),
      top: above ? rect.top - 6 : rect.bottom + 6,
      above,
    });
  };

  return (
    <span
      className="menu-note-eye"
      aria-label={LINK_NOTE}
      onPointerEnter={show}
      onPointerLeave={() => setTip(null)}
      onMouseDown={(event) => event.preventDefault()}
    >
      <EyeClosed size={13} strokeWidth={1.75} aria-hidden />
      {tip
        ? createPortal(
            <span
              className={tip.above ? "menu-note-tip is-above" : "menu-note-tip"}
              role="tooltip"
              style={{ left: tip.left, top: tip.top }}
            >
              {LINK_NOTE}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}

/** Thread and message link actions for a menu. `message` is one message, or null for "the newest message in the thread". */
export function CopyLinkItems({
  conversation,
  messages,
  message,
  selfEmails,
  details = false,
  onDone,
}: {
  conversation: Conversation;
  messages: Message[];
  message: Message | null;
  /** Your addresses, so "sender" prefers someone else on the thread. */
  selfEmails?: Set<string>;
  /** Subject, sender, and recipients. The link button and message menu stay links-only. */
  details?: boolean;
  onDone: () => void;
}) {
  const run = (fn: () => Promise<boolean>) => {
    onDone();
    void fn();
  };
  const threadOK = canCopyThreadLink(conversation);
  const self = selfEmails ?? new Set<string>();
  const subject = conversation.subject.trim();
  const title = conversation.localTitle?.trim() ?? "";
  const sender = details ? senderEmailForCopy(conversation, messages, self, message) : null;
  const recipients = details ? recipientEmailsForCopy(conversation, messages, self, message) : [];
  const showTitle = Boolean(title && title !== subject);
  return (
    <>
      <MenuItem
        icon={<Link2 size={14} strokeWidth={1.75} />}
        hint={<LinkNote />}
        disabled={!threadOK}
        onClick={() => run(() => copyThreadLink(conversation))}
      >
        Copy thread link
      </MenuItem>
      <MenuItem
        icon={<Link2 size={14} strokeWidth={1.75} />}
        hint={<LinkNote />}
        disabled={messages.length === 0}
        onClick={() =>
          run(() => (message ? copyMessageLink(conversation.id, message) : copyLatestMessageLink(conversation.id, messages)))
        }
      >
        {message ? "Copy message link" : "Copy link to latest message"}
      </MenuItem>
      {details && (subject || showTitle || sender || recipients.length) ? (
        <>
          <MenuDivider />
          {subject ? (
            <MenuItem icon={<Type size={14} strokeWidth={1.75} />} onClick={() => run(() => copyText(subject, "subject"))}>
              Copy subject
            </MenuItem>
          ) : null}
          {showTitle ? (
            <MenuItem icon={<Type size={14} strokeWidth={1.75} />} onClick={() => run(() => copyText(title, "title"))}>
              Copy title
            </MenuItem>
          ) : null}
          {sender ? (
            <MenuItem icon={<AtSign size={14} strokeWidth={1.75} />} onClick={() => run(() => copyText(sender, "sender email"))}>
              Copy sender email
            </MenuItem>
          ) : null}
          {recipients.length ? (
            <MenuItem
              icon={<Users size={14} strokeWidth={1.75} />}
              onClick={() => run(() => copyText(recipients.join(", "), "recipients"))}
            >
              Copy recipients
            </MenuItem>
          ) : null}
        </>
      ) : null}
    </>
  );
}
