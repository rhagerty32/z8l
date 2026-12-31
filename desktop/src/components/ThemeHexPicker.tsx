import { Pipette } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  hexToRgb,
  hsvToHex,
  normalizeHex,
  rgbToHex,
  rgbToHsv,
  type Hsv,
} from "../themeHex";

export type HexPickerAnchor = { left: number; right: number; top: number; bottom: number };

type EyeDropperConstructor = new () => {
  open: (options?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }>;
};

/**
 * Option A from the Figma board: 400px anchored popover, 18px padding,
 * 12px gaps, 40px controls, 16px radius. Saturation/brightness field,
 * hue rail, eyedropper, hex + RGB inputs, old/new split swatch.
 * Enter or click-away keeps the color; Esc is handled by the editor,
 * which restores the value from when the picker opened.
 */
export function ThemeHexPicker({
  tokenKey,
  section,
  original,
  current,
  anchor,
  onChange,
  onKeep,
  onError,
}: {
  tokenKey: string;
  section: string;
  original: string;
  current: string;
  anchor: HexPickerAnchor;
  onChange: (hex: string) => void;
  onKeep: () => void;
  onError: (message: string) => void;
}) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(hexToRgb(current) ?? { r: 0, g: 0, b: 0 }));
  const [hexText, setHexText] = useState(current);
  const [rgbText, setRgbText] = useState(() => {
    const rgb = hexToRgb(current) ?? { r: 0, g: 0, b: 0 };
    return { r: String(rgb.r), g: String(rgb.g), b: String(rgb.b) };
  });
  const [picking, setPicking] = useState(false);
  const focusedField = useRef<string | null>(null);
  const keepRef = useRef(onKeep);
  keepRef.current = onKeep;

  // Keep the inputs in sync when the color changes from the field, the
  // hue rail, or the eyedropper — but never rewrite the field being typed in.
  useEffect(() => {
    if (focusedField.current !== "hex") setHexText(current);
    const rgb = hexToRgb(current);
    if (rgb && !focusedField.current?.startsWith("rgb")) {
      setRgbText({ r: String(rgb.r), g: String(rgb.g), b: String(rgb.b) });
    }
  }, [current]);

  useEffect(() => {
    popoverRef.current?.focus({ preventScroll: true });
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (popoverRef.current?.contains(target)) return;
      if (target.closest("[data-hex-picker-trigger]")) return;
      keepRef.current();
    };
    document.addEventListener("mousedown", onMouseDown, true);
    return () => document.removeEventListener("mousedown", onMouseDown, true);
  }, []);

  const applyHsv = (next: Hsv) => {
    setHsv(next);
    onChange(hsvToHex(next));
  };

  const applyHex = (hex: string) => {
    const normalized = normalizeHex(hex);
    if (!normalized) return;
    setHsv(rgbToHsv(hexToRgb(normalized)!));
    onChange(normalized);
  };

  const dragField = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const update = (clientX: number, clientY: number) => {
      const s = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const v = 1 - Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      applyHsv({ ...hsv, s, v });
    };
    update(event.clientX, event.clientY);
    const move = (moveEvent: PointerEvent) => update(moveEvent.clientX, moveEvent.clientY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const dragHue = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const update = (clientX: number) => {
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      applyHsv({ ...hsv, h: ratio * 360 });
    };
    update(event.clientX);
    const move = (moveEvent: PointerEvent) => update(moveEvent.clientX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const eyedrop = async () => {
    const EyeDropper = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
    if (!EyeDropper) {
      onError("Eyedropper isn't available in this build — type a hex instead.");
      return;
    }
    setPicking(true);
    try {
      const result = await new EyeDropper().open();
      if (result?.sRGBHex) applyHex(result.sRGBHex);
    } catch {
      // Esc during sampling rejects; the picker just stays open.
    } finally {
      setPicking(false);
      popoverRef.current?.focus({ preventScroll: true });
    }
  };

  const width = 400;
  const estimatedHeight = 376;
  const left = Math.max(
    16,
    Math.min(anchor.right + 18, window.innerWidth - width - 16),
  );
  const top = Math.max(
    16,
    Math.min(anchor.top - 44, window.innerHeight - estimatedHeight - 16),
  );
  const hueColor = hsvToHex({ h: hsv.h, s: 1, v: 1 });

  return (
    <div
      ref={popoverRef}
      className="theme-hex-picker"
      role="dialog"
      aria-label={`Pick a color for ${tokenKey}`}
      tabIndex={-1}
      style={{ left, top }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          onKeep();
        }
      }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="theme-hex-picker-head">
        <strong>{tokenKey}</strong>
        <span className="theme-hex-picker-section">{section}</span>
        <span
          className="theme-hex-picker-split"
          title={`${original} → ${current}`}
          aria-label={`Was ${original}, now ${current}`}
        >
          <i style={{ background: original }} />
          <i style={{ background: current }} />
        </span>
      </div>
      <div
        className="theme-hex-field"
        role="slider"
        aria-label="Saturation and brightness"
        aria-valuetext={current}
        tabIndex={0}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.01;
          if (event.key === "ArrowLeft") applyHsv({ ...hsv, s: Math.max(0, hsv.s - step) });
          else if (event.key === "ArrowRight") applyHsv({ ...hsv, s: Math.min(1, hsv.s + step) });
          else if (event.key === "ArrowUp") applyHsv({ ...hsv, v: Math.min(1, hsv.v + step) });
          else if (event.key === "ArrowDown") applyHsv({ ...hsv, v: Math.max(0, hsv.v - step) });
          else return;
          event.preventDefault();
        }}
        style={{
          background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hueColor})`,
        }}
        onPointerDown={dragField}
      >
        <span
          className="theme-hex-field-thumb"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: current }}
        />
      </div>
      <div
        className="theme-hex-hue"
        role="slider"
        aria-label="Hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        tabIndex={0}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 10 : 1;
          if (event.key === "ArrowLeft") applyHsv({ ...hsv, h: (hsv.h - step + 360) % 360 });
          else if (event.key === "ArrowRight") applyHsv({ ...hsv, h: (hsv.h + step) % 360 });
          else return;
          event.preventDefault();
        }}
        onPointerDown={dragHue}
      >
        <span
          className="theme-hex-hue-thumb"
          style={{ left: `${(hsv.h / 360) * 100}%`, background: hueColor }}
        />
      </div>
      <div className="theme-hex-inputs">
        <button
          type="button"
          className="theme-hex-eyedropper"
          aria-label="Pick a color from anywhere on screen"
          title="Eyedropper — sample anywhere on screen"
          disabled={picking}
          onClick={() => void eyedrop()}
        >
          <Pipette size={16} strokeWidth={1.75} aria-hidden />
        </button>
        <label className="theme-hex-hexbox">
          <i style={{ background: current }} aria-hidden />
          <input
            value={hexText}
            spellCheck={false}
            aria-label="Hex color"
            onFocus={() => { focusedField.current = "hex"; }}
            onBlur={() => { focusedField.current = null; setHexText(current); }}
            onChange={(event) => {
              setHexText(event.target.value);
              applyHex(event.target.value);
            }}
          />
        </label>
        {(["r", "g", "b"] as const).map((channel) => (
          <label key={channel} className="theme-hex-rgbbox">
            <span>{channel.toUpperCase()}</span>
            <input
              value={rgbText[channel]}
              inputMode="numeric"
              aria-label={`${channel.toUpperCase()} channel`}
              onFocus={() => { focusedField.current = `rgb-${channel}`; }}
              onBlur={() => {
                focusedField.current = null;
                const rgb = hexToRgb(current);
                if (rgb) setRgbText({ r: String(rgb.r), g: String(rgb.g), b: String(rgb.b) });
              }}
              onChange={(event) => {
                const next = { ...rgbText, [channel]: event.target.value.replace(/[^0-9]/g, "").slice(0, 3) };
                setRgbText(next);
                const rgb = {
                  r: Number(next.r || 0),
                  g: Number(next.g || 0),
                  b: Number(next.b || 0),
                };
                if (next.r && next.g && next.b) applyHex(rgbToHex(rgb));
              }}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
