import { useMemo } from "react";
import { MailMinus } from "lucide-react";
import { runUnsubscribe, useUnsubscribeState } from "../unsubscribe";
import { unsubscribeHint, unsubscribeTarget } from "../unsubscribeLinks";
import type { AppState } from "../store";
import type { Conversation, Message } from "../types";

/** A quiet strip under the thread header when the sender offers a way out of the list. */
export function UnsubscribeBar({
  conversation,
  messages,
  state,
}: {
  conversation: Conversation;
  messages: Message[];
  state: Pick<AppState, "people" | "google">;
}) {
  const target = useMemo(
    () => unsubscribeTarget(messages, state.people, state.google?.email),
    [messages, state.people, state.google?.email],
  );
  const { done, busy } = useUnsubscribeState(target?.senderEmail);
  if (!target || conversation.mailbox === "sent" || conversation.mailbox === "drafts") return null;

  return (
    <div className={done ? "unsub-bar is-done" : "unsub-bar"} role="region" aria-label="Mailing list" data-unsubscribe-bar="">
      <MailMinus size={14} strokeWidth={1.75} aria-hidden />
      <div className="unsub-copy">
        <span className="unsub-title">{done ? `Unsubscribed from ${target.sender}` : `Mailing list from ${target.sender}`}</span>
        <span className="unsub-hint">{done ? "They may take a few days to stop." : unsubscribeHint(target)}</span>
      </div>
      {done ? null : (
        <button
          type="button"
          className="unsub-btn"
          data-thread-action="unsubscribe"
          disabled={busy}
          onClick={() => void runUnsubscribe(target, conversation.id)}
        >
          {busy ? "Unsubscribing…" : "Unsubscribe"}
        </button>
      )}
    </div>
  );
}
