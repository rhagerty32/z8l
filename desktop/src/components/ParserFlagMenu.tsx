import { Circle, FileCode, Flag, LayoutTemplate, PanelTop, PenLine, Quote } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  PARSER_FLAG_DESCRIPTION_MAX,
  PARSER_FLAG_MENU,
  parserFlagDescription,
} from "../parserFlagMenu";
import type { ParserFlagCategory } from "../parserFlagCapture";
import { MenuItem, MenuSubmenu } from "./ContextMenu";

const CATEGORY_ICONS: Record<ParserFlagCategory, ReactNode> = {
  html: <FileCode size={14} strokeWidth={1.75} />,
  quote: <Quote size={14} strokeWidth={1.75} />,
  signature: <PenLine size={14} strokeWidth={1.75} />,
  layout: <LayoutTemplate size={14} strokeWidth={1.75} />,
  smart_card: <PanelTop size={14} strokeWidth={1.75} />,
  other: <Circle size={14} strokeWidth={1.75} />,
};

/**
 * Pick a category. `other` carries the typed note and resolves to an error
 * message to show inline, or `null` once the flag is saved (the caller
 * closes the menu). The named categories flag instantly and return `null`.
 */
export type ParserFlagPick = (
  category: ParserFlagCategory,
  note?: string,
) => Promise<string | null> | string | null;

export function ParserFlagCategoryItems({ onPick }: { onPick: ParserFlagPick }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const other = PARSER_FLAG_MENU.find((item) => item.category === "other");

  const submitOther = async () => {
    if (busy) return;
    if (!parserFlagDescription("other", note)) {
      setError("Describe what looks wrong.");
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const failure = await onPick("other", note);
    if (failure) {
      setBusy(false);
      setError(failure);
      inputRef.current?.focus();
    }
    // On success the caller closes the menu, unmounting this row.
  };

  return (
    <>
      <div className="menu-kicker">What's wrong?</div>
      {PARSER_FLAG_MENU.filter((item) => item.category !== "other").map((item) => (
        <MenuItem
          key={item.category}
          icon={CATEGORY_ICONS[item.category]}
          hotkey={item.hotkey}
          hint={<span className="shortcut-keycap">{item.hotkey}</span>}
          disabled={busy}
          onClick={() => void onPick(item.category)}
        >
          {item.label}
        </MenuItem>
      ))}
      <form
        className="parser-flag-other"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void submitOther();
        }}
      >
        <span className="menu-icon">{CATEGORY_ICONS.other}</span>
        <input
          ref={inputRef}
          type="text"
          value={note}
          maxLength={PARSER_FLAG_DESCRIPTION_MAX}
          placeholder="Other"
          aria-label="Other — describe the parsing issue, then press Enter"
          aria-keyshortcuts={other?.hotkey}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          disabled={busy}
          data-menu-item=""
          data-menu-id={inputId}
          data-menu-hotkey={other?.hotkey}
          onClick={() => inputRef.current?.focus()}
          onChange={(event) => {
            setNote(event.target.value);
            if (error) setError(null);
          }}
        />
        {other ? <span className="shortcut-keycap">{other.hotkey}</span> : null}
      </form>
      {error ? (
        <p className="parser-flag-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="parser-flag-foot" aria-hidden="true">
        <Flag size={12} strokeWidth={1.75} />
        Flags instantly
      </div>
    </>
  );
}

export function ParserFlagMenuItems({ onPick }: { onPick: ParserFlagPick }) {
  return (
    <MenuSubmenu label="Flag parsing issue" icon={<Flag size={14} strokeWidth={1.75} />}>
      <ParserFlagCategoryItems onPick={onPick} />
    </MenuSubmenu>
  );
}
