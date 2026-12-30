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
    <section className="pks" data-settings-find={settingsFindId("Sync plugin keys")}>
      <div className="pks-head">
        <div className="pks-head-copy">
          <h3>Sync plugin keys</h3>
          <p>{view.note}</p>
        </div>
        <span className={`pks-status is-${view.badgeTone}`}>{view.badge}</span>
      </div>

      {view.banner ? (
        <p className={view.banner.tone === "danger" ? "pks-banner is-danger" : "pks-banner"} role="alert">
          {view.banner.message}
        </p>
      ) : null}
      {error ? (
        <p className="pks-banner is-danger" role="alert">
          {error}
        </p>
      ) : null}

      <div className="pks-group">
        {view.showEnable ? (
          <div className="pks-row">
            <div className="pks-row-copy">
              <strong>Sync across devices</strong>
              <span>Encrypted end to end. Only your devices can read your keys.</span>
            </div>
            <button className="pks-primary" type="button" disabled={busy} onClick={onEnable}>
              {busy ? "Turning on…" : "Turn on"}
            </button>
          </div>
        ) : null}

        {view.showPairedActions ? (
          <>
            <div className="pks-row">
              <div className="pks-row-copy">
                <strong>Pair iPhone</strong>
                <span>Show a QR code to scan with z8l on your phone.</span>
              </div>
              <button className="pks-primary" type="button" disabled={busy} onClick={onPair}>
                {qr ? "Show again" : "Pair"}
              </button>
            </div>
            <div className="pks-row">
              <div className="pks-row-copy">
                <strong>Recovery key</strong>
                <span>Use this to set up sync on a new Mac.</span>
              </div>
              <button
                className="pks-button"
                type="button"
                disabled={busy}
                onClick={recovery ? onHideRecovery : onShowRecovery}
              >
                {recovery ? "Hide" : "Show"}
              </button>
            </div>
            <div className="pks-row">
              <div className="pks-row-copy">
                <strong>Reset sync</strong>
                <span>Remove synced keys from the cloud. This Mac keeps its keys.</span>
              </div>
              <button
                className="pks-button is-danger"
                type="button"
                disabled={busy || resetConfirm}
                onClick={onAskReset}
              >
                Reset
              </button>
            </div>
          </>
        ) : null}

        {view.showRecoveryDisclosure ? (
          <button
            className="pks-row pks-disclosure"
            type="button"
            aria-expanded={recoveryOpen}
            onClick={onToggleRecovery}
          >
            <span className="pks-row-copy">
              <strong>Already set up on another device?</strong>
              <span>Enter the recovery key from that device.</span>
            </span>
            {recoveryOpen ? (
              <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
            ) : (
              <ChevronRight size={15} strokeWidth={1.75} aria-hidden />
            )}
          </button>
        ) : null}
      </div>

      {view.showRecoveryForm ? (
        <form
          className="pks-recovery-form"
          onSubmit={(event) => {
            event.preventDefault();
            onEnterRecovery();
          }}
        >
          <input
            className="pks-input"
            value={entry}
            onChange={(event) => onEntryChange(event.target.value)}
            placeholder="Recovery key · Z8L1-…"
            spellCheck={false}
            autoComplete="off"
            aria-label="Recovery key"
            aria-invalid={Boolean(error)}
          />
          <button className="pks-primary" type="submit" disabled={busy || !entry.trim()}>
            Use recovery key
          </button>
        </form>
      ) : null}

      {view.showPairedActions && qr ? (
        <div className="pks-qr" ref={qrRef}>
          <div className="pks-qr-card">
            <QrCode payload={qr} />
          </div>
          <p>Scan with z8l on your iPhone. Anyone who sees this code can read your plugin keys.</p>
          <button className="pks-button" type="button" onClick={onCloseQr}>
            <X size={14} strokeWidth={1.75} aria-hidden />
            Close
          </button>
        </div>
      ) : null}

      {view.showPairedActions && recovery ? (
        <div className="pks-recovery">
          <code>{recovery}</code>
          <div className="pks-recovery-foot">
            <span>Save it in a password manager. Don’t email or chat it.{view.fingerprint ? <> Key ID <code className="pks-fingerprint">{view.fingerprint}</code></> : null}</span>
            <button
              className={copied === "copied" ? "pks-button is-copied" : "pks-button"}
              type="button"
              onClick={onCopyRecovery}
            >
              {copied === "copied" ? (
                <Check size={14} strokeWidth={2.4} aria-hidden />
              ) : (
                <Copy size={14} strokeWidth={2} aria-hidden />
              )}
              {copied === "copied" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy"}
            </button>
          </div>
        </div>
      ) : null}

      {resetConfirm ? (
        <div className="pks-reset" ref={resetRef} role="group" aria-label="Confirm reset sync key">
          <p>Other devices will need to pair again. This can’t be undone.</p>
          <div className="pks-reset-actions">
            <button className="pks-button" type="button" disabled={busy} onClick={onCancelReset}>
              Cancel
            </button>
            <button className="pks-button is-danger-solid" type="button" disabled={busy} onClick={onReset}>
              {busy ? "Resetting…" : "Reset sync"}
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
