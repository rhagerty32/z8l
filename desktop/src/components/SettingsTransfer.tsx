import { useState } from "react";
import { desktopAPI } from "../desktopApi";
import { applyLocalSettings, collectLocalSettings } from "../settingsArchive";
import { settingsFindId } from "../settingsKeyboard";

export function SettingsTransfer({ preview }: { preview: boolean }) {
  const api = desktopAPI();
  const [busy, setBusy] = useState<"export" | "import" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (preview || !api?.exportSettings || !api.importSettings) return null;

  const exportSettings = async () => {
    if (busy) return;
    setBusy("export");
    setError(null);
    setStatus(null);
    try {
      const result = await api.exportSettings?.(collectLocalSettings(localStorage));
      if (!result || !result.ok) {
        if (result?.canceled) return;
        setError(result?.error ?? "Could not export settings.");
        return;
      }
      setStatus("Settings exported.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export settings.");
    } finally {
      setBusy(null);
    }
  };

  const importSettings = async () => {
    if (busy) return;
    setBusy("import");
    setError(null);
    setStatus(null);
    try {
      const result = await api.importSettings?.();
      if (!result || !result.ok) {
        if (result?.canceled) return;
        setError(result?.error ?? "Could not import settings.");
        return;
      }
      applyLocalSettings(result.uiSettings, localStorage);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import settings.");
      setBusy(null);
    }
  };

  return (
    <section className="account-settings-well" data-settings-find={settingsFindId("Settings")}>
      <div className="account-settings-section-head is-split">
        <div>
          <h3 className="account-settings-kicker">Settings</h3>
          <p className="account-settings-note">Export or import a .z8l file.</p>
        </div>
        <div className="account-settings-transfer-actions">
          <button className="ghost-chip" type="button" disabled={busy !== null} onClick={() => void exportSettings()}>
            {busy === "export" ? "Exporting" : "Export"}
          </button>
          <button className="ghost-chip" type="button" disabled={busy !== null} onClick={() => void importSettings()}>
            {busy === "import" ? "Importing" : "Import"}
          </button>
        </div>
      </div>
      {status ? <p className="account-settings-note">{status}</p> : null}
      {error ? (
        <p className="status-callout is-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
