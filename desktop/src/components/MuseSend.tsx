import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import museIcon from "../assets/muse.svg";
import { desktopAPI } from "../desktopApi";
import {
  MUSE_PRESETS,
  clearMuseAuthRejection,
  museAuthRejection,
  museConfigured,
  museReady,
  rememberMuseAuthRejection,
  useIntegrations,
} from "../integrations";
import { eventMatchesShortcut, formatShortcutLabel, getBinding } from "../shortcuts";
import { actions } from "../store";
import { capturePluginUsed } from "../lib/posthog";
import type { Conversation } from "../types";
import { openPluginModal, pluginModalSnapshot, subscribePluginModal } from "../pluginModal";
function MuseSentMark() {
  return (
    <svg className="grok-send-check" viewBox="0 0 16 16" aria-hidden>
      <circle cx="8" cy="8" r="7" />
      <path d="M5.05 8.15 7.05 10.15 11.05 6.05" />
    </svg>
  );
}

function dialogFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("button, textarea, input, select, a[href]")).filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el.disabled) return false;
    }
    return el.offsetParent !== null;
  });
}

export function MuseHeaderButton({ conversation }: { conversation: Conversation }) {
  const { muse } = useIntegrations();
  const modal = useSyncExternalStore(subscribePluginModal, pluginModalSnapshot);
  const open = modal?.kind === "muse" && modal.conversationId === conversation.id;
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (!(muse.enabled && museConfigured(muse))) return null;
  return (
    <button
      ref={triggerRef}
      className="icon-btn grok-bot-header-btn muse-header-btn"
      type="button"
      data-muse-opener=""
      title="Send thread to Muse"
      aria-label="Send thread to Muse"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => openPluginModal({ kind: "muse", conversationId: conversation.id, restore: triggerRef.current })}
    >
      <img src={museIcon} alt="" width={18} height={18} draggable={false} />
    </button>
  );
}

function presetButtons(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-muse-preset]")).filter((el) => !el.disabled);
}

type SendState =
  | { phase: "idle" }
  | { phase: "sending"; key: string }
  | { phase: "sent"; key: string }
  | { phase: "error"; message: string };

export function MuseSendModal({
  conversation,
  onClose,
}: {
  conversation: Conversation;
  triggerRef: RefObject<HTMLElement | null>;
  onClose: (restore: boolean) => void;
}) {
  const { muse } = useIntegrations();
  const [prompt, setPrompt] = useState("");
  const [state, setState] = useState<SendState>({ phase: "idle" });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const closeTimer = useRef<number | null>(null);
  const ready = museReady(muse);
  const configured = museConfigured(muse);
  const threadId = conversation.gmailThreadID?.trim() ?? "";
  const busy = state.phase === "sending" || state.phase === "sent";
  const typed = prompt.trim().length > 0;
  const title = conversation.localTitle?.trim() || conversation.subject?.trim() || "this thread";

  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const rejection = museAuthRejection(muse);
  const warnCopy = !ready
    ? configured
      ? "Muse is turned off. Turn it on in plugin settings before sending."
      : "Create the Muse inbox in plugin settings, then paste the setup message into Muse."
    : rejection
      ? rejection
      : !threadId
        ? "This thread has no Gmail id yet. Sync Gmail, then try again."
        : null;
  const warnTitle = !ready || rejection ? "Set up Muse" : !threadId ? "No Gmail id" : null;
  const canCompose = !warnCopy;

  useLayoutEffect(() => {
    if (modalRef.current?.contains(document.activeElement)) return;
    if (!canCompose) {
      const settings = modalRef.current?.querySelector<HTMLElement>('[data-muse-key="settings"]');
      const cancel = modalRef.current?.querySelector<HTMLElement>('[data-muse-key="cancel"]');
      const el = settings ?? cancel;
      if (!el) return;
      el.focus({ preventScroll: true });
      setSelectedKey(el.dataset.museKey ?? null);
      return;
    }
    const el = field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== el) el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [canCompose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (sending.current) return;
      onClose(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const send = async (raw: string, key: string) => {
    if (sending.current) return;
    const next = raw.trim();
    if (!next) return;
    if (!configured) {
      setState({ phase: "error", message: "Create the Muse inbox in plugin settings." });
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
      const api = desktopAPI();
      if (!api?.musePost) {
        setState({ phase: "error", message: "Muse send only works in the z8l desktop app." });
        return;
      }
      const result = await api.musePost({ jobsUrl: muse.jobsUrl, key: muse.key, threadId, prompt: next });
      if (!result.ok) {
        if (result.status === 401 || result.failure === "auth") {
          rememberMuseAuthRejection(muse, "Muse inbox rejected this key (401). Create the inbox again in plugin settings.");
          setState({ phase: "idle" });
          return;
        }
        setState({ phase: "error", message: result.error ?? "Send failed." });
        return;
      }
      clearMuseAuthRejection();
      capturePluginUsed("muse");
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
      markKey(items[next]?.dataset.museKey ?? null);
      return;
    }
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
    <div className="grok-bot-root muse-bot-root">
      <button className="grok-bot-backdrop" type="button" tabIndex={-1} aria-label="Close" onClick={() => onClose(false)} />
      <div
        ref={modalRef}
        className="grok-bot-modal is-placed is-center"
        role="dialog"
        aria-modal="true"
        aria-labelledby="muse-bot-title"
        onKeyDown={onModalKeyDown}
      >
        <header className="grok-bot-head">
          <img src={museIcon} alt="" width={24} height={24} />
          <div className="grok-bot-head-copy">
            <h2 id="muse-bot-title">Muse</h2>
            <p title={title}>{canCompose ? title : "Send threads to Muse"}</p>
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
                placeholder="Tell Muse what to do with this thread"
                aria-keyshortcuts="Meta+Enter"
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={onPromptKeyDown}
                onFocus={() => markKey(null)}
              />
            </label>
            <div ref={listRef} className="grok-bot-presets" role="group" aria-label="Ask Muse" onKeyDown={onListKeyDown}>
              {MUSE_PRESETS.map((preset) => {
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
                    data-muse-preset=""
                    data-muse-key={preset.id}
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
                      <MuseSentMark />
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
        <span className="grok-bot-sr-only" role="status">
          {state.phase === "sending" ? "Sending." : state.phase === "sent" ? "Sent. Muse will pick it up." : ""}
        </span>
        {state.phase === "error" ? (
          <div className="grok-bot-callout is-error" role="alert">
            <strong>Could not send</strong>
            <span>{state.message}</span>
          </div>
        ) : null}
        <footer className="grok-bot-actions">
          {canCompose ? (
            <span id="muse-bot-send-hint" className="grok-bot-sr-only">
              Write a prompt or pick an example to send.
            </span>
          ) : null}
          <button
            className={selectedKey === "cancel" ? "ghost-chip is-selected" : "ghost-chip"}
            type="button"
            data-muse-key="cancel"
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
              data-muse-key="send"
              aria-label={sendName}
              aria-disabled={!typed || busy}
              aria-busy={sendingCustom || undefined}
              aria-describedby={typed ? undefined : "muse-bot-send-hint"}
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
                  <MuseSentMark />
                </span>
              </span>
            </button>
          ) : !ready || rejection ? (
            <button
              className={"primary-chip" + (selectedKey === "settings" ? " is-selected" : "")}
              type="button"
              data-muse-key="settings"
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
