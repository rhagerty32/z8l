import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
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
import type { ShortcutBinding } from "../shortcuts";
import { isUiPreviewEnv, slackPreview, slackPreviewOpener, type SlackPreview } from "../uiPreview";
import type { Conversation, Message } from "../types";
import { loadAttachmentDataURL } from "./AttachmentViews";
import { restoreContextMenuFocus } from "./ContextMenu";
import { ShortcutKeys } from "./ShortcutHint";
import type { AppState } from "../store";

const PAD = 12;
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const SEND_BINDING: ShortcutBinding = { key: "enter", meta: true };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const NEWLINE_BINDING: ShortcutBinding = { key: "enter", shift: true };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };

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

function previewChannelId(preview: boolean, seed: SlackPreview): string | null {
  if (!preview) return null;
  const rows = SLACK_PREVIEW_CONVERSATIONS;
  const index =
    seed.mode === "focus" ? Math.min(Math.max(seed.active, 0), Math.max(rows.length - 1, 0)) : 0;
  return rows[index]?.id ?? rows[0]?.id ?? null;
}

function channelButtons(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-slack-channel]")).filter(
    (el) => !el.disabled && el.offsetParent !== null,
  );
}

function optionChips(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-slack-option]")).filter(
    (el) => !el.disabled && el.offsetParent !== null,
  );
}

function dialogFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(
    root.querySelectorAll<HTMLElement>("button, textarea, input, select, a[href]"),
  ).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el.disabled) return false;
    }
    return el.offsetParent !== null;
  });
}

function searchInput(root: HTMLElement | null): HTMLInputElement | null {
  return root?.querySelector<HTMLInputElement>(".slack-send-search input") ?? null;
}

function cycleFocus(
  event: ReactKeyboardEvent,
  items: HTMLButtonElement[],
  onIndex?: (index: number) => void,
) {
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
  if (!items.length) return false;
  const active = event.target instanceof HTMLButtonElement ? items.indexOf(event.target) : -1;
  if (active < 0 && event.target !== event.currentTarget) return false;
  event.preventDefault();
  const last = items.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowRight" || event.key === "ArrowDown"
          ? active < 0
            ? 0
            : (active + 1) % items.length
          : active < 0
            ? last
            : (active - 1 + items.length) % items.length;
  items[next]?.focus();
  onIndex?.(next);
  return true;
}

export function SlackHeaderButton({
  conversation,
  messages,
  state,
}: {
  conversation: Conversation;
  messages: Message[];
  state: Pick<AppState, "people">;
}) {
  const slack = useSlack();
  const previewSeed = useRef(isUiPreviewEnv() ? slackPreview() : null).current;
  const seeded = previewSeed != null && previewSeed.mode !== "off";
  const [open, setOpen] = useState(
    () => previewSeed?.mode === "home" || previewSeed?.mode === "focus" || previewSeed?.mode === "attach",
  );
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void refreshSlackStatus();
  }, []);

  const close = (restore: boolean) => {
    setOpen(false);
    if (!restore) return;
    restoreContextMenuFocus(triggerRef.current ?? slackPreviewOpener(document));
  };

  useLayoutEffect(() => {
    if (previewSeed?.mode !== "return") return;
    restoreContextMenuFocus(triggerRef.current ?? slackPreviewOpener(document));
  }, [previewSeed, slack.configured]);

  if (!slack.configured && !seeded) return null;

  return (
    <>
      <button
        ref={triggerRef}
        className="icon-btn slack-header-btn"
        type="button"
        data-slack-opener=""
        title="Send to Slack"
        aria-label="Send to Slack"
        aria-haspopup="dialog"
        aria-expanded={open}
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
          onClose={close}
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
  state: Pick<AppState, "people">;
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** Esc, Cancel, and a finished send restore the header trigger. */
  onClose: (restore: boolean) => void;
}) {
  const preview = isUiPreviewEnv();
  const previewSeed = useRef<SlackPreview>(preview ? slackPreview() : { mode: "off", active: 0, item: "" }).current;
  const [message, setMessage] = useState("");
  const [includeAttachments, setIncludeAttachments] = useState(previewSeed.mode === "attach");
  const [query, setQuery] = useState("");
  const [conversations, setConversations] = useState<SlackConversation[]>(
    preview ? SLACK_PREVIEW_CONVERSATIONS : [],
  );
  const [selectedId, setSelectedId] = useState<string | null>(() => previewChannelId(preview, previewSeed));
  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const popoverRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const channelsRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);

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
  const selectedChannel = conversations.find((channel) => channel.id === selectedId) ?? conversations[0] ?? null;
  const busy = Boolean(sendingId);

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
  }, [triggerRef, conversations.length, success, error, query]);

  useLayoutEffect(() => {
    if (!pos.placed) return;
    const root = popoverRef.current;
    const rows = channelButtons(channelsRef.current);
    let seeded: HTMLElement | null = null;
    if (previewSeed.mode === "attach" || previewSeed.item === "attach") {
      seeded = root?.querySelector<HTMLElement>("[data-slack-key='attach']") ?? null;
    } else if (previewSeed.item === "cancel" || previewSeed.item === "send") {
      seeded = root?.querySelector<HTMLElement>(`[data-slack-key='${previewSeed.item}']`) ?? null;
    } else if (previewSeed.mode === "focus") {
      const byId = previewSeed.item
        ? rows.find((row) => row.dataset.slackChannel === previewSeed.item || row.dataset.slackKey === previewSeed.item)
        : null;
      seeded = byId ?? rows[Math.min(previewSeed.active, Math.max(rows.length - 1, 0))] ?? null;
    }
    const el = seeded ?? fieldRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== el) el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [pos.placed, previewSeed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    const q = query.trim().toLowerCase();
    if (preview) {
      const rows = SLACK_PREVIEW_CONVERSATIONS.filter(
        (channel) =>
          !q || channel.name.toLowerCase().includes(q) || channel.subtitle.toLowerCase().includes(q),
      );
      setConversations(rows);
      setSelectedId((prev) => (prev && rows.some((row) => row.id === prev) ? prev : rows[0]?.id ?? null));
      if (rows.length) setError(null);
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
          setSelectedId((prev) => (prev && rows.some((row) => row.id === prev) ? prev : rows[0]?.id ?? null));
          setError(null);
        })
        .catch((err: unknown) => {
          setConversations([]);
          setSelectedId(null);
          setError(err instanceof Error ? err.message : "Could not load Slack conversations.");
        })
        .finally(() => setLoading(false));
    }, q ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [preview, query]);

  useEffect(() => {
    if (!selectedId) return;
    const row = channelsRef.current?.querySelector<HTMLElement>(`[data-slack-channel="${CSS.escape(selectedId)}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [selectedId, conversations]);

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
    if (sending.current || sendingId) return;
    sending.current = true;
    setSendingId(channel.id);
    setSelectedId(channel.id);
    setError(null);
    setSuccess(null);
    try {
      if (preview) {
        await new Promise((resolve) => window.setTimeout(resolve, 450));
        setSuccess(`Sent to ${channel.name}`);
        window.setTimeout(() => onClose(true), 900);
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
      window.setTimeout(() => onClose(true), 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send to Slack.");
    } finally {
      sending.current = false;
      setSendingId(null);
    }
  };

  const sendSelected = () => {
    if (sending.current || busy) return;
    if (!selectedChannel) {
      setSuccess(null);
      setError(query.trim() ? "No matching channel or DM." : "Pick a channel or DM first.");
      return;
    }
    void send(selectedChannel);
  };

  const focusSearch = () => {
    searchInput(popoverRef.current)?.focus();
  };

  const moveSelection = (delta: number) => {
    if (!conversations.length) return;
    const current = conversations.findIndex((row) => row.id === selectedId);
    const next =
      current < 0
        ? delta > 0
          ? 0
          : conversations.length - 1
        : (current + delta + conversations.length) % conversations.length;
    setSelectedId(conversations[next]?.id ?? null);
  };

  const onModalKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Tab") {
      const items = dialogFocusables(popoverRef.current);
      if (!items.length) return;
      event.preventDefault();
      const current = document.activeElement instanceof HTMLElement ? items.indexOf(document.activeElement) : -1;
      const next = event.shiftKey
        ? current <= 0
          ? items.length - 1
          : current - 1
        : current < 0 || current === items.length - 1
          ? 0
          : current + 1;
      items[next]?.focus();
      return;
    }
    if (event.key === "Enter" && event.metaKey) {
      event.preventDefault();
      sendSelected();
    }
  };

  const onMessageKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Enter" && event.shiftKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      sendSelected();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const chips = optionChips(optionsRef.current);
      if (chips.length) {
        chips[0]?.focus();
        return;
      }
      focusSearch();
    }
  };

  const onOptionsKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      const chips = optionChips(optionsRef.current);
      const active = event.target instanceof HTMLButtonElement ? chips.indexOf(event.target) : -1;
      if (active === chips.length - 1 || active < 0) {
        event.preventDefault();
        focusSearch();
        return;
      }
    }
    if (event.key === "ArrowUp") {
      const chips = optionChips(optionsRef.current);
      const active = event.target instanceof HTMLButtonElement ? chips.indexOf(event.target) : -1;
      if (active <= 0) {
        event.preventDefault();
        fieldRef.current?.focus();
        return;
      }
    }
    cycleFocus(event, optionChips(optionsRef.current));
  };

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      sendSelected();
      return;
    }
    if (event.key === "ArrowDown") {
      if (!conversations.length) return;
      event.preventDefault();
      moveSelection(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const current = conversations.findIndex((row) => row.id === selectedId);
      if (current > 0) {
        setSelectedId(conversations[current - 1]?.id ?? null);
        return;
      }
      const chips = optionChips(optionsRef.current);
      if (chips.length) chips[chips.length - 1]?.focus();
      else fieldRef.current?.focus();
    }
  };

  const onChannelsKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Enter" && !event.metaKey) {
      const rows = channelButtons(channelsRef.current);
      const active = event.target instanceof HTMLButtonElement ? rows.indexOf(event.target) : -1;
      const channel = active >= 0 ? conversations[active] : selectedChannel;
      if (!channel) return;
      event.preventDefault();
      void send(channel);
      return;
    }
    if (event.key === "ArrowUp") {
      const rows = channelButtons(channelsRef.current);
      const active = event.target instanceof HTMLButtonElement ? rows.indexOf(event.target) : -1;
      if (active <= 0) {
        event.preventDefault();
        const search = popoverRef.current?.querySelector<HTMLInputElement>(".slack-send-search input");
        search?.focus();
        return;
      }
    }
    cycleFocus(event, channelButtons(channelsRef.current), (index) => {
      setSelectedId(conversations[index]?.id ?? null);
    });
  };

  const attachmentNote =
    threadAttachments.length === 0
      ? "None in this thread"
      : `${threadAttachments.length} file${threadAttachments.length === 1 ? "" : "s"}`;

  return createPortal(
    <div className="slack-send-root">
      <button className="slack-send-backdrop" type="button" tabIndex={-1} aria-label="Close" onClick={() => onClose(true)} />
      <div
        ref={popoverRef}
        className={pos.placed ? "slack-send-popover is-placed" : "slack-send-popover"}
        role="dialog"
        aria-modal="true"
        aria-labelledby="slack-send-title"
        style={{ left: pos.left, top: pos.top }}
        onKeyDown={onModalKeyDown}
      >
        <header className="slack-send-head">
          <img src={slackIcon} alt="" width={22} height={22} />
          <div className="slack-send-head-copy">
            <span className="slack-send-kicker">Plugin</span>
            <h2 id="slack-send-title">Send to Slack</h2>
            <p>{conversation.subject || "(no subject)"}</p>
          </div>
        </header>

        {threadAttachments.length === 0 ? (
          <div className="slack-send-callout is-warn" role="status">
            <strong>Attachments</strong>
            <span>No files in this thread to attach.</span>
          </div>
        ) : null}

        <div className="slack-send-well">
          <label className="slack-send-field">
            <span>Message</span>
            <textarea
              ref={fieldRef}
              value={message}
              disabled={busy}
              placeholder="Add a note (optional)"
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={onMessageKeyDown}
            />
          </label>
          <div
            ref={optionsRef}
            className="slack-send-chip-row"
            role="group"
            aria-label="Send options"
            onKeyDown={onOptionsKeyDown}
          >
            <button
              className={includeAttachments ? "slack-send-chip is-on" : "slack-send-chip"}
              type="button"
              role="switch"
              aria-checked={includeAttachments}
              data-slack-option=""
              data-slack-key="attach"
              disabled={busy || threadAttachments.length === 0}
              onClick={() => setIncludeAttachments((on) => !on)}
            >
              Include attachments
              <span className="slack-send-chip-note">{attachmentNote}</span>
            </button>
          </div>
          <p className="slack-send-hint">
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              or
              <ShortcutKeys binding={SEND_BINDING} />
              send
            </span>
            <span>
              <ShortcutKeys binding={NEWLINE_BINDING} />
              newline
            </span>
          </p>
        </div>

        <div className="slack-send-well slack-send-channels">
          <div className="slack-send-kicker">Channels</div>
          <label className="slack-send-search">
            <Search size={14} strokeWidth={1.75} aria-hidden />
            <input
              type="search"
              value={query}
              disabled={busy}
              placeholder="Search channels and DMs"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={conversations.length > 0}
              aria-controls="slack-send-list"
              aria-activedescendant={selectedId ? `slack-channel-${selectedId}` : undefined}
              aria-label="Search channels and DMs"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKeyDown}
            />
          </label>
          <div
            ref={channelsRef}
            id="slack-send-list"
            className="slack-send-list"
            role="listbox"
            aria-label="Slack conversations"
            aria-busy={loading || undefined}
            onKeyDown={onChannelsKeyDown}
          >
            {loading && conversations.length === 0 ? (
              <div className="slack-send-empty is-loading" role="status">
                <strong>Loading conversations</strong>
                <span>Checking recent channels and direct messages.</span>
              </div>
            ) : conversations.length === 0 ? (
              <div className="slack-send-empty" role="status">
                <strong>{query.trim() ? "No matches" : "No conversations"}</strong>
                <span>
                  {query.trim()
                    ? `Nothing for “${query.trim()}”. Try a channel or a person.`
                    : "Recent channels and direct messages will show up here."}
                </span>
              </div>
            ) : (
              conversations.map((channel) => (
                <button
                  key={channel.id}
                  id={`slack-channel-${channel.id}`}
                  className={
                    selectedChannel?.id === channel.id ? "slack-send-row is-selected" : "slack-send-row"
                  }
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={selectedChannel?.id === channel.id}
                  data-slack-channel={channel.id}
                  data-slack-key={channel.id}
                  disabled={busy}
                  onMouseEnter={() => {
                    if (!busy) setSelectedId(channel.id);
                  }}
                  onClick={() => {
                    setSelectedId(channel.id);
                    void send(channel);
                  }}
                >
                  <span className={`slack-send-kind is-${channel.kind}`} aria-hidden>
                    {channel.kind === "channel" ? "#" : channel.kind === "group" ? "◎" : "@"}
                  </span>
                  <div className="slack-send-copy">
                    <strong>{channel.name}</strong>
                    <span>{channel.subtitle}</span>
                  </div>
                  {sendingId === channel.id ? <span className="slack-send-row-status">Sending…</span> : null}
                </button>
              ))
            )}
          </div>
          <p className="slack-send-hint">
            <span>
              <ShortcutKeys binding={UP_BINDING} />
              <ShortcutKeys binding={DOWN_BINDING} />
              move
            </span>
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              send
            </span>
            <span>
              <ShortcutKeys binding={ESCAPE_BINDING} />
              close
            </span>
          </p>
        </div>

        {error ? (
          <div className="slack-send-callout is-error" role="alert">
            <strong>Could not send</strong>
            <span>{error}</span>
          </div>
        ) : null}
        {success ? (
          <div className="slack-send-callout is-ok" role="status">
            <strong>Sent</strong>
            <span>{success}</span>
          </div>
        ) : null}

        <footer className="slack-send-actions">
          <button className="ghost-chip" type="button" data-slack-key="cancel" disabled={busy} onClick={() => onClose(true)}>
            Cancel
            <ShortcutKeys binding={ESCAPE_BINDING} />
          </button>
          <button
            className="primary-chip"
            type="button"
            data-slack-key="send"
            disabled={busy}
            aria-label={selectedChannel ? `Send to ${selectedChannel.name}` : "Send"}
            onClick={sendSelected}
          >
            {busy ? "Sending…" : "Send"}
            {busy ? null : <ShortcutKeys binding={SEND_BINDING} />}
          </button>
        </footer>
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

  const tone = slack.configured ? "connected" : slack.connecting ? "partial" : "off";
  const statusLabel = slack.configured ? "Connected" : slack.connecting ? "Connecting" : "Off";

  return (
    <div className="plugin-settings-well">
      <section className="plugin-settings-section">
        <div className="plugin-settings-section-head is-split">
          <img className="plugin-mark" src={slackIcon} alt="" width={28} height={28} />
          <div>
            <span className="plugin-settings-kicker">Slack</span>
            <span className="plugin-settings-note">Send a thread into a channel or DM from the header.</span>
          </div>
          <span className={`plugin-status-chip is-${tone}`}>{statusLabel}</span>
        </div>
        {!slack.oauthConfigured && !preview ? (
          <p className="plugin-note">
            Add <code>SLACK_CLIENT_ID</code> and <code>SLACK_CLIENT_SECRET</code> to <code>desktop/.env</code>. Register
            redirect URL <code>http://127.0.0.1:53821/slack/oauth</code> on your Slack app.
          </p>
        ) : null}
        {slack.connecting ? (
          <div className="plugin-identity">
            <div>
              <strong>Finish connecting in your browser</strong>
              <span>z8l is waiting for Slack OAuth to complete.</span>
            </div>
            <button className="ghost-chip" type="button" onClick={() => cancelSlackConnect()}>
              Cancel
            </button>
          </div>
        ) : slack.configured ? (
          <div className="plugin-identity">
            <div>
              <strong>{slack.userName || "Signed in"}</strong>
              <span>{slack.teamName ? `${slack.teamName} workspace` : "Slack workspace"}</span>
            </div>
            <button className="ghost-chip" type="button" onClick={() => void disconnect()}>
              Disconnect
            </button>
          </div>
        ) : (
          <div className="plugin-identity">
            <div>
              <strong>Not connected</strong>
              <span>Connect Slack to send a thread from the header.</span>
            </div>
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
      </section>
    </div>
  );
}
