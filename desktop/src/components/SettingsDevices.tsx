import { useEffect, useMemo, useState } from "react";
import { Plus, Smartphone, Wifi } from "lucide-react";
import qrcode from "qrcode-generator";
import { desktopAPI, type DeviceSyncStatus } from "../desktopApi";
import { GeneralSection } from "./SettingsGeneral";

/**
 * Settings › Devices. Pair a phone by QR over the local network, watch the
 * first snapshot transfer, and unpair. Mail and setup move device-to-device;
 * nothing is stored on a server. Loaded lazily (see Settings.tsx) so the QR
 * renderer stays out of the main bundle.
 */

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} B`;
}

function formatWhen(at: number | null): string {
  if (!at) return "never";
  const date = new Date(at);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return "Could not update devices. Try again.";
}

/** QR matrix as one SVG path of dark modules. Sits in an elevated white card
 * (scanners want contrast in both themes; the card carries the depth). */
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
  if (!path) return <p className="general-settings-note is-warn">Could not draw the code. Cancel and try again.</p>;
  const quiet = 2;
  const size = path.count + quiet * 2;
  return (
    <svg
      role="img"
      aria-label="Pairing QR code"
      viewBox={`0 0 ${size} ${size}`}
      width={228}
      height={228}
    >
      <path d={path.d} transform={`translate(${quiet} ${quiet})`} fill="#111" />
    </svg>
  );
}

const PAIR_STEPS: Array<{ title: string; detail: string }> = [
  {
    title: "Open z8l on your phone",
    detail: "Sign in with the same account you use here.",
  },
  {
    title: "Choose “Sync from your computer”",
    detail: "It appears right after sign-in, or later in Settings › Devices.",
  },
  {
    title: "Scan this code",
    detail: "Point your phone’s camera at the QR code. Pairing starts on its own.",
  },
];

type PairStage = "idle" | "pairing" | "confirm" | "preparing" | "transfer";

function pairStage(status: DeviceSyncStatus | null): PairStage {
  if (status?.progress?.preparing) return "preparing";
  if (status?.progress) return "transfer";
  if (status?.pairing?.confirmCode) return "confirm";
  if (status?.pairing) return "pairing";
  return "idle";
}

export function SettingsDevices() {
  const api = desktopAPI();
  const [status, setStatus] = useState<DeviceSyncStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!api?.deviceSyncStatus) return;
    let live = true;
    void api.deviceSyncStatus().then((next) => {
      if (live) setStatus(next);
    });
    const off = api.onDeviceSyncStatus?.((next) => setStatus(next));
    return () => {
      live = false;
      off?.();
    };
  }, []);

  const pairing = status?.pairing ?? null;
  useEffect(() => {
    if (!pairing) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [pairing]);

  if (!api?.deviceSyncStatus) {
    return (
      <div className="settings-general settings-devices">
        <header className="settings-header">
          <div>
            <h2>Devices</h2>
            <p>Phone sync is available in the Mac app.</p>
          </div>
        </header>
      </div>
    );
  }

  const run = (fn: () => Promise<DeviceSyncStatus> | undefined) => {
    setBusy(true);
    setActionError(null);
    void fn()
      ?.then(setStatus)
      .catch((error: unknown) => setActionError(errorMessage(error)))
      .finally(() => setBusy(false));
  };

  const addPhone = () => run(() => api.deviceSyncAddPhone?.());
  const secondsLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000)) : 0;
  const progress = status?.progress ?? null;
  const preparing = Boolean(progress?.preparing);
  const progressFraction =
    progress && progress.totalChunks > 0 ? progress.receivedChunks / progress.totalChunks : 0;
  const peers = status?.peers ?? [];
  const stage = pairStage(status);
  const errorText = actionError ?? status?.lastError ?? null;

  return (
    <div className="settings-general settings-devices">
      <header className="settings-header">
        <div>
          <h2>Devices</h2>
          <p>
            Sync mail and setup straight from this Mac to your phone over your local network.
            Nothing is stored on our servers.
          </p>
        </div>
        {stage === "idle" ? (
          <div className="settings-header-actions">
            <button className="devices-add-btn" type="button" disabled={busy} onClick={addPhone}>
              <Plus size={15} strokeWidth={2.5} aria-hidden />
              {busy ? "Preparing…" : "Add a phone"}
            </button>
          </div>
        ) : null}
      </header>
      <div className="settings-body settings-general-body">
        <div className="devices-stage" key={stage}>
          {pairing ? (
            <GeneralSection kicker="Add a phone">
              <div className={`devices-pair-layout${pairing.confirmCode ? " is-confirming" : ""}`}>
                <div className="devices-qr-card">
                  <QrCode payload={pairing.qrPayload} />
                  <p className={secondsLeft > 0 ? "devices-qr-expiry" : "devices-qr-expiry is-expired"}>
                    {secondsLeft > 0
                      ? `Expires in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`
                      : "Code expired"}
                  </p>
                </div>
                <div className="devices-pair-side">
                  {pairing.confirmCode ? (
                    <div className="devices-confirm" role="status">
                      <p>
                        <strong>{pairing.peerName ?? "Your phone"}</strong> is connecting. Make
                        sure this code matches the one on your phone, then confirm there:
                      </p>
                      <span className="devices-confirm-code">{pairing.confirmCode}</span>
                    </div>
                  ) : (
                    <ol className="devices-steps">
                      {PAIR_STEPS.map((step, index) => (
                        <li key={step.title}>
                          <span className="devices-step-num" aria-hidden>
                            {index + 1}
                          </span>
                          <span>
                            <span className="devices-step-title">{step.title}</span>
                            <span className="devices-step-detail">{step.detail}</span>
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                  <div className="devices-wifi-note">
                    <Wifi size={15} aria-hidden />
                    <span>
                      <strong>Same Wi-Fi required.</strong> Keep both devices on this network
                      while the first mailbox copy transfers. Later syncs still need a path to
                      this Mac.
                    </span>
                  </div>
                  {secondsLeft === 0 && !pairing.confirmCode ? (
                    <p className="general-settings-note is-warn">
                      This code expired. Generate a new one to keep pairing.
                    </p>
                  ) : null}
                  <div className="devices-pair-actions">
                    {secondsLeft === 0 && !pairing.confirmCode ? (
                      <button className="devices-add-btn" type="button" disabled={busy} onClick={addPhone}>
                        New code
                      </button>
                    ) : null}
                    <button
                      className="devices-cancel-btn"
                      type="button"
                      disabled={busy}
                      onClick={() => run(() => api.deviceSyncCancelPairing?.())}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </GeneralSection>
          ) : null}

          {progress ? (
            <GeneralSection kicker={preparing ? "Preparing" : "Transferring"}>
              <div className="devices-transfer-head">
                <p className="general-settings-note">
                  {preparing
                    ? `Preparing this mailbox for ${progress.peerName}. Keep both devices on this network.`
                    : `Sending ${progress.emailCount.toLocaleString()} emails (${formatBytes(progress.totalBytes)}) to ${progress.peerName}. Keep both devices on this network; an interrupted transfer resumes where it stopped.`}
                </p>
                <span className="devices-transfer-pct">
                  {preparing ? "…" : `${Math.round(progressFraction * 100)}%`}
                </span>
              </div>
              <div
                className={`update-progress${preparing ? " is-indeterminate" : ""}`}
                role="progressbar"
                aria-valuenow={preparing ? undefined : Math.round(progressFraction * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="update-progress-fill"
                  style={preparing ? undefined : { transform: `scaleX(${progressFraction})` }}
                />
              </div>
            </GeneralSection>
          ) : null}
        </div>

        <GeneralSection kicker="Paired devices">
          {peers.length > 0 ? (
            <ul className="general-list">
              {peers.map((peer) => {
                const connected = status?.connectedPeerId === peer.deviceId;
                return (
                  <li key={peer.deviceId} className="general-list-row devices-peer-row">
                    <span className="devices-peer-icon" aria-hidden>
                      <Smartphone size={16} />
                    </span>
                    <span className="general-list-title">
                      {peer.name}
                      <span className="sidebar-page-detail devices-peer-status">
                        {connected ? <span className="devices-peer-dot" aria-hidden /> : null}
                        {connected ? "Connected now" : `Last synced ${formatWhen(peer.lastSyncAt)}`}
                      </span>
                    </span>
                    <button
                      className="ghost-chip general-row-action"
                      type="button"
                      disabled={busy}
                      onClick={() => run(() => api.deviceSyncUnpair?.(peer.deviceId))}
                    >
                      Unpair
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : stage === "idle" ? (
            <div className="devices-empty">
              <span className="devices-empty-icon" aria-hidden>
                <Smartphone size={20} />
              </span>
              <p className="devices-empty-title">No phone paired yet</p>
              <p className="devices-empty-detail">
                Pair your phone to copy this mailbox and your setup over in about a minute —
                directly, device to device.
              </p>
              <button className="devices-add-btn" type="button" disabled={busy} onClick={addPhone}>
                <Plus size={15} strokeWidth={2.5} aria-hidden />
                {busy ? "Preparing…" : "Add a phone"}
              </button>
            </div>
          ) : (
            <p className="general-settings-note">Finish pairing to see the phone here.</p>
          )}
          {errorText ? (
            <p className="general-settings-note is-warn devices-error" role="alert">
              {errorText}
            </p>
          ) : null}
        </GeneralSection>
      </div>
    </div>
  );
}
