import { desktopAPI } from "./desktopApi";
import {
  SHORTCUTS,
  connectShortcutPrefs,
  dispatchShortcutAction,
  getBinding,
  onShortcutsChanged,
  type ShortcutId,
} from "./shortcuts";
import { installKeyRouter } from "./keyRouter";
import { actions, getState } from "./store";
import { subscribeAppPrefs } from "./appPrefs";
import { currentVerticalOn, subscribeDisplayPortrait, subscribeWindowWidth } from "./verticalSession";

/** Which actions the app menu lists, grouped. Labels come from the keymap, so they never drift. */
export const MENU_LAYOUT: { group: string; ids: ShortcutId[] }[] = [
  {
    group: "Mail",
    ids: [
      "newMessage",
      "focusReply",
      "replyAll",
      "forwardMessage",
      "popThread",
      "archive",
      "trash",
      "spam",
      "markRead",
      "markUnread",
      "togglePin",
      "toggleTodo",
      "toggleMute",
      "openLabel",
      "moveToFolder",
      "remindLater",
      "refresh",
    ],
  },
  {
    group: "Go",
    ids: [
      "openGo",
      "navUnread",
      "navWaiting",
      "navPrimary",
      "navSocial",
      "navUpdates",
      "navDrafts",
      "navArchive",
      "navSpam",
      "navTrash",
      "goSnoozed",
      "goScheduled",
    ],
  },
  {
    group: "View",
    ids: [
      "focusSearch",
      "searchMail",
      "findInThread",
      "toggleSidebar",
      "toggleConversationList",
      "toggleInspector",
      "toggleVerticalLayout",
      "focusSidebar",
      "focusInspector",
      "openSettings",
      "keyboardHelp",
    ],
  },
];

export function menuItems() {
  return MENU_LAYOUT.flatMap(({ group, ids }) =>
    ids.map((id) => {
      const def = SHORTCUTS.find((item) => item.id === id);
      const binding = getBinding(id);
      return {
        group,
        id,
        label: def?.label ?? id,
        binding: binding.key ? { ...binding } : null,
        ...(id === "toggleVerticalLayout" ? { checked: currentVerticalOn() } : {}),
      };
    }),
  );
}

/** Connect the keymap to prefs.json and to the Electron app menu. Safe to call without Electron. */
export function startShortcutBridge() {
  installKeyRouter();
  const api = desktopAPI();
  if (!api) return;
  const { shortcutPrefs, setShortcutPrefs, setMenuShortcuts, onMenuAction } = api;
  if (shortcutPrefs && setShortcutPrefs) {
    void connectShortcutPrefs(
      { load: () => shortcutPrefs(), save: (shortcuts) => setShortcutPrefs(shortcuts) },
      { get: () => getState().labelHotkeys, apply: (labels) => actions().replaceLabelHotkeys(labels) },
    );
  }
  if (setMenuShortcuts) {
    // Send the rows once, then again only when they differ, and never more than once per burst.
    let sent = "";
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      const items = menuItems();
      const stamp = JSON.stringify(items);
      if (stamp === sent) return;
      sent = stamp;
      setMenuShortcuts(items);
    };
    flush();
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 150);
    };
    onShortcutsChanged(schedule);
    subscribeAppPrefs(schedule);
    subscribeDisplayPortrait(schedule);
    subscribeWindowWidth(schedule);
  }
  onMenuAction?.((id) => {
    if (SHORTCUTS.some((item) => item.id === id)) dispatchShortcutAction(id as ShortcutId);
  });
}
