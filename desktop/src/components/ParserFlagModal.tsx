import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pushActionToast } from "../actionToast";
import { desktopAPI, type ParserFlagSubmitPayload } from "../desktopApi";
import {
  PARSER_FLAG_CATEGORIES,
  PARSER_FLAG_CATEGORY_LABELS,
  type ParserFlagCategory,
  type ParserFlagSnapshot,
} from "../parserFlagCapture";
import { restoreContextMenuFocus } from "./ContextMenu";

const DESCRIPTION_MAX = 4000;
const CORRECTION_MAX = 20_000;

function flagErrorMessage(result: { error: string; offline?: boolean; unconfigured?: boolean }): string {
  if (result.offline) return "You're offline. Try again when you're connected.";
  if (result.unconfigured) return "Parser flags are not configured in this build.";
  if (/not signed in/i.test(result.error)) return "Sign in with Google to flag a parsing issue.";
  return result.error || "Couldn't save the flag.";
}

export function ParserFlagModal({
  snapshot,
  returnFocus,
  onClose,
}: {
  snapshot: ParserFlagSnapshot;
  returnFocus?: HTMLElement | null;
  onClose: () => void;
}) {
  const [category, setCategory] = useState<ParserFlagCategory>("other");
  const [description, setDescription] = useState("");
  const [correction, setCorrection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  const close = () => {
    if (busy) return;
    onClose();
    restoreContextMenuFocus(returnFocus ?? null);
  };

  useEffect(() => {
    descriptionRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const submit = async () => {
    const desc = description.trim();
    if (!desc) {
      setError("Describe what looks wrong.");
      descriptionRef.current?.focus();
      return;
    }
    if ([...desc].length > DESCRIPTION_MAX) {
      setError("Keep the description under 4,000 characters.");
      return;
    }
    if ([...correction].length > CORRECTION_MAX) {
      setError("Keep the correction under 20,000 characters.");
      return;
    }
    const api = desktopAPI();
    if (!api?.submitParserFlag) {
      setError("Flagging needs the desktop app.");
      return;
    }
    setBusy(true);
    setError(null);
    const payload: ParserFlagSubmitPayload = {
      ...snapshot,
      category,
      description: desc,
      correction: correction.trim() || null,
    };
    const result = await api
      .submitParserFlag(payload)
      .catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }));
    setBusy(false);
    if (!result.ok) {
      setError(flagErrorMessage(result));
      return;
    }
    pushActionToast({ verb: "Parsing issue flagged", undoable: false });
    onClose();
    restoreContextMenuFocus(returnFocus ?? null);
  };

  return createPortal(
    <div
      className="settings-overlay parser-flag-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        className="parser-flag-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="parser-flag-title"
        tabIndex={-1}
      >
        <p className="parser-flag-kicker">Parser</p>
        <h2 id="parser-flag-title">Flag parsing issue</h2>
        <p className="parser-flag-lead">Tell us what this message got wrong so we can fix the parser.</p>

        <label className="parser-flag-field">
          <span>Category</span>
          <select value={category} onChange={(event) => setCategory(event.target.value as ParserFlagCategory)} disabled={busy}>
            {PARSER_FLAG_CATEGORIES.map((id) => (
              <option key={id} value={id}>
                {PARSER_FLAG_CATEGORY_LABELS[id]}
              </option>
            ))}
          </select>
        </label>

        <label className="parser-flag-field">
          <span>What looks wrong?</span>
          <textarea
            ref={descriptionRef}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={DESCRIPTION_MAX}
            rows={4}
            required
            disabled={busy}
            aria-invalid={error ? true : undefined}
            placeholder="Quoted text left in, signature mixed into the body, broken layout…"
          />
        </label>

        <label className="parser-flag-field">
          <span>
            Expected / correction <em>optional</em>
          </span>
          <textarea
            value={correction}
            onChange={(event) => setCorrection(event.target.value)}
            maxLength={CORRECTION_MAX}
            rows={3}
            disabled={busy}
            placeholder="What it should have shown, kept, or stripped."
          />
        </label>

        {error ? (
          <p className="parser-flag-error" role="alert">
            {error}
          </p>
        ) : null}

        <p className="parser-flag-note">
          Submitting uploads this message's raw HTML, plain text, and parsed output to z8l's Supabase for parser
          debugging (HTML + metadata only, no screenshots).
        </p>

        <div className="parser-flag-actions">
          <button type="button" className="parser-flag-btn" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="parser-flag-btn is-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? "Saving…" : "Submit"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
