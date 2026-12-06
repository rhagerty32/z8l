import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import grokBotIcon from "../assets/grokbot.png";
import { desktopAPI } from "../desktopApi";
import {
  GROK_BOT_DEFAULT_PROMPT,
  GROK_BOT_PROMPT_EXAMPLES,
  clearGrokAuthRejection,
  grokAuthRejection,
  grokBotConfigured,
  grokBotReady,
  previewGrokBot,
  rememberGrokAuthRejection,
  resolveGrokBotAuth,
  useIntegrations,
} from "../integrations";
import { eventMatchesShortcut } from "../shortcuts";
import { actions } from "../store";
import type { Conversation } from "../types";
import { grokPreview, grokPreviewFocusKey, grokPreviewOpener, isUiPreviewEnv, type GrokPreviewMode } from "../uiPreview";
import { restoreContextMenuFocus } from "./ContextMenu";

const PAD = 12;
const PREVIEW_THREAD_ID = "preview-thread";

const EXAMPLE_KEYS: Record<string, string> = {
  "Summarize + draft": "summarize",
  "Action items": "actions",
  "Catch me up": "catch-up",
  "Latest decision": "decision",
  "Draft a follow-up": "follow-up",
  "Unanswered questions": "questions",
  "Risks and blockers": "risks",
  "Clearer last reply": "rewrite",
};

function exampleKey(label: string): string {
  return EXAMPLE_KEYS[label] ?? label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function previewThreadReady(mode: GrokPreviewMode): boolean {
  return mode === "on" || mode === "error" || mode === "home" || mode === "focus";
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

function exampleChips(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-grok-example]")).filter(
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

function cycleChipFocus(event: ReactKeyboardEvent, chips: HTMLButtonElement[]) {
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
  if (!chips.length) return false;
  const active = event.target instanceof HTMLButtonElement ? chips.indexOf(event.target) : -1;
  if (active < 0 && event.target !== event.currentTarget) return false;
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
  return true;
}

export function GrokBotHeaderButton({ conversation }: { conversation: Conversation }) {
  const { grokBot: stored } = useIntegrations();
  const grokBot = previewGrokBot(stored);
  const previewSeed = useRef(isUiPreviewEnv() ? grokPreview() : null).current;
  const [open, setOpen] = useState(
    () => previewSeed?.mode === "home" || previewSeed?.mode === "focus",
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
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const field = useRef<HTMLTextAreaElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const examplesRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const ready = grokBotReady(grokBot);
  const configured = grokBotConfigured(grokBot);
  const realThreadId = conversation.gmailThreadID?.trim() ?? "";
  // Preview seeds a thread id so home, focus, and error stay clear of the missing-id callout.
  const threadId =
    realThreadId || (preview && previewThreadReady(previewMode) ? PREVIEW_THREAD_ID : "");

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

  const rejection = preview ? null : grokAuthRejection(grokBot);
  const warnCopy = !ready
    ? configured
      ? "Grok Bot is turned off. Turn it on in Plugins before sending."
      : "Grok Bot is not connected. Add the POST URL and key in Plugins, then turn it on."
    : rejection
      ? rejection
      : !threadId
        ? "This thread has no Gmail id yet. Sync Gmail, then try again."
        : null;

  const warnTitle = !ready || rejection ? "Not connected" : !threadId ? "No Gmail id" : null;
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
    const seeded =
      focusKey && focusKey !== "prompt"
        ? modalRef.current?.querySelector<HTMLElement>(`[data-grok-key="${CSS.escape(focusKey)}"]`)
        : null;
    const seededOk =
      seeded && !(seeded instanceof HTMLButtonElement && seeded.disabled) ? seeded : null;
    const el = seededOk ?? field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    setSelectedKey(seededOk?.dataset.grokKey ?? null);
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
      onClose(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    if (!preview || previewMode !== "error") return;
    setFailed(true);
    setNote("Webhook returned 401 — check the Key in Plugins matches this webhook.");
  }, [preview, previewMode]);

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
    if (preview) {
      sending.current = true;
      setBusy(true);
      setNote(null);
      setFailed(false);
      try {
        await new Promise((resolve) => window.setTimeout(resolve, 450));
        if (previewMode === "error") {
          setFailed(true);
          setNote("Webhook returned 401 — check the Key in Plugins matches this webhook.");
          return;
        }
        setFailed(false);
        setNote("Sent to Grok Bot.");
        window.setTimeout(() => onClose(false), 700);
      } finally {
        sending.current = false;
        setBusy(false);
      }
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
      const result = await api.postWebhook({
        url: grokBot.postUrl,
        header: auth.header,
        key: auth.value,
        threadId,
        prompt: next,
      });
      if (!result.ok) {
        if (result.status === 401 || /\b401\b/.test(result.error ?? "")) {
          rememberGrokAuthRejection(
            grokBot,
            "Grok Bot rejected this key (401). Generate a new auth header on the automation and paste it in Plugins.",
          );
          return;
        }
        setFailed(true);
        setNote(result.error ?? "Send failed.");
        return;
      }
      clearGrokAuthRejection();
      setFailed(false);
      setNote("Sent to Grok Bot.");
      window.setTimeout(() => onClose(false), 700);
    } finally {
      sending.current = false;
      setBusy(false);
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
      const key = items[next]?.dataset.grokKey;
      markKey(key ?? null);
      return;
    }
    if (eventMatchesShortcut(event, "send")) {
      if (!canCompose) return;
      event.preventDefault();
      void send(prompt);
    }
  };

  const onPromptKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Enter" && event.shiftKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void send(prompt);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const chips = exampleChips(examplesRef.current);
      chips[0]?.focus();
    }
  };

  const onExamplesKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowUp") {
      const chips = exampleChips(examplesRef.current);
      const active = event.target instanceof HTMLButtonElement ? chips.indexOf(event.target) : -1;
      if (active <= 0) {
        event.preventDefault();
        field.current?.focus();
        return;
      }
    }
    cycleChipFocus(event, exampleChips(examplesRef.current));
  };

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
          <img src={grokBotIcon} alt="" width={22} height={22} />
          <div className="grok-bot-head-copy">
            <span className="grok-bot-kicker">Plugin</span>
            <h2 id="grok-bot-title">Send to Grok Bot</h2>
            <p>Fetches this thread and follows your prompt.</p>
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
        <div className="grok-bot-well">
          <label className="grok-bot-field">
            <span>Prompt</span>
            <textarea
              ref={field}
              value={prompt}
              disabled={busy}
              placeholder={GROK_BOT_DEFAULT_PROMPT}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={onPromptKeyDown}
              onFocus={() => markKey(null)}
            />
          </label>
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
            {GROK_BOT_PROMPT_EXAMPLES.map((example) => {
              const key = exampleKey(example.label);
              return (
                <button
                  key={example.label}
                  className={selectedKey === key ? "grok-bot-chip is-selected" : "grok-bot-chip"}
                  type="button"
                  role="listitem"
                  data-grok-example=""
                  data-grok-key={key}
                  disabled={busy}
                  title={example.prompt}
                  onClick={() => void send(example.prompt)}
                  onFocus={() => markKey(key)}
                  onPointerEnter={() => markKey(key)}
                >
                  {example.label}
                </button>
              );
            })}
          </div>
        </div>
        </>
        ) : null}
        {note ? (
          <div className={failed ? "grok-bot-callout is-error" : "grok-bot-callout is-ok"} role={failed ? "alert" : "status"}>
            <strong>{failed ? "Could not send" : "Sent"}</strong>
            <span>{note}</span>
          </div>
        ) : null}
        <footer className="grok-bot-actions">
          <button
            className={selectedKey === "cancel" ? "ghost-chip is-selected" : "ghost-chip"}
            type="button"
            data-grok-key="cancel"
            disabled={busy}
            onClick={() => onClose(true)}
            onFocus={() => markKey("cancel")}
            onPointerEnter={() => markKey("cancel")}
          >
            Cancel
          </button>
          {canCompose ? (
            <button
              className={selectedKey === "send" ? "primary-chip is-selected" : "primary-chip"}
              type="button"
              data-grok-key="send"
              disabled={busy}
              onClick={() => void send(prompt)}
              onFocus={() => markKey("send")}
              onPointerEnter={() => markKey("send")}
            >
              {busy ? "Sending…" : "Send"}
            </button>
          ) : !ready || rejection ? (
            <button
              className={selectedKey === "settings" ? "primary-chip is-selected" : "primary-chip"}
              type="button"
              data-grok-key="settings"
              onClick={openSettings}
              onFocus={() => markKey("settings")}
              onPointerEnter={() => markKey("settings")}
            >
              Open settings
            </button>
          ) : null}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
