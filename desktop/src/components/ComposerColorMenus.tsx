import { Baseline, CircleSlash, Highlighter, Palette } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  COMPOSE_COLOR_PRESETS,
  FILL_SWATCHES,
  TEXT_SWATCHES,
  type ComposeColorPresetId,
} from "../composeColors";
import { placeComposerPopover } from "./ComposerSizeMenu";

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
            title={color ? color : "Default"}
            aria-pressed={active}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(color)}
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
  const [position, setPosition] = useState({ left: 0, top: 0, placed: false });
  const active = Boolean(color || background);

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

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  return (
    <div className={open ? "composer-color-menu is-open" : "composer-color-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className={active || open ? "composer-tool is-active" : "composer-tool"}
        type="button"
        title="Text color"
        aria-label="Text color"
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseDown={(e) => {
          e.preventDefault();
          onMouseDown?.();
        }}
        onClick={() => setOpen(!open)}
      >
        <Palette size={15} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="composer-color-popover composer-color-popover-combined"
              role="dialog"
              aria-label="Text color"
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                visibility: position.placed ? "visible" : "hidden",
              }}
            >
              <div className="composer-color-section">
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
              </div>
              <div className="composer-color-section">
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
              </div>
              <div className="composer-color-section composer-color-section-presets">
                <span className="composer-color-section-label">Presets</span>
                <div className="composer-preset-list">
                  {COMPOSE_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      className="composer-size-option"
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onPreset(preset.id);
                        setOpen(false);
                      }}
                    >
                      {preset.title}
                    </button>
                  ))}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
