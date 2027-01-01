import { getAppPrefs } from "./appPrefs";
import { actions, decodeSettingsSubpage, getState, subscribe, type SettingsSection } from "./store";
import { getSpacesState, spacesActions, subscribeSpaces } from "./spaces/spacesStore";
import type { SpaceTab } from "./spaces/spaceTypes";
import { readLayoutMode } from "./verticalLayout";
import {
  finishTravel,
  forceOpenedThread,
  getOpenedThread,
  listPlace,
  navFromKey,
  navKey,
  noteView,
  settingsPlace,
  spacesPlace,
  threadPlace,
  travelViewPlace,
  type ViewPlace,
} from "./viewHistory";

const SPACE_TABS = new Set<string>(["overview", "threads", "timeline", "files", "people", "configure"]);

function readPlace(): ViewPlace {
  const state = getState();
  if (state.settingsOpen) {
    return settingsPlace(
      state.settingsSection,
      decodeSettingsSubpage(state.settingsSubpage, state.settingsSection),
    );
  }
  if (state.spacesOpen) {
    const spaces = getSpacesState();
    const page = spaces.configuring
      ? "configure"
      : spaces.loopReturn && state.selectedID
        ? `loop:${state.selectedID}`
        : spaces.tab;
    return spacesPlace(spaces.selectedId ?? "", page);
  }
  const nav = navKey(state.nav);
  const thread = getOpenedThread();
  if (thread) return threadPlace(nav, thread);
  return listPlace(nav);
}

function restore(place: ViewPlace): void {
  const [kind, a = "", b = ""] = place.key.split("\t");
  if (kind === "settings") {
    actions().openSettings(a as SettingsSection, b || null);
    return;
  }
  if (getState().settingsOpen) actions().closeSettings();
  if (kind === "spaces") {
    if (!getState().spacesOpen) actions().openSpaces();
    if (a) spacesActions.select(a);
    if (b === "configure") {
      spacesActions.configure(true);
      return;
    }
    if (b.startsWith("loop:")) {
      const id = b.slice("loop:".length);
      spacesActions.openLoop();
      if (id) actions().selectConversation(id, { immediate: true });
      return;
    }
    if (SPACE_TABS.has(b)) spacesActions.setTab(b as SpaceTab);
    return;
  }
  if (getState().spacesOpen) actions().closeSpaces();
  const nav = navFromKey(a);
  if (!nav) return;
  if (kind === "list") {
    forceOpenedThread(null);
    if (navKey(getState().nav) !== a) actions().selectNav(nav);
    if (readLayoutMode(getAppPrefs().layoutMode) === "single") actions().backToMailboxList();
    else actions().closeReading();
    return;
  }
  if (kind === "thread" && b) {
    forceOpenedThread(b);
    if (navKey(getState().nav) !== a) actions().selectNav(nav);
    actions().selectConversation(b, { immediate: true });
  }
}

/** Follow the live page, including settings sections and Spaces. */
export function installViewHistory(): () => void {
  const sync = () => noteView(readPlace());
  const offMail = subscribe(sync);
  const offSpaces = subscribeSpaces(sync);
  sync();
  return () => {
    offMail();
    offSpaces();
  };
}

export function travelView(direction: "back" | "forward"): boolean {
  const place = travelViewPlace(direction);
  if (!place) return false;
  try {
    restore(place);
  } finally {
    finishTravel();
  }
  return true;
}
