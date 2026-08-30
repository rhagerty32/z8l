/** Port of `MailComposeHTML` text/fill swatches and `ComposeColorPreset`. */

export const TEXT_SWATCHES: (string | null)[] = [
  null,
  "#d12e2e",
  "#e67314",
  "#b8870a",
  "#2e853d",
  "#147a85",
  "#2e61d1",
  "#7a38ad",
];

export const FILL_SWATCHES: (string | null)[] = [
  null,
  "#fff59e",
  "#ffcc80",
  "#c7f0c7",
  "#b8edef",
  "#fac7e0",
  "#d9c7f5",
  "#d1e0fa",
];

export type ComposeColorPresetId = "default" | "highlight" | "callout" | "warn" | "mute" | "code";

export const COMPOSE_COLOR_PRESETS: { id: ComposeColorPresetId; title: string }[] = [
  { id: "default", title: "Default" },
  { id: "highlight", title: "Highlight" },
  { id: "callout", title: "Callout" },
  { id: "warn", title: "Warn" },
  { id: "mute", title: "Mute" },
  { id: "code", title: "Code" },
];

export function presetPaint(id: ComposeColorPresetId): { color: string | null; background: string | null } {
  switch (id) {
    case "default":
    case "code":
      return { color: null, background: null };
    case "highlight":
      return { color: null, background: "#fff59e" };
    case "callout":
      return { color: "#ffffff", background: "#1a73e8" };
    case "warn":
      return { color: "#3d2624", background: "#ffcc80" };
    case "mute":
      return { color: "#5e6369", background: null };
  }
}

export function cssColorToHex(value: string): string | null {
  const s = value.trim().toLowerCase();
  if (!s || s === "inherit" || s === "transparent" || s === "currentcolor") return null;
  const hex = s.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    const h = hex[1];
    if (h.length === 3) return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
    if (h.length >= 6) return `#${h.slice(0, 6)}`;
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!rgb) return null;
  const to = (n: string) => Number(n).toString(16).padStart(2, "0");
  return `#${to(rgb[1])}${to(rgb[2])}${to(rgb[3])}`;
}
