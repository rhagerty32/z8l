import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getAppPrefs } from "../appPrefs";
import {
  goAction,
  goTargetLabel,
  initialGoIndex,
  matchGoTarget,
  visibleGoTargets,
  type GoContext,
  type GoTarget,
} from "../goTo";
import { stepPersonItem } from "../personPopoverNav";
import { getBinding, shortcutKeyParts, type ShortcutBinding } from "../shortcuts";
import { actions, type AppState } from "../store";
import { Keycaps, ShortcutKeys } from "./ShortcutHint";

const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };

function goContext(): GoContext {
  const prefs = getAppPrefs();
  return {
    inboxSortMode: prefs.inboxSortMode,
    waitingEnabled: prefs.waitingEnabled,
    legacySentMailbox: prefs.legacySentMailbox,
  };
}

function focusMailboxList() {
  const paint = () => {
    const row =
      document.querySelector<HTMLElement>(".list-pane .conv-row.is-selected, .list-pane .pin-cell.is-selected") ??
      document.querySelector<HTMLElement>(".list-pane .conv-row, .list-pane .pin-cell") ??
      document.querySelector<HTMLElement>(".list-pane");
    row?.focus({ preventScroll: true });
  };
  window.requestAnimationFrame(paint);
}

export function GoHint({ state, onClose }: { state: AppState; onClose: () => void }) {
  const ctx = goContext();
  const targets = visibleGoTargets(ctx);
  const leader = getBinding("openGo");
  const leaderParts = leader.key ? shortcutKeyParts(leader) : ["G"];
  const [active, setActive] = useState(() => initialGoIndex(targets, state.nav));
  const restoreRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const activeIndex = targets.length === 0 ? 0 : Math.min(active, targets.length - 1);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const close = (restore: boolean) => {
    const target = restoreRef.current;
    onCloseRef.current();
    if (!restore || !target?.isConnected) return;
    window.requestAnimationFrame(() => {
      if (target.isConnected) target.focus({ preventScroll: true });
    });
  };

  const activate = (target: GoTarget) => {
    const action = goAction(target, ctx);
    onCloseRef.current();
    if (action.kind === "settings") {
      actions().openSettings();
      return;
    }
    actions().selectNav(action.nav);
    focusMailboxList();
  };

  useLayoutEffect(() => {
    const current = document.activeElement;
    if (current instanceof HTMLElement && !current.closest(".go-hint")) restoreRef.current = current;
  }, []);

  useLayoutEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(".go-hint-row.is-active");
    if (row && document.activeElement !== row) {
      row.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    }
    row?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const hint = document.querySelector(".go-hint");
      if (hint && event.target instanceof Node && hint.contains(event.target)) return;
      close(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.metaKey || event.ctrlKey || event.altKey) {
        close(false);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close(true);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End" || event.key === "Tab") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setActive((current) => stepPersonItem(targets.length, Math.min(current, targets.length - 1), event.key, event.shiftKey));
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const target = targets[activeIndex];
        if (target) activate(target);
        return;
      }
      if (event.key === "Shift") return;
      const matched = matchGoTarget(event.key, ctx);
      event.preventDefault();
      event.stopImmediatePropagation();
      if (matched) activate(matched);
      else close(true);
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [activeIndex, ctx.inboxSortMode, ctx.legacySentMailbox, ctx.waitingEnabled, targets.length]);

  const footerLabel = "Arrow keys move, Return opens, Escape closes";

  return createPortal(
    <div className="go-hint" role="dialog" aria-modal="true" aria-label="Go to">
      <header className="go-hint-head">
        <Keycaps parts={leaderParts.length ? leaderParts : ["G"]} />
        <strong>Go to</strong>
      </header>
      <div className="go-hint-list" ref={listRef} role="listbox" aria-label="Go to">
        {targets.map((target, index) => {
          const selected = index === activeIndex;
          const label = goTargetLabel(target, ctx.inboxSortMode);
          return (
            <button
              key={target.id}
              type="button"
              role="option"
              aria-selected={selected}
              data-go-key={target.key}
              className={selected ? "go-hint-row is-active" : "go-hint-row"}
              onMouseEnter={() => setActive(index)}
              onClick={() => activate(target)}
            >
              <span>{label}</span>
              <Keycaps parts={[target.key.length === 1 ? target.key.toUpperCase() : target.key]} />
            </button>
          );
        })}
      </div>
      <p className="go-hint-foot" aria-label={footerLabel}>
        <span>
          <ShortcutKeys binding={UP_BINDING} />
          <ShortcutKeys binding={DOWN_BINDING} />
          move
        </span>
        <span>
          <ShortcutKeys binding={ENTER_BINDING} />
          open
        </span>
        <span>
          <ShortcutKeys binding={ESCAPE_BINDING} />
          close
        </span>
      </p>
    </div>,
    document.body,
  );
}
