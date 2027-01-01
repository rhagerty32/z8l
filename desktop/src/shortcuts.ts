import { useSyncExternalStore } from "react";
import { localStateAccount, subscribeLocalStateAccount } from "./localStateAccount.ts";

export type ShortcutSection = "navigation" | "sidebar" | "inspector" | "thread" | "go" | "message" | "composer" | "view" | "settings" | "menus";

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
  { id: "menus", title: "Menus and dialogs" },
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
  | "formatLink"
  | "indent"
  | "outdent"
  | "previewZoomIn"
  | "previewZoomInAlt"
  | "previewZoomOut"
  | "previewZoomOutAlt"
  | "previewZoomReset"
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
  | "toggleTodo"
  | "toggleMute"
  | "copyThreadLink"
  | "popThread"
  | "openConversationMenu"
  | "openMessageMenu"
  | "openContextMenu"
  | "openSidebarMenu"
  | "selectThread"
  | "toggleRowSelect"
  | "extendSelectionDown"
  | "extendSelectionUp"
  | "extendSelectionDownAlt"
  | "extendSelectionUpAlt"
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
  | "openGrok"
  | "openMuse"
  | "openSlack"
  | "openLinear"
  | "openGo"
  | "navUnread"
  | "navWaiting"
  | "navTodo"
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
  | "sidebarSectionUp"
  | "sidebarSectionDown"
  | "toggleSidebar"
  | "toggleConversationList"
  | "toggleInspector"
  | "toggleVerticalLayout"
  | "historyBack"
  | "historyForward"
  | "focusPreviousSurface"
  | "focusNextSurface"
  | "openSettings"
  | "settingsNextSection"
  | "settingsPreviousSection"
  | "settingsOpenSection"
  | "settingsBackToSections"
  | "keyboardHelp"
  | "refresh"
  | "goKeyInbox"
  | "goKeyUnread"
  | "goKeyWaiting"
  | "goKeyTodo"
  | "goKeyFeed"
  | "goKeyPaper"
  | "goKeySent"
  | "goKeyDrafts"
  | "goKeyArchive"
  | "goKeySpam"
  | "goKeyTrash"
  | "goKeySnoozed"
  | "goKeyScheduled"
  | "goKeySettings"
  | "menuNext"
  | "menuPrevious"
  | "menuNextAlt"
  | "menuPreviousAlt"
  | "menuFirst"
  | "menuLast"
  | "menuLeft"
  | "menuRight"
  | "menuConfirm"
  | "menuClose"
  | "menuToggle"
  | "menuToggleAlt"
  | "menuPageDown"
  | "menuPageUp"
  | "menuDelete"
  | "menuDeleteAlt"
  | "duplicateRow"
  | "moveLineUp"
  | "moveLineDown"
  | "acceptSuggestion"
  | "reviewEdit"
  | "reviewCancel"
  | "reviewToggleHold"
  | "reviewAcceptQuiet"
  | "videoPlayPause"
  | "videoMute"
  | "videoFullscreen";

export type ShortcutBinding = {
  key: string;
  meta?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
};

/**
 * Where an action is live. Two actions may share a chord only when their scopes do not overlap.
 * - global: anywhere in the window
 * - list: the thread list has focus
 * - thread: the reading pane has focus
 * - composer: a draft is open and focused
 * - sidebar, inspector, settings: that surface has focus
 * - review: a review-window send is showing above the draft or in the thread
 * - go: the Go to list is open (the second key)
 * - menu: a menu, picker, or dialog is open
 * - preview: a video player has focus
 */
export type ShortcutScope = "global" | "review" | "list" | "thread" | "composer" | "sidebar" | "inspector" | "settings" | "go" | "menu" | "preview";

export const SHORTCUT_SCOPE_LABELS: Record<ShortcutScope, string> = {
  global: "Anywhere",
  review: "Review window",
  list: "Thread list",
  thread: "Reading pane",
  composer: "Composer",
  sidebar: "Sidebar",
  inspector: "Inspector",
  settings: "Settings",
  go: "After Go to",
  menu: "Menus and dialogs",
  preview: "Video player",
};

export type ShortcutDefinition = {
  id: ShortcutId;
  section: ShortcutSection;
  label: string;
  description: string;
  default: ShortcutBinding;
  scopes: readonly ShortcutScope[];
};

type RawShortcutDefinition = Omit<ShortcutDefinition, "scopes">;

const RAW_SHORTCUTS: RawShortcutDefinition[] = [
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
    label: "Modified send",
    description: "Send, then run the action from Settings › General. The default sends with review.",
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
    id: "formatLink",
    section: "composer",
    label: "Insert link",
    description:
      "Insert a link in the composer. Highlight text and add a URL, or type both. ⌘K is search, so this is ⇧⌘K.",
    default: { key: "k", meta: true, shift: true },
  },
  {
    id: "indent",
    section: "composer",
    label: "Indent list",
    description:
      "Indent the list item under the caret. A bullet becomes an open circle, and a number becomes a letter. ⇥ does the same inside a list. When the caret is not in a list, ⌘] goes forward through threads you opened.",
    default: { key: "]", meta: true },
  },
  {
    id: "outdent",
    section: "composer",
    label: "Outdent list",
    description:
      "Outdent the list item under the caret. ⇧⇥ does the same inside a list. When the caret is not in a list, ⌘[ goes back through threads you opened.",
    default: { key: "[", meta: true },
  },
  {
    id: "previewZoomIn",
    section: "view",
    label: "Zoom in",
    description: "Zoom in on an open attachment. Plus and equals both zoom in.",
    default: { key: "+", shift: true },
  },
  {
    id: "previewZoomInAlt",
    section: "view",
    label: "Zoom in (equals)",
    description: "Zoom in on an open attachment with the equals key.",
    default: { key: "=" },
  },
  {
    id: "previewZoomOut",
    section: "view",
    label: "Zoom out",
    description: "Zoom out on an open attachment.",
    default: { key: "-" },
  },
  {
    id: "previewZoomOutAlt",
    section: "view",
    label: "Zoom out (underscore)",
    description: "Zoom out on an open attachment with the underscore key.",
    default: { key: "_", shift: true },
  },
  {
    id: "previewZoomReset",
    section: "view",
    label: "Actual size",
    description: "Reset an open attachment to its actual size.",
    default: { key: "0" },
  },
  {
    id: "videoPlayPause",
    section: "view",
    label: "Play or pause video",
    description: "Play or pause the focused video. Space does the same.",
    default: { key: "k" },
  },
  {
    id: "videoMute",
    section: "view",
    label: "Mute video",
    description: "Mute or unmute the focused video.",
    default: { key: "m" },
  },
  {
    id: "videoFullscreen",
    section: "view",
    label: "Full screen video",
    description: "Enter or leave full screen for the focused video.",
    default: { key: "f" },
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
    label: "Unfocus composer",
    description: "Move focus out of the composer. The draft stays open.",
    default: { key: "escape" },
  },
  {
    id: "focusReply",
    section: "message",
    label: "Reply",
    description: "Focus the reply field on the open thread. Uses the focused message, or the newest one.",
    default: { key: "r" },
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
    description: "Open the next thread. Hold to keep moving. From the reading pane, focus stays on its newest message. ↓ does the same in the list.",
    default: { key: "j" },
  },
  {
    id: "previousConversation",
    section: "navigation",
    label: "Previous conversation",
    description: "Open the previous thread. Hold to keep moving. From the reading pane, focus stays on its newest message. ↑ does the same in the list.",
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
    id: "toggleTodo",
    section: "thread",
    label: "Mark / remove To do",
    description: "Add or remove the To do label on the focused list row or the selected thread.",
    default: { key: "t" },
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
    label: "Copy",
    description:
      "Copy the thread link, the latest message link, the sender, the recipients, or the subject. Choose which on this row. In the composer the same chord still shows Cc.",
    default: { key: "c", meta: true, shift: true },
  },
  {
    id: "popThread",
    section: "thread",
    label: "Pop out thread",
    description: "Open the selected thread in its own window, with no sidebar or inbox list.",
    default: { key: "p", meta: true, shift: true },
  },
  {
    id: "openGrok",
    section: "thread",
    label: "Ask Grok",
    description: "Open Grok for the selected thread.",
    default: { key: "g", meta: true, shift: true },
  },
  {
    id: "openMuse",
    section: "thread",
    label: "Ask Muse",
    description: "Open Muse for the selected thread.",
    default: { key: "m", meta: true, shift: true },
  },
  {
    id: "openSlack",
    section: "thread",
    label: "Send to Slack",
    description: "Share the selected thread in Slack.",
    default: { key: "s", meta: true, shift: true },
  },
  {
    id: "openLinear",
    section: "thread",
    label: "Linear",
    description: "Open Linear for the selected thread.",
    default: { key: "l", meta: true, shift: true },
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
    description:
      "Select the text in the open attachment. ⌘A otherwise selects every thread in the current list when you are not typing.",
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
    description: "Add the next visible row to the selection and move there.",
    default: { key: "j", shift: true },
  },
  {
    id: "extendSelectionUp",
    section: "thread",
    label: "Extend selection up",
    description: "Add the previous visible row to the selection and move there.",
    default: { key: "k", shift: true },
  },
  {
    id: "extendSelectionDownAlt",
    section: "thread",
    label: "Extend selection down (second key)",
    description: "A second binding for extending the selection down.",
    default: { key: "ArrowDown", shift: true },
  },
  {
    id: "extendSelectionUpAlt",
    section: "thread",
    label: "Extend selection up (second key)",
    description: "A second binding for extending the selection up.",
    default: { key: "ArrowUp", shift: true },
  },
  {
    id: "selectAllVisible",
    section: "thread",
    label: "Select all",
    description:
      "Select every thread in the current list. Works from the list, reading pane, or elsewhere, as long as a text field does not have focus. In a text field, ⌘A still selects the field’s text.",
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
    description:
      "Move the focused list row, or the selected thread, to Trash. In Trash, delete it forever. Also D D, Delete, and Backspace on Mac. Never while typing.",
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
    description: "Search the attachment you're viewing. Otherwise search every thread in the reading pane, including a split. ↵ moves to the next match. ⇧↵ moves to the previous match.",
    default: { key: "f", meta: true },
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
    id: "navTodo",
    section: "go",
    label: "To do",
    description: "Show the To do smart list. G then T.",
    default: { key: "" },
  },
  {
    id: "navPrimary",
    section: "go",
    label: "Inbox",
    description: "Show Inbox.",
    default: { key: "2", meta: true },
  },
  {
    id: "navSocial",
    section: "go",
    label: "Social",
    description: "Show Social.",
    default: { key: "3", meta: true, shift: true },
  },
  {
    id: "navPromotions",
    section: "go",
    label: "Promotions",
    description: "Show Promotions.",
    default: { key: "4", meta: true, shift: true },
  },
  {
    id: "navUpdates",
    section: "go",
    label: "Updates",
    description: "Show Updates.",
    default: { key: "5", meta: true },
  },
  {
    id: "navForums",
    section: "go",
    label: "Forums",
    description: "Show Forums.",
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
    id: "sidebarSectionUp",
    section: "sidebar",
    label: "Move section up",
    description: "Move the focused sidebar section (External Inbox, Spaces, Labels) up one slot. Dragging its header does the same.",
    default: { key: "arrowup", alt: true },
  },
  {
    id: "sidebarSectionDown",
    section: "sidebar",
    label: "Move section down",
    description: "Move the focused sidebar section (External Inbox, Spaces, Labels) down one slot. Dragging its header does the same.",
    default: { key: "arrowdown", alt: true },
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
    default: { key: "i", meta: true, shift: true },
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
    default: { key: "[" },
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
    default: { key: "]" },
  },
  {
    id: "toggleVerticalLayout",
    section: "view",
    label: "Vertical layout",
    description: "Turn vertical layout on or off and keep it there. From Auto or window width, this switches the setting to Shortcut.",
    default: { key: "v", meta: true, alt: true },
  },
  {
    id: "historyBack",
    section: "navigation",
    label: "Back",
    description:
      "Go back to the previous list, thread, or settings page. The mouse back button does the same. In a list, ⌘[ still outdents.",
    default: { key: "[", meta: true },
  },
  {
    id: "historyForward",
    section: "navigation",
    label: "Forward",
    description:
      "Go forward to the next list, thread, or settings page. The mouse forward button does the same. In a list, ⌘] still indents.",
    default: { key: "]", meta: true },
  },
  {
    id: "focusPreviousSurface",
    section: "navigation",
    label: "Previous surface",
    description: "Focus the mailbox, list, thread, or inspector to the left.",
    default: { key: "[", meta: true, shift: true },
  },
  {
    id: "focusNextSurface",
    section: "navigation",
    label: "Next surface",
    description: "Focus the mailbox, list, thread, or inspector to the right.",
    default: { key: "]", meta: true, shift: true },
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
    description: "Check for new mail. Works anywhere, including while you are writing.",
    default: { key: "r", meta: true },
  },
];

const GO_KEYS: [ShortcutId, string, string, string][] = [
  ["goKeyInbox", "Inbox", "i", "Inbox"],
  ["goKeyUnread", "Unread", "u", "Unread"],
  ["goKeyWaiting", "Waiting", "w", "Waiting on a reply"],
  ["goKeyFeed", "Social", "f", "Social"],
  ["goKeyPaper", "Updates", "p", "Updates"],
  ["goKeySent", "Sent", "s", "Sent, when that mailbox is on"],
  ["goKeyDrafts", "Drafts", "d", "Drafts"],
  ["goKeyArchive", "Archive", "a", "Archive"],
  ["goKeySpam", "Spam", "j", "Spam"],
  ["goKeyTodo", "To do", "t", "To do"],
  ["goKeyTrash", "Trash", "x", "Trash"],
  ["goKeySnoozed", "Snoozed", "z", "Snoozed"],
  ["goKeyScheduled", "Scheduled", "c", "Scheduled sends"],
  ["goKeySettings", "Settings", ",", "Settings"],
];

function goKeyDefinitions(): RawShortcutDefinition[] {
  return GO_KEYS.map(([id, label, key, target]) => ({
    id,
    section: "go",
    label: `Go to, then ${label}`,
    description: `The key that opens ${target} once the Go to list is showing.`,
    default: { key },
  }));
}

/** Actions added after the first keymap: composer line moves, suggestions, and the review window. */
function extraDefinitions(): RawShortcutDefinition[] {
  return [
    {
      id: "duplicateRow",
      section: "settings",
      label: "Duplicate row",
      description: "Duplicate the focused block in the signature editor.",
      default: { key: "d", meta: true },
    },
    {
      id: "moveLineUp",
      section: "composer",
      label: "Move line up",
      description: "Move the current line, or the selected lines, up in the draft.",
      default: { key: "arrowup", alt: true },
    },
    {
      id: "moveLineDown",
      section: "composer",
      label: "Move line down",
      description: "Move the current line, or the selected lines, down in the draft.",
      default: { key: "arrowdown", alt: true },
    },
    {
      id: "acceptSuggestion",
      section: "composer",
      label: "Accept suggestion",
      description: "Accept the reply suggestion in the draft, when one is showing.",
      default: { key: "tab" },
    },
    {
      id: "reviewEdit",
      section: "message",
      label: "Edit review send",
      description: "Pull a send that is waiting on reviewers back into the composer.",
      default: { key: "e", meta: true },
    },
    {
      id: "reviewCancel",
      section: "message",
      label: "Cancel review send",
      description: "Ask before cancelling a send that is waiting on reviewers.",
      default: { key: "backspace", meta: true },
    },
    {
      id: "reviewToggleHold",
      section: "message",
      label: "Hold or release review send",
      description: "Hold a send that is waiting on reviewers, or release it.",
      default: { key: "h" },
    },
    {
      id: "reviewAcceptQuiet",
      section: "composer",
      label: "Move to quiet hours",
      description: "Accept the offer to send after quiet hours, while the review bar is showing.",
      default: { key: "y" },
    },
  ];
}

function menuDefinitions(): RawShortcutDefinition[] {
  const rows: [ShortcutId, string, string, ShortcutBinding][] = [
    ["menuNext", "Move down", "Move to the next item in an open menu, picker, popover, or dialog list.", { key: "arrowdown" }],
    ["menuPrevious", "Move up", "Move to the previous item in an open menu, picker, popover, or dialog list.", { key: "arrowup" }],
    ["menuNextAlt", "Move down (letter)", "A second key for moving down. It only works while the filter box is empty.", { key: "j" }],
    ["menuPreviousAlt", "Move up (letter)", "A second key for moving up. It only works while the filter box is empty.", { key: "k" }],
    ["menuFirst", "First item", "Jump to the first item in an open list.", { key: "home" }],
    ["menuLast", "Last item", "Jump to the last item in an open list.", { key: "end" }],
    ["menuLeft", "Move left or collapse", "Move left across chips and tabs, or collapse a group.", { key: "arrowleft" }],
    ["menuRight", "Move right or expand", "Move right across chips and tabs, or expand a group.", { key: "arrowright" }],
    ["menuConfirm", "Choose item", "Apply the highlighted item in a menu, picker, or dialog.", { key: "enter" }],
    ["menuClose", "Close", "Close the open menu, picker, popover, or dialog and return focus.", { key: "escape" }],
    ["menuToggle", "Toggle item", "Check or uncheck the highlighted item in a multi-select list.", { key: "space" }],
    ["menuToggleAlt", "Toggle item (letter)", "A second key for toggling. It only works while the filter box is empty.", { key: "x" }],
    ["menuPageDown", "Page down", "Jump a page down in a long list, like the keyboard sheet.", { key: "pagedown" }],
    ["menuPageUp", "Page up", "Jump a page up in a long list, like the keyboard sheet.", { key: "pageup" }],
    ["menuDelete", "Remove item", "Remove the focused row in a Settings list, such as a snippet or a signature block.", { key: "backspace" }],
    ["menuDeleteAlt", "Remove item (second key)", "A second key for removing the focused row.", { key: "delete" }],
  ];
  return rows.map(([id, label, description, def]) => ({ id, section: "menus", label, description, default: def }));
}

/** Where each action is live. Typed against ShortcutId, so a new action cannot ship without one. */
const SCOPES_BY_ID: Record<ShortcutId, readonly ShortcutScope[]> = {
  send: ["composer"],
  sendAlternate: ["composer"],
  scheduleSend: ["composer"],
  toggleReview: ["composer"],
  sendWithReview: ["composer"],
  newLine: ["composer"],
  attachFile: ["composer"],
  revealCc: ["composer"],
  revealBcc: ["composer"],
  discardDraft: ["composer"],
  openTextSize: ["composer"],
  openTextColor: ["composer"],
  openReplyMode: ["composer"],
  openHubSpot: ["composer"],
  formatBold: ["composer"],
  formatItalic: ["composer"],
  formatUnderline: ["composer"],
  formatLink: ["composer"],
  indent: ["composer"],
  outdent: ["composer"],
  previewZoomIn: ["menu"],
  previewZoomInAlt: ["menu"],
  previewZoomOut: ["menu"],
  previewZoomOutAlt: ["menu"],
  previewZoomReset: ["menu"],
  videoPlayPause: ["preview"],
  videoMute: ["preview"],
  videoFullscreen: ["preview"],
  cancel: ["composer", "settings"],
  newMessage: ["global"],
  focusReply: ["list", "thread"],
  replyAll: ["list", "thread"],
  forwardMessage: ["list", "thread"],
  toggleMessage: ["thread"],
  toggleAllMessages: ["thread"],
  openAttachment: ["list", "thread"],
  nextConversation: ["list", "thread", "sidebar", "inspector"],
  previousConversation: ["list", "thread", "sidebar", "inspector"],
  openThread: ["list"],
  backToThreadList: ["thread"],
  nextMessage: ["thread"],
  previousMessage: ["thread"],
  latestMessage: ["thread"],
  markRead: ["list", "thread"],
  markUnread: ["list", "thread"],
  undo: ["global"],
  redo: ["global"],
  focusToast: ["global"],
  archive: ["list", "thread"],
  togglePin: ["list", "thread"],
  toggleTodo: ["list", "thread"],
  toggleMute: ["list", "thread"],
  copyThreadLink: ["list", "thread"],
  popThread: ["list", "thread"],
  openGrok: ["list", "thread"],
  openMuse: ["list", "thread"],
  openSlack: ["list", "thread"],
  openLinear: ["list", "thread"],
  openConversationMenu: ["list", "thread"],
  openMessageMenu: ["thread"],
  openContextMenu: ["list", "thread", "sidebar"],
  openSidebarMenu: ["sidebar"],
  selectThread: ["thread"],
  toggleRowSelect: ["list"],
  extendSelectionDown: ["list"],
  extendSelectionUp: ["list"],
  extendSelectionDownAlt: ["list"],
  extendSelectionUpAlt: ["list"],
  selectAllVisible: ["list"],
  clearRowSelection: ["list"],
  dismissWaiting: ["list", "thread"],
  remindLater: ["list", "thread"],
  openLabel: ["list", "thread"],
  moveToFolder: ["list", "thread"],
  spam: ["list", "thread"],
  trash: ["list", "thread"],
  searchMail: ["global"],
  focusSearch: ["global"],
  findInThread: ["global"],
  openGo: ["global"],
  navUnread: ["global"],
  navWaiting: ["global"],
  navTodo: ["global"],
  navPrimary: ["global"],
  navSocial: ["global"],
  navPromotions: ["global"],
  navUpdates: ["global"],
  navForums: ["global"],
  goSent: ["global"],
  navDrafts: ["global"],
  navSpam: ["global"],
  navArchive: ["global"],
  navTrash: ["global"],
  goSnoozed: ["global"],
  goScheduled: ["global"],
  focusSidebar: ["global"],
  focusInspector: ["global"],
  inspectorNext: ["inspector"],
  inspectorPrevious: ["inspector"],
  inspectorOpen: ["inspector"],
  sidebarNext: ["sidebar"],
  sidebarPrevious: ["sidebar"],
  sidebarOpen: ["sidebar"],
  sidebarCollapse: ["sidebar"],
  sidebarExpand: ["sidebar"],
  sidebarSectionUp: ["sidebar"],
  sidebarSectionDown: ["sidebar"],
  toggleSidebar: ["global"],
  toggleConversationList: ["global"],
  toggleInspector: ["global"],
  toggleVerticalLayout: ["global"],
  historyBack: ["global"],
  historyForward: ["global"],
  focusPreviousSurface: ["global"],
  focusNextSurface: ["global"],
  openSettings: ["global"],
  settingsNextSection: ["settings"],
  settingsPreviousSection: ["settings"],
  settingsOpenSection: ["settings"],
  settingsBackToSections: ["settings"],
  keyboardHelp: ["global"],
  refresh: ["global"],
  goKeyInbox: ["go"],
  goKeyUnread: ["go"],
  goKeyWaiting: ["go"],
  goKeyTodo: ["go"],
  goKeyFeed: ["go"],
  goKeyPaper: ["go"],
  goKeySent: ["go"],
  goKeyDrafts: ["go"],
  goKeyArchive: ["go"],
  goKeySpam: ["go"],
  goKeyTrash: ["go"],
  goKeySnoozed: ["go"],
  goKeyScheduled: ["go"],
  goKeySettings: ["go"],
  menuNext: ["menu", "list"],
  menuPrevious: ["menu", "list"],
  menuNextAlt: ["menu"],
  menuPreviousAlt: ["menu"],
  menuFirst: ["menu", "sidebar", "settings"],
  menuLast: ["menu", "sidebar", "settings"],
  menuLeft: ["menu"],
  menuRight: ["menu"],
  menuConfirm: ["menu"],
  menuClose: ["menu", "sidebar", "inspector"],
  menuToggle: ["menu", "inspector", "settings"],
  menuToggleAlt: ["menu"],
  menuPageDown: ["menu"],
  menuPageUp: ["menu"],
  menuDelete: ["menu", "settings"],
  menuDeleteAlt: ["menu", "settings"],
  duplicateRow: ["settings"],
  moveLineUp: ["composer"],
  moveLineDown: ["composer"],
  acceptSuggestion: ["composer"],
  reviewEdit: ["review"],
  reviewCancel: ["review"],
  reviewToggleHold: ["review"],
  reviewAcceptQuiet: ["review"],
};

export const SHORTCUTS: ShortcutDefinition[] = [...RAW_SHORTCUTS, ...extraDefinitions(), ...goKeyDefinitions(), ...menuDefinitions()].map((def) => ({ ...def, scopes: SCOPES_BY_ID[def.id] }));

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

/** Renderer-side cache. prefs.json is the source of truth; this makes first paint instant. */
const CACHE_KEY = "z8l-shortcuts.v2";
/** The old full-map format, read once to migrate. */
const LEGACY_STORAGE_KEY = "z8l-shortcuts";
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

/** What gets saved: only the actions whose binding differs from the default. */
export type StoredShortcuts = {
  version: 1;
  bindings: Record<string, ShortcutBinding>;
  /** Mirror of the current account's label hotkeys (back-compat / menus). */
  labels: Record<string, ShortcutBinding>;
  /** Label hotkeys per Gmail account; label ids differ by account. */
  labelsByAccount?: Record<string, Record<string, ShortcutBinding>>;
};

function cleanBinding(value: unknown): ShortcutBinding | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.key !== "string") return null;
  const out: ShortcutBinding = { key: raw.key };
  if (raw.meta === true) out.meta = true;
  if (raw.ctrl === true) out.ctrl = true;
  if (raw.shift === true) out.shift = true;
  if (raw.alt === true) out.alt = true;
  return out;
}

export function serializeShortcuts(
  current: Record<ShortcutId, ShortcutBinding>,
  labels: Record<string, ShortcutBinding> = {},
  labelsByAccount: Record<string, Record<string, ShortcutBinding>> = {},
): StoredShortcuts {
  const bindingsOut: Record<string, ShortcutBinding> = {};
  for (const def of SHORTCUTS) {
    const binding = current[def.id];
    if (binding && !bindingsEqual(binding, def.default)) bindingsOut[def.id] = cleanBinding(binding) ?? { key: "" };
  }
  const labelsOut: Record<string, ShortcutBinding> = {};
  for (const [id, binding] of Object.entries(labels)) {
    const clean = cleanBinding(binding);
    if (clean?.key) labelsOut[id] = clean;
  }
  const byAccountOut: Record<string, Record<string, ShortcutBinding>> = {};
  for (const [account, accountLabels] of Object.entries(labelsByAccount)) {
    const entry: Record<string, ShortcutBinding> = {};
    for (const [id, binding] of Object.entries(accountLabels)) {
      const clean = cleanBinding(binding);
      if (clean?.key) entry[id] = clean;
    }
    if (Object.keys(entry).length) byAccountOut[account] = entry;
  }
  return {
    version: 1,
    bindings: bindingsOut,
    labels: labelsOut,
    ...(Object.keys(byAccountOut).length ? { labelsByAccount: byAccountOut } : {}),
  };
}

/** Defaults with the saved overrides on top. Unknown ids and malformed entries are dropped. */
export function applyStoredShortcuts(stored: unknown): Record<ShortcutId, ShortcutBinding> {
  const next = defaultBindings();
  const raw = stored && typeof stored === "object" ? ((stored as Record<string, unknown>).bindings as unknown) : null;
  if (raw && typeof raw === "object") {
    for (const def of SHORTCUTS) {
      const entry = cleanBinding((raw as Record<string, unknown>)[def.id]);
      if (entry) next[def.id] = entry;
    }
  }
  return migrateShortcutDefaults(next);
}

/** Saved copies of the old sidebar and inspector chords become [ and ]. A custom chord is kept. */
function migrateShortcutDefaults(next: Record<ShortcutId, ShortcutBinding>): Record<ShortcutId, ShortcutBinding> {
  const defaults = defaultBindings();
  next.toggleSidebar = migratedChord(
    next.toggleSidebar,
    defaults.toggleSidebar,
    { key: "s", meta: true, ctrl: true },
    { key: "s", meta: true },
  );
  next.toggleInspector = migratedChord(
    next.toggleInspector,
    defaults.toggleInspector,
    { key: "i", meta: true, shift: true },
    { key: "i", meta: true },
  );
  next.focusPreviousSurface = migratedChord(
    next.focusPreviousSurface,
    defaults.focusPreviousSurface,
    { key: "[" },
    { key: "[", meta: true },
  );
  next.focusInspector = migratedChord(next.focusInspector, defaults.focusInspector, { key: "]", meta: true });
  next.focusNextSurface = migratedChord(next.focusNextSurface, defaults.focusNextSurface, { key: "]" });
  next.focusReply = migratedChord(next.focusReply, defaults.focusReply, { key: "r", meta: true });
  next.refresh = migratedChord(next.refresh, defaults.refresh, { key: "r", meta: true, alt: true });
  // ⌘R is only refresh. Reply already moved to R; anything else still sitting on ⌘R is cleared.
  const refreshChord = defaults.refresh;
  if (bindingsEqual(next.refresh, refreshChord)) {
    for (const def of SHORTCUTS) {
      if (def.id === "refresh") continue;
      if (bindingsEqual(next[def.id], refreshChord)) next[def.id] = { key: "" };
    }
  }
  return next;
}

function migratedChord(
  binding: ShortcutBinding,
  factory: ShortcutBinding,
  ...previous: ShortcutBinding[]
): ShortcutBinding {
  return previous.some((chord) => bindingsEqual(binding, chord)) ? { ...factory } : binding;
}

function storedLabels(stored: unknown): Record<string, ShortcutBinding> {
  const raw = stored && typeof stored === "object" ? ((stored as Record<string, unknown>).labels as unknown) : null;
  const out: Record<string, ShortcutBinding> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const binding = cleanBinding(value);
    if (binding?.key) out[id] = binding;
  }
  return out;
}

function storedLabelsByAccount(
  stored: unknown,
): Record<string, Record<string, ShortcutBinding>> {
  const raw =
    stored && typeof stored === "object"
      ? ((stored as Record<string, unknown>).labelsByAccount as unknown)
      : null;
  const out: Record<string, Record<string, ShortcutBinding>> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [account, labels] of Object.entries(raw as Record<string, unknown>)) {
    const entry = storedLabels({ labels });
    if (Object.keys(entry).length) out[account.trim().toLowerCase()] = entry;
  }
  return out;
}

/** The label hotkeys that belong to the current account, if prefs know them. */
function labelsForCurrentAccount(
  stored: unknown,
): Record<string, ShortcutBinding> | null {
  const byAccount = storedLabelsByAccount(stored);
  const account = localStateAccount();
  if (account && byAccount[account]) return byAccount[account];
  // Legacy prefs (no per-account map) apply once and get claimed; a
  // per-account map for other accounts must never leak into this one.
  if (Object.keys(byAccount).length === 0) return storedLabels(stored);
  return account ? {} : null;
}

/** Read the pre-prefs.json full map and fold in the old chord migrations. */
function migrateLegacyMap(parsed: Partial<Record<ShortcutId, ShortcutBinding>>): Record<ShortcutId, ShortcutBinding> {
  const defaults = defaultBindings();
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
  return migrateShortcutDefaults(next);
}

function loadBindings(): Record<ShortcutId, ShortcutBinding> {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) return applyStoredShortcuts(JSON.parse(cached));
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) return migrateLegacyMap(JSON.parse(legacy) as Partial<Record<ShortcutId, ShortcutBinding>>);
  } catch {
    /* fall through to defaults */
  }
  return defaultBindings();
}

let bindings: Record<ShortcutId, ShortcutBinding> = loadBindings();
let labelBindings: Record<string, ShortcutBinding> = loadCachedLabels();
let labelBindingsByAccount: Record<string, Record<string, ShortcutBinding>> =
  loadCachedLabelsByAccount();
let recordingShortcut: ShortcutId | null = null;
let recordingLabelHotkey = false;

function loadCachedLabels(): Record<string, ShortcutBinding> {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    return cached ? (labelsForCurrentAccount(JSON.parse(cached)) ?? {}) : {};
  } catch {
    return {};
  }
}

function loadCachedLabelsByAccount(): Record<string, Record<string, ShortcutBinding>> {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    return cached ? storedLabelsByAccount(JSON.parse(cached)) : {};
  } catch {
    return {};
  }
}

/** Where saved shortcuts live. In the app this is prefs.json over IPC. */
export type ShortcutPrefsBridge = {
  load: () => Promise<StoredShortcuts | null>;
  save: (shortcuts: StoredShortcuts) => Promise<unknown>;
};

/** Label hotkeys live in the mail store. The host lets the keymap read and replace them. */
export type LabelHotkeyHost = {
  get: () => Record<string, ShortcutBinding>;
  apply: (labels: Record<string, ShortcutBinding>) => void;
};

let prefsBridge: ShortcutPrefsBridge | null = null;

function snapshot(): StoredShortcuts {
  const account = localStateAccount();
  const byAccount = account
    ? { ...labelBindingsByAccount, [account]: labelBindings }
    : labelBindingsByAccount;
  return serializeShortcuts(bindings, labelBindings, byAccount);
}

function persist() {
  const stored = snapshot();
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(stored));
  } catch {
    /* cache only */
  }
  if (prefsBridge) void prefsBridge.save(stored).catch(() => undefined);
  notifyShortcutMenus();
}

type MenuListener = () => void;
const menuListeners = new Set<MenuListener>();
/** Called after every change so the Electron menu can show the new chords. */
export function onShortcutsChanged(listener: MenuListener): () => void {
  menuListeners.add(listener);
  return () => menuListeners.delete(listener);
}
function notifyShortcutMenus() {
  for (const listener of menuListeners) listener();
}

/**
 * Connect prefs.json. The saved copy wins and is applied live. If prefs.json has nothing yet but this
 * window has bindings of its own (from before prefs.json held them), those are saved up instead.
 */
export async function connectShortcutPrefs(
  bridge: ShortcutPrefsBridge,
  labelHost?: LabelHotkeyHost,
): Promise<void> {
  prefsBridge = bridge;
  let saved: StoredShortcuts | null = null;
  try {
    saved = await bridge.load();
  } catch {
    saved = null;
  }
  if (saved) {
    bindings = applyStoredShortcuts(saved);
    labelBindingsByAccount = storedLabelsByAccount(saved);
    labelBindings = labelsForCurrentAccount(saved) ?? {};
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot()));
    } catch {
      /* cache only */
    }
    labelHost?.apply({ ...labelBindings });
    emit();
    notifyShortcutMenus();
    return;
  }
  if (labelHost) labelBindings = storedLabels({ labels: labelHost.get() });
  const mine = snapshot();
  const hasCustom = Object.keys(mine.bindings).length > 0 || Object.keys(mine.labels).length > 0;
  if (hasCustom) void bridge.save(mine).catch(() => undefined);
  notifyShortcutMenus();
}

/** Label hotkeys are owned by the store. It reports them here so they are saved with everything else. */
export function saveLabelBindings(labels: Record<string, ShortcutBinding>) {
  labelBindings = storedLabels({ labels });
  const account = localStateAccount();
  if (account) labelBindingsByAccount = { ...labelBindingsByAccount, [account]: labelBindings };
  persist();
}

// Account switch: the mirror swaps to that account's hotkeys (or none).
subscribeLocalStateAccount((account) => {
  labelBindings = account ? (labelBindingsByAccount[account] ?? {}) : {};
  emit();
});

/** Apply the synced shortcut blob and write it through to prefs.json. */
export function reloadShortcutsFromStorage(): void {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (!cached) {
      bindings = defaultBindings();
      labelBindings = {};
      labelBindingsByAccount = {};
    } else {
      const stored = JSON.parse(cached) as unknown;
      bindings = applyStoredShortcuts(stored);
      labelBindingsByAccount = storedLabelsByAccount(stored);
      labelBindings = labelsForCurrentAccount(stored) ?? {};
    }
  } catch {
    bindings = defaultBindings();
    labelBindings = {};
    labelBindingsByAccount = {};
  }
  persist();
  emit();
}

export function getLabelBindings(): Record<string, ShortcutBinding> {
  return labelBindings;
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

export function getDefinition(id: ShortcutId): ShortcutDefinition {
  const def = SHORTCUTS.find((item) => item.id === id);
  if (!def) throw new Error(`Unknown shortcut ${id}`);
  return def;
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

/**
 * Same chord, two actions, because one only runs while writing and the other does not.
 * Rebinding either one must not clear the other.
 */
const CHORD_PEERS: ReadonlyArray<readonly [ShortcutId, ShortcutId]> = [
  ["indent", "historyForward"],
  ["outdent", "historyBack"],
];

function areChordPeers(a: ShortcutId, b: ShortcutId): boolean {
  return CHORD_PEERS.some(([left, right]) => (left === a && right === b) || (left === b && right === a));
}

export function scopesOverlap(a: readonly ShortcutScope[], b: readonly ShortcutScope[]): boolean {
  const aGlobal = a.includes("global");
  const bGlobal = b.includes("global");
  if (aGlobal && bGlobal) return true;
  if (aGlobal || bGlobal) {
    // Go to and open menus own the keyboard while they are up, so a global chord never competes with them.
    const other = aGlobal ? b : a;
    return !other.every((scope) => scope === "go" || scope === "menu");
  }
  return a.some((scope) => b.includes(scope));
}

/** The first other action that already uses this chord somewhere it would also fire. */
export function findBindingConflict(
  binding: ShortcutBinding,
  scopes: readonly ShortcutScope[],
  ignore?: ShortcutId,
  current: Record<ShortcutId, ShortcutBinding> = bindings,
): ShortcutDefinition | null {
  if (!binding.key) return null;
  for (const def of SHORTCUTS) {
    if (def.id === ignore) continue;
    if (ignore && areChordPeers(def.id, ignore)) continue;
    if (!bindingsEqual(current[def.id], binding)) continue;
    if (scopesOverlap(scopes, def.scopes)) return def;
  }
  return null;
}

export function findShortcutConflict(
  id: ShortcutId,
  binding: ShortcutBinding,
): ShortcutDefinition | null {
  return findBindingConflict(binding, getDefinition(id).scopes, id);
}

/** Where per-label hotkeys fire. */
export const LABEL_HOTKEY_SCOPES: readonly ShortcutScope[] = ["list", "thread"];

/** Per-label hotkey that already uses this chord where label hotkeys fire (list and reading pane). */
export function findLabelBindingConflict(
  binding: ShortcutBinding,
  ignoreLabelId?: string,
): string | null {
  if (!binding.key) return null;
  for (const [labelId, other] of Object.entries(labelBindings)) {
    if (labelId !== ignoreLabelId && bindingsEqual(other, binding)) return labelId;
  }
  return null;
}

const MODIFIER_ONLY = new Set(["shift", "control", "alt", "meta", "capslock", "fn", "process", "dead", "unidentified"]);

/** Chords the OS or the text field own. Binding them would break copy, paste, or quit. */
const RESERVED: ShortcutBinding[] = [
  { key: "c", meta: true },
  { key: "v", meta: true },
  { key: "x", meta: true },
  { key: "q", meta: true },
  { key: "h", meta: true },
  { key: "m", meta: true },
  { key: "w", meta: true },
  { key: "tab", shift: true },
];

function isPrintableBare(binding: ShortcutBinding): boolean {
  return !binding.meta && !binding.ctrl && !binding.alt && binding.key.length === 1;
}

export type BindingCheck =
  | { status: "ok" }
  | { status: "invalid"; reason: string }
  | { status: "conflict"; with: ShortcutDefinition };

/** Whether `binding` can be given to `id`. A conflict is not an error: the UI offers swap or replace. */
export function checkBinding(
  id: ShortcutId,
  binding: ShortcutBinding,
  current: Record<ShortcutId, ShortcutBinding> = bindings,
): BindingCheck {
  if (!binding.key) return { status: "ok" };
  if (MODIFIER_ONLY.has(binding.key)) return { status: "invalid", reason: "Pick a key, not just a modifier." };
  if (RESERVED.some((chord) => bindingsEqual(chord, binding))) {
    return { status: "invalid", reason: `${formatShortcut(binding)} is reserved for the system and text fields.` };
  }
  if (binding.key === "tab" && !binding.meta && !binding.ctrl && !binding.alt && !binding.shift && id !== "acceptSuggestion") {
    return { status: "invalid", reason: "Tab moves focus. It can only accept a suggestion." };
  }
  const def = getDefinition(id);
  if (def.scopes.includes("composer") && isPrintableBare(binding)) {
    return { status: "invalid", reason: "A single letter would type into the draft. Add ⌘, ⌃, or ⌥." };
  }
  const hit = findBindingConflict(binding, def.scopes, id, current);
  if (hit) return { status: "conflict", with: hit };
  if (scopesOverlap(def.scopes, LABEL_HOTKEY_SCOPES) && findLabelBindingConflict(binding)) {
    return { status: "invalid", reason: `${formatShortcut(binding)} is already a label hotkey. Clear it in Settings > Labels first.` };
  }
  return { status: "ok" };
}

/** Whether this chord is allowed to fire while a text field has focus. Single letters never do. */
export function firesWhileTyping(binding: ShortcutBinding): boolean {
  if (!binding.key) return false;
  if (binding.meta || binding.ctrl || binding.alt) return true;
  return binding.key.length > 1;
}

function commit(next: Record<ShortcutId, ShortcutBinding>) {
  bindings = next;
  persist();
  emit();
}

/** Assign a chord, unbinding any other action that used it. Returns the displaced action. */
export function assignBinding(id: ShortcutId, binding: ShortcutBinding): ShortcutDefinition | null {
  const def = getDefinition(id);
  let displaced: ShortcutDefinition | null = null;
  const next = { ...bindings };
  if (binding.key) {
    for (const other of SHORTCUTS) {
      if (other.id === id) continue;
      if (areChordPeers(id, other.id)) continue;
      if (!bindingsEqual(next[other.id], binding)) continue;
      if (!scopesOverlap(def.scopes, other.scopes)) continue;
      next[other.id] = { key: "" };
      displaced ??= other;
    }
  }
  next[id] = { ...binding };
  commit(next);
  return displaced;
}

/**
 * Give `id` the new chord and hand its old chord to the action that held the new one.
 * Returns that action, or null when there was nothing to swap with.
 */
export function swapBindings(id: ShortcutId, binding: ShortcutBinding): ShortcutDefinition | null {
  const def = getDefinition(id);
  const previous = { ...bindings[id] };
  const other = findBindingConflict(binding, def.scopes, id);
  if (!other) {
    assignBinding(id, binding);
    return null;
  }
  const next = { ...bindings };
  next[id] = { ...binding };
  const clash = findBindingConflict(previous, other.scopes, other.id, { ...next, [other.id]: { key: "" } });
  // If the old chord would itself collide with something else for the other action, leave that action unbound.
  next[other.id] = previous.key && !clash ? previous : { key: "" };
  commit(next);
  return other;
}

/** Leave an action with no chord. */
export function unbindShortcut(id: ShortcutId) {
  commit({ ...bindings, [id]: { key: "" } });
}

export function resetBindings() {
  commit(defaultBindings());
}

export function resetBinding(id: ShortcutId) {
  const def = SHORTCUTS.find((s) => s.id === id);
  if (!def) return;
  const next = { ...bindings, [id]: { ...def.default } };
  // Restoring a default must not leave two actions on one chord. The one that held it is unbound.
  for (const other of SHORTCUTS) {
    if (other.id === id || !def.default.key) continue;
    if (areChordPeers(id, other.id)) continue;
    if (bindingsEqual(next[other.id], def.default) && scopesOverlap(def.scopes, other.scopes)) {
      next[other.id] = { key: "" };
    }
  }
  commit(next);
}

/** Actions whose binding is not the default. */
export function customizedShortcutIds(): ShortcutId[] {
  return SHORTCUTS.filter((def) => !bindingsEqual(bindings[def.id], def.default)).map((def) => def.id);
}

export function normalizeShortcutKey(key: string): string {
  return normalizeKey(key);
}

function normalizeKey(key: string): string {
  if (key === " " || key === "Spacebar") return "space";
  return key.toLowerCase();
}

function isMacPlatform() {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPod|iPad/i.test(navigator.platform);
}

/**
 * ⌘W is reserved for the system, so it is not a rebindable shortcut.
 * The window still uses it to close the open thread, then itself.
 */
export function isCloseWindowEvent(e: KeyboardEvent): boolean {
  if (e.repeat || e.altKey || e.shiftKey) return false;
  if (e.key.toLowerCase() !== "w") return false;
  if (isMacPlatform()) return e.metaKey && !e.ctrlKey;
  return e.ctrlKey && !e.metaKey;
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

export function isComposerEditorTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  return Boolean(target.closest(".composer-editor"));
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

const SHORTCUT_OVERLAY_SELECTOR =
  "[data-z8l-menu], [data-z8l-snooze], [data-z8l-picker], [role='dialog'], [role='alertdialog']";

/** Hidden keep-alive shells (Settings after first open) stay in the DOM but do not own the keyboard. */
function isLiveShortcutOverlay(el: Element): boolean {
  if (el.closest(".settings-keepalive")) return false;
  let node: Element | null = el;
  while (node) {
    if (node.hasAttribute("inert")) return false;
    if (node.getAttribute("aria-hidden") === "true") return false;
    if (node.hasAttribute("hidden")) return false;
    node = node.parentElement;
  }
  return true;
}

/**
 * True when a live menu, picker, or dialog owns the keyboard.
 * A closed Settings keep-alive must not count, even if a dialog role is left in the tree.
 */
export function isShortcutOverlayOpen(root: ParentNode = document): boolean {
  for (const el of root.querySelectorAll(SHORTCUT_OVERLAY_SELECTOR)) {
    if (isLiveShortcutOverlay(el)) return true;
  }
  return false;
}

/** Set on the synthetic keydown that an app-menu click sends. It matches only the action it names. */
export const MENU_ACTION_FLAG = "z8lAction";

export function eventMatchesShortcut(
  e: KeyboardEvent | { nativeEvent: KeyboardEvent },
  id: ShortcutId,
): boolean {
  const event = "nativeEvent" in e ? e.nativeEvent : e;
  const fromMenu = (event as unknown as Record<string, unknown>)[MENU_ACTION_FLAG];
  if (fromMenu !== undefined) return fromMenu === id;
  const binding = bindings[id];
  // Context scoping: a single-letter chord never fires from inside a text field.
  // Menus and Go to read their own letters (J, K, X) while a filter box has focus, so they are exempt.
  const def = DEFINITIONS_BY_ID.get(id);
  const ownsKeyboard = def?.scopes.every((scope) => scope === "menu" || scope === "go") ?? false;
  if (!ownsKeyboard && !firesWhileTyping(binding) && isTypingTarget(event.target)) return false;
  return eventMatchesBinding(event, binding);
}

const DEFINITIONS_BY_ID = new Map<ShortcutId, ShortcutDefinition>(SHORTCUTS.map((def) => [def.id, def]));

const NAV_KEY_ACTIONS: [ShortcutId, string][] = [
  ["menuNext", "ArrowDown"],
  ["menuPrevious", "ArrowUp"],
  ["menuFirst", "Home"],
  ["menuLast", "End"],
  ["menuLeft", "ArrowLeft"],
  ["menuRight", "ArrowRight"],
  ["menuConfirm", "Enter"],
  ["menuClose", "Escape"],
  ["menuToggle", " "],
];
const NAV_KEY_NAMES = new Set(NAV_KEY_ACTIONS.map(([, name]) => name));

/**
 * The key name a menu, picker, or dialog should act on: ArrowDown, ArrowUp, Home, End, ArrowLeft, ArrowRight,
 * Enter, Escape, or " ". It follows the "Menus and dialogs" bindings, so a rebind changes what the list does.
 * A physical key that was moved off an action returns "" so the old key goes quiet. Anything else is event.key.
 */
export function navKey(e: KeyboardEvent | { nativeEvent: KeyboardEvent }): string {
  const event = "nativeEvent" in e ? e.nativeEvent : e;
  for (const [id, name] of NAV_KEY_ACTIONS) {
    if (eventMatchesShortcut(event, id)) return name;
  }
  const modified = event.metaKey || event.ctrlKey || event.altKey;
  // Modified Enter and Escape belong to other actions (send, close composer). Leave them as typed.
  if (NAV_KEY_NAMES.has(event.key) && !modified && !(event.shiftKey && event.key === "Enter")) return "";
  return event.key;
}

/** True for any of the listed actions. */
export function matchesAnyShortcut(e: KeyboardEvent | { nativeEvent: KeyboardEvent }, ...ids: ShortcutId[]): boolean {
  return ids.some((id) => eventMatchesShortcut(e, id));
}

export const REPEAT_KEY_MS = 500;

export type RepeatKeyState = { key: string; at: number } | null;

/** Two presses of `want` in quick succession, with no modifiers. Any other key clears the pending tap. */
export function matchRepeatKey(
  event: { key: string; repeat?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean },
  want: string,
  prev: RepeatKeyState,
  now: number,
  windowMs = REPEAT_KEY_MS,
): { match: boolean; next: RepeatKeyState } {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
    return { match: false, next: null };
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.repeat) {
    // Holding the first tap auto-repeats. That must not fire the action or forget the pending tap.
    return { match: false, next: key === want ? prev : null };
  }
  if (key !== want) return { match: false, next: null };
  if (prev && prev.key === want && now - prev.at <= windowMs) {
    return { match: true, next: null };
  }
  return { match: false, next: { key: want, at: now } };
}

let vimTrashTap: RepeatKeyState = null;

/** Vim-style D D. Call once per keydown so a different key cancels the pending D. */
export function eventMatchesVimTrash(e: KeyboardEvent, now = Date.now()): boolean {
  if (isTypingTarget(e.target)) {
    vimTrashTap = null;
    return false;
  }
  const result = matchRepeatKey(e, "d", vimTrashTap, now);
  vimTrashTap = result.next;
  return result.match;
}

export function resetVimTrashTap() {
  vimTrashTap = null;
}

/**
 * Forward Delete always, and Backspace on Mac (the key labeled Delete).
 * Callers must still skip typing, menus, and Settings.
 */
export function eventMatchesThreadDeleteKey(e: KeyboardEvent): boolean {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  if (e.key === "Delete") return true;
  return isMacPlatform() && e.key === "Backspace";
}

/** Run an action as if its key were pressed. The app menu uses this, so a menu click and the key do the same thing. */
export function dispatchShortcutAction(id: ShortcutId) {
  if (typeof document === "undefined") return;
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent("keydown", { key: "Unidentified", bubbles: true, cancelable: true });
  Object.defineProperty(event, MENU_ACTION_FLAG, { value: id });
  target.dispatchEvent(event);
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
  home: "Home",
  end: "End",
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
