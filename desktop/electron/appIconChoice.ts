/**
 * Pure app-icon choice helpers. No Electron imports, so the main process,
 * the sandboxed preload contract, and node --test can all share them.
 */

export type AppIconStyle = "system" | "light" | "dark" | "clear";

export type PlatedIcon = Exclude<AppIconStyle, "system">;

export const DEFAULT_APP_ICON: AppIconStyle = "system";

export function isAppIconStyle(value: unknown): value is AppIconStyle {
  return value === "system" || value === "light" || value === "dark" || value === "clear";
}

/** Anything unknown or missing falls back to System, same as a fresh install. */
export function parseAppIconStyle(value: unknown): AppIconStyle {
  return isAppIconStyle(value) ? value : DEFAULT_APP_ICON;
}

/** System follows the Mac's appearance; Light, Dark and Clear stay put. */
export function resolveAppIconStyle(style: AppIconStyle, deviceDark: boolean): PlatedIcon {
  if (style === "system") return deviceDark ? "dark" : "light";
  return style;
}

/**
 * Renderer windows get the saved choice as a launch argument so Settings can
 * draw the right selection on first paint, before any IPC round trip.
 * electron/preload.cjs parses this same prefix; keep the two in sync.
 */
export const APP_ICON_ARG_PREFIX = "--z8l-app-icon=";

export function appIconArg(style: AppIconStyle): string {
  return `${APP_ICON_ARG_PREFIX}${parseAppIconStyle(style)}`;
}

/** null when the argument is missing or holds something we don't know. */
export function appIconFromArgv(argv: readonly string[]): AppIconStyle | null {
  for (let i = argv.length - 1; i >= 0; i -= 1) {
    const arg = argv[i];
    if (typeof arg !== "string" || !arg.startsWith(APP_ICON_ARG_PREFIX)) continue;
    const value = arg.slice(APP_ICON_ARG_PREFIX.length);
    return isAppIconStyle(value) ? value : null;
  }
  return null;
}

/**
 * Tracks the last icon actually handed to the Dock so repeated calls
 * (launch, ready, every nativeTheme "updated") don't redraw the same tile.
 */
export function createIconApplier(apply: (icon: PlatedIcon) => boolean) {
  let current: PlatedIcon | null = null;
  return {
    /** Returns true when the Dock was actually changed. */
    apply(icon: PlatedIcon, options: { force?: boolean } = {}): boolean {
      if (current === icon && !options.force) return false;
      if (!apply(icon)) return false;
      current = icon;
      return true;
    },
    current(): PlatedIcon | null {
      return current;
    },
  };
}
