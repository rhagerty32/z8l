import { useState } from "react";
import { desktopAPI } from "../desktopApi";
import { applyLocalSettings, clearLocalSettings, collectLocalSettings } from "../settingsArchive";
import { settingsFindId } from "../settingsKeyboard";

export function SettingsTransfer({ preview }: { preview: boolean }) {
  const api = desktopAPI();
  const [busy, setBusy] = useState<"export" | "exportJson" | "import" | "reset" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (preview || !api?.exportSettings || !api.importSettings) return null;

  const reloadAfterChange = async () => {
    if (!api.reloadApp) {
      setError("Settings were saved, but the window could not reload.");
      return;
    }
    try {
      const result = await api.reloadApp();
      if (result && result.ok === false) setError("Settings were saved, but the window could not reload.");
    } catch {
      /* The window reloaded and this page went away. */
    }
  };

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

  const exportSettingsJson = async () => {
    if (busy || !api.exportSettingsJson) return;
    setBusy("exportJson");
    setError(null);
    setStatus(null);
    try {
      const result = await api.exportSettingsJson(collectLocalSettings(localStorage));
      if (!result || !result.ok) {
        setError(result?.error ?? "Could not export settings.");
        return;
      }
      setStatus(`Saved ${result.filename} to Downloads.`);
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
      await reloadAfterChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import settings.");
    } finally {
      setBusy(null);
    }
  };

  const resetSettings = async () => {
    if (busy || !api.resetSettings) return;
    setBusy("reset");
    setError(null);
    setStatus(null);
    try {
      const result = await api.resetSettings();
      if (!result || !result.ok) {
        if (result?.canceled) return;
        setError(result?.error ?? "Could not reset settings.");
        return;
      }
      clearLocalSettings(localStorage);
      await reloadAfterChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset settings.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="account-settings-well" data-settings-find={settingsFindId("Import/export settings")}>
      <div className="account-settings-section-head is-split">
        <div>
          <h3 className="account-settings-kicker">Import/export settings</h3>
        </div>
        <div className="account-settings-transfer-actions">
          <button className="ghost-chip" type="button" disabled={busy !== null} onClick={() => void exportSettings()}>
            {busy === "export" ? "Exporting" : "Export"}
          </button>
          {api.exportSettingsJson ? (
            <button className="ghost-chip" type="button" disabled={busy !== null} onClick={() => void exportSettingsJson()}>
              {busy === "exportJson" ? "Exporting" : "Export JSON"}
            </button>
          ) : null}
          <button className="ghost-chip" type="button" disabled={busy !== null} onClick={() => void importSettings()}>
            {busy === "import" ? "Importing" : "Import"}
          </button>
          {api.resetSettings ? (
            <button className="ghost-chip" type="button" disabled={busy !== null} onClick={() => void resetSettings()}>
              {busy === "reset" ? "Resetting" : "Reset to default"}
            </button>
          ) : null}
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
