import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import grokBotIcon from "../assets/grokbot.png";
import { desktopAPI } from "../desktopApi";
import {
  GROK_BOT_DEFAULT_PROMPT,
  GROK_BOT_PROMPT_EXAMPLES,
  grokBotConfigured,
  grokBotReady,
  useIntegrations,
} from "../integrations";
import { actions } from "../store";
import type { Conversation } from "../types";

export function GrokBotHeaderButton({ conversation }: { conversation: Conversation }) {
  const { grokBot } = useIntegrations();
  const [open, setOpen] = useState(false);
  if (!grokBot.enabled) return null;
  return (
    <>
      <button
        className="icon-btn grok-bot-header-btn"
        type="button"
        title="Send thread to Grok Bot"
        onClick={() => setOpen(true)}
      >
        <img src={grokBotIcon} alt="" width={18} height={18} />
      </button>
      {open ? <GrokBotSendModal conversation={conversation} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function GrokBotSendModal({
  conversation,
  onClose,
}: {
  conversation: Conversation;
  onClose: () => void;
}) {
  const { grokBot } = useIntegrations();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const ready = grokBotReady(grokBot);
  const configured = grokBotConfigured(grokBot);
  const threadId = conversation.gmailThreadID?.trim() ?? "";

  useEffect(() => {
    field.current?.focus();
  }, []);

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

  const send = async (raw: string) => {
    const next = raw.trim() || GROK_BOT_DEFAULT_PROMPT;
    if (!configured) {
      setFailed(true);
      setNote("Paste POST to, header, and key in Settings → Integrations.");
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
    setBusy(true);
    setNote(null);
    setFailed(false);
    const result = await api.postWebhook({
      url: grokBot.postUrl,
      header: grokBot.header,
      key: grokBot.key,
      threadId,
      prompt: next,
    });
    setBusy(false);
    if (!result.ok) {
      setFailed(true);
      setNote(result.error ?? "Send failed.");
      return;
    }
    setFailed(false);
    setNote("Sent to Grok Bot.");
    window.setTimeout(onClose, 700);
  };

  return createPortal(
    <div className="grok-bot-root">
      <button className="grok-bot-backdrop" type="button" aria-label="Close" onClick={onClose} />
      <div className="grok-bot-modal" role="dialog" aria-labelledby="grok-bot-title">
        <header className="grok-bot-head">
          <img src={grokBotIcon} alt="" width={28} height={28} />
          <div>
            <h2 id="grok-bot-title">Send to Grok Bot</h2>
            <p>Grok Bot will fetch this thread and follow your prompt.</p>
          </div>
        </header>
        {!ready ? (
          <p className="grok-bot-warn">
            {configured
              ? "Grok Bot is configured but turned off."
              : "Finish the Grok Bot fields in Integrations, then turn it on."}{" "}
            <button className="text-btn" type="button" onClick={() => {
              onClose();
              actions().openSettings("integrations");
            }}>
              Open settings
            </button>
          </p>
        ) : !threadId ? (
          <p className="grok-bot-warn">This thread has no Gmail id yet. Sync Gmail, then try again.</p>
        ) : null}
        <label className="grok-bot-prompt">
          <span>Prompt</span>
          <textarea
            ref={field}
            value={prompt}
            disabled={busy}
            placeholder={GROK_BOT_DEFAULT_PROMPT}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void send(prompt);
              }
            }}
          />
        </label>
        <div className="grok-bot-examples">
          <span>Or click an example to send now</span>
          <div>
            {GROK_BOT_PROMPT_EXAMPLES.map((example) => (
              <button
                key={example.label}
                className="grok-bot-chip"
                type="button"
                disabled={busy}
                title={example.prompt}
                onClick={() => void send(example.prompt)}
              >
                {example.label}
              </button>
            ))}
          </div>
        </div>
        {note ? <p className={failed ? "grok-bot-note is-error" : "grok-bot-note"}>{note}</p> : null}
        <footer className="grok-bot-actions">
          <button className="ghost-chip" type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="ghost-chip grok-bot-send" type="button" disabled={busy} onClick={() => void send(prompt)}>
            {busy ? "Sending…" : "Send to Grok Bot"}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
