import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import slackIcon from "../assets/slack.png";
import { desktopAPI, type SlackConversation, type SlackSendPayload } from "../desktopApi";
import { personForEmail } from "../format";
import {
  cancelSlackConnect,
  connectSlack,
  disconnectSlack,
  refreshSlackStatus,
  SLACK_PREVIEW_CONVERSATIONS,
  useSlack,
} from "../slackStore";
import { isUiPreviewEnv } from "../uiPreview";
import type { Conversation, Message } from "../types";
import { loadAttachmentDataURL } from "./AttachmentViews";
import type { AppState } from "../store";

const PAD = 12;

function placeSlackPopover(trigger: DOMRect, width: number, height: number) {
  const maxLeft = Math.max(PAD, window.innerWidth - PAD - width);
  const maxTop = Math.max(PAD, window.innerHeight - PAD - height);
  let left = trigger.right - width;
  if (left < PAD) left = trigger.left;
  left = Math.min(Math.max(left, PAD), maxLeft);

  let top = trigger.bottom + 8;
  if (top + height > window.innerHeight - PAD) top = trigger.top - 8 - height;
  top = Math.min(Math.max(top, PAD), maxTop);
  return { left, top };
}

export function SlackHeaderButton({
  conversation,
  messages,
  state,
}: {
  conversation: Conversation;
  messages: Message[];
  state: AppState;
}) {
  const slack = useSlack();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void refreshSlackStatus();
  }, []);

  if (!slack.configured) return null;

  return (
    <>
      <button
        ref={triggerRef}
        className="icon-btn slack-header-btn"
        type="button"
        title="Send to Slack"
        onClick={() => setOpen(true)}
      >
        <img src={slackIcon} alt="" width={18} height={18} />
      </button>
      {open ? (
        <SlackSendPopover
          conversation={conversation}
          messages={messages}
          state={state}
          triggerRef={triggerRef}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function SlackSendPopover({
  conversation,
  messages,
  state,
  triggerRef,
  onClose,
}: {
  conversation: Conversation;
  messages: Message[];
  state: AppState;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const preview = isUiPreviewEnv();
  const [message, setMessage] = useState("");
  const [includeAttachments, setIncludeAttachments] = useState(false);
  const [query, setQuery] = useState("");
  const [conversations, setConversations] = useState<SlackConversation[]>(
    preview ? SLACK_PREVIEW_CONVERSATIONS : [],
  );
  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const popoverRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);

  const visibleMessages = useMemo(
    () =>
      messages
        .filter((item) => !item.isDraft)
        .slice()
        .sort((a, b) => a.sentAt.localeCompare(b.sentAt)),
    [messages],
  );
  const latest = visibleMessages[visibleMessages.length - 1];
  const fromEmail = latest?.from ?? conversation.participantEmails[0] ?? "";
  const fromName = personForEmail(state.people, fromEmail)?.name ?? fromEmail;
  const toEmails = latest?.recipientEmails ?? conversation.participantEmails.filter((e) => e !== fromEmail);

  useLayoutEffect(() => {
    const update = () => {
      const trigger = triggerRef.current;
      const popover = popoverRef.current;
      if (!trigger || !popover) return;
      const next = placeSlackPopover(trigger.getBoundingClientRect(), popover.offsetWidth, popover.offsetHeight);
      setPos((prev) =>
        prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true },
      );
    };
    update();
    const popover = popoverRef.current;
    const ro = new ResizeObserver(update);
    if (popover) ro.observe(popover);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [triggerRef, conversations.length, success, error]);

  useLayoutEffect(() => {
    if (!pos.placed) return;
    const el = fieldRef.current;
    if (!el) return;
    el.focus();
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== el) el.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [pos.placed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (preview) {
      setConversations(
        SLACK_PREVIEW_CONVERSATIONS.filter(
          (channel) =>
            !q || channel.name.toLowerCase().includes(q) || channel.subtitle.toLowerCase().includes(q),
        ),
      );
      setLoading(false);
      return;
    }
    const api = desktopAPI();
    const list = api?.slackListConversations;
    if (!list) return;
    setLoading(true);
    const timer = window.setTimeout(() => {
      void list(query)
        .then((rows) => {
          setConversations(rows);
          setError(null);
        })
        .catch((err: unknown) => {
          setConversations([]);
          setError(err instanceof Error ? err.message : "Could not load Slack conversations.");
        })
        .finally(() => setLoading(false));
    }, q ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [preview, query]);

  const threadAttachments = useMemo(() => {
    const files: { file: Message["attachments"][number]; message: Message }[] = [];
    const seen = new Set<string>();
    for (const item of visibleMessages) {
      for (const file of item.attachments) {
        const key = file.id || `${file.filename}:${file.byteCount}`;
        if (seen.has(key)) continue;
        seen.add(key);
        files.push({ file, message: item });
      }
    }
    return files;
  }, [visibleMessages]);

  const buildPayload = async (channelId: string): Promise<SlackSendPayload> => {
    const emailMessages = visibleMessages.map((item) => ({
      from: personForEmail(state.people, item.from)?.name ?? item.from,
      sentAt: item.sentAt,
      body: item.body || item.htmlBody || "",
    }));
    const attachments: SlackSendPayload["attachments"] = [];
    if (includeAttachments) {
      for (const { file, message: item } of threadAttachments) {
        const dataURL = await loadAttachmentDataURL(file, item);
        if (!dataURL) continue;
        attachments.push({
          filename: file.filename,
          mimeType: file.kind === "image" ? "image/png" : undefined,
          data: dataURL,
        });
      }
    }
    return {
      channelId,
      userMessage: message.trim() || undefined,
      includeAttachments,
      subject: conversation.subject,
      from: fromName,
      to: toEmails,
      messages: emailMessages.length
        ? emailMessages
        : [{ from: fromName, sentAt: conversation.lastMessageAt, body: conversation.subject }],
      attachments,
    };
  };

  const send = async (channel: SlackConversation) => {
    if (sendingId) return;
    setSendingId(channel.id);
    setError(null);
    setSuccess(null);
    try {
      if (preview) {
        await new Promise((resolve) => window.setTimeout(resolve, 450));
        setSuccess(`Sent to ${channel.name}`);
        window.setTimeout(onClose, 900);
        return;
      }
      const api = desktopAPI();
      if (!api?.slackSend) {
        setError("Slack send only works in the z8l desktop app.");
        return;
      }
      const payload = await buildPayload(channel.id);
      await api.slackSend(payload);
      setSuccess(`Sent to ${channel.name}`);
      window.setTimeout(onClose, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send to Slack.");
    } finally {
      setSendingId(null);
    }
  };

  return createPortal(
    <div className="slack-send-root">
      <button className="slack-send-backdrop" type="button" aria-label="Close" onClick={onClose} />
      <div
        ref={popoverRef}
        className={pos.placed ? "slack-send-popover is-placed" : "slack-send-popover"}
        role="dialog"
        aria-modal="true"
        aria-labelledby="slack-send-title"
        style={{ left: pos.left, top: pos.top }}
      >
        <header className="slack-send-head">
          <img src={slackIcon} alt="" width={22} height={22} />
          <div>
            <h2 id="slack-send-title">Send to Slack</h2>
            <p className="slack-send-subject">{conversation.subject || "(no subject)"}</p>
          </div>
          <button className="icon-btn slack-send-close" type="button" aria-label="Close" onClick={onClose}>
            <X size={16} strokeWidth={1.75} />
          </button>
        </header>

        <label className="slack-send-message">
          <textarea
            ref={fieldRef}
            className="settings-text-input"
            value={message}
            disabled={Boolean(sendingId)}
            placeholder="Add a message (optional)"
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>

        <label className="slack-send-option">
          <input
            type="checkbox"
            checked={includeAttachments}
            disabled={Boolean(sendingId) || threadAttachments.length === 0}
            onChange={(e) => setIncludeAttachments(e.target.checked)}
          />
          <span>
            Include email attachments
            {threadAttachments.length === 0 ? (
              <span className="slack-send-option-note">None in this thread</span>
            ) : (
              <span className="slack-send-option-note">
                {threadAttachments.length} file{threadAttachments.length === 1 ? "" : "s"}
              </span>
            )}
          </span>
        </label>

        <div className="slack-send-section-label">Recent conversations</div>
        <label className="slack-send-search">
          <Search size={14} strokeWidth={1.75} aria-hidden />
          <input
            type="search"
            value={query}
            disabled={Boolean(sendingId)}
            placeholder="Search channels and DMs"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>

        {error ? (
          <p className="status-callout is-danger" role="alert">
            {error}
          </p>
        ) : null}
        {success ? <p className="status-callout is-success">{success}</p> : null}

        <div className="slack-send-list">
          {loading && conversations.length === 0 ? (
            <div className="slack-send-empty is-loading">Loading conversations…</div>
          ) : conversations.length === 0 ? (
            <div className="slack-send-empty">
              {query.trim() ? "No matching channels or DMs." : "No recent Slack conversations."}
            </div>
          ) : (
            conversations.map((channel) => (
              <div key={channel.id} className="slack-send-row">
                <span className={`slack-send-kind is-${channel.kind}`} aria-hidden>
                  {channel.kind === "channel" ? "#" : channel.kind === "group" ? "◎" : "@"}
                </span>
                <div className="slack-send-copy">
                  <strong>{channel.name}</strong>
                  <span>{channel.subtitle}</span>
                </div>
                <button
                  className="primary-chip slack-send-btn"
                  type="button"
                  disabled={Boolean(sendingId)}
                  onClick={() => void send(channel)}
                >
                  {sendingId === channel.id ? "Sending…" : "Send"}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function SlackCard() {
  const slack = useSlack();
  const preview = isUiPreviewEnv();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refreshSlackStatus();
  }, []);

  const connect = async () => {
    setError(null);
    try {
      await connectSlack();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect Slack.");
    }
  };

  const disconnect = async () => {
    setError(null);
    try {
      await disconnectSlack();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect Slack.");
    }
  };

  return (
    <div className="integration-card">
      <div className="integration-card-head">
        <img className="integration-mark" src={slackIcon} alt="" width={36} height={36} />
        <div className="integration-card-copy">
          <strong>Slack</strong>
          <span>Send a thread into a channel or DM from the header.</span>
        </div>
        <span className={`integration-status is-${slack.configured ? "connected" : slack.connecting ? "partial" : "off"}`}>
          {slack.configured ? "Connected" : slack.connecting ? "Connecting" : "Off"}
        </span>
      </div>
      {!slack.oauthConfigured && !preview ? (
        <p className="pref-note">
          Add <code>SLACK_CLIENT_ID</code> and <code>SLACK_CLIENT_SECRET</code> to <code>desktop/.env</code>. Register
          redirect URL <code>http://127.0.0.1:53821/slack/oauth</code> on your Slack app.
        </p>
      ) : null}
      {slack.connecting ? (
        <div className="integration-identity">
          <div>
            <strong>Finish connecting in your browser</strong>
            <span>z8l is waiting for Slack OAuth to complete.</span>
          </div>
          <button className="ghost-chip" type="button" onClick={() => cancelSlackConnect()}>
            Cancel
          </button>
        </div>
      ) : slack.configured ? (
        <div className="integration-identity">
          <div>
            <strong>{slack.userName || "Signed in"}</strong>
            <span>{slack.teamName ? `${slack.teamName} workspace` : "Slack workspace"}</span>
          </div>
          <button className="ghost-chip" type="button" onClick={() => void disconnect()}>
            Disconnect
          </button>
        </div>
      ) : (
        <div className="integration-actions">
          <button
            className="primary-chip"
            type="button"
            disabled={!slack.oauthConfigured && !preview}
            onClick={() => void connect()}
          >
            Connect Slack
          </button>
        </div>
      )}
      {error ? <p className="settings-error">{error}</p> : null}
    </div>
  );
}
