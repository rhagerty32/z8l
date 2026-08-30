import { Baseline, CircleSlash, Highlighter, Palette } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  COMPOSE_COLOR_PRESETS,
  FILL_SWATCHES,
  TEXT_SWATCHES,
  type ComposeColorPresetId,
} from "../composeColors";
import { placeComposerPopover } from "./ComposerSizeMenu";

function ComposerPopover({
  open,
  onOpenChange,
  label,
  active,
  icon,
  onMouseDown,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  active: boolean;
  icon: ReactNode;
  onMouseDown?: () => void;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 160, placed: false });

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeComposerPopover(rect, popover.offsetWidth, popover.offsetHeight);
    setPosition((prev) =>
      prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.placed
        ? prev
        : { ...next, placed: true },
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
      onOpenChange(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onOpenChange(false);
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
  }, [open, onOpenChange]);

  return (
    <div className={open ? "composer-color-menu is-open" : "composer-color-menu"} ref={rootRef}>
      <button
        ref={triggerRef}
        className={active || open ? "composer-tool is-active" : "composer-tool"}
        type="button"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseDown={(e) => {
          e.preventDefault();
          onMouseDown?.();
        }}
        onClick={() => onOpenChange(!open)}
      >
        {icon}
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="composer-color-popover"
              role="dialog"
              aria-label={label}
              style={{
                position: "fixed",
                top: position.top,
                left: position.left,
                visibility: position.placed ? "visible" : "hidden",
              }}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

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
  const [open, setOpen] = useState<"color" | "fill" | "preset" | null>(null);

  return (
    <>
      <ComposerPopover
        open={open === "color"}
        onOpenChange={(next) => setOpen(next ? "color" : null)}
        label="Text color"
        active={Boolean(color)}
        icon={<Baseline size={15} strokeWidth={1.75} aria-hidden />}
        onMouseDown={onMouseDown}
      >
        <SwatchRow
          colors={TEXT_SWATCHES}
          value={color}
          onPick={(hex) => {
            onForeground(hex);
            setOpen(null);
          }}
        />
      </ComposerPopover>
      <ComposerPopover
        open={open === "fill"}
        onOpenChange={(next) => setOpen(next ? "fill" : null)}
        label="Highlight"
        active={Boolean(background)}
        icon={<Highlighter size={15} strokeWidth={1.75} aria-hidden />}
        onMouseDown={onMouseDown}
      >
        <SwatchRow
          colors={FILL_SWATCHES}
          value={background}
          onPick={(hex) => {
            onBackground(hex);
            setOpen(null);
          }}
        />
      </ComposerPopover>
      <ComposerPopover
        open={open === "preset"}
        onOpenChange={(next) => setOpen(next ? "preset" : null)}
        label="Presets"
        active={false}
        icon={<Palette size={15} strokeWidth={1.75} aria-hidden />}
        onMouseDown={onMouseDown}
      >
        <div className="composer-preset-list">
          {COMPOSE_COLOR_PRESETS.map((preset) => (
            <button
              key={preset.id}
              className="composer-size-option"
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onPreset(preset.id);
                setOpen(null);
              }}
            >
              {preset.title}
            </button>
          ))}
        </div>
      </ComposerPopover>
    </>
  );
}
