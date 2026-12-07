/**
 * Pure app-icon choice helpers. No Electron imports, so the main process,
 * the sandboxed preload contract, and node --test can all share them.
 */

export type AppIconStyle = "system" | "light" | "dark" | "clear";

/** A flat picture of the icon. Clear has one per Mac appearance, as drawn in the Figma. */
export type PlatedIcon = "light" | "dark" | "clear-light" | "clear-dark";

/** What the Dock should show: a plated picture, or the app's own layered icon that macOS styles itself. */
export type AppIconTarget = PlatedIcon | "system";

export const DEFAULT_APP_ICON: AppIconStyle = "system";

export function isAppIconStyle(value: unknown): value is AppIconStyle {
  return value === "system" || value === "light" || value === "dark" || value === "clear";
}

/** Anything unknown or missing falls back to System, same as a fresh install. */
export function parseAppIconStyle(value: unknown): AppIconStyle {
  return isAppIconStyle(value) ? value : DEFAULT_APP_ICON;
}

/**
 * Light and Dark stay put. Clear follows the Mac's light or dark mode (Clear Light, Clear Dark).
 * System is the layered icon inside the app, which macOS draws in the Mac's icon style, so it needs
 * no picture. Without that layered icon (dev builds) System falls back to Light or Dark by mode.
 */
export function resolveAppIconStyle(
  style: AppIconStyle,
  deviceDark: boolean,
  options: { layeredIcon?: boolean } = {},
): AppIconTarget {
  if (style === "system") return options.layeredIcon ? "system" : deviceDark ? "dark" : "light";
  if (style === "clear") return deviceDark ? "clear-dark" : "clear-light";
  return style;
}

/**
 * The .app folder that contains this executable, or null outside a bundle.
 * The executable lives in <name>.app/Contents/MacOS/<exe>, so the bundle is three levels up.
 * (Two levels up is Contents, which silently stopped the icon from ever being written.)
 */
export function bundlePathFromExecPath(execPath: string): string | null {
  const marker = ".app/Contents/MacOS/";
  const at = execPath.indexOf(marker);
  if (at <= 0) return null;
  const rest = execPath.slice(at + marker.length);
  if (!rest || rest.includes("/")) return null;
  return execPath.slice(0, at + ".app".length);
}

/** What to do to the app bundle's own icon so it matches the pick while z8l is quit. */
export type BundleIconAction = "write" | "clear" | "none";

/**
 * `written` is what we last put on this exact bundle (the marker saved in prefs), and
 * `hasCustomIcon` is whether the bundle has an Icon file right now. An update swaps the whole
 * bundle, which drops the icon, so a missing icon always means "write again".
 */
export function bundleIconAction(input: { target: AppIconTarget; written: string | null; hasCustomIcon: boolean }): BundleIconAction {
  if (input.target === "system") return input.hasCustomIcon ? "clear" : "none";
  return input.hasCustomIcon && input.written === input.target ? "none" : "write";
}

/** What to do for the bundle icon as z8l quits. */
export type QuitIconAction = "skip" | "write" | "refresh";

/**
 * The Dock keeps drawing a quit app from whatever icon it last cached, so a quit that touches nothing
 * can leave the default icon on screen even though `Icon\r` is on the bundle. A normal quit therefore
 * checks the file is still there (write it again if not) and asks macOS to re-read it. System has no
 * file to keep, and a quit that installs an update must leave the bundle plain for the swap.
 */
export function quitBundleIconAction(input: { target: AppIconTarget; hasCustomIcon: boolean; stagedUpdate: boolean }): QuitIconAction {
  if (input.target === "system" || input.stagedUpdate) return "skip";
  return input.hasCustomIcon ? "refresh" : "write";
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
export function createIconApplier(apply: (icon: AppIconTarget) => boolean) {
  let current: AppIconTarget | null = null;
  return {
    /** Returns true when the Dock was actually changed. */
    apply(icon: AppIconTarget, options: { force?: boolean } = {}): boolean {
      if (current === icon && !options.force) return false;
      if (!apply(icon)) return false;
      current = icon;
      return true;
    },
    current(): AppIconTarget | null {
      return current;
    },
  };
}
