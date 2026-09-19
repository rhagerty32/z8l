import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import grokBotIcon from "../assets/grokbot.png";
import { desktopAPI } from "../desktopApi";
import {
  GROK_BOT_DEFAULT_PROMPT,
  GROK_BOT_PROMPT_EXAMPLES,
  grokBotConfigured,
  grokBotReady,
  resolveGrokBotAuth,
  useIntegrations,
} from "../integrations";
import type { ShortcutBinding } from "../shortcuts";
import { actions } from "../store";
import type { Conversation } from "../types";
import { ShortcutKeys } from "./ShortcutHint";

const PAD = 12;
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const SEND_BINDING: ShortcutBinding = { key: "enter", meta: true };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const NEWLINE_BINDING: ShortcutBinding = { key: "enter", shift: true };

function placeGrokBotModal(trigger: DOMRect, width: number, height: number) {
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

function exampleChips(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-grok-example]")).filter(
    (el) => !el.disabled && el.offsetParent !== null,
  );
}

export function GrokBotHeaderButton({ conversation }: { conversation: Conversation }) {
  const { grokBot } = useIntegrations();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (!grokBot.enabled) return null;
  return (
    <>
      <button
        ref={triggerRef}
        className="icon-btn grok-bot-header-btn"
        type="button"
        title="Send thread to Grok Bot"
        aria-label="Send thread to Grok Bot"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <img src={grokBotIcon} alt="" width={18} height={18} />
      </button>
      {open ? (
        <GrokBotSendModal conversation={conversation} triggerRef={triggerRef} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

function GrokBotSendModal({
  conversation,
  triggerRef,
  onClose,
}: {
  conversation: Conversation;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const { grokBot } = useIntegrations();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const field = useRef<HTMLTextAreaElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const examplesRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const ready = grokBotReady(grokBot);
  const configured = grokBotConfigured(grokBot);
  const threadId = conversation.gmailThreadID?.trim() ?? "";

  useLayoutEffect(() => {
    const update = () => {
      const trigger = triggerRef.current;
      const modal = modalRef.current;
      if (!trigger || !modal) return;
      const next = placeGrokBotModal(trigger.getBoundingClientRect(), modal.offsetWidth, modal.offsetHeight);
      setPos((prev) =>
        prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true },
      );
    };
    update();
    const modal = modalRef.current;
    const ro = new ResizeObserver(update);
    if (modal) ro.observe(modal);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [triggerRef, note, failed]);

  useLayoutEffect(() => {
    if (!pos.placed) return;
    const el = field.current;
    if (!el) return;
    el.focus();
    // Opening click can restore focus to the header button after this frame.
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== el) el.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [pos.placed]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const send = async (raw: string) => {
    if (sending.current) return;
    const next = raw.trim() || GROK_BOT_DEFAULT_PROMPT;
    if (!configured) {
      setFailed(true);
      setNote("Paste POST to and key in Settings → Plugins.");
      return;
    }
    if (!threadId) {
      setFailed(true);
      setNote("This thread has no Gmail id yet. Use a synced Gmail conversation.");
      return;
    }
    const api = desktopAPI();
    if (!api?.postWebhook) {
      setFailed(true);
      setNote("Grok Bot send only works in the z8l desktop app.");
      return;
    }
    sending.current = true;
    setBusy(true);
    setNote(null);
    setFailed(false);
    try {
      const auth = resolveGrokBotAuth(grokBot.header, grokBot.key, grokBot.postUrl);
      const sent = auth.header === "Authorization" && /^bearer\s+\S/i.test(auth.value)
        ? "Authorization (Bearer)"
        : auth.header;
      const result = await api.postWebhook({
        url: grokBot.postUrl,
        header: auth.header,
        key: auth.value,
        threadId,
        prompt: next,
      });
      if (!result.ok) {
        setFailed(true);
        const err = result.error ?? "Send failed.";
        const mentionsHeader = /sent /i.test(err);
        setNote(
          result.status === 401 || /\b401\b/.test(err)
            ? mentionsHeader
              ? err
              : `401 — sent ${sent}. Check the Key in Plugins matches this webhook.`
            : err,
        );
        return;
      }
      setFailed(false);
      setNote("Sent to Grok Bot.");
      window.setTimeout(onClose, 700);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const openSettings = () => {
    onClose();
    actions().openSettings("integrations");
  };

  const onModalKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };

  const onPromptKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Enter" && event.shiftKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void send(prompt);
    }
  };

  const onExamplesKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const chips = exampleChips(examplesRef.current);
    if (!chips.length) return;
    const active = event.target instanceof HTMLButtonElement ? chips.indexOf(event.target) : -1;
    if (active < 0 && event.target !== event.currentTarget) return;
    event.preventDefault();
    const last = chips.length - 1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : event.key === "ArrowRight" || event.key === "ArrowDown"
            ? active < 0
              ? 0
              : (active + 1) % chips.length
            : active < 0
              ? last
              : (active - 1 + chips.length) % chips.length;
    chips[next]?.focus();
  };

  const warnCopy = !ready
    ? configured
      ? "Grok Bot is configured but turned off."
      : "Finish the Grok Bot fields in Plugins, then turn it on."
    : !threadId
      ? "This thread has no Gmail id yet. Sync Gmail, then try again."
      : null;

  return createPortal(
    <div className="grok-bot-root">
      <button className="grok-bot-backdrop" type="button" aria-label="Close" onClick={onClose} />
      <div
        ref={modalRef}
        className={pos.placed ? "grok-bot-modal is-placed" : "grok-bot-modal"}
        role="dialog"
        aria-modal="true"
        aria-labelledby="grok-bot-title"
        style={{ left: pos.left, top: pos.top }}
        onKeyDown={onModalKeyDown}
      >
        <header className="grok-bot-head">
          <img src={grokBotIcon} alt="" width={22} height={22} />
          <div className="grok-bot-head-copy">
            <span className="grok-bot-kicker">Plugin</span>
            <h2 id="grok-bot-title">Send to Grok Bot</h2>
            <p>Fetches this thread and follows your prompt.</p>
          </div>
        </header>
        {warnCopy ? (
          <div className="grok-bot-callout is-warn" role="status">
            <span>{warnCopy}</span>
            {!ready ? (
              <button className="text-btn" type="button" onClick={openSettings}>
                Open settings
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="grok-bot-well">
          <label className="grok-bot-field">
            <span>Prompt</span>
            <textarea
              ref={field}
              autoFocus
              value={prompt}
              disabled={busy}
              placeholder={GROK_BOT_DEFAULT_PROMPT}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={onPromptKeyDown}
            />
          </label>
          <p className="grok-bot-hint">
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
        <div className="grok-bot-well grok-bot-examples">
          <div className="grok-bot-kicker">Examples</div>
          <div
            ref={examplesRef}
            className="grok-bot-chip-row"
            role="list"
            aria-label="Prompt examples"
            onKeyDown={onExamplesKeyDown}
          >
            {GROK_BOT_PROMPT_EXAMPLES.map((example) => (
              <button
                key={example.label}
                className="grok-bot-chip"
                type="button"
                role="listitem"
                data-grok-example=""
                disabled={busy}
                title={example.prompt}
                onClick={() => void send(example.prompt)}
              >
                {example.label}
              </button>
            ))}
          </div>
        </div>
        {note ? (
          <div className={failed ? "grok-bot-callout is-error" : "grok-bot-callout is-ok"} role="status">
            {note}
          </div>
        ) : null}
        <footer className="grok-bot-actions">
          <button className="ghost-chip" type="button" disabled={busy} onClick={onClose}>
            Cancel
            <ShortcutKeys binding={ESCAPE_BINDING} />
          </button>
          <button className="primary-chip" type="button" disabled={busy} onClick={() => void send(prompt)}>
            {busy ? "Sending…" : "Send"}
            {busy ? null : <ShortcutKeys binding={SEND_BINDING} />}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
