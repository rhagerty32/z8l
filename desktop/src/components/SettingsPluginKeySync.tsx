import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, X } from "lucide-react";
import qrcode from "qrcode-generator";
import { desktopAPI, type PluginKeySyncStatus } from "../desktopApi";
import { pluginKeySyncPreview } from "../pluginKeySyncPreview";
import { pluginKeySyncView, type PluginKeySyncView } from "../pluginKeySyncView";
import { settingsFindId } from "../settingsKeyboard";

function pluginKeySyncPreviewOn(): boolean {
  return import.meta.env.Z8L_UI_PREVIEW === true;
}

function QrCode({ payload }: { payload: string }) {
  const path = useMemo(() => {
    try {
      const qr = qrcode(0, "M");
      qr.addData(payload, "Byte");
      qr.make();
      const count = qr.getModuleCount();
      let d = "";
      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
        }
      }
      return { d, count };
    } catch {
      return null;
    }
  }, [payload]);
  if (!path) return <p className="general-settings-note is-warn">Could not draw the code. Try again.</p>;
  const quiet = 2;
  const size = path.count + quiet * 2;
  return (
    <svg role="img" aria-label="Plugin key pairing QR code" viewBox={`0 0 ${size} ${size}`} width={228} height={228}>
      <path d={path.d} transform={`translate(${quiet} ${quiet})`} fill="#111" />
    </svg>
  );
}

export type PluginKeySyncSectionProps = {
  view: PluginKeySyncView;
  qr: string | null;
  recovery: string | null;
  entry: string;
  error: string | null;
  copied: "idle" | "copied" | "failed";
  resetConfirm: boolean;
  recoveryOpen: boolean;
  busy: boolean;
  onEnable: () => void;
  onPair: () => void;
  onCloseQr: () => void;
  onShowRecovery: () => void;
  onHideRecovery: () => void;
  onCopyRecovery: () => void;
  onToggleRecovery: () => void;
  onEntryChange: (value: string) => void;
  onEnterRecovery: () => void;
  onAskReset: () => void;
  onCancelReset: () => void;
  onReset: () => void;
};

export function PluginKeySyncSection({
  view,
  qr,
  recovery,
  entry,
  error,
  copied,
  resetConfirm,
  recoveryOpen,
  busy,
  onEnable,
  onPair,
  onCloseQr,
  onShowRecovery,
  onHideRecovery,
  onCopyRecovery,
  onToggleRecovery,
  onEntryChange,
  onEnterRecovery,
  onAskReset,
  onCancelReset,
  onReset,
}: PluginKeySyncSectionProps) {
  const qrRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (qr) qrRef.current?.scrollIntoView({ block: "center" });
  }, [qr]);

  useEffect(() => {
    if (resetConfirm) resetRef.current?.scrollIntoView({ block: "nearest" });
  }, [resetConfirm]);

  return (
    <section className="plugin-settings-well plugin-key-sync" data-settings-find={settingsFindId("Sync plugin keys")}>
      <div className="plugin-settings-section-head is-split">
        <div>
          <h3 className="plugin-settings-kicker">Sync plugin keys</h3>
          <p className="plugin-settings-note">{view.note}</p>
        </div>
        <span className={`plugin-key-status is-${view.badgeTone}`}>{view.badge}</span>
      </div>

      {view.banner ? (
        <p
          className={view.banner.tone === "danger" ? "status-callout is-danger" : "status-callout"}
          role="alert"
        >
          {view.banner.message}
        </p>
      ) : null}

      {error ? (
        <p className="status-callout is-danger" role="alert">
          {error}
        </p>
      ) : null}

      {view.showEnable ? (
        <div className="plugin-key-actions">
          <button className="primary-chip plugin-key-primary" type="button" disabled={busy} onClick={onEnable}>
            {busy ? "Turning on…" : "Turn on"}
          </button>
        </div>
      ) : null}

      {view.showRecoveryDisclosure ? (
        <button
          className="plugin-key-disclosure"
          type="button"
          aria-expanded={recoveryOpen}
          onClick={onToggleRecovery}
        >
          {recoveryOpen ? <ChevronDown size={14} strokeWidth={1.75} aria-hidden /> : <ChevronRight size={14} strokeWidth={1.75} aria-hidden />}
          Already on another device? Enter the recovery key
        </button>
      ) : null}

      {view.showRecoveryForm ? (
        <form
          className="plugin-key-recovery-form"
          onSubmit={(event) => {
            event.preventDefault();
            onEnterRecovery();
          }}
        >
          <label className="plugin-field">
            <span>Recovery key</span>
            <span className="general-settings-note" style={{ fontWeight: 400 }}>
              Copy this from a device that already has sync on
            </span>
            <div className="settings-field-row">
              <input
                className="settings-text-input"
                value={entry}
                onChange={(event) => onEntryChange(event.target.value)}
                placeholder="Z8L1-…"
                spellCheck={false}
                autoComplete="off"
                aria-label="Recovery key"
                aria-invalid={Boolean(error)}
              />
              <button className={entry.trim() ? "primary-chip" : "settings-save"} type="submit" disabled={busy || !entry.trim()}>
                Enter recovery key
              </button>
            </div>
          </label>
        </form>
      ) : null}

      {view.showPairedActions ? (
        <div className="plugin-key-actions">
          <button className="primary-chip plugin-key-primary" type="button" disabled={busy} onClick={onPair}>
            Pair iPhone
          </button>
          {recovery ? (
            <button className="settings-save" type="button" disabled={busy} onClick={onHideRecovery}>
              Hide recovery key
            </button>
          ) : (
            <button className="settings-save" type="button" disabled={busy} onClick={onShowRecovery}>
              Recovery key
            </button>
          )}
          {resetConfirm ? null : (
            <button className="plugin-key-reset-link" type="button" disabled={busy} onClick={onAskReset}>
              Reset
            </button>
          )}
        </div>
      ) : null}

      {view.showPairedActions && !qr && !recovery && !resetConfirm ? (
        <p className="plugin-settings-note">
          Pair iPhone shows a QR code. Use the recovery key on a new Mac.
        </p>
      ) : null}

      {view.showPairedActions && qr ? (
        <div className="plugin-key-qr-panel" ref={qrRef}>
          <div className="plugin-key-qr-card">
            <QrCode payload={qr} />
          </div>
          <div className="plugin-key-qr-side">
            <p className="plugin-settings-note">
              Scan this with z8l on your iPhone. Anyone who sees the code can read your plugin keys.
            </p>
            <div className="plugin-key-actions">
              <button className="settings-save" type="button" onClick={onPair}>
                Show again
              </button>
              <button className="settings-save plugin-key-qr-close" type="button" onClick={onCloseQr}>
                <X size={14} strokeWidth={1.75} aria-hidden />
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {view.showPairedActions && recovery ? (
        <div className="plugin-key-recovery-block">
          <code className="plugin-key-recovery-code">{recovery}</code>
          <button
            className={copied === "copied" ? "settings-save is-copied" : "settings-save"}
            type="button"
            onClick={onCopyRecovery}
          >
            {copied === "copied" ? <Check size={14} strokeWidth={2.4} aria-hidden /> : <Copy size={14} strokeWidth={2} aria-hidden />}
            {copied === "copied" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy"}
          </button>
          <p className="plugin-settings-note">
            Save this in a password manager. Do not email or chat it.
          </p>
          {view.fingerprint ? (
            <p className="plugin-key-fingerprint">
              Key ID <span>{view.fingerprint}</span>
            </p>
          ) : null}
        </div>
      ) : null}

      {resetConfirm ? (
        <div className="plugin-key-reset-confirm" ref={resetRef} role="group" aria-label="Confirm reset sync key">
          <p className="plugin-settings-note">
            This removes synced keys from the cloud. This Mac keeps its keys. Other devices must pair again.
          </p>
          <div className="plugin-key-actions">
            <button className="settings-save" type="button" disabled={busy} onClick={onCancelReset}>
              Cancel
            </button>
            <button className="settings-save plugin-key-reset is-confirm" type="button" disabled={busy} onClick={onReset}>
              {busy ? "Resetting…" : "Reset"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function SettingsPluginKeySync() {
  const live = desktopAPI();
  const preview = pluginKeySyncPreviewOn();
  const api = preview
    ? {
        pluginKeySyncStatus: pluginKeySyncPreview.status,
        pluginKeySyncEnable: pluginKeySyncPreview.enable,
        pluginKeySyncQr: pluginKeySyncPreview.qr,
        pluginKeySyncRecovery: pluginKeySyncPreview.recovery,
        pluginKeySyncEnterRecovery: pluginKeySyncPreview.enterRecovery,
        pluginKeySyncReset: pluginKeySyncPreview.reset,
        pluginKeySyncCopyRecovery: pluginKeySyncPreview.copyRecovery,
      }
    : live;
  const [status, setStatus] = useState<PluginKeySyncStatus | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [entry, setEntry] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [resetConfirm, setResetConfirm] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = () => {
    void api?.pluginKeySyncStatus?.().then(setStatus).catch(() => undefined);
  };

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (!qr) return;
    const timer = window.setTimeout(() => setQr(null), 60_000);
    return () => window.clearTimeout(timer);
  }, [qr]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  if (!api?.pluginKeySyncStatus) return null;

  const view = pluginKeySyncView(status, recoveryOpen);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      const { refreshAfterPluginSync } = await import("../settingsSyncApply");
      await refreshAfterPluginSync();
    } catch {
      setError("Could not update plugin key sync. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <PluginKeySyncSection
      view={view}
      qr={qr}
      recovery={recovery}
      entry={entry}
      error={error}
      copied={copied}
      resetConfirm={resetConfirm}
      recoveryOpen={recoveryOpen}
      busy={busy}
      onEnable={() => {
        void run(async () => {
          const next = await api.pluginKeySyncEnable?.();
          if (next) setStatus(next);
          if (next && !next.paired && !next.needsPairing && next.encryptionAvailable) {
            setError("Sign in to sync plugin keys.");
          }
        });
      }}
      onPair={() => {
        void run(async () => {
          const payload = await api.pluginKeySyncQr?.();
          if (!payload) {
            setQr(null);
            setError("Turn on sync plugin keys before you pair a phone.");
            return;
          }
          setQr(payload);
        });
      }}
      onCloseQr={() => setQr(null)}
      onShowRecovery={() => {
        void run(async () => {
          const key = await api.pluginKeySyncRecovery?.();
          if (!key) {
            setRecovery(null);
            setError("Turn on sync plugin keys before you show the recovery key.");
            return;
          }
          setRecovery(key);
          setCopied("idle");
        });
      }}
      onHideRecovery={() => {
        setRecovery(null);
        setCopied("idle");
      }}
      onCopyRecovery={() => {
        void api.pluginKeySyncCopyRecovery?.()
          .then((ok) => {
            setCopied(ok ? "copied" : "failed");
            if (copyTimer.current) clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied("idle"), ok ? 2200 : 4000);
          })
          .catch(() => {
            setCopied("failed");
            if (copyTimer.current) clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied("idle"), 4000);
          });
      }}
      onToggleRecovery={() => setRecoveryOpen((open) => !open)}
      onEntryChange={setEntry}
      onEnterRecovery={() => {
        setError(null);
        void api.pluginKeySyncEnterRecovery?.(entry, status?.mismatch === true)
          .then(async (next) => {
            setStatus(next);
            setEntry("");
            setRecoveryOpen(false);
            setQr(null);
            setRecovery(null);
            await live?.settingsSyncNow?.();
            const { refreshAfterPluginSync } = await import("../settingsSyncApply");
            await refreshAfterPluginSync();
          })
          .catch(() => setError("That recovery key is not valid."));
      }}
      onAskReset={() => setResetConfirm(true)}
      onCancelReset={() => setResetConfirm(false)}
      onReset={() => {
        void run(async () => {
          const next = await api.pluginKeySyncReset?.();
          if (next) setStatus(next);
          setResetConfirm(false);
          setQr(null);
          setRecovery(null);
          setCopied("idle");
        });
      }}
    />
  );
}
