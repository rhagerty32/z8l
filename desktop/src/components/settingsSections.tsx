import type { SettingsSection } from "../store";
import { lazyView } from "./lazyView";

/**
 * Every settings section except General (the default landing page, bundled with
 * the modal shell) is its own chunk. Opening Settings therefore parses only the
 * shell + General instead of all ~13k lines of sections; the rest preload at
 * idle (see preloadSettingsSections) or on nav hover, so switching is instant.
 */
export const SettingsCompose = lazyView(() => import("./SettingsCompose"), "SettingsCompose");
export const SettingsAccounts = lazyView(() => import("./SettingsAccounts"), "SettingsAccounts");
export const SettingsStats = lazyView(() => import("./SettingsStats"), "SettingsStats");
export const SettingsTheme = lazyView(() => import("./SettingsTheme"), "SettingsTheme");
export const SettingsSidebarPages = lazyView(() => import("./SettingsSidebarPages"), "SettingsSidebarPages");
export const SettingsThreadList = lazyView(() => import("./SettingsThreadList"), "SettingsThreadList");
export const SettingsReading = lazyView(() => import("./SettingsThreads"), "SettingsReading");
export const SettingsShortcuts = lazyView(() => import("./SettingsShortcuts"), "SettingsShortcuts");
export const SettingsLabels = lazyView(() => import("./SettingsLabels"), "SettingsLabels");
export const SettingsFilters = lazyView(() => import("./SettingsFilters"), "SettingsFilters");
export const SettingsIntegrations = lazyView(() => import("./SettingsIntegrations"), "SettingsIntegrations");
export const SettingsDevices = lazyView(
  () => import("./SettingsDevices"),
  "SettingsDevices",
  <div className="settings-general settings-devices">
    <header className="settings-header">
      <div>
        <h2>Devices</h2>
        <p>Sync mail and setup straight from this Mac to your phone.</p>
      </div>
    </header>
    <div className="settings-body settings-general-body">
      <div className="devices-skeleton" aria-hidden>
        <span />
        <span />
        <span />
      </div>
    </div>
  </div>,
);
export const SettingsReview = lazyView(() => import("./SettingsReview"), "SettingsReview");
export const SettingsLabs = lazyView(() => import("./SettingsLabs"), "SettingsLabs");

const PRELOADERS: Partial<Record<SettingsSection, () => Promise<unknown>>> = {
  compose: SettingsCompose.preload,
  accounts: SettingsAccounts.preload,
  stats: SettingsStats.preload,
  theme: SettingsTheme.preload,
  sidebar: SettingsSidebarPages.preload,
  threadlist: SettingsThreadList.preload,
  reading: SettingsReading.preload,
  shortcuts: SettingsShortcuts.preload,
  labels: SettingsLabels.preload,
  filters: SettingsFilters.preload,
  integrations: SettingsIntegrations.preload,
  devices: SettingsDevices.preload,
  review: SettingsReview.preload,
  labs: SettingsLabs.preload,
};

/** Fetch one section's chunk ahead of the click (nav hover / focus). */
export function preloadSettingsSection(section: SettingsSection): void {
  void PRELOADERS[section]?.().catch(() => {});
}

let sectionsPreloaded = false;

/** Fetch every section chunk, one per idle slice so parsing never janks mail. */
export function preloadSettingsSections(): void {
  if (sectionsPreloaded) return;
  sectionsPreloaded = true;
  const queue = Object.values(PRELOADERS);
  const idle =
    window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 50));
  const next = () => {
    const preload = queue.shift();
    if (!preload) return;
    void preload()
      .catch(() => {})
      .finally(() => idle(next));
  };
  idle(next);
}
