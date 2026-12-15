import { Check, ChevronsUpDown, Forward, Reply, ReplyAll } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { focusComposerToolbar } from "../composerFields";
import { menuMoveDelta, menuTypeaheadIndex, menuTypeaheadKey } from "../menuTypeahead";
import { formatShortcut, getBinding, useShortcutBindings } from "../shortcuts";
import { isUiPreviewEnv, replyPreview, replyPreviewOpener, type ReplyPreview } from "../uiPreview";
import { placeContextMenu } from "./ContextMenu";
import { restoreComposerTrigger, useComposerMenuCommand } from "./ComposerSizeMenu";
import type { ReplyMode } from "./RecipientEditor";

const OPTIONS: { value: ReplyMode; label: string; icon: typeof Reply }[] = [
  { value: "replyAll", label: "Reply all", icon: ReplyAll },
  { value: "reply", label: "Reply", icon: Reply },
];

const FORWARD_OPTIONS: { value: "latest" | "thread"; label: string }[] = [
  { value: "latest", label: "Latest message" },
  { value: "thread", label: "Entire thread" },
];


const GAP = 6;
const REPLY_PREVIEW_OFF: ReplyPreview = { mode: "off", item: "" };

function placeReplyModeMenu(trigger: DOMRect, width: number, height: number) {
  const belowTop = trigger.bottom + GAP;
  const aboveTop = trigger.top - GAP - height;
  const roomBelow = window.innerHeight - 8 - belowTop;
  const top = roomBelow >= height ? belowTop : aboveTop;
  return placeContextMenu(trigger.right - width, top, width, height);
}

function menuItems(root: ParentNode | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("[data-reply-mode-item]"));
}

export function ReplyModeMenu({
  value,
  onChange,
  onForward,
}: {
  value: ReplyMode;
  onChange: (mode: ReplyMode) => void;
  onForward?: (scope: "latest" | "thread") => void;
}) {
  const previewSeed = useRef(isUiPreviewEnv() ? replyPreview() : REPLY_PREVIEW_OFF).current;
  const [open, setOpen] = useState(() => previewSeed.mode === "home" || previewSeed.mode === "focus");
  useShortcutBindings();
  const openBinding = getBinding("openReplyMode");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onForwardRef = useRef(onForward);
  onForwardRef.current = onForward;
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });
  const current = value === "reply" ? "Reply" : value === "forward" ? "Forward" : "Reply all";

  useComposerMenuCommand("reply-mode", rootRef, () => setOpen(true));

  const close = (restore: boolean) => {
    restoreFocus.current = restore;
    setOpen(false);
  };

  const select = (mode: ReplyMode) => {
    onChangeRef.current(mode);
    close(true);
  };

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeReplyModeMenu(rect, menu.offsetWidth, menu.offsetHeight);
    setPos((prev) =>
      prev.left === next.left && prev.top === next.top && prev.placed ? prev : { ...next, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const menu = menuRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (menu) ro.observe(menu);
    const raf = window.requestAnimationFrame(updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open, value]);

  useLayoutEffect(() => {
    if (!open || !pos.placed) return;
    const menu = menuRef.current;
    if (!menu) return;
    const seeded =
      previewSeed.mode === "focus" && previewSeed.item
        ? menu.querySelector<HTMLElement>(`[data-reply-mode-value="${previewSeed.item}"]`)
        : null;
    const currentItem =
      seeded ??
      menu.querySelector<HTMLElement>('[data-reply-mode-item][aria-checked="true"]') ??
      menu.querySelector<HTMLElement>("[data-reply-mode-item]");
    if (!currentItem) return;
    if (menu.contains(document.activeElement)) return;
    currentItem.focus({ preventScroll: true });
    // Opening click can restore focus to the trigger after this frame.
    const id = window.requestAnimationFrame(() => {
      if (!menu.contains(document.activeElement)) currentItem.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [open, pos.placed, previewSeed]);

  useLayoutEffect(() => {
    if (open || !restoreFocus.current) return;
    restoreFocus.current = false;
    restoreComposerTrigger(triggerRef.current);
  }, [open]);

  useLayoutEffect(() => {
    if (previewSeed.mode !== "return") return;
    restoreComposerTrigger(triggerRef.current ?? replyPreviewOpener(document));
  }, [previewSeed]);

  useEffect(() => {
    if (!open) return;
    let typeBuffer = "";
    let typeAt = 0;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      event.preventDefault();
      close(true);
    };
    const onKey = (event: KeyboardEvent) => {
      const menu = menuRef.current;
      const trigger = triggerRef.current;
      const target = event.target;
      const inMenu = Boolean(menu && target instanceof Node && menu.contains(target));
      const onTrigger = target === trigger;
      if (!inMenu && !onTrigger && event.key !== "Escape") return;

      const list = menuItems(menu);
      const active = target instanceof HTMLButtonElement ? list.indexOf(target) : -1;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }

      if (!inMenu && !onTrigger) return;

      if (event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        if (!list.length) return;
        const delta = event.shiftKey ? -1 : 1;
        const next =
          active < 0
            ? event.shiftKey
              ? list.length - 1
              : 0
            : (active + delta + list.length) % list.length;
        list[next]?.focus({ preventScroll: true });
        return;
      }

      const mods = { meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
      const move = menuMoveDelta(event.key, mods);
      if (move || event.key === "Home" || event.key === "End") {
        if ((event.key === "Home" || event.key === "End") && (event.metaKey || event.ctrlKey || event.altKey)) return;
        event.preventDefault();
        event.stopPropagation();
        typeBuffer = "";
        if (!list.length) return;
        const last = list.length - 1;
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : move === 1
                ? active < 0
                  ? 0
                  : (active + 1) % list.length
                : active < 0
                  ? last
                  : (active - 1 + list.length) % list.length;
        list[next]?.focus({ preventScroll: true });
        return;
      }

      const typed = menuTypeaheadKey(event.key, mods);
      if (typed && inMenu) {
        event.preventDefault();
        event.stopPropagation();
        const now = Date.now();
        if (now - typeAt > 700) typeBuffer = "";
        typeAt = now;
        typeBuffer += typed;
        const labels = list.map((item) => item.querySelector(".reply-mode-option-label")?.textContent?.trim() ?? "");
        let hit = menuTypeaheadIndex(labels, active, typeBuffer);
        if (hit < 0 && typeBuffer.length > 1) {
          typeBuffer = typed;
          hit = menuTypeaheadIndex(labels, active, typeBuffer);
        }
        if (hit >= 0) list[hit]?.focus({ preventScroll: true });
        return;
      }

      if ((event.key === "Enter" || event.key === " ") && inMenu) {
        event.preventDefault();
        event.stopPropagation();
        const item = active >= 0 ? list[active] : list.find((el) => el.getAttribute("aria-checked") === "true");
        const mode = item?.getAttribute("data-reply-mode-value");
        if (mode === "reply" || mode === "replyAll" || mode === "forward") select(mode);
        if (mode === "forward-latest" || mode === "forward-thread") {
          const scope = mode === "forward-thread" ? "thread" : "latest";
          if (onForwardRef.current) onForwardRef.current(scope);
          else select("forward");
          if (onForwardRef.current) close(true);
        }
      }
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

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (open) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(true);
  };

  return (
    <div className="reply-mode" ref={rootRef}>
      <button
        ref={triggerRef}
        className="reply-mode-trigger"
        type="button"
        data-reply-opener=""
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Choose Reply, Reply all, or Forward (${formatShortcut(openBinding)})`}
        title={`Reply mode (${formatShortcut(openBinding)})`}
        onKeyDown={(event) => {
          onTriggerKeyDown(event);
          if (open || event.defaultPrevented || event.key !== "Tab" || event.altKey || event.metaKey || event.ctrlKey) return;
          if (event.shiftKey) {
            const body = event.currentTarget.closest(".composer-wrap")?.querySelector<HTMLElement>(
              "[data-composer-field='body']",
            );
            if (!body) return;
            event.preventDefault();
            body.focus({ preventScroll: true });
            return;
          }
          if (focusComposerToolbar(event.currentTarget)) event.preventDefault();
        }}
        onClick={() => {
          if (open) close(true);
          else setOpen(true);
        }}
      >
        {current}
        <ChevronsUpDown size={12} strokeWidth={2} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className={pos.placed ? "reply-mode-popover is-placed" : "reply-mode-popover"}
              data-z8l-menu=""
              role="menu"
              aria-label="Choose Reply, Reply all, or Forward"
              style={{ left: pos.left, top: pos.top }}
              onPointerOver={(event) => {
                const item =
                  event.target instanceof Element
                    ? event.target.closest<HTMLElement>("[data-reply-mode-item]")
                    : null;
                if (!item || item === document.activeElement) return;
                item.focus({ preventScroll: true });
              }}
            >
              <div className="reply-mode-kicker">Addressing</div>
              <div className="reply-mode-list">
                {OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const selected = value === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      data-reply-mode-item=""
                      data-reply-mode-value={option.value}
                      tabIndex={-1}
                      className={selected ? "reply-mode-option is-checked" : "reply-mode-option"}
                      onClick={() => select(option.value)}
                    >
                      <span className="reply-mode-option-icon">
                        <Icon size={14} strokeWidth={1.75} />
                      </span>
                      <span className="reply-mode-option-label">{option.label}</span>
                      {selected ? (
                        <span className="reply-mode-check">
                          <Check size={13} strokeWidth={2.25} aria-hidden />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <div className="reply-mode-kicker is-next">Forward</div>
              <div className="reply-mode-list">
                {FORWARD_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitem"
                    data-reply-mode-item=""
                    data-reply-mode-value={`forward-${option.value}`}
                    tabIndex={-1}
                    className="reply-mode-option"
                    onClick={() => {
                      if (onForwardRef.current) {
                        onForwardRef.current(option.value);
                        close(true);
                        return;
                      }
                      select("forward");
                    }}
                  >
                    <span className="reply-mode-option-icon">
                      <Forward size={14} strokeWidth={1.75} />
                    </span>
                    <span className="reply-mode-option-label">{option.label}</span>
                  </button>
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
