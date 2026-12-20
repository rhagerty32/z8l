export type SettingsNavRequest = "nav" | "enter";

const OVERLAY =
  ".settings-overlay, .settings-modal, .command-palette, .command-palette-root, .keyboard-help, .keyboard-help-root, .go-hint";

let savedReturn: HTMLElement | null = null;
let pendingNav: SettingsNavRequest | null = null;
const navListeners = new Set<() => void>();

export function usableSettingsReturn(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof HTMLElement)) return null;
  if (!target.isConnected) return null;
  if (target === document.body || target === document.documentElement) return null;
  if (target.closest(OVERLAY)) return null;
  return target;
}

/** Remember the control that should focus again when Settings closes. */
export function rememberSettingsReturn(target: EventTarget | null) {
  const next = usableSettingsReturn(target);
  if (next) savedReturn = next;
}

/**
 * Resolve the opener. A focused control outside Settings wins. Otherwise keep
 * the control remembered before a palette, cheat sheet, or go-to hint closed.
 * Strict Mode remounts the dialog, so this does not forget the opener.
 */
export function resolveSettingsReturn(active: EventTarget | null): HTMLElement | null {
  const fromActive = usableSettingsReturn(active);
  if (fromActive) savedReturn = fromActive;
  return savedReturn?.isConnected ? savedReturn : null;
}

export function clearSettingsReturn() {
  savedReturn = null;
}

export function requestSettingsNav(kind: SettingsNavRequest) {
  pendingNav = kind;
  for (const listener of navListeners) listener();
}

export function peekSettingsNav(): SettingsNavRequest | null {
  return pendingNav;
}

export function consumeSettingsNav(): SettingsNavRequest | null {
  const kind = pendingNav;
  pendingNav = null;
  return kind;
}

export function clearSettingsNav() {
  pendingNav = null;
}

export function subscribeSettingsNav(listener: () => void) {
  navListeners.add(listener);
  return () => {
    navListeners.delete(listener);
  };
}

export type SettingsEscapeAction = "ignore" | "clear-query" | "back-to-filter" | "close";

/** ⎋ backs out one level: a nested editor, the open section, a filter query, then the modal. */
export function settingsEscapeAction(input: {
  query: string;
  inPane: boolean;
  nested: boolean;
}): SettingsEscapeAction {
  if (input.nested) return "ignore";
  if (input.inPane) return "back-to-filter";
  if (input.query.trim()) return "clear-query";
  return "close";
}

/** Every word must appear in the section name or its keywords. */
export function settingsQueryMatches(query: string, label: string, keywords = ""): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = `${label} ${keywords}`.toLowerCase();
  return q.split(/\s+/).every((part) => hay.includes(part));
}

export type SettingsFindSection =
  | "general"
  | "team"
  | "accounts"
  | "stats"
  | "theme"
  | "shortcuts"
  | "labels"
  | "signature"
  | "slash"
  | "integrations"
  | "review"
  | "sidebar"
  | "threadlist"
  | "threads";

export type SettingsFind = {
  section: SettingsFindSection;
  label: string;
  keywords: string;
};

/** Settings blocks the filter can scroll to. `id` matches `data-settings-find` on the block. */
export const SETTINGS_FINDS: SettingsFind[] = [
  { section: "general", label: "Search", keywords: "local hybrid semantic gmail index" },
  { section: "general", label: "Notifications", keywords: "desktop dock banner unread count" },
  { section: "general", label: "Modified send", keywords: "shift enter send archive unread todo mute pin done next review" },
  { section: "general", label: "Mutes", keywords: "muted threads senders mute banner domain" },
  { section: "general", label: "Muted threads", keywords: "mute banner" },
  { section: "general", label: "Waiting", keywords: "reply sent last done" },
  { section: "general", label: "Done control", keywords: "waiting dismiss icon" },
  { section: "general", label: "Muted senders", keywords: "mute domain" },
  { section: "threadlist", label: "Inbox sort", keywords: "z8l gmail tabs primary social promotions updates forums" },
  { section: "threadlist", label: "Double-click a thread", keywords: "rename archive unread pop out double click" },
  { section: "threadlist", label: "Middle-click a thread", keywords: "middle click wheel aux read unread archive trash delete todo to do remind pin mute spam pop rename" },
  { section: "threadlist", label: "Hover actions", keywords: "gutter buttons archive read top bottom point hover" },
  { section: "general", label: "Sent mailbox", keywords: "legacy sent folder" },
  { section: "team", label: "Team members", keywords: "teammates domain work email" },
  { section: "accounts", label: "Google", keywords: "sign in sign out mailbox sync" },
  { section: "accounts", label: "Updates", keywords: "version build check github release" },
  { section: "stats", label: "Stats for nerds", keywords: "heatmap recipients hours volume emails per day activity" },
  { section: "theme", label: "Color mode", keywords: "light dark system appearance" },
  { section: "theme", label: "Color theme", keywords: "preset custom tokens gradient hue" },
  { section: "theme", label: "Composer glass", keywords: "opacity blur transparent sheet" },
  { section: "theme", label: "App icon", keywords: "dock light dark clear" },
  { section: "theme", label: "Window traffic lights", keywords: "close minimize zoom" },
  { section: "threads", label: "Profile pictures", keywords: "avatar photo pfp site icon face circle" },
  { section: "threads", label: "Long runs", keywords: "collapse same sender digest auto" },
  { section: "threads", label: "Width", keywords: "comfortable wide full column composer max width" },
  { section: "threads", label: "Quotes", keywords: "quoted reply chips peek" },
  { section: "threads", label: "Message length", keywords: "preview collapse long message" },
  { section: "threadlist", label: "Layout", keywords: "thread list preset classic subject first compact conversation custom rows" },
  { section: "threadlist", label: "Row", keywords: "top line sender subject preview time right edge after sender" },
  { section: "threadlist", label: "Details", keywords: "density unread dot bold background avatars initials attachment reply count read" },
  { section: "labels", label: "Your labels", keywords: "tags color hotkey" },
  { section: "slash", label: "Built-in commands", keywords: "slash quote" },
  { section: "slash", label: "Snippets", keywords: "slash custom html" },
  { section: "signature", label: "Signature", keywords: "sign-off template" },
  { section: "review", label: "Reviewer groups", keywords: "members reviewers" },
  { section: "review", label: "Default delay", keywords: "15 min 1 hr 3 hr until approved" },
  { section: "review", label: "Notify me on Send early votes", keywords: "vote notification" },
  { section: "review", label: "Quiet hours", keywords: "window weekdays timezone send" },
  { section: "integrations", label: "Grok Bot", keywords: "grok summarize" },
  { section: "integrations", label: "Muse", keywords: "muse summarize cmd shift m" },
  { section: "integrations", label: "HubSpot", keywords: "crm" },
  { section: "integrations", label: "Slack", keywords: "slack channel" },
  { section: "integrations", label: "Linear", keywords: "linear issue attach create" },
  { section: "integrations", label: "TickTick", keywords: "ticktick todo task token" },
];

export function settingsFindId(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function settingsFindRank(query: string, item: SettingsFind): number {
  const q = query.trim().toLowerCase();
  const label = item.label.toLowerCase();
  if (label === q) return 0;
  if (label.includes(q)) return 1;
  return 2;
}

export function settingsFindsMatching(query: string): SettingsFind[] {
  const q = query.trim();
  if (!q) return [];
  return SETTINGS_FINDS.filter((item) => settingsQueryMatches(q, item.label, item.keywords)).sort(
    (a, b) => settingsFindRank(q, a) - settingsFindRank(q, b),
  );
}
