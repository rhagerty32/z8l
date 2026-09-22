import { Baseline, CircleSlash, Highlighter, Palette } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  COMPOSE_COLOR_PRESETS,
  FILL_SWATCHES,
  TEXT_SWATCHES,
  type ComposeColorPresetId,
} from "../composeColors";
import {
  FormatMenuHints,
  bindFormatPopoverKeys,
  focusFormatItem,
  focusFormatItemFromPointer,
  focusRing,
  formatItems,
  placeComposerPopover,
  restoreComposerTrigger,
} from "./ComposerSizeMenu";

function SwatchRow({
  colors,
  value,
  onPick,
}: {
  colors: (string | null)[];
  value: string | null;
  onPick: (color: string | null) => void;
}) {
  return (
    <div className="composer-swatch-row">
      {colors.map((color) => {
        const active = color === value;
        return (
          <button
            key={color ?? "none"}
            className={active ? "composer-swatch is-active" : "composer-swatch"}
            type="button"
            data-color-item=""
            tabIndex={-1}
            title={color ? color : "Default"}
            aria-label={color ? color : "Default"}
            aria-pressed={active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              onPick(color);
              focusRing(e.currentTarget);
            }}
          >
            {color ? (
              <span className="composer-swatch-fill" style={{ background: color }} />
            ) : (
              <CircleSlash size={12} strokeWidth={2} aria-hidden />
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ComposerColorMenus({
  color,
  background,
  onForeground,
  onBackground,
  onPreset,
  onMouseDown,
}: {
  color: string | null;
  background: string | null;
  onForeground: (hex: string | null) => void;
  onBackground: (hex: string | null) => void;
  onPreset: (id: ComposeColorPresetId) => void;
  onMouseDown?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const [position, setPosition] = useState({ left: 0, top: 0, placed: false });
  const active = Boolean(color || background);

  const close = (restore: boolean) => {
    restoreFocus.current = restore;
    setOpen(false);
  };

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
      close(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    const unbind = bindFormatPopoverKeys(popoverRef, triggerRef, "[data-color-item]", close);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      unbind();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let again = 0;
    const frame = window.requestAnimationFrame(() => {
      const popover = popoverRef.current;
      if (!popover) return;
      const items = formatItems(popover, "[data-color-item]");
      const currentItem =
        popover.querySelector<HTMLElement>('[data-color-item][aria-pressed="true"]') ?? items[0];
      focusFormatItem(items, currentItem);
      again = window.requestAnimationFrame(() => {
        if (!popover.isConnected) return;
        if (!popover.contains(document.activeElement)) focusFormatItem(items, currentItem);
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(again);
    };
  }, [open]);

  return (
    <div className={open ? "composer-color-menu is-open" : "composer-color-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className={active || open ? "composer-tool is-active" : "composer-tool"}
        type="button"
        data-composer-tool=""
        title="Text color"
        aria-label="Text color"
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseDown={(e) => {
          e.preventDefault();
          onMouseDown?.();
        }}
        onKeyDown={(e) => {
          if (open) return;
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          e.stopPropagation();
          setOpen(true);
        }}
        onClick={() => {
          if (open) close(true);
          else setOpen(true);
        }}
      >
        <Palette size={15} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className={
                position.placed
                  ? "composer-color-popover composer-color-popover-combined is-placed"
                  : "composer-color-popover composer-color-popover-combined"
              }
              data-z8l-menu=""
              role="dialog"
              aria-label="Text color"
              onPointerOver={(event) => focusFormatItemFromPointer(event, "[data-color-item]")}
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                visibility: position.placed ? "visible" : "hidden",
              }}
            >
              <div className="composer-color-kicker">Color</div>
              <section className="composer-color-well">
                <span className="composer-color-section-label">
                  <Baseline size={12} strokeWidth={2} aria-hidden />
                  Text
                </span>
                <SwatchRow
                  colors={TEXT_SWATCHES}
                  value={color}
                  onPick={(hex) => {
                    onForeground(hex);
                  }}
                />
              </section>
              <section className="composer-color-well">
                <span className="composer-color-section-label">
                  <Highlighter size={12} strokeWidth={2} aria-hidden />
                  Highlight
                </span>
                <SwatchRow
                  colors={FILL_SWATCHES}
                  value={background}
                  onPick={(hex) => {
                    onBackground(hex);
                  }}
                />
              </section>
              <section className="composer-color-well">
                <span className="composer-color-section-label">Presets</span>
                <div className="composer-size-list">
                  {COMPOSE_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      className="composer-size-option"
                      type="button"
                      data-color-item=""
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onPreset(preset.id);
                        close(true);
                      }}
                    >
                      {preset.title}
                    </button>
                  ))}
                </div>
              </section>
              <FormatMenuHints />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
