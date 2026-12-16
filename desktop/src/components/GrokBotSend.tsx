import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import grokBotIcon from "../assets/grokbot.png";
import { desktopAPI } from "../desktopApi";
import {
  GROK_BOT_PRESETS,
  clearGrokAuthRejection,
  grokAuthRejection,
  grokBotConfigured,
  grokBotReady,
  previewGrokBot,
  rememberGrokAuthRejection,
  useIntegrations,
} from "../integrations";
import { eventMatchesShortcut, formatShortcutLabel, getBinding } from "../shortcuts";
import { actions } from "../store";
import type { Conversation } from "../types";
import { grokPreview, grokPreviewFocusKey, grokPreviewOpener, isUiPreviewEnv, type GrokPreviewMode } from "../uiPreview";
import { restoreContextMenuFocus } from "./ContextMenu";

const PAD = 12;
const PREVIEW_THREAD_ID = "preview-thread";

function GrokSentMark() {
  return (
    <svg className="grok-send-check" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="7" />
      <path d="M5.05 8.15 7.05 10.15 11.05 6.05" />
    </svg>
  );
}

function previewThreadReady(mode: GrokPreviewMode): boolean {
  return mode === "on" || mode === "error" || mode === "home" || mode === "focus" || mode === "sending" || mode === "sending-custom" || mode === "sent";
}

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

export function GrokBotHeaderButton({ conversation }: { conversation: Conversation }) {
  const { grokBot: stored } = useIntegrations();
  const grokBot = previewGrokBot(stored);
  const previewSeed = useRef(isUiPreviewEnv() ? grokPreview() : null).current;
  const [open, setOpen] = useState(
    () => previewSeed?.mode === "home" || previewSeed?.mode === "focus" || previewSeed?.mode === "sending" || previewSeed?.mode === "sending-custom" || previewSeed?.mode === "sent",
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const preview = previewSeed != null;
  const previewMode = previewSeed?.mode ?? "on";

  const close = (restore: boolean) => {
    setOpen(false);
    if (!restore) return;
    restoreContextMenuFocus(triggerRef.current ?? grokPreviewOpener(document));
  };

  useLayoutEffect(() => {
    if (previewSeed?.mode !== "return") return;
    restoreContextMenuFocus(triggerRef.current ?? grokPreviewOpener(document));
  }, [previewSeed]);

  // Preview ?grok=off keeps the trigger so the disconnected warn is reachable.
  if (!grokBot.enabled && !(preview && previewMode === "off")) return null;

  return (
    <>
      <button
        ref={triggerRef}
        className="icon-btn grok-bot-header-btn"
        type="button"
        data-grok-opener=""
        title="Send thread to Grok Bot"
        aria-label="Send thread to Grok Bot"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <img src={grokBotIcon} alt="" width={18} height={18} />
      </button>
      {open ? (
        <GrokBotSendModal conversation={conversation} triggerRef={triggerRef} onClose={close} />
      ) : null}
    </>
  );
}

function presetButtons(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-grok-preset]")).filter((el) => !el.disabled);
}

type SendState =
  | { phase: "idle" }
  | { phase: "sending"; key: string }
  | { phase: "sent"; key: string }
  | { phase: "error"; message: string };

function GrokBotSendModal({
  conversation,
  triggerRef,
  onClose,
}: {
  conversation: Conversation;
  triggerRef: RefObject<HTMLButtonElement | null>;
  /** Keyboard Esc/Cancel restores the header trigger. Pointer dismiss stays quiet. */
  onClose: (restore: boolean) => void;
}) {
  const { grokBot: stored } = useIntegrations();
  const grokBot = previewGrokBot(stored);
  const previewSeed = useRef(isUiPreviewEnv() ? grokPreview() : null).current;
  const preview = previewSeed != null;
  const previewMode = previewSeed?.mode ?? "on";
  const [prompt, setPrompt] = useState(() => (previewMode === "sending-custom" ? "What did they decide on pricing?" : ""));
  const [state, setState] = useState<SendState>(() =>
    previewMode === "sending"
      ? { phase: "sending", key: "summarize" }
      : previewMode === "sending-custom"
        ? { phase: "sending", key: "custom" }
      : previewMode === "sent"
        ? { phase: "sent", key: "summarize" }
        : previewMode === "error"
          ? { phase: "error", message: "401: the key was rejected. Copy the key again from the routine in Grok Bot." }
          : { phase: "idle" },
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const field = useRef<HTMLTextAreaElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const closeTimer = useRef<number | null>(null);
  const ready = grokBotReady(grokBot);
  const configured = grokBotConfigured(grokBot);
  const realThreadId = conversation.gmailThreadID?.trim() ?? "";
  // Preview seeds a thread id so the states stay clear of the missing-id callout.
  const threadId = realThreadId || (preview && previewThreadReady(previewMode) ? PREVIEW_THREAD_ID : "");
  const busy = state.phase === "sending" || state.phase === "sent";
  const typed = prompt.trim().length > 0;
  const title = conversation.localTitle?.trim() || conversation.subject?.trim() || "this thread";

  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    [],
  );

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
  }, [triggerRef, state.phase]);

  const rejection = preview ? null : grokAuthRejection(grokBot);
  const warnCopy = !ready
    ? configured
      ? "Grok Bot is turned off. Turn it on in plugin settings before sending."
      : "Add the webhook URL and key in plugin settings, then try again. It takes a minute."
    : rejection
      ? rejection
      : !threadId
        ? "This thread has no Gmail id yet. Sync Gmail, then try again."
        : null;
  const warnTitle = !ready || rejection ? "Set up Grok Bot" : !threadId ? "No Gmail id" : null;
  const canCompose = !warnCopy;

  useLayoutEffect(() => {
    if (!pos.placed) return;
    if (!canCompose) {
      const settings = modalRef.current?.querySelector<HTMLElement>('[data-grok-key="settings"]');
      const cancel = modalRef.current?.querySelector<HTMLElement>('[data-grok-key="cancel"]');
      const el = settings ?? cancel;
      if (!el) return;
      el.focus({ preventScroll: true });
      setSelectedKey(el.dataset.grokKey ?? null);
      const id = requestAnimationFrame(() => {
        if (document.activeElement !== el) el.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(id);
    }
    const focusKey = previewSeed ? grokPreviewFocusKey(previewSeed) : null;
    const seeded = focusKey
      ? modalRef.current?.querySelector<HTMLElement>(`[data-grok-key="${CSS.escape(focusKey)}"]`)
      : null;
    const seededOk = seeded && !(seeded instanceof HTMLButtonElement && seeded.disabled) ? seeded : null;
    const el = seededOk ?? field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    setSelectedKey(el.dataset.grokKey ?? null);
    // Opening click can restore focus to the header button after this frame.
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== el) el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [pos.placed, previewSeed, canCompose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      // Esc does nothing while a send is in flight, so the result is never lost.
      if (sending.current) return;
      onClose(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  /** `key` is the preset id, or "custom" for the typed prompt. */
  const send = async (raw: string, key: string) => {
    if (sending.current) return;
    const next = raw.trim();
    if (!next) return;
    if (!configured) {
      setState({ phase: "error", message: "Add the webhook URL and key in plugin settings." });
      return;
    }
    if (!threadId) {
      setState({ phase: "error", message: "This thread has no Gmail id yet. Use a synced Gmail conversation." });
      return;
    }
    sending.current = true;
    setState({ phase: "sending", key });
    const finish = () => {
      setState({ phase: "sent", key });
      closeTimer.current = window.setTimeout(() => onClose(false), 1100);
    };
    try {
      if (preview) {
        await new Promise((resolve) => window.setTimeout(resolve, 450));
        finish();
        return;
      }
      const api = desktopAPI();
      if (!api?.postWebhook) {
        setState({ phase: "error", message: "Grok Bot send only works in the z8l desktop app." });
        return;
      }
      const result = await api.postWebhook({ url: grokBot.postUrl, key: grokBot.key, threadId, prompt: next });
      if (!result.ok) {
        if (result.status === 401 || result.failure === "auth") {
          rememberGrokAuthRejection(
            grokBot,
            "Grok Bot rejected this key (401). Copy the key again from the routine and paste it in plugin settings.",
          );
          setState({ phase: "idle" });
          return;
        }
        setState({ phase: "error", message: result.error ?? "Send failed." });
        return;
      }
      clearGrokAuthRejection();
      finish();
    } finally {
      sending.current = false;
    }
  };

  const openSettings = () => {
    onClose(false);
    actions().openSettings("integrations");
  };

  const markKey = (key: string | null) => setSelectedKey(key);

  const onModalKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Tab") {
      const items = dialogFocusables(modalRef.current);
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
      markKey(items[next]?.dataset.grokKey ?? null);
      return;
    }
    // ⌘↵ comes from the keymap ("send"), so rebinding it in Settings changes this popover too.
    if (eventMatchesShortcut(event, "send")) {
      event.preventDefault();
      if (canCompose && typed && !busy) void send(prompt, "custom");
    }
  };

  const onPromptKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const el = event.currentTarget;
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    if (event.key === "ArrowDown" && atEnd) {
      event.preventDefault();
      presetButtons(listRef.current)[0]?.focus();
    }
  };

  const onListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const rows = presetButtons(listRef.current);
    const active = event.target instanceof HTMLButtonElement ? rows.indexOf(event.target) : -1;
    if (active < 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      rows[active + 1]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (active === 0) field.current?.focus();
      else rows[active - 1]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      rows[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      rows[rows.length - 1]?.focus();
    } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      // Start typing anywhere and the keystroke lands in the custom prompt.
      field.current?.focus();
    }
  };

  const sendingCustom = state.phase === "sending" && state.key === "custom";
  const sentCustom = state.phase === "sent" && state.key === "custom";
  const customPhase = sendingCustom ? "sending" : sentCustom ? "sent" : "idle";
  const sendState = sendingCustom ? " is-sending" : sentCustom ? " is-sent" : typed && !busy ? " is-ready" : " is-empty";
  const sendName = sentCustom ? "Sent" : sendingCustom ? "Sending" : "Send";
  const sendChord = formatShortcutLabel(getBinding("send"));

  return createPortal(
    <div className="grok-bot-root">
      <button className="grok-bot-backdrop" type="button" tabIndex={-1} aria-label="Close" onClick={() => onClose(false)} />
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
          <img src={grokBotIcon} alt="" width={24} height={24} />
          <div className="grok-bot-head-copy">
            <h2 id="grok-bot-title">Grok Bot</h2>
            <p title={title}>{canCompose ? title : "Send threads to your own bot"}</p>
          </div>
        </header>
        {warnCopy ? (
          <div className="grok-bot-callout is-warn" role="status">
            <strong>{warnTitle}</strong>
            <span>{warnCopy}</span>
          </div>
        ) : null}
        {canCompose ? (
          <>
            <label className="grok-bot-field">
              <span>Message</span>
              <textarea
                ref={field}
                value={prompt}
                readOnly={busy}
                rows={2}
                placeholder="Tell Grok Bot what to do with this thread"
                aria-keyshortcuts="Meta+Enter"
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={onPromptKeyDown}
                onFocus={() => markKey(null)}
              />
            </label>
            <div
              ref={listRef}
              className="grok-bot-presets"
              role="group"
              aria-label="Ask Grok Bot"
              onKeyDown={onListKeyDown}
            >
              {GROK_BOT_PRESETS.map((preset) => {
                const mine = (state.phase === "sending" || state.phase === "sent") && state.key === preset.id;
                const sent = state.phase === "sent" && state.key === preset.id;
                return (
                  <button
                    key={preset.id}
                    className={
                      "grok-bot-preset" +
                      (selectedKey === preset.id ? " is-selected" : "") +
                      (mine ? " is-active" : "") +
                      (sent ? " is-sent" : "")
                    }
                    type="button"
                    data-grok-preset=""
                    data-grok-key={preset.id}
                    disabled={busy}
                    title={preset.prompt}
                    onClick={() => void send(preset.prompt, preset.id)}
                    onFocus={() => markKey(preset.id)}
                    onPointerEnter={() => markKey(preset.id)}
                  >
                    <span className="grok-bot-preset-copy">
                      <strong>{preset.label}</strong>
                      <span>{preset.detail}</span>
                    </span>
                    <span className="grok-bot-preset-state" data-phase={mine ? state.phase : "idle"} aria-hidden>
                      <span className="grok-bot-spinner" />
                      <GrokSentMark />
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
        <span className="grok-bot-sr-only" role="status">
          {state.phase === "sending" ? "Sending." : state.phase === "sent" ? "Sent. Grok Bot has it." : ""}
        </span>
        {state.phase === "error" ? (
          <div className="grok-bot-callout is-error" role="alert">
            <strong>Could not send</strong>
            <span>{state.message}</span>
          </div>
        ) : null}
        <footer className="grok-bot-actions">
          {canCompose ? (
            <span id="grok-bot-send-hint" className="grok-bot-sr-only">
              Write a prompt or pick an example to send.
            </span>
          ) : null}
          <button
            className={selectedKey === "cancel" ? "ghost-chip is-selected" : "ghost-chip"}
            type="button"
            data-grok-key="cancel"
            disabled={state.phase === "sending"}
            onClick={() => onClose(true)}
            onFocus={() => markKey("cancel")}
            onPointerEnter={() => markKey("cancel")}
          >
            Cancel
          </button>
          {canCompose ? (
            <button
              className={"primary-chip grok-bot-send" + sendState + (selectedKey === "send" ? " is-selected" : "")}
              type="button"
              data-grok-key="send"
              aria-label={sendName}
              aria-disabled={!typed || busy}
              aria-busy={sendingCustom || undefined}
              aria-describedby={typed ? undefined : "grok-bot-send-hint"}
              aria-keyshortcuts="Meta+Enter"
              title={typed ? (sendChord && sendChord !== "None" ? `${sendName} (${sendChord})` : sendName) : "Write a prompt or pick an example to send."}
              onClick={() => {
                if (typed && !busy) void send(prompt, "custom");
                else if (!typed) field.current?.focus();
              }}
              onFocus={() => markKey("send")}
              onPointerEnter={() => markKey("send")}
            >
              <span className="grok-send-sizer" aria-hidden>
                Send
              </span>
              <span className="grok-send-stack" data-phase={customPhase}>
                <span className="is-label">Send</span>
                <span className="is-busy">
                  <span className="grok-bot-spinner" />
                </span>
                <span className="is-sent">
                  <GrokSentMark />
                </span>
              </span>
            </button>
          ) : !ready || rejection ? (
            <button
              className={"primary-chip" + (selectedKey === "settings" ? " is-selected" : "")}
              type="button"
              data-grok-key="settings"
              onClick={openSettings}
              onFocus={() => markKey("settings")}
              onPointerEnter={() => markKey("settings")}
            >
              Open plugin settings
            </button>
          ) : null}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
