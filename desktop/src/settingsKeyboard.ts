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

/**
 * Which highlight a settings nav row shows. The open section (active) and
 * the keyboard/hover cursor (selected) used to fill at the same weight, so
 * Labs open with the cursor resting on General showed two highlighted rows.
 * Only one row fills: the cursor when it sits on a section, otherwise the
 * open section. `aria-current` still marks the open section either way.
 */
export function settingsNavRowHighlight(
  sectionId: string,
  activeId: string,
  selectedKey: string | null | undefined,
): "active" | "selected" | "both" | null {
  const active = sectionId === activeId;
  const selected = selectedKey === sectionId;
  if (active && selected) return "both";
  if (selected) return "selected";
  if (active && (selectedKey == null || selectedKey === "close" || selectedKey === "filter")) return "active";
  return null;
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
  | "compose"
  | "accounts"
  | "stats"
  | "theme"
  | "shortcuts"
  | "filters"
  | "integrations"
  | "review"
  | "sidebar"
  | "threadlist"
  | "reading"
  | "devices"
  | "labs"
  | "ai";

export type SettingsFind = {
  section: SettingsFindSection;
  label: string;
  keywords: string;
};

/** Settings blocks the filter can scroll to. `id` matches `data-settings-find` on the block. */
export const SETTINGS_FINDS: SettingsFind[] = [
  { section: "general", label: "Notifications", keywords: "desktop dock banner unread count login item background quit" },
  { section: "general", label: "Mutes", keywords: "muted threads senders mute banner domain automation" },
  { section: "general", label: "Muted threads", keywords: "mute banner" },
  { section: "general", label: "Muted senders", keywords: "mute domain" },
  { section: "general", label: "Waiting", keywords: "reply sent last done control mark done dismiss automation" },
  { section: "general", label: "Sign-in codes", keywords: "otp verification code 2fa two factor auto-archive archive automation" },
  { section: "general", label: "Crash reports", keywords: "send crash reports diagnostics privacy opt in telemetry" },
  { section: "general", label: "Usage statistics", keywords: "share usage statistics analytics posthog counts privacy opt in telemetry" },
  { section: "general", label: "Updates", keywords: "version build check github release" },
  { section: "compose", label: "Send shortcut", keywords: "modified send shift enter send archive unread todo mute pin done next review" },
  { section: "compose", label: "@ mentions", keywords: "mention cc remove deleted name" },
  { section: "ai", label: "AI", keywords: "ai setup byok byos openai anthropic gemini api key codex chatgpt claude cursor autocomplete draft summary provider continue with chatgpt" },
  { section: "ai", label: "API keys", keywords: "openai anthropic gemini api key paste test connection billing" },
  { section: "ai", label: "ChatGPT plan", keywords: "codex chatgpt cli sign in subscription continue with chatgpt siwc" },
  { section: "ai", label: "Claude plan", keywords: "claude code cli sign in subscription" },
  { section: "labs", label: "On-device AI", keywords: "ai apple intelligence summaries drafted replies draft on-device auto-fill autofill suggestions ghost tab dictation speech parakeet model download delete engine enhanced" },
  { section: "compose", label: "Signature", keywords: "sign-off signoff template html" },
  { section: "compose", label: "Slash commands", keywords: "slash snippets built-in commands quote" },
  { section: "compose", label: "Built-in commands", keywords: "slash quote" },
  { section: "compose", label: "Snippets", keywords: "slash custom html" },
  { section: "theme", label: "Color mode", keywords: "light dark mode system appearance" },
  { section: "theme", label: "Color theme", keywords: "preset custom tokens gradient hue" },
  { section: "theme", label: "Layout", keywords: "horizontal vertical single pane breakpoint" },
  { section: "theme", label: "Composer glass", keywords: "opacity blur transparent sheet" },
  { section: "labs", label: "Composer during preview", keywords: "attachment preview modal composer visible draft keep in view" },
  { section: "theme", label: "App icon", keywords: "dock light dark clear" },
  { section: "theme", label: "Window traffic lights", keywords: "close minimize zoom" },
  { section: "threadlist", label: "Inbox sort", keywords: "z8l gmail tabs primary social promotions updates forums behavior" },
  { section: "threadlist", label: "Double-click a thread", keywords: "rename archive unread pop out double click behavior" },
  { section: "threadlist", label: "Middle-click a thread", keywords: "middle click wheel aux read unread archive trash delete todo to do remind pin mute spam pop rename behavior" },
  { section: "threadlist", label: "Customize thread appearance", keywords: "hover actions pill cluster left right meatball buttons archive read layout row top middle bottom hidden sender subject preview time preset classic subject first compact conversation custom density unread dot bold background avatars attachment reply count appearance editor drag" },
  { section: "reading", label: "Sender icons", keywords: "avatar photo pfp site icon face circle fill profile pictures" },
  { section: "reading", label: "Collapse repeated messages", keywords: "long runs collapse same sender digest auto" },
  { section: "reading", label: "Width", keywords: "comfortable wide full column composer max width" },
  { section: "reading", label: "Collapse long messages after", keywords: "message preview length collapse long message" },
  { section: "shortcuts", label: "What Copy writes", keywords: "copy thread link clipboard target" },
  { section: "sidebar", label: "Fold hidden categories into Inbox", keywords: "unified inbox fold hidden category categories primary promotions updates social forums" },
  { section: "sidebar", label: "Separate Sent folder", keywords: "legacy sent mailbox folder mailboxes sidebar show hide" },
  { section: "filters", label: "Filters & forwarding", keywords: "filters forwarding rules auto-forward archive spam" },
  { section: "filters", label: "Verified forwarding addresses", keywords: "forwarding verify gmail settings" },
  { section: "filters", label: "New filter", keywords: "filters rules archive spam auto-forward" },
  { section: "review", label: "Reviewer groups", keywords: "members reviewers" },
  { section: "review", label: "Default delay", keywords: "15 min 1 hr 3 hr until approved" },
  { section: "review", label: "Notify me on Send early votes", keywords: "vote notification" },
  { section: "review", label: "Quiet hours", keywords: "window weekdays timezone send" },
  { section: "integrations", label: "Grok Bot", keywords: "integrations grok summarize" },
  { section: "integrations", label: "Muse", keywords: "integrations muse summarize summaries replies draft composer fast streaming cmd shift m" },
  { section: "integrations", label: "HubSpot", keywords: "integrations crm" },
  { section: "integrations", label: "Slack", keywords: "integrations slack channel" },
  { section: "integrations", label: "Linear", keywords: "integrations linear issue attach create team default" },
  { section: "integrations", label: "TickTick", keywords: "integrations ticktick todo task token" },
  { section: "stats", label: "Stats for nerds", keywords: "heatmap recipients hours volume emails per day activity" },
  { section: "accounts", label: "Google", keywords: "sign in sign out mailbox sync permissions scopes filters forwarding" },
  { section: "accounts", label: "Permissions", keywords: "google scopes grants filters forwarding calendar drive contacts gmail settings" },
  { section: "filters", label: "Filters", keywords: "filter rule block sender skip inbox mark read label delete automation forwarding" },
  { section: "accounts", label: "Vacation responder", keywords: "vacation auto reply out of office responder away" },
  { section: "accounts", label: "Local search", keywords: "search local hybrid semantic gmail index" },
  { section: "accounts", label: "Downloads", keywords: "download folder attachments save" },
  { section: "accounts", label: "Import/export settings", keywords: "import export reset default transfer backup z8l file preferences settings" },
  { section: "integrations", label: "GoHighLevel", keywords: "integrations gohighlevel ghl highlevel crm contacts private integration token location" },
  { section: "labs", label: "Sync plugin keys", keywords: "plugin keys sync recovery pairing qr iphone encryption e2ee ciphertext" },
  { section: "devices", label: "Paired devices", keywords: "phone sync pair pairing qr iphone mobile transfer wifi lan unpair add a phone" },
  { section: "labs", label: "Larger search model", keywords: "labs experimental larger search model semantic bge download reindex" },
  { section: "labs", label: "Live typing", keywords: "labs live typing stream streaming draft ghost writing preview opt in privacy" },
];

/** Labs subpages. Each experiment gets its own page inside Settings › Labs. */
export type LabsPage = "ai" | "search" | "keys" | "composer" | "typing";

/** The Labs page a settings target lives on, so search drills straight into it. */
export function labsPageForTarget(id: string | null | undefined): LabsPage | null {
  switch (id) {
    case "on-device-ai":
      return "ai";
    case "larger-search-model":
      return "search";
    case "sync-plugin-keys":
      return "keys";
    case "composer-during-preview":
      return "composer";
    case "live-typing":
      return "typing";
    default:
      return null;
  }
}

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

/** Old target ids that still open the row they were renamed away from. */
const SETTINGS_TARGET_ALIASES: Record<string, string> = {
  slash: "slash-commands",
  settings: "import-export-settings",
};

export type SettingsUnfold = "muted-threads" | "muted-senders";

/** The row a settings link should open. An old id follows the rename. */
export function resolveSettingsTarget(raw: string): SettingsFind | null {
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  const id = SETTINGS_TARGET_ALIASES[key] ?? key;
  return SETTINGS_FINDS.find((item) => settingsFindId(item.label) === id) ?? null;
}

/** Nested pages that must open before the row can scroll into view. */
export function settingsFindUnfold(find: SettingsFind): SettingsUnfold | null {
  const id = settingsFindId(find.label);
  if (id === "muted-threads" || id === "muted-senders") return id;
  return null;
}

let settingsTarget: string | null = null;
let settingsTargetGen = 0;
let settingsTargetFocus = false;
const targetListeners = new Set<() => void>();

export function requestSettingsTarget(id: string | null, focus = false) {
  const find = id ? resolveSettingsTarget(id) : null;
  const resolved = find ? settingsFindId(find.label) : null;
  settingsTargetFocus = focus && resolved != null;
  if (resolved === settingsTarget && !focus) return;
  settingsTarget = resolved;
  settingsTargetGen += 1;
  for (const listener of targetListeners) listener();
}

export function getSettingsTarget(): string | null {
  return settingsTarget;
}

export function getSettingsTargetGen(): number {
  return settingsTargetGen;
}

export function consumeSettingsTargetFocus(): boolean {
  const focus = settingsTargetFocus;
  settingsTargetFocus = false;
  return focus;
}

export function subscribeSettingsTarget(listener: () => void) {
  targetListeners.add(listener);
  return () => {
    targetListeners.delete(listener);
  };
}
