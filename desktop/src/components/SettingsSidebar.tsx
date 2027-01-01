import { BookOpen, ChartColumn, CircleUser, FlaskConical, Funnel, Keyboard, List, PanelLeft, PenLine, Plug, SlidersHorizontal, Smartphone, Sparkles, SunMoon, Users } from "lucide-react";
import { settingsFindId, settingsFindsMatching, settingsNavRowHighlight, settingsQueryMatches, type SettingsFind } from "../settingsKeyboard";
import { actions, type AppState, type SettingsSection } from "../store";
import { preloadSettingsSection } from "./settingsSections";

export const SETTINGS_SECTIONS: { id: SettingsSection; label: string; keywords: string; icon: typeof SunMoon }[] = [
  { id: "general", label: "General", keywords: "notifications dock mute waiting done sent folder badges sign-in codes otp verification 2fa auto-archive automation", icon: SlidersHorizontal },
  { id: "compose", label: "Compose", keywords: "send shortcut modified send shift enter mention cc signature sign-off slash commands snippets writing", icon: PenLine },
  { id: "ai", label: "AI", keywords: "ai byok byos openai anthropic gemini api key codex chatgpt claude cursor autocomplete draft summary provider setup", icon: Sparkles },
  { id: "theme", label: "Appearance", keywords: "theme color dark mode light window gradient icon layout traffic lights composer glass", icon: SunMoon },
  { id: "threadlist", label: "Thread list", keywords: "rows inbox sort z8l gmail double-click double click middle-click middle click wheel read unread archive trash delete todo hover actions pill cluster left right meatball rename pop out preset classic subject first compact conversation custom preview density read dot bold background avatars attachment reply count behavior", icon: List },
  { id: "reading", label: "Reading", keywords: "threads profile pictures pfp avatar sender icons bubbles quotes width comfortable wide full column messages length collapse long runs", icon: BookOpen },
  { id: "sidebar", label: "Sidebar", keywords: "pages tabs hide show feed paper trail unread waiting sent drafts spam trash labels reorder unified inbox fold hidden categories promotions updates social forums", icon: PanelLeft },
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: "keyboard rebind chords keys copy writes", icon: Keyboard },
  { id: "filters", label: "Filters & forwarding", keywords: "filters forwarding rules auto-forward archive spam", icon: Funnel },
  { id: "review", label: "Review Window", keywords: "reviewers delay quiet hours", icon: Users },
  { id: "integrations", label: "Plugins", keywords: "integrations slack hubspot grok Muse linear issue ticktick todo", icon: Plug },
  { id: "devices", label: "Devices", keywords: "phone sync pair pairing qr iphone mobile transfer wifi lan unpair", icon: Smartphone },
  { id: "labs", label: "Labs", keywords: "labs experimental on-device ai apple intelligence dictation summaries drafted replies auto-fill larger search model semantic bge download reindex plugin keys sync recovery pairing composer preview attachment live typing streaming draft", icon: FlaskConical },
  { id: "stats", label: "Stats for nerds", keywords: "stats nerds activity heatmap recipients hours volume emails per day", icon: ChartColumn },
  { id: "accounts", label: "Account", keywords: "google sign-in sign out mailbox sync backfill download folder downloads history storage local search hybrid semantic index updates version build drive import export reset default settings transfer backup", icon: CircleUser },
];

export function settingsSectionLabel(id: SettingsSection): string {
  return SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "Preferences";
}

/** True when the pointer is moving onto another settings nav row or the Close chip. */
export function pointerMovedToSettingsChrome(next: EventTarget | null): boolean {
  return next instanceof Element && Boolean(next.closest("[data-settings-nav], [data-settings-key='close']"));
}

const SIDEBAR_FOOTER = new Set<SettingsSection>(["stats", "accounts"]);

function SettingsFindRow({
  item,
  selected,
  onOpen,
}: {
  item: SettingsFind;
  selected: boolean;
  onOpen?: (id: string) => void;
}) {
  const id = settingsFindId(item.label);
  return (
    <button
      className={["settings-find-row", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
      type="button"
      data-settings-find-hit={id}
      onClick={() => onOpen?.(id)}
    >
      <span>{item.label}</span>
    </button>
  );
}

function SettingsNavRow({
  section,
  state,
  selectedKey,
  onSelectKey,
  onPointerSelectionEnd,
}: {
  section: (typeof SETTINGS_SECTIONS)[number];
  state: AppState;
  selectedKey?: string | null;
  onSelectKey?: (key: string) => void;
  onPointerSelectionEnd?: () => void;
}) {
  const Icon = section.icon;
  const active = state.settingsSection === section.id;
  const selected = selectedKey === section.id;
  // One filled row at a time: while the cursor sits on another section,
  // the open section keeps aria-current but drops its fill.
  const highlight = settingsNavRowHighlight(section.id, state.settingsSection, selectedKey);
  const tabStop = selected || ((selectedKey == null || selectedKey === "close") && active);
  return (
    <button
      className={["settings-nav-row", highlight === "active" || highlight === "both" ? "is-active" : "", highlight === "selected" || highlight === "both" ? "is-selected" : ""].filter(Boolean).join(" ")}
      type="button"
      tabIndex={tabStop ? 0 : -1}
      data-settings-nav=""
      data-settings-key={section.id}
      aria-current={active ? "page" : undefined}
      onClick={() => actions().selectSettingsSection(section.id)}
      onFocus={() => {
        preloadSettingsSection(section.id);
        onSelectKey?.(section.id);
      }}
      onPointerEnter={() => {
        preloadSettingsSection(section.id);
        onSelectKey?.(section.id);
      }}
      onPointerLeave={(event) => {
        if (pointerMovedToSettingsChrome(event.relatedTarget)) return;
        onPointerSelectionEnd?.();
      }}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden />
      <span>{section.label}</span>
    </button>
  );
}

export function SettingsSidebar({
  state,
  query = "",
  selectedKey,
  selectedFindId,
  onSelectKey,
  onOpenFind,
  onPointerSelectionEnd,
}: {
  state: AppState;
  query?: string;
  selectedKey?: string | null;
  selectedFindId?: string | null;
  onSelectKey?: (key: string) => void;
  onOpenFind?: (id: string) => void;
  /** Pointer left the nav without entering another row. Restore keyboard selection. */
  onPointerSelectionEnd?: () => void;
}) {
  const finds = settingsFindsMatching(query);
  const findSections = new Set(finds.map((item) => item.section));
  const sections = SETTINGS_SECTIONS.filter(
    (section) => settingsQueryMatches(query, section.label, section.keywords) || findSections.has(section.id),
  );
  const main = sections.filter((section) => !SIDEBAR_FOOTER.has(section.id));
  const footer = sections.filter((section) => SIDEBAR_FOOTER.has(section.id));
  const rowProps = { state, selectedKey, onSelectKey, onPointerSelectionEnd };
  return (
    <aside className="settings-sidebar">
      <nav id="settings-section-nav" className="settings-sidebar-menu" aria-label="Preference sections">
        <div className="settings-sidebar-nav">
          {query.trim() && finds.length > 0 ? (
            <div className="settings-find-list">
              {finds.map((item) => (
                <SettingsFindRow
                  key={settingsFindId(item.label)}
                  item={item}
                  selected={selectedFindId === settingsFindId(item.label)}
                  onOpen={onOpenFind}
                />
              ))}
            </div>
          ) : null}
          {sections.length === 0 ? <p className="settings-nav-empty">No sections match</p> : null}
          {main.map((section) => (
            <SettingsNavRow key={section.id} section={section} {...rowProps} />
          ))}
        </div>
        {footer.length > 0 ? (
          <div className="settings-sidebar-foot">
            {footer.map((section) => (
              <SettingsNavRow key={section.id} section={section} {...rowProps} />
            ))}
          </div>
        ) : null}
      </nav>
    </aside>
  );
}
