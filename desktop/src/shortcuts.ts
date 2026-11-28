import { useSyncExternalStore } from "react";

export type ShortcutSection = "navigation" | "sidebar" | "inspector" | "thread" | "go" | "message" | "composer" | "view" | "settings";

export const SHORTCUT_SECTIONS: { id: ShortcutSection; title: string }[] = [
  { id: "navigation", title: "Navigation" },
  { id: "sidebar", title: "Sidebar" },
  { id: "inspector", title: "Inspector" },
  { id: "thread", title: "Thread actions" },
  { id: "go", title: "Go to" },
  { id: "message", title: "Message" },
  { id: "composer", title: "Composer" },
  { id: "view", title: "View" },
  { id: "settings", title: "Settings" },
];

export type ShortcutId =
  | "send"
  | "sendAlternate"
  | "scheduleSend"
  | "toggleReview"
  | "sendWithReview"
  | "newLine"
  | "attachFile"
  | "revealCc"
  | "revealBcc"
  | "discardDraft"
  | "openTextSize"
  | "openTextColor"
  | "openReplyMode"
  | "openHubSpot"
  | "formatBold"
  | "formatItalic"
  | "formatUnderline"
  | "newMessage"
  | "cancel"
  | "focusReply"
  | "replyAll"
  | "nextConversation"
  | "previousConversation"
  | "openThread"
  | "backToThreadList"
  | "nextMessage"
  | "previousMessage"
  | "latestMessage"
  | "toggleMessage"
  | "toggleAllMessages"
  | "forwardMessage"
  | "openAttachment"
  | "markRead"
  | "markUnread"
  | "undo"
  | "redo"
  | "focusToast"
  | "archive"
  | "togglePin"
  | "toggleMute"
  | "copyThreadLink"
  | "openConversationMenu"
  | "openMessageMenu"
  | "openContextMenu"
  | "openSidebarMenu"
  | "selectThread"
  | "toggleRowSelect"
  | "extendSelectionDown"
  | "extendSelectionUp"
  | "selectAllVisible"
  | "clearRowSelection"
  | "dismissWaiting"
  | "remindLater"
  | "openLabel"
  | "moveToFolder"
  | "spam"
  | "trash"
  | "searchMail"
  | "focusSearch"
  | "findInThread"
  | "findNext"
  | "findPrevious"
  | "openGo"
  | "navUnread"
  | "navWaiting"
  | "navPrimary"
  | "navSocial"
  | "navPromotions"
  | "navUpdates"
  | "navForums"
  | "goSent"
  | "navDrafts"
  | "navSpam"
  | "navArchive"
  | "navTrash"
  | "goSnoozed"
  | "goScheduled"
  | "focusSidebar"
  | "focusInspector"
  | "inspectorNext"
  | "inspectorPrevious"
  | "inspectorOpen"
  | "sidebarNext"
  | "sidebarPrevious"
  | "sidebarOpen"
  | "sidebarCollapse"
  | "sidebarExpand"
  | "openAccountSwitcher"
  | "toggleSidebar"
  | "toggleConversationList"
  | "toggleInspector"
  | "focusPreviousSurface"
  | "focusNextSurface"
  | "openSettings"
  | "settingsNextSection"
  | "settingsPreviousSection"
  | "settingsOpenSection"
  | "settingsBackToSections"
  | "keyboardHelp"
  | "refresh";

export type ShortcutBinding = {
  key: string;
  meta?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
};

export type ShortcutDefinition = {
  id: ShortcutId;
  section: ShortcutSection;
  label: string;
  description: string;
  default: ShortcutBinding;
};

export const SHORTCUTS: ShortcutDefinition[] = [
  {
    id: "send",
    section: "composer",
    label: "Send",
    description: "Send the draft with ⌘↵. Enter never sends.",
    default: { key: "enter", meta: true },
  },
  {
    id: "sendAlternate",
    section: "composer",
    label: "Send (alternate)",
    description: "An optional second send shortcut. Unbound by default.",
    default: { key: "" },
  },
  {
    id: "scheduleSend",
    section: "composer",
    label: "Schedule send",
    description: "Open Send later to pick a time.",
    default: { key: "enter", meta: true, alt: true },
  },
  {
    id: "toggleReview",
    section: "composer",
    label: "Toggle Review Window",
    description: "Turn Review Window on or off for this draft.",
    default: { key: "r", meta: true, shift: true },
  },
  {
    id: "sendWithReview",
    section: "composer",
    label: "Send with review",
    description: "Send a reviewer preview and schedule the real email. Turns review on if it is off.",
    default: { key: "enter", meta: true, shift: true },
  },
  {
    id: "newLine",
    section: "composer",
    label: "Insert newline",
    description: "Enter and Shift+Enter both insert a line break. They never send.",
    default: { key: "enter", shift: true },
  },
  {
    id: "attachFile",
    section: "composer",
    label: "Attach file",
    description: "Attach files to the current draft.",
    default: { key: "a", meta: true, shift: true },
  },
  {
    id: "revealCc",
    section: "composer",
    label: "Show Cc",
    description: "Reveal the Cc field and move the cursor there.",
    default: { key: "c", meta: true, shift: true },
  },
  {
    id: "revealBcc",
    section: "composer",
    label: "Show Bcc",
    description: "Reveal the Bcc field and move the cursor there.",
    default: { key: "b", meta: true, shift: true },
  },
  {
    id: "discardDraft",
    section: "composer",
    label: "Discard draft",
    description: "Ask before throwing away the open draft.",
    default: { key: "d", meta: true, shift: true },
  },
  {
    id: "openTextSize",
    section: "composer",
    label: "Text size",
    description: "Open the text size menu. J and K move, type a name to jump, ↵ applies, and ⎋ returns to the button.",
    default: { key: "t", meta: true, alt: true },
  },
  {
    id: "openTextColor",
    section: "composer",
    label: "Text color",
    description: "Open text color, highlight, and presets. J and K move, type a name to jump, ↵ applies, and ⎋ returns to the button.",
    default: { key: "h", meta: true, alt: true },
  },
  {
    id: "openReplyMode",
    section: "composer",
    label: "Reply mode",
    description: "Open Reply or Reply all. J and K move, type a name to jump, ↵ applies, and ⎋ returns to the button.",
    default: { key: "y", meta: true, alt: true },
  },
  {
    id: "openHubSpot",
    section: "composer",
    label: "HubSpot",
    description: "Open HubSpot tracking and records. J and K move, type to filter, ↵ attaches, and ⎋ returns to the button.",
    default: { key: "u", meta: true, alt: true },
  },
  {
    id: "formatBold",
    section: "composer",
    label: "Bold",
    description: "Bold the selection in the composer.",
    default: { key: "b", meta: true },
  },
  {
    id: "formatItalic",
    section: "composer",
    label: "Italic",
    description: "Italicize the selection in the composer.",
    default: { key: "i", meta: true },
  },
  {
    id: "formatUnderline",
    section: "composer",
    label: "Underline",
    description: "Underline the selection in the composer.",
    default: { key: "u", meta: true },
  },
  {
    id: "newMessage",
    section: "composer",
    label: "New message",
    description: "Start a new message. The cursor lands in To.",
    default: { key: "n", meta: true },
  },
  {
    id: "cancel",
    section: "composer",
    label: "Close composer",
    description: "Close or minimize the composer and keep the draft. Focus returns to the list or message.",
    default: { key: "escape" },
  },
  {
    id: "focusReply",
    section: "message",
    label: "Reply",
    description: "Reply to the focused message, from the list or the open thread. Uses the newest message when none is focused.",
    default: { key: "r", meta: true },
  },
  {
    id: "replyAll",
    section: "message",
    label: "Reply all",
    description: "Reply all on the focused message, from the list or the open thread. Uses the newest message when none is focused.",
    default: { key: "a" },
  },
  {
    id: "forwardMessage",
    section: "message",
    label: "Forward",
    description: "Forward the focused message, from the list or the open thread. Uses the newest message when none is focused.",
    default: { key: "f" },
  },
  {
    id: "toggleMessage",
    section: "message",
    label: "Expand or collapse",
    description: "Expand or collapse the focused message. ↵ does the same. On a collapsed branch or digest, expands that group.",
    default: { key: "o" },
  },
  {
    id: "toggleAllMessages",
    section: "message",
    label: "Expand or collapse all",
    description: "Expand every message, quote, and collapsed group in the open thread. Press again to collapse them.",
    default: { key: "o", shift: true },
  },
  {
    id: "openAttachment",
    section: "message",
    label: "Open attachment",
    description: "Open the first attachment on the focused message.",
    default: { key: "a", shift: true },
  },
  {
    id: "nextConversation",
    section: "navigation",
    label: "Next conversation",
    description: "Open the next thread. From the reading pane, focus stays on its newest message. ↓ does the same in the list.",
    default: { key: "j" },
  },
  {
    id: "previousConversation",
    section: "navigation",
    label: "Previous conversation",
    description: "Open the previous thread. From the reading pane, focus stays on its newest message. ↑ does the same in the list.",
    default: { key: "k" },
  },
  {
    id: "openThread",
    section: "navigation",
    label: "Open thread",
    description: "Move focus from the list into the open thread, on the newest message.",
    default: { key: "enter" },
  },
  {
    id: "backToThreadList",
    section: "message",
    label: "Back to list",
    description: "Return focus to this thread's row in the list.",
    default: { key: "escape" },
  },
  {
    id: "nextMessage",
    section: "navigation",
    label: "Next message",
    description: "Focus the next message in the open thread. ↓ does the same in the reading pane.",
    default: { key: "n" },
  },
  {
    id: "previousMessage",
    section: "navigation",
    label: "Previous message",
    description: "Focus the previous message in the open thread. ↑ does the same in the reading pane.",
    default: { key: "p" },
  },
  {
    id: "latestMessage",
    section: "navigation",
    label: "Newest message",
    description: "Focus the newest message in the open thread.",
    default: { key: "n", shift: true },
  },
  {
    id: "markRead",
    section: "thread",
    label: "Mark as read",
    description: "Mark the focused list row, or the selected thread, as read.",
    default: { key: "i", shift: true },
  },
  {
    id: "markUnread",
    section: "thread",
    label: "Mark as unread",
    description: "Mark the focused list row, or the selected thread, as unread.",
    default: { key: "u" },
  },
  {
    id: "undo",
    section: "thread",
    label: "Undo last action",
    description: "Undo the last archive, trash, move, label, read state, snooze, pin, or send. In a text field, ⌘Z edits text.",
    default: { key: "z", meta: true },
  },
  {
    id: "redo",
    section: "thread",
    label: "Redo",
    description: "Redo the last undone mailbox action.",
    default: { key: "z", meta: true, shift: true },
  },
  {
    id: "focusToast",
    section: "thread",
    label: "Focus latest toast",
    description: "Move focus to the newest toast. ⇥ reaches Undo, ↵ undoes, and ⎋ dismisses and returns focus.",
    default: { key: "z" },
  },
  {
    id: "archive",
    section: "thread",
    label: "Archive / Restore",
    description: "Archive the focused list row, or the selected thread. Restore from Archive or Spam.",
    default: { key: "e" },
  },
  {
    id: "togglePin",
    section: "thread",
    label: "Pin / Unpin",
    description: "Pin the focused list row, or the selected thread, to the top. Press again to unpin.",
    default: { key: "s" },
  },
  {
    id: "toggleMute",
    section: "thread",
    label: "Mute / Unmute",
    description: "Mute notifications for the focused list row, or the selected thread. Press again to unmute.",
    default: { key: "m" },
  },
  {
    id: "copyThreadLink",
    section: "thread",
    label: "Copy thread link",
    description:
      "Copy the Gmail link for the focused row or open thread. It only opens when signed in to this account. In the composer the same chord still shows Cc.",
    default: { key: "c", meta: true, shift: true },
  },
  {
    id: "openConversationMenu",
    section: "thread",
    label: "Conversation actions",
    description: "Open the actions menu for the selected or focused thread, from the list or the thread header.",
    default: { key: "." },
  },
  {
    id: "openMessageMenu",
    section: "thread",
    label: "Message actions",
    description: "Open reply, forward, and copy for the focused message. ↵ does this when the message is already open.",
    default: { key: "enter" },
  },
  {
    id: "openContextMenu",
    section: "thread",
    label: "Open context menu",
    description: "Open the menu for the focused thread, message, or sidebar row. The menu key does the same.",
    default: { key: "f10", shift: true },
  },
  {
    id: "selectThread",
    section: "thread",
    label: "Select thread",
    description: "Select the text in the open reading pane. In the list, ⌘A selects every visible row.",
    default: { key: "a", meta: true },
  },
  {
    id: "toggleRowSelect",
    section: "thread",
    label: "Select row",
    description: "Toggle the focused list row in the selection. Thread actions then apply to every selected row.",
    default: { key: "x" },
  },
  {
    id: "extendSelectionDown",
    section: "thread",
    label: "Extend selection down",
    description: "Add the next visible row to the selection and move there. ⇧↓ does the same.",
    default: { key: "j", shift: true },
  },
  {
    id: "extendSelectionUp",
    section: "thread",
    label: "Extend selection up",
    description: "Add the previous visible row to the selection and move there. ⇧↑ does the same.",
    default: { key: "k", shift: true },
  },
  {
    id: "selectAllVisible",
    section: "thread",
    label: "Select all visible",
    description: "Select every visible list row when the list has focus.",
    default: { key: "a", meta: true },
  },
  {
    id: "clearRowSelection",
    section: "thread",
    label: "Clear selection",
    description: "Clear the list selection. The open thread stays put.",
    default: { key: "escape" },
  },
  {
    id: "dismissWaiting",
    section: "thread",
    label: "Done",
    description: "Drop the current thread from Waiting until you send again.",
    default: { key: "w" },
  },
  {
    id: "remindLater",
    section: "thread",
    label: "Remind me later",
    description:
      "Open the remind picker for the focused list row, or the selected thread. Type a preset or a time like tomorrow or 2h. Unavailable in Trash and Spam.",
    default: { key: "h" },
  },
  {
    id: "openLabel",
    section: "thread",
    label: "Label",
    description:
      "Open the label picker for the focused list row, or the selected thread. Type to filter. Space or X toggles, ↵ applies.",
    default: { key: "l" },
  },
  {
    id: "moveToFolder",
    section: "thread",
    label: "Move",
    description: "Open the folder picker for the focused list row, or the selected thread.",
    default: { key: "v" },
  },
  {
    id: "spam",
    section: "thread",
    label: "Spam",
    description: "Move the focused list row, or the selected thread, to Spam. In Spam, mark it Not spam.",
    default: { key: "!", shift: true },
  },
  {
    id: "trash",
    section: "thread",
    label: "Delete",
    description: "Move the focused list row, or the selected thread, to Trash. In Trash, delete it forever.",
    default: { key: "#", shift: true },
  },
  {
    id: "searchMail",
    section: "view",
    label: "Search mail",
    description: "Focus search from anywhere outside a text field. ↑↓ move, ↵ opens a thread, ⌘↵ filters the list, ⎋ clears then closes.",
    default: { key: "/" },
  },
  {
    id: "focusSearch",
    section: "view",
    label: "Command bar",
    description: "Open the command bar to search mail and run commands.",
    default: { key: "k", meta: true },
  },
  {
    id: "findInThread",
    section: "view",
    label: "Find in threads",
    description: "Search every thread visible in the reading pane, including a split.",
    default: { key: "f", meta: true },
  },
  {
    id: "findNext",
    section: "view",
    label: "Find next",
    description: "Jump to the next match across visible threads.",
    default: { key: "g", meta: true },
  },
  {
    id: "findPrevious",
    section: "view",
    label: "Find previous",
    description: "Jump to the previous match across visible threads.",
    default: { key: "g", meta: true, shift: true },
  },
  {
    id: "openGo",
    section: "go",
    label: "Go to",
    description: "Show the go-to list. Then I for Inbox, S for Sent, or comma for Settings. It closes after a short pause.",
    default: { key: "g" },
  },
  {
    id: "navUnread",
    section: "go",
    label: "Unread",
    description: "Show Unread.",
    default: { key: "1", meta: true },
  },
  {
    id: "navWaiting",
    section: "go",
    label: "Waiting",
    description: "Show threads waiting on a reply.",
    default: { key: "1", meta: true, shift: true },
  },
  {
    id: "navPrimary",
    section: "go",
    label: "Inbox / Primary",
    description: "Show Inbox, or Primary when Gmail tabs (legacy) is on.",
    default: { key: "2", meta: true },
  },
  {
    id: "navSocial",
    section: "go",
    label: "Feed / Social",
    description: "Show Feed, or Social when Gmail tabs (legacy) is on.",
    default: { key: "3", meta: true, shift: true },
  },
  {
    id: "navPromotions",
    section: "go",
    label: "Promotions",
    description: "Show Promotions, or Feed when z8l sort is on.",
    default: { key: "4", meta: true, shift: true },
  },
  {
    id: "navUpdates",
    section: "go",
    label: "Paper Trail / Updates",
    description: "Show Paper Trail, or Updates when Gmail tabs (legacy) is on.",
    default: { key: "5", meta: true },
  },
  {
    id: "navForums",
    section: "go",
    label: "Forums",
    description: "Show Forums, or Feed when z8l sort is on.",
    default: { key: "6", meta: true },
  },
  {
    id: "goSent",
    section: "go",
    label: "Sent",
    description: "Show Sent when the legacy Sent mailbox is on.",
    default: { key: "2", meta: true, shift: true },
  },
  {
    id: "navDrafts",
    section: "go",
    label: "Drafts",
    description: "Show Drafts.",
    default: { key: "3", meta: true },
  },
  {
    id: "navSpam",
    section: "go",
    label: "Spam",
    description: "Show Spam.",
    default: { key: "8", meta: true },
  },
  {
    id: "navArchive",
    section: "go",
    label: "Archive",
    description: "Show Archive.",
    default: { key: "7", meta: true },
  },
  {
    id: "navTrash",
    section: "go",
    label: "Trash",
    description: "Show Trash.",
    default: { key: "4", meta: true },
  },
  {
    id: "goSnoozed",
    section: "go",
    label: "Snoozed",
    description: "Show Snoozed. G then Z.",
    default: { key: "" },
  },
  {
    id: "goScheduled",
    section: "go",
    label: "Scheduled",
    description: "Show Scheduled. G then C.",
    default: { key: "" },
  },
  {
    id: "focusSidebar",
    section: "sidebar",
    label: "Focus sidebar",
    description: "Move focus into the mailbox sidebar. Press again to focus the thread list. ⎋ returns to where you came from.",
    default: { key: "\\", meta: true },
  },
  {
    id: "sidebarNext",
    section: "sidebar",
    label: "Next mailbox",
    description: "Move to the next mailbox, label, or account while the sidebar is focused. J does the same. Type a name to jump.",
    default: { key: "arrowdown" },
  },
  {
    id: "sidebarPrevious",
    section: "sidebar",
    label: "Previous mailbox",
    description: "Move to the previous mailbox, label, or account while the sidebar is focused. K does the same.",
    default: { key: "arrowup" },
  },
  {
    id: "sidebarOpen",
    section: "sidebar",
    label: "Open mailbox",
    description: "Open the focused mailbox and move into its thread list. On a section header, expand or collapse it. On the account row, open the account switcher.",
    default: { key: "enter" },
  },
  {
    id: "sidebarCollapse",
    section: "sidebar",
    label: "Collapse section",
    description: "Collapse the section that contains the focused mailbox.",
    default: { key: "arrowleft" },
  },
  {
    id: "sidebarExpand",
    section: "sidebar",
    label: "Expand section",
    description: "Expand the focused section and move to its first mailbox.",
    default: { key: "arrowright" },
  },
  {
    id: "openAccountSwitcher",
    section: "sidebar",
    label: "Account switcher",
    description: "Open the account switcher. ↑↓ pick an account, ↵ switches, ⎋ closes.",
    default: { key: "9", meta: true },
  },
  {
    id: "openSidebarMenu",
    section: "sidebar",
    label: "Sidebar menu",
    description: "Open the menu for the focused sidebar row. ⇧F10 and the menu key do the same.",
    default: { key: "." },
  },
  {
    id: "focusInspector",
    section: "inspector",
    label: "Focus inspector",
    description: "Move focus into the inspector, opening it if it is hidden. Press again to focus the thread list. ⎋ returns to where you came from.",
    default: { key: "]", meta: true },
  },
  {
    id: "inspectorNext",
    section: "inspector",
    label: "Next inspector row",
    description: "Move to the next person, label, or file while the inspector is focused. J does the same.",
    default: { key: "arrowdown" },
  },
  {
    id: "inspectorPrevious",
    section: "inspector",
    label: "Previous inspector row",
    description: "Move to the previous person, label, or file while the inspector is focused. K does the same.",
    default: { key: "arrowup" },
  },
  {
    id: "inspectorOpen",
    section: "inspector",
    label: "Open inspector row",
    description: "Run the focused person, label, mute, or file. Space does the same.",
    default: { key: "enter" },
  },
  {
    id: "toggleSidebar",
    section: "view",
    label: "Toggle sidebar",
    description: "Show or hide the mailbox sidebar.",
    default: { key: "s", meta: true, ctrl: true },
  },
  {
    id: "toggleConversationList",
    section: "view",
    label: "Toggle conversation list",
    description: "Show or hide the conversation list.",
    default: { key: "l", meta: true, ctrl: true },
  },
  {
    id: "toggleInspector",
    section: "view",
    label: "Toggle inspector",
    description: "Show or hide the inspector.",
    default: { key: "i", meta: true, shift: true },
  },
  {
    id: "focusPreviousSurface",
    section: "navigation",
    label: "Previous surface",
    description: "Focus the mailbox, list, thread, or inspector to the left.",
    default: { key: "[" },
  },
  {
    id: "focusNextSurface",
    section: "navigation",
    label: "Next surface",
    description: "Focus the mailbox, list, thread, or inspector to the right.",
    default: { key: "]" },
  },
  {
    id: "openSettings",
    section: "view",
    label: "Settings",
    description: "Open settings. Type to filter sections. ⎋ backs out one level, then closes and returns focus to where you were.",
    default: { key: ",", meta: true },
  },
  {
    id: "settingsNextSection",
    section: "settings",
    label: "Next settings section",
    description: "Move to the next section while the settings section list is focused. J does the same.",
    default: { key: "arrowdown" },
  },
  {
    id: "settingsPreviousSection",
    section: "settings",
    label: "Previous settings section",
    description: "Move to the previous section while the settings section list is focused. K does the same.",
    default: { key: "arrowup" },
  },
  {
    id: "settingsOpenSection",
    section: "settings",
    label: "Open settings section",
    description: "Open the focused settings section and move into its first control. ↵ does the same.",
    default: { key: "arrowright" },
  },
  {
    id: "settingsBackToSections",
    section: "settings",
    label: "Settings section list",
    description: "Return to the settings section list. ⇧⇥ does the same from the first control.",
    default: { key: "arrowleft" },
  },
  {
    id: "keyboardHelp",
    section: "view",
    label: "Keyboard shortcuts",
    description: "Show this cheat sheet. ? is ⇧/.",
    default: { key: "?", shift: true },
  },
  {
    id: "refresh",
    section: "view",
    label: "Refresh",
    description: "Resync the current account.",
    default: { key: "r", meta: true, alt: true },
  },
];

/** Shown above composer shortcuts. Defaults are ⌘↵ send and ⇧↵ newline. */
export const COMPOSER_SHORTCUT_NOTE = "⌘↵ sends; ⇧↵ inserts a newline, unless you rebind them.";

type ShortcutFocusRequest = { token: number; id: ShortcutId | null };

let shortcutFocusRequest: ShortcutFocusRequest = { token: 0, id: null };
const shortcutFocusListeners = new Set<() => void>();

export function queueShortcutSettingsFocus(id: ShortcutId) {
  shortcutFocusRequest = { token: shortcutFocusRequest.token + 1, id };
  for (const listener of shortcutFocusListeners) listener();
}

export function subscribeShortcutFocus(listener: () => void) {
  shortcutFocusListeners.add(listener);
  return () => {
    shortcutFocusListeners.delete(listener);
  };
}

export function getShortcutFocusRequest(): ShortcutFocusRequest {
  return shortcutFocusRequest;
}

/** Drop a consumed focus request without notifying, so Settings can keep its own focus later. */
export function clearShortcutSettingsFocus(token: number) {
  if (shortcutFocusRequest.token !== token) return;
  shortcutFocusRequest.id = null;
}

const STORAGE_KEY = "z8l-shortcuts";
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function defaultBindings(): Record<ShortcutId, ShortcutBinding> {
  return Object.fromEntries(SHORTCUTS.map((s) => [s.id, { ...s.default }])) as Record<
    ShortcutId,
    ShortcutBinding
  >;
}

let bindings: Record<ShortcutId, ShortcutBinding> = loadBindings();
let recordingShortcut: ShortcutId | null = null;
let recordingLabelHotkey = false;

function loadBindings(): Record<ShortcutId, ShortcutBinding> {
  const defaults = defaultBindings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutId, ShortcutBinding>>;
    const next = { ...defaults };
    for (const def of SHORTCUTS) {
      const stored = parsed[def.id];
      if (stored && typeof stored.key === "string") next[def.id] = { ...stored };
    }
    if (!parsed.scheduleSend && parsed.sendAlternate && bindingsEqual(parsed.sendAlternate, { key: "enter", meta: true })) {
      next.sendAlternate = { ...defaults.sendAlternate };
      next.scheduleSend = { key: "enter", meta: true };
    }
    const legacySend = { key: "enter" };
    const legacySchedule = { key: "enter", meta: true };
    const legacySendAlt = { key: "enter", meta: true, shift: true };
    if (bindingsEqual(next.send, legacySend)) {
      next.send = { ...defaults.send };
      if (bindingsEqual(next.scheduleSend, legacySchedule)) {
        next.scheduleSend = { ...defaults.scheduleSend };
      }
      if (bindingsEqual(next.sendAlternate, legacySendAlt)) {
        next.sendAlternate = { ...defaults.sendAlternate };
      }
    }
    const factorySchedule = { key: "enter", meta: true, shift: true };
    next.replyAll = migratedReplyAll(next.replyAll, defaults.replyAll);
    if (!parsed.sendWithReview && bindingsEqual(next.scheduleSend, factorySchedule)) {
      next.scheduleSend = { ...defaults.scheduleSend };
    }
    if (next.toggleReview.key && bindingsEqual(next.toggleReview, next.replyAll)) {
      next.toggleReview = { key: "" };
    }
    if (next.sendWithReview.key && bindingsEqual(next.sendWithReview, next.scheduleSend)) {
      next.sendWithReview = { key: "" };
    }
    return next;
  } catch {
    return defaults;
  }
}

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
}

export function subscribeShortcuts(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getBindings() {
  return bindings;
}

export function getBinding(id: ShortcutId): ShortcutBinding {
  return bindings[id];
}

export function isRecordingShortcut() {
  return recordingShortcut !== null || recordingLabelHotkey;
}

export function setShortcutRecording(id: ShortcutId | null) {
  recordingShortcut = id;
}

export function setLabelHotkeyRecording(active: boolean) {
  recordingLabelHotkey = active;
}

export function useShortcutBindings() {
  return useSyncExternalStore(subscribeShortcuts, getBindings, getBindings);
}

export function setBinding(id: ShortcutId, binding: ShortcutBinding) {
  assignBinding(id, binding);
}

/** Assign a chord, unbinding any other action that used it. Returns the displaced action. */
export function assignBinding(id: ShortcutId, binding: ShortcutBinding): ShortcutDefinition | null {
  let displaced: ShortcutDefinition | null = null;
  const next = { ...bindings };
  if (binding.key) {
    for (const def of SHORTCUTS) {
      if (def.id === id || isContextualPeer(id, def.id)) continue;
      if (bindingsEqual(next[def.id], binding)) {
        next[def.id] = { key: "" };
        displaced = def;
      }
    }
  }
  next[id] = { ...binding };
  bindings = next;
  persist();
  emit();
  return displaced;
}

export function resetBindings() {
  bindings = defaultBindings();
  persist();
  emit();
}

export function resetBinding(id: ShortcutId) {
  const def = SHORTCUTS.find((s) => s.id === id);
  if (!def) return;
  bindings = { ...bindings, [id]: { ...def.default } };
  persist();
  emit();
}

/** Same chord, different surface: list versus reading pane, or compose versus a list selection. */
const CONTEXTUAL_SHORTCUT_PEERS: Partial<Record<ShortcutId, readonly ShortcutId[]>> = {
  copyThreadLink: ["revealCc"],
  revealCc: ["copyThreadLink"],
  selectThread: ["selectAllVisible"],
  selectAllVisible: ["selectThread"],
  cancel: ["clearRowSelection", "backToThreadList"],
  clearRowSelection: ["cancel", "backToThreadList"],
  backToThreadList: ["cancel", "clearRowSelection"],
  openConversationMenu: ["openSidebarMenu"],
  openSidebarMenu: ["openConversationMenu"],
  settingsNextSection: ["sidebarNext", "inspectorNext"],
  sidebarNext: ["settingsNextSection", "inspectorNext"],
  inspectorNext: ["sidebarNext", "settingsNextSection"],
  settingsPreviousSection: ["sidebarPrevious", "inspectorPrevious"],
  sidebarPrevious: ["settingsPreviousSection", "inspectorPrevious"],
  inspectorPrevious: ["sidebarPrevious", "settingsPreviousSection"],
  settingsOpenSection: ["sidebarExpand"],
  sidebarExpand: ["settingsOpenSection"],
  settingsBackToSections: ["sidebarCollapse"],
  sidebarCollapse: ["settingsBackToSections"],
  openMessageMenu: ["sidebarOpen", "inspectorOpen", "openThread"],
  sidebarOpen: ["openMessageMenu", "inspectorOpen", "openThread"],
  inspectorOpen: ["openMessageMenu", "sidebarOpen", "openThread"],
  openThread: ["openMessageMenu", "sidebarOpen", "inspectorOpen"],
};

function isContextualPeer(id: ShortcutId, other: ShortcutId) {
  return (CONTEXTUAL_SHORTCUT_PEERS[id] ?? []).includes(other);
}

export function findShortcutConflict(
  id: ShortcutId,
  binding: ShortcutBinding,
): ShortcutDefinition | null {
  if (!binding.key) return null;
  const peers = CONTEXTUAL_SHORTCUT_PEERS[id] ?? [];
  for (const def of SHORTCUTS) {
    if (def.id === id || peers.includes(def.id) || isContextualPeer(id, def.id)) continue;
    if (bindingsEqual(bindings[def.id], binding)) return def;
  }
  return null;
}

function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key.toLowerCase();
}

function isMacPlatform() {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPod|iPad/i.test(navigator.platform);
}

/** Z8L is a Mac app — keycaps always use Mac glyphs, including Linux Vite preview. */
function macModifierParts(binding: ShortcutBinding): string[] {
  const parts: string[] = [];
  if (binding.ctrl) parts.push("⌃");
  if (binding.alt) parts.push("⌥");
  if (binding.shift) parts.push("⇧");
  if (binding.meta) parts.push("⌘");
  return parts;
}

export function bindingFromEvent(e: KeyboardEvent): ShortcutBinding | null {
  const key = normalizeKey(e.key);
  if (key === "shift" || key === "control" || key === "alt" || key === "meta") return null;
  const mac = isMacPlatform();
  if (mac) {
    return {
      key,
      meta: e.metaKey || undefined,
      ctrl: e.ctrlKey || undefined,
      shift: e.shiftKey || undefined,
      alt: e.altKey || undefined,
    };
  }
  return {
    key,
    meta: e.ctrlKey || e.metaKey || undefined,
    ctrl: undefined,
    shift: e.shiftKey || undefined,
    alt: e.altKey || undefined,
  };
}

/** Shift+/ is "?" on a US keyboard and sometimes still "/". Treat those as one chord. */
function sameShortcutKey(eventKey: string, bindingKey: string, eventShift: boolean, bindingShift: boolean): boolean {
  if (eventKey === bindingKey) return true;
  if (!eventShift || !bindingShift) return false;
  const slash = (key: string) => key === "?" || key === "/";
  return slash(eventKey) && slash(bindingKey);
}

export function eventMatchesBinding(e: KeyboardEvent, binding: ShortcutBinding): boolean {
  if (!binding.key) return false;
  const key = normalizeKey(e.key);
  if (!sameShortcutKey(key, binding.key, e.shiftKey, Boolean(binding.shift))) return false;

  const mac = isMacPlatform();
  const wantsMeta = binding.meta ?? false;
  const wantsCtrl = binding.ctrl ?? false;
  const wantsShift = binding.shift ?? false;
  const wantsAlt = binding.alt ?? false;
  const hasMeta = mac ? e.metaKey : e.ctrlKey || e.metaKey;
  const hasCtrl = mac ? e.ctrlKey : false;
  const hasShift = e.shiftKey;
  const hasAlt = e.altKey;

  if (wantsMeta !== hasMeta) return false;
  if (wantsCtrl !== hasCtrl) return false;
  if (wantsShift !== hasShift) return false;
  if (wantsAlt !== hasAlt) return false;
  return true;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;

  if (target.isContentEditable) return true;

  const editable = target.closest<HTMLElement>("[contenteditable]:not([contenteditable='false'])");
  if (editable?.isContentEditable) return true;

  if (target.tagName === "TEXTAREA" || target.tagName === "SELECT") return true;

  if (target.tagName === "INPUT") {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !["button", "checkbox", "file", "hidden", "radio", "submit"].includes(type);
  }

  return false;
}

export function eventMatchesShortcut(
  e: KeyboardEvent | { nativeEvent: KeyboardEvent },
  id: ShortcutId,
): boolean {
  const event = "nativeEvent" in e ? e.nativeEvent : e;
  return eventMatchesBinding(event, bindings[id]);
}

/** Previous Reply all chords were ⇧⌘R, then ⌥⇧⌘R. Both become A. A custom chord is kept. */
export function migratedReplyAll(binding: ShortcutBinding, factory: ShortcutBinding): ShortcutBinding {
  const legacy = { key: "r", meta: true, shift: true };
  const awkward = { key: "r", meta: true, shift: true, alt: true };
  if (bindingsEqual(binding, legacy) || bindingsEqual(binding, awkward)) return { ...factory };
  return binding;
}

export function bindingsEqual(a: ShortcutBinding, b: ShortcutBinding): boolean {
  return (
    a.key === b.key &&
    Boolean(a.meta) === Boolean(b.meta) &&
    Boolean(a.ctrl) === Boolean(b.ctrl) &&
    Boolean(a.shift) === Boolean(b.shift) &&
    Boolean(a.alt) === Boolean(b.alt)
  );
}

const KEY_LABELS: Record<string, string> = {
  enter: "↵",
  escape: "⎋",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  backspace: "⌫",
  delete: "Del",
  tab: "⇥",
  space: "Space",
  f10: "F10",
  ",": ",",
  "[": "[",
  "]": "]",
};

function formatKey(key: string, shift = false): string {
  if (shift && key === "?") return "/";
  return KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

export function formatShortcut(binding: ShortcutBinding): string {
  if (!binding.key) return "None";
  return [...macModifierParts(binding), formatKey(binding.key, Boolean(binding.shift))].join("");
}

export function formatShortcutLabel(binding: ShortcutBinding): string {
  return formatShortcut(binding);
}

export function shortcutKeyParts(binding: ShortcutBinding): string[] {
  if (!binding.key) return ["None"];
  return [...macModifierParts(binding), formatKey(binding.key, Boolean(binding.shift))];
}
