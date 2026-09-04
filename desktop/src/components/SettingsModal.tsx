import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { actions, type AppState } from "../store";
import { Settings } from "./Settings";
import { SettingsSidebar } from "./SettingsSidebar";

export function SettingsModal({ state }: { state: AppState }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const preview = state.settingsSection === "theme";

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  return (
    <div
      className={preview ? "settings-overlay is-preview" : "settings-overlay"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) actions().closeSettings();
      }}
    >
      <div
        ref={dialogRef}
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="settings-modal-head">
          <h2 id="settings-modal-title">Preferences</h2>
          <button
            className="settings-modal-close"
            type="button"
            aria-label="Close preferences"
            onClick={() => actions().closeSettings()}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </header>
        <div className="settings-modal-body">
          <SettingsSidebar state={state} />
          <Settings state={state} />
        </div>
      </div>
    </div>
  );
}
