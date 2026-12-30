import type { InboxSortMode, Nav } from "../types";
import { useState } from "react";
import { THREAD_DOUBLE_CLICKS, THREAD_MIDDLE_CLICKS, patchAppPrefs, useAppPrefs } from "../appPrefs";
import { INBOX_SORT_MODES, resolveNav } from "../inboxSort";
import { actions, type AppState } from "../store";
import { GeneralSection } from "./SettingsGeneral";
import { ReviewFieldMenu } from "./ReviewBar";
import { ThreadRowEditor } from "./ThreadRowEditor";

function applyInboxSort(mode: InboxSortMode, nav: Nav) {
  patchAppPrefs({ inboxSortMode: mode });
  if (nav.kind === "tab" || nav.kind === "z8l" || nav.kind === "unread") {
    actions().selectNav(resolveNav(nav, mode));
  }
}

/** Settings › Thread list. Row appearance lives in the Customize editor. */
export function SettingsThreadList({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const [editorOpen, setEditorOpen] = useState(false);

  return (
    <div className="settings-general tl-pane">
      <header className="settings-header">
        <div>
          <h2>Thread list</h2>
          <p>How the inbox is grouped, what a click does, and what each row shows. One setting for every account, and for vertical mode.</p>
        </div>
      </header>
      <div className="settings-body tl-scroll">
        <div className="tl-column">
          <GeneralSection
            kicker="Inbox sort"
            extra={
              <ReviewFieldMenu
                className="is-settings"
                label="Inbox sort"
                showLabel={false}
                value={prefs.inboxSortMode}
                options={INBOX_SORT_MODES.map((option) => ({
                  id: option.id,
                  label: option.title,
                  detail: option.detail,
                }))}
                onChange={(id) => {
                  if (id === "z8l" || id === "gmail") applyInboxSort(id, state.nav);
                }}
              />
            }
          />

          <GeneralSection
            kicker="Double-click a thread"
            info="Single click still opens the thread."
            extra={
              <ReviewFieldMenu
                className="is-settings"
                label="Double-click a thread"
                showLabel={false}
                value={prefs.threadDoubleClick}
                options={THREAD_DOUBLE_CLICKS.map((option) => ({
                  id: option.id,
                  label: option.title,
                  detail: option.detail,
                }))}
                onChange={(id) => {
                  const choice = THREAD_DOUBLE_CLICKS.find((option) => option.id === id);
                  if (choice) patchAppPrefs({ threadDoubleClick: choice.id });
                }}
              />
            }
          />

          <GeneralSection
            kicker="Middle-click a thread"
            info="Applies to every checked thread, if any are checked."
            extra={
              <ReviewFieldMenu
                className="is-settings"
                label="Middle-click a thread"
                showLabel={false}
                value={prefs.threadMiddleClick}
                options={THREAD_MIDDLE_CLICKS.map((option) => ({
                  id: option.id,
                  label: option.title,
                  detail: option.detail,
                }))}
                onChange={(id) => {
                  const choice = THREAD_MIDDLE_CLICKS.find((option) => option.id === id);
                  if (choice) patchAppPrefs({ threadMiddleClick: choice.id });
                }}
              />
            }
          />

          <GeneralSection
            kicker="Customize thread appearance"
            note="Layout, hover actions, density and unread styling, with a live preview."
            extra={
              <button type="button" className="tl-customize-btn" onClick={() => setEditorOpen(true)}>
                Customize…
              </button>
            }
          />
          {editorOpen ? <ThreadRowEditor onClose={() => setEditorOpen(false)} /> : null}
        </div>
      </div>
    </div>
  );
}
