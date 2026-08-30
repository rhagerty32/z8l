import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { desktopAPI } from "../desktopApi";
import { emailHtmlForBubble, looksLikeHtml } from "../emailHtml";
import { editorPlainText } from "../editorSettings";
import { bytes, conversationTitle, dateSeparator, messageTime } from "../format";
import { Icon } from "../icons";
import { assembleReply, buildDraftPrompt } from "../replyDraft";
import { actions, type AppState } from "../store";
import type { Conversation, Message, Person } from "../types";
import { Avatar, AvatarStack } from "./Avatar";
import { Composer } from "./Composer";
import { SuggestedReplyBubble } from "./SuggestedReplyBubble";

export function Thread({ state, conversation }: { state: AppState; conversation: Conversation }) {
  const selfEmails = new Set(state.account ? [state.account.email.toLowerCase()] : []);
  const title = conversationTitle(conversation, state.people, selfEmails);
  const others = conversation.participantEmails
    .filter((e) => !selfEmails.has(e))
    .map((e) => state.people[e])
    .filter((p): p is Person => Boolean(p));
  const messages = state.messages[conversation.id] ?? [];
  const draft = state.draftByThread[conversation.id] ?? "";
  const scroller = useRef<HTMLDivElement>(null);
  const [suggestedHTML, setSuggestedHTML] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [conversation.id, messages.length, suggestedHTML, suggesting]);

  useEffect(() => {
    setSuggestedHTML(null);
    setSuggesting(false);
    setDismissed(false);
    setDraftError(null);
  }, [conversation.id]);

  useEffect(() => {
    if (!state.draftReplyAvailable || dismissed) return;
    if (editorPlainText(draft)) return;
    const last = messages.at(-1);
    if (!last || selfEmails.has(last.from.toLowerCase())) {
      setSuggestedHTML(null);
      setSuggesting(false);
      return;
    }
    if (messages.some((message) => message.isPartial)) return;
    let cancelled = false;
    setSuggesting(true);
    setSuggestedHTML(null);
    void generateReply(state, conversation, messages, "")
      .then((html) => {
        if (!cancelled) setSuggestedHTML(html);
      })
      .catch(() => {
        if (!cancelled) setSuggestedHTML(null);
      })
      .finally(() => {
        if (!cancelled) setSuggesting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    conversation.id,
    conversation.subject,
    messages.length,
    messages.at(-1)?.id,
    state.draftReplyAvailable,
    dismissed,
  ]);

  const showsSuggestion =
    state.draftReplyAvailable &&
    !dismissed &&
    !editorPlainText(draft) &&
    Boolean(messages.at(-1) && !selfEmails.has(messages.at(-1)!.from.toLowerCase())) &&
    (suggesting || Boolean(suggestedHTML));

  const runDraft = async () => {
    if (drafting) return;
    setDrafting(true);
    setDraftError(null);
    try {
      const html = await generateReply(state, conversation, messages, draft);
      actions().setThreadDraft(conversation.id, html);
      setDismissed(true);
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "Couldn’t draft a reply.");
    } finally {
      setDrafting(false);
    }
  };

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
                person={state.people[message.from.toLowerCase()] ?? state.people[message.from]}
                outgoing={message.from.toLowerCase() === state.account?.email.toLowerCase()}
                grouped={grouped}
              />
            </div>
          );
        })}
        {showsSuggestion ? (
          <SuggestedReplyBubble
            html={suggestedHTML}
            isLoading={suggesting}
            onAccept={() => {
              if (!suggestedHTML) return;
              actions().setThreadDraft(conversation.id, suggestedHTML);
              setDismissed(true);
            }}
            onDismiss={() => setDismissed(true)}
          />
        ) : null}
      </div>
      {draftError ? <div className="draft-reply-error">{draftError}</div> : null}
      <Composer
        placeholder={replyPlaceholder(others)}
        value={draft}
        onChange={(value) => actions().setThreadDraft(conversation.id, value)}
        onSend={() => actions().sendReply(conversation.id)}
        onDraftReply={() => void runDraft()}
        isDraftingReply={drafting}
        draftReplyEnabled={state.draftReplyAvailable}
        draftReplyHelp={state.draftReplyHelp}
      />
    </section>
  );
}

async function generateReply(
  state: AppState,
  conversation: Conversation,
  messages: Message[],
  notes: string,
) {
  const built = buildDraftPrompt({
    subject: conversation.subject,
    messages,
    people: state.people,
    selfEmails: new Set(state.account ? [state.account.email.toLowerCase()] : []),
    notes,
  });
  if (!built) throw new Error("Open a thread with messages before drafting a reply.");
  const api = desktopAPI();
  if (!api?.draftReply) throw new Error("Apple Intelligence needs the Electron app.");
  const reply = await api.draftReply(built.prompt);
  const html = assembleReply(reply, built.addressAs, built.lastWasThanks);
  if (!editorPlainText(html)) throw new Error("Apple Intelligence returned an empty draft.");
  return html;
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
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(who.name);

  return (
    <div className={["bubble-row", outgoing ? "is-out" : "is-in", grouped ? "is-grouped" : ""].join(" ")}>
      <div className="bubble-avatar">{grouped ? null : <Avatar person={who} size={28} />}</div>
      <div className="bubble-col">
        {grouped ? null : (
          <div className="bubble-meta">
            {renaming && !outgoing ? (
              <input
                className="name-rename"
                value={nameDraft}
                autoFocus
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={() => {
                  actions().renamePerson(message.from, nameDraft);
                  setRenaming(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    actions().renamePerson(message.from, nameDraft);
                    setRenaming(false);
                  }
                  if (e.key === "Escape") setRenaming(false);
                }}
              />
            ) : (
              <strong
                title={outgoing ? "You" : "Double-click to edit name"}
                onDoubleClick={() => {
                  if (outgoing) return;
                  setNameDraft(who.name);
                  setRenaming(true);
                }}
              >
                {who.name}
              </strong>
            )}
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
