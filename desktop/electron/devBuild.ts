/** Unpackaged and `electron .` launches are local builds. Packaged apps are the installed copy. */
export function isDevBuild(input: { isPackaged: boolean; defaultApp?: boolean }): boolean {
  return !input.isPackaged || input.defaultApp === true;
}

/** Passed to the renderer so the sidebar can mark a local build. Keep in sync with preload.cjs. */
export const DEV_BUILD_ARG = "--z8l-dev-build";

export function devBuildFromArgv(argv: readonly string[]): boolean {
  return argv.includes(DEV_BUILD_ARG);
}

export function desktopDataFolder(dev: boolean): string {
  return dev ? "z8l-desktop-dev" : "z8l-desktop";
}

export function chromiumDataFolder(dev: boolean): string {
  return dev ? "z8l-dev" : "z8l";
}
