import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";
import { desktopAPI, type PluginKeySyncStatus } from "../desktopApi";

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

export function SettingsPluginKeySync() {
  const api = desktopAPI();
  const [status, setStatus] = useState<PluginKeySyncStatus | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  const [entry, setEntry] = useState("");
  const [error, setError] = useState<string | null>(null);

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

  if (!api?.pluginKeySyncStatus) return null;

  return (
    <section className="settings-body" style={{ marginTop: 24 }}>
      <h3>Sync plugin keys</h3>
      <p>Plugin keys sync as ciphertext. This Mac keeps the master key. The server cannot read the keys.</p>
      {status?.message ? <p className="general-settings-note is-warn">{status.message}</p> : null}
      {error ? <p className="general-settings-note is-warn">{error}</p> : null}
      <div className="plugin-rows">
        <button type="button" onClick={() => void api.pluginKeySyncEnable?.().then(setStatus)}>
          Turn on sync plugin keys
        </button>
        <button
          type="button"
          onClick={() => {
            void api.pluginKeySyncQr?.().then((payload) => setQr(payload));
          }}
        >
          Pair iPhone
        </button>
        {qr ? (
          <button type="button" onClick={() => void api.pluginKeySyncQr?.().then((payload) => setQr(payload))}>
            Show again
          </button>
        ) : null}
        <button type="button" onClick={() => void api.pluginKeySyncRecovery?.().then(setRecovery)}>
          Show recovery key
        </button>
        <button type="button" onClick={() => void api.pluginKeySyncCopyRecovery?.()}>
          Copy
        </button>
        <button
          type="button"
          onClick={() => {
            if (!window.confirm("This deletes the synced plugin keys in the cloud. Keys saved on this device stay. Other devices must pair again.")) return;
            void api.pluginKeySyncReset?.().then(setStatus);
          }}
        >
          Reset sync key
        </button>
      </div>
      {qr ? (
        <div>
          <QrCode payload={qr} />
          <p className="general-settings-note is-warn">Anyone who sees or records this code can read your synced plugin keys.</p>
        </div>
      ) : null}
      {recovery ? (
        <div>
          <p>{recovery}</p>
          <p>Save this recovery key in a password manager, such as 1Password. Do not put it in email or chat.</p>
        </div>
      ) : null}
      <label>
        Enter recovery key
        <input value={entry} onChange={(event) => setEntry(event.target.value)} />
      </label>
      <button
        type="button"
        onClick={() => {
          setError(null);
          void api.pluginKeySyncEnterRecovery?.(entry, status?.mismatch === true)
            .then((next) => {
              setStatus(next);
              setEntry("");
            })
            .catch(() => setError("That recovery key is not valid."));
        }}
      >
        Enter recovery key
      </button>
    </section>
  );
}
