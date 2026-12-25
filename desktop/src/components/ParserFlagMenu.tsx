import { Circle, FileCode, Flag, LayoutTemplate, PenLine, Quote, Sparkles } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  PARSER_FLAG_DESCRIPTION_MAX,
  PARSER_FLAG_MENU,
  commitParserFlag,
  parserFlagDescription,
} from "../parserFlagMenu";
import type { ParserFlagCategory, ParserFlagSnapshot } from "../parserFlagCapture";
import { MenuItem, MenuSubmenu, placeContextMenu, restoreContextMenuFocus } from "./ContextMenu";

const CATEGORY_ICONS: Record<ParserFlagCategory, ReactNode> = {
  html: <FileCode size={14} strokeWidth={1.75} />,
  quote: <Quote size={14} strokeWidth={1.75} />,
  signature: <PenLine size={14} strokeWidth={1.75} />,
  layout: <LayoutTemplate size={14} strokeWidth={1.75} />,
  smart_card: <Sparkles size={14} strokeWidth={1.75} />,
  other: <Circle size={14} strokeWidth={1.75} />,
};

export function ParserFlagCategoryItems({ onPick }: { onPick: (category: ParserFlagCategory) => void }) {
  return (
    <>
      <div className="menu-kicker">What's wrong?</div>
      {PARSER_FLAG_MENU.map((item) => (
        <MenuItem
          key={item.category}
          icon={CATEGORY_ICONS[item.category]}
          hotkey={item.hotkey}
          hint={<span className="shortcut-keycap">{item.hotkey}</span>}
          onClick={() => onPick(item.category)}
        >
          {item.label}
        </MenuItem>
      ))}
      <div className="parser-flag-foot" aria-hidden="true">
        <Flag size={12} strokeWidth={1.75} />
        Flags instantly
      </div>
    </>
  );
}

export function ParserFlagMenuItems({ onPick }: { onPick: (category: ParserFlagCategory) => void }) {
  return (
    <MenuSubmenu label="Flag parsing issue" icon={<Flag size={14} strokeWidth={1.75} />}>
      <ParserFlagCategoryItems onPick={onPick} />
    </MenuSubmenu>
  );
}

export function ParserFlagOtherPromptMarkup({
  note,
  error,
  busy,
  placed,
  style,
  formRef,
  inputRef,
  onNoteChange,
  onSubmit,
}: {
  note: string;
  error: string | null;
  busy: boolean;
  placed?: boolean;
  style?: CSSProperties;
  formRef?: RefObject<HTMLFormElement | null>;
  inputRef?: RefObject<HTMLInputElement | null>;
  onNoteChange: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <form
      ref={formRef}
      className={placed ? "parser-flag-prompt is-placed" : "parser-flag-prompt"}
      data-z8l-menu=""
      role="dialog"
      aria-label="Describe the parsing issue"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (!busy) onSubmit();
      }}
      style={style}
    >
      <span className="parser-flag-prompt-kicker">Other</span>
      <input
        ref={inputRef}
        type="text"
        value={note}
        maxLength={PARSER_FLAG_DESCRIPTION_MAX}
        placeholder="What's wrong?"
        aria-invalid={error ? true : undefined}
        disabled={busy}
        onChange={(event) => onNoteChange(event.target.value)}
      />
      {error ? (
        <p className="parser-flag-prompt-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function ParserFlagOtherPrompt({
  snapshot,
  x,
  y,
  returnFocus,
  onClose,
}: {
  snapshot: ParserFlagSnapshot;
  x: number;
  y: number;
  returnFocus?: HTMLElement | null;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, placed: false });

  const close = () => {
    if (busy) return;
    onClose();
    restoreContextMenuFocus(returnFocus ?? null);
  };

  useLayoutEffect(() => {
    const el = formRef.current;
    if (!el) return;
    const apply = () => {
      const next = placeContextMenu(x, y, el.offsetWidth, el.offsetHeight);
      setPos({ ...next, placed: true });
    };
    apply();
    const raf = window.requestAnimationFrame(apply);
    window.addEventListener("resize", apply);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", apply);
    };
  }, [x, y]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && formRef.current?.contains(target)) return;
      event.preventDefault();
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  });

  const submit = async () => {
    const description = parserFlagDescription("other", note);
    if (!description) {
      setError("Describe what looks wrong.");
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const ok = await commitParserFlag(snapshot, "other", note, {
      onError: (message) => {
        setBusy(false);
        setError(message);
      },
    });
    if (!ok) {
      setBusy(false);
      inputRef.current?.focus();
      return;
    }
    onClose();
    restoreContextMenuFocus(returnFocus ?? null);
  };

  return createPortal(
    <ParserFlagOtherPromptMarkup
      note={note}
      error={error}
      busy={busy}
      placed={pos.placed}
      formRef={formRef}
      inputRef={inputRef}
      style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
      onNoteChange={(value) => {
        setNote(value);
        if (error) setError(null);
      }}
      onSubmit={() => void submit()}
    />,
    document.body,
  );
}
