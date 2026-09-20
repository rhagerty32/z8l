import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "../icons";
import { stepPersonItem } from "../personPopoverNav";
import { formatShortcutLabel, type ShortcutBinding } from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const PREV_BINDING: ShortcutBinding = { key: "enter", shift: true };

function findActionChips(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-find-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

function findFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  const input = root.querySelector<HTMLElement>("input");
  return [input, ...findActionChips(root)].filter((el): el is HTMLElement => Boolean(el));
}

export function ThreadFindBar({
  query,
  currentIndex,
  total,
  onQuery,
  onNext,
  onPrevious,
  onClose,
  focusNonce,
  compact = false,
}: {
  query: string;
  currentIndex: number;
  total: number;
  onQuery: (value: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  focusNonce: number;
  compact?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const close = () => {
    const restore = restoreRef.current;
    onCloseRef.current();
    restore?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) restoreRef.current = active;
  }, []);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusNonce]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      event.preventDefault();
      event.stopPropagation();
      const focusables = findFocusables(rootRef.current);
      if (!focusables.length) {
        rootRef.current?.focus({ preventScroll: true });
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = target ? focusables.indexOf(target) : -1;
      const next = focusables[stepPersonItem(focusables.length, active, "Tab", event.shiftKey)];
      next?.focus({ preventScroll: true });
      setSelectedKey(next?.dataset.findKey ?? null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const onBarKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target === input.current || target?.tagName === "INPUT") {
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.shiftKey) onPrevious();
        else onNext();
      }
      return;
    }

    const chips = findActionChips(rootRef.current);
    const activeChip = target ? chips.indexOf(target) : -1;
    if (activeChip < 0) return;
    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      if (!chips.length) return;
      event.preventDefault();
      event.stopPropagation();
      const next = chips[stepPersonItem(chips.length, activeChip, event.key)] ?? null;
      next?.focus({ preventScroll: true });
      setSelectedKey(next?.dataset.findKey ?? null);
    }
  };

  const trimmed = query.trim();
  const countState = !trimmed ? "empty" : total === 0 ? "none" : "hits";
  const countLabel =
    countState === "empty" ? "Type to find" : countState === "none" ? "No results" : `${currentIndex + 1} of ${total}`;
  const prevHint = formatShortcutLabel(PREV_BINDING);
  const nextHint = formatShortcutLabel(ENTER_BINDING);
  const closeHint = formatShortcutLabel(ESCAPE_BINDING);
  const chipClass = (key: string) =>
    ["thread-find-chip", selectedKey === key ? "is-selected" : ""].filter(Boolean).join(" ");

  return (
    <div
      ref={rootRef}
      className={compact ? "thread-find-bar is-chrome" : "thread-find-bar"}
      role="search"
      aria-label="Find in thread"
      tabIndex={-1}
      onKeyDown={onBarKeyDown}
    >
      <div className="thread-find-head">
        <span className="thread-find-kicker">Find</span>
        <span className={`thread-find-count is-${countState}`}>{countLabel}</span>
      </div>
      <div className="thread-find-well">
        <span className="thread-find-mark" aria-hidden>
          <Icon name="search" size={13} />
        </span>
        <input
          ref={input}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={compact ? "in thread" : "Find in thread"}
          spellCheck={false}
          aria-label="Find in thread"
        />
      </div>
      <div className="thread-find-actions">
        <button
          type="button"
          className={chipClass("prev")}
          data-find-item=""
          data-find-key="prev"
          title={prevHint ? `Find previous (${prevHint})` : "Find previous"}
          aria-label="Find previous"
          onClick={onPrevious}
          disabled={total === 0}
          onFocus={() => total > 0 && setSelectedKey("prev")}
          onPointerEnter={() => total > 0 && setSelectedKey("prev")}
        >
          <Icon name="chevronUp" size={13} />
          Prev
        </button>
        <button
          type="button"
          className={chipClass("next")}
          data-find-item=""
          data-find-key="next"
          title={nextHint ? `Find next (${nextHint})` : "Find next"}
          aria-label="Find next"
          onClick={onNext}
          disabled={total === 0}
          onFocus={() => total > 0 && setSelectedKey("next")}
          onPointerEnter={() => total > 0 && setSelectedKey("next")}
        >
          <Icon name="chevronDown" size={13} />
          Next
        </button>
        <button
          type="button"
          className={chipClass("close")}
          data-find-item=""
          data-find-key="close"
          title={closeHint ? `Close (${closeHint})` : "Close"}
          aria-label="Close find"
          onClick={close}
          onFocus={() => setSelectedKey("close")}
          onPointerEnter={() => setSelectedKey("close")}
        >
          <Icon name="close" size={13} />
          Close
        </button>
      </div>
      <p className="thread-find-hints">
        <span>
          <ShortcutKeys binding={ENTER_BINDING} />
          next
        </span>
        <span>
          <ShortcutKeys binding={PREV_BINDING} />
          previous
        </span>
        <span>
          <ShortcutKeys binding={ESCAPE_BINDING} />
          close
        </span>
      </p>
    </div>
  );
}
