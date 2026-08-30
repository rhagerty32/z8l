import { useEffect, useLayoutEffect, useRef } from "react";
import { emailHtmlForBubble, looksLikeHtml } from "../emailHtml";
import { editorPlainText } from "../editorSettings";
import { bytes, conversationTitle, dateSeparator, messageTime } from "../format";
import { Icon } from "../icons";
import { actions, type AppState } from "../store";
import type { Conversation, Message, Person } from "../types";
import { Avatar, AvatarStack } from "./Avatar";
import { Composer } from "./Composer";

export function Thread({ state, conversation }: { state: AppState; conversation: Conversation }) {
  const selfEmails = new Set(state.account ? [state.account.email] : []);
  const title = conversationTitle(conversation, state.people, selfEmails);
  const others = conversation.participantEmails
    .filter((e) => !selfEmails.has(e))
    .map((e) => state.people[e])
    .filter((p): p is Person => Boolean(p));
  const messages = state.messages[conversation.id] ?? [];
  const draft = state.draftByThread[conversation.id] ?? "";
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [conversation.id, messages.length]);

  return (
    <section className="thread-pane">
      <header className="thread-header">
        <div className="thread-heading">
          <h2>{title}</h2>
          <div className="thread-people">
            <AvatarStack people={others} />
            <span>{others.map((p) => p.name).join(", ") || "Just you"}</span>
          </div>
        </div>
        <div className="thread-actions">
          <button
            className={conversation.pinnedAt ? "icon-btn is-on" : "icon-btn"}
            type="button"
            title={conversation.pinnedAt ? "Unpin" : "Pin"}
            onClick={() => actions().togglePin(conversation.id)}
          >
            <Icon name="pin" />
          </button>
          <button className="ghost-chip" type="button" onClick={() => actions().archive(conversation.id)}>
            Archive
          </button>
        </div>
      </header>
      <div ref={scroller} className="thread-scroll">
        {messages.map((message, i) => {
          const prev = messages[i - 1];
          const showDate = !prev || !sameDay(prev.sentAt, message.sentAt);
          const grouped = Boolean(
            prev &&
              prev.from === message.from &&
              !showDate &&
              new Date(message.sentAt).getTime() - new Date(prev.sentAt).getTime() < 5 * 60 * 1000,
          );
          return (
            <div key={message.id}>
              {showDate ? <div className="date-sep">{dateSeparator(message.sentAt)}</div> : null}
              <Bubble
                message={message}
                person={state.people[message.from]}
                outgoing={message.from === state.account?.email}
                grouped={grouped}
              />
            </div>
          );
        })}
      </div>
      <Composer
        placeholder={replyPlaceholder(others)}
        value={draft}
        onChange={(value) => actions().setThreadDraft(conversation.id, value)}
        onSend={() => actions().sendReply(conversation.id)}
      />
    </section>
  );
}

function Bubble({
  message,
  person,
  outgoing,
  grouped,
}: {
  message: Message;
  person: Person | undefined;
  outgoing: boolean;
  grouped: boolean;
}) {
  const who: Person = person ?? {
    name: message.from,
    email: message.from,
    initials: "?",
    color: "gray",
  };
  return (
    <div className={["bubble-row", outgoing ? "is-out" : "is-in", grouped ? "is-grouped" : ""].join(" ")}>
      <div className="bubble-avatar">{grouped ? null : <Avatar person={who} size={28} />}</div>
      <div className="bubble-col">
        {grouped ? null : (
          <div className="bubble-meta">
            <strong>{who.name}</strong>
            <time>{messageTime(message.sentAt)}</time>
          </div>
        )}
        <div className="bubble">
          <MessageBody message={message} />
          {message.attachments.length > 0 ? (
            <div className="attach-list">
              {message.attachments.map((file) => (
                <span key={file.id} className="attach">
                  <Icon name="paperclip" size={13} />
                  {file.filename}
                  <em>{bytes(file.byteCount)}</em>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function MessageBody({ message }: { message: Message }) {
  const rawHtml = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  const safe = rawHtml ? emailHtmlForBubble(rawHtml) : "";
  if (safe) return <HtmlBody html={safe} />;
  const plain = (looksLikeHtml(message.body) ? editorPlainText(message.body) : message.body).trim();
  if (!plain) return null;
  return (
    <div className="bubble-body is-plain">
      <p>{plain}</p>
    </div>
  );
}

function HtmlBody({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    for (const img of [...root.querySelectorAll("img")]) {
      const drop = () => img.remove();
      img.addEventListener("error", drop);
      if (img.complete && img.naturalWidth === 0) drop();
    }
  }, [html]);
  return <div ref={ref} className="bubble-body is-html" dangerouslySetInnerHTML={{ __html: html }} />;
}

function replyPlaceholder(others: Person[]): string {
  if (others.length === 0) return "Reply…";
  if (others.length === 1) return `Reply to ${others[0].name}…`;
  return `Reply to ${others[0].name} and ${others.length - 1} other${others.length === 2 ? "" : "s"}…`;
}

function sameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}
