/**
 * Settings that live in localStorage. prefs.json keeps a copy under `uiSettings`.
 * After an update wipes localStorage, launch copies that blob back before the app reads it.
 */
export const UI_SETTING_KEYS = [
  "z8l.sidebarOpen",
  "z8l.conversationListOpen",
  "z8l.inspectorOpen",
  "z8l.sidebarWidth",
  "z8l.conversationListWidth",
  "z8l.inspectorWidth",
  "z8l.desktopNotificationsEnabled",
  "z8l.dockUnreadBadge",
  "z8l.mutedThreadIDs",
  "z8l.pinnedThreads",
  "z8l.mutedSenders",
  "z8l.messagePreviewLength",
  "z8l.threadList",
  "z8l.unreadAccent",
  "z8l.outgoingAccent",
  "z8l.legacySentMailbox",
  "z8l.foldHiddenCategories",
  "z8l.teamEmails",
  "z8l.threadRunStyle",
  "z8l.threadQuoteStyle",
  "z8l.threadDensity",
  "z8l.threadWidth",
  "z8l.threadAutoDigest",
  "z8l.inboxSortMode",
  "z8l.waitingEnabled",
  "z8l.otpAutoArchive",
  "z8l.waitingDismissControl",
  "z8l.threadSplitRatio",
  "z8l.threadSplitCol1",
  "z8l.threadSplitRow",
  "z8l.copyShortcutTarget",
  "z8l.threadDoubleClick",
  "z8l.threadMiddleClick",
  "z8l.sidebarMailboxOrder",
  "z8l.sidebarSectionOrder",
  "z8l.sidebarLabelOrder",
  "z8l.collapsedLabelIds",
  "z8l.sidebarItems",
  "z8l.rowQuickActions",
  "z8l.layoutMode",
  "z8l.layoutTrigger",
  "z8l.layoutManualVertical",
  "z8l.layoutWidthBreakpoint",
  "z8l.verticalSplitRatio",
  "z8l.backfill",
  "z8l.mentionDropCc",
  "z8l.driveFolderMode",
  "z8l.driveFolder",
  "z8l.modifiedSend",
  "z8l.appleIntelligence",
  "z8l.avatarMarkFill",
  "z8l.labelHotkeys",
  "z8l.savedSearches",
  "z8l.sendAsFrom",
  "z8l.gohighlevelLogOnSend",
  "z8l-contact-overrides",
  "z8l-contact-notes",
  "z8l.glassOpacity",
  "z8l.unreadShowDot",
  "z8l.unreadShowBackground",
  "z8l.unreadBold",
  "z8l.integrations",
  "z8l.pluginHeaderOrder",
  "z8l-signatures",
  "z8l-signature",
  "z8l-color-theme",
  "z8l-editor-settings",
  "z8l.reviewWindow",
  "z8l.schedulePresets",
  "z8l-hubspot",
  "z8l-hubspot-tracked",
  "z8l.gohighlevelHistoryEnabled",
  "z8l.gohighlevelTrackedContacts",
  "z8l-linear",
  "z8l-theme",
  "z8l-traffic-lights",
  "z8l-slash-snippets",
  "z8l.pinnedReactions",
  "z8l-locked-names",
  "z8l.crashReportsEnabled",
  "z8l.usageStatsEnabled",
  "z8l.telemetryConsentVersion",
  "z8l.composerDuringPreview",
] as const;

const ALLOWED = new Set<string>(UI_SETTING_KEYS);

export function pickUiSettings(value: Record<string, string> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value) return out;
  for (const key of UI_SETTING_KEYS) {
    const stored = value[key];
    if (typeof stored === "string") out[key] = stored;
  }
  return out;
}

export function readUiSettings(storage: { getItem(key: string): string | null }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of UI_SETTING_KEYS) {
    try {
      const stored = storage.getItem(key);
      if (stored != null) out[key] = stored;
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** Empty localStorage with a saved blob is an update wipe: put the blob back. Otherwise local wins. */
export function hydrationPlan(
  local: Record<string, string>,
  saved: Record<string, string> | null | undefined,
): { restore: boolean; values: Record<string, string> } {
  const kept = pickUiSettings(saved);
  if (Object.keys(local).length === 0 && Object.keys(kept).length > 0) {
    return { restore: true, values: kept };
  }
  return { restore: false, values: { ...kept, ...local } };
}

export function sameUiSettings(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

const SAVE_DELAY_MS = 300;

function watchUiSettings(onChange: (key: string, value: string | null) => void): void {
  const storage = localStorage;
  const setItem = storage.setItem.bind(storage);
  const removeItem = storage.removeItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    setItem(key, value);
    if (ALLOWED.has(key)) onChange(key, String(value));
  };
  storage.removeItem = (key: string) => {
    removeItem(key);
    if (ALLOWED.has(key)) onChange(key, null);
  };
}

/** Call once, before the app modules read localStorage. */
export async function hydrateUiSettings(): Promise<void> {
  const { desktopAPI } = await import("./desktopApi.ts");
  const api = desktopAPI();
  if (!api?.loadUiSettings || !api.saveUiSettings) return;

  let saved: Record<string, string> = {};
  try {
    saved = pickUiSettings(await api.loadUiSettings());
  } catch {
    saved = {};
  }
  const plan = hydrationPlan(readUiSettings(localStorage), saved);
  if (plan.restore) {
    for (const [key, value] of Object.entries(plan.values)) {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* ignore */
      }
    }
  }

  let current = plan.values;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let rev = 0;
  let dirty = !plan.restore && !sameUiSettings(current, saved);

  const persist = (sync: boolean) => {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!dirty) return;
    dirty = false;
    rev += 1;
    const snapshot = { ...current };
    const mine = rev;
    if (sync && api.saveUiSettingsNow) {
      try {
        api.saveUiSettingsNow(snapshot, mine);
      } catch {
        dirty = true;
      }
      return;
    }
    if (!api.saveUiSettings) return;
    void api.saveUiSettings(snapshot, mine).catch(() => {
      dirty = true;
    });
  };

  const schedule = () => {
    dirty = true;
    if (timer != null) return;
    timer = setTimeout(() => persist(false), SAVE_DELAY_MS);
  };

  watchUiSettings((key, value) => {
    if (value == null) delete current[key];
    else current[key] = value;
    schedule();
  });

  window.addEventListener("pagehide", () => persist(true));
  if (dirty) schedule();
}
