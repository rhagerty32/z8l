import { Link } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatShortcut, getBinding, useShortcutBindings } from "../shortcuts";
import type { ComposerLinkDraft } from "../composerLink";
import {
  focusRing,
  placeComposerPopover,
  restoreComposerTrigger,
  useComposerMenuCommand,
} from "./ComposerSizeMenu";

export function ComposerLinkMenu({
  onMouseDown,
  readDraft,
  onApply,
  openToken = 0,
}: {
  onMouseDown?: () => void;
  readDraft: () => ComposerLinkDraft;
  onApply: (href: string, text: string) => boolean;
  openToken?: number;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [href, setHref] = useState("");
  const [editing, setEditing] = useState(false);
  useShortcutBindings();
  const binding = getBinding("formatLink");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const hrefRef = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  const [position, setPosition] = useState({ left: 0, top: 0, placed: false });

  const close = (restore: boolean) => {
    restoreFocus.current = restore;
    setOpen(false);
  };

  const openMenu = () => {
    onMouseDown?.();
    const draft = readDraft();
    setText(draft.text);
    setHref(draft.href);
    setEditing(Boolean(draft.href));
    setOpen(true);
  };

  useEffect(() => {
    if (!openToken) return;
    openMenu();
  }, [openToken]);

  useComposerMenuCommand("insert-link", rootRef, openMenu);

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeComposerPopover(rect, popover.offsetWidth, popover.offsetHeight);
    setPosition((prev) =>
      prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPosition((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const popover = popoverRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (popover) ro.observe(popover);
    const raf = window.requestAnimationFrame(updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open || !restoreFocus.current) return;
    restoreFocus.current = false;
    restoreComposerTrigger(triggerRef.current);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      e.preventDefault();
      close(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const preferUrl = Boolean(text.trim());
      focusRing((preferUrl ? hrefRef : textRef).current);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const submit = () => {
    if (!onApply(href, text)) return;
    close(false);
  };

  return (
    <div className={open ? "composer-color-menu is-open" : "composer-color-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className={open ? "composer-tool is-active" : "composer-tool"}
        type="button"
        data-composer-tool=""
        data-shortcut="formatLink"
        title={`Insert link (${formatShortcut(binding)})`}
        aria-label="Insert link"
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseDown={(e) => {
          e.preventDefault();
          onMouseDown?.();
        }}
        onClick={() => {
          if (open) close(true);
          else openMenu();
        }}
      >
        <Link size={15} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <form
              ref={popoverRef}
              className={
                position.placed ? "composer-link-popover is-placed" : "composer-link-popover"
              }
              data-z8l-menu=""
              role="dialog"
              aria-label={editing ? "Edit link" : "Insert link"}
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                visibility: position.placed ? "visible" : "hidden",
              }}
            >
              <label className="composer-link-field">
                <span>Text</span>
                <input
                  ref={textRef}
                  type="text"
                  value={text}
                  placeholder="Display text"
                  onChange={(event) => setText(event.target.value)}
                />
              </label>
              <label className="composer-link-field">
                <span>URL</span>
                <input
                  ref={hrefRef}
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  value={href}
                  placeholder="https://"
                  onChange={(event) => setHref(event.target.value)}
                />
              </label>
              <div className="composer-link-actions">
                <button type="button" className="composer-prompt-secondary" onClick={() => close(true)}>
                  Cancel
                </button>
                <button type="submit" className="composer-prompt-primary">
                  {editing ? "Save" : "Insert"}
                </button>
              </div>
            </form>,
            document.body,
          )
        : null}
    </div>
  );
}
