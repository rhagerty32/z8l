import { useEffect, useRef } from "react";
import type { DictationDownload } from "../composerDictation";

/** Same bar shape as T3's symmetric voice pill. Newest loudness sits on the right. */
function paintWave(canvas: HTMLCanvasElement, history: number[]) {
  const view = canvas.ownerDocument.defaultView;
  const context = canvas.getContext("2d");
  if (!view || !context) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width < 2 || height < 2) return;
  const ratio = view.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.fillStyle = view.getComputedStyle(canvas).color;
  const bars = 2 * Math.floor(width / 8) + 1;
  const barWidth = ratio < 2 ? 2 : 2.15;
  const reduced = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
  for (let index = 0; index < bars; index++) {
    const raw = history[history.length - bars + index] ?? 0;
    const level = reduced ? 0.4 : Math.min(1, Math.max(0, raw) * 2.5) ** 0.75;
    const across = bars > 1 ? index / (bars - 1) : 1;
    const center = Math.max(0, 1 - Math.abs(2 * across - 1));
    const barHeight = reduced ? 7 : 2 + (height - 3) * level * (0.33 + 0.67 * Math.sqrt(center));
    context.globalAlpha = 0.28 + 0.72 * level;
    const x = Math.round(across * (width - barWidth) * ratio) / ratio;
    context.beginPath();
    context.roundRect(x, (height - barHeight) / 2, barWidth, barHeight, barWidth / 2);
    context.fill();
  }
}

export function DictationWave({ levelsRef }: { levelsRef: { current: number[] } }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let frame = 0;
    const draw = () => {
      paintWave(canvas, levelsRef.current);
      frame = window.requestAnimationFrame(draw);
    };
    draw();
    return () => window.cancelAnimationFrame(frame);
  }, [levelsRef]);
  return <canvas ref={canvasRef} className="composer-dictation-wave" aria-hidden />;
}

function DictationDownloadPill({
  download,
  onRetry,
}: {
  download: DictationDownload;
  onRetry?: () => void;
}) {
  const pct =
    download.progress == null ? null : Math.round(Math.min(1, Math.max(0, download.progress)) * 100);
  return (
    <div
      className={`composer-dictation-pill is-download is-${download.status}${download.leaving ? " is-leaving" : ""}`}
      role={download.error ? "alert" : "status"}
      aria-live="polite"
    >
      <div className="composer-dictation-download">
        <div className="composer-dictation-download-label">
          <span className="composer-dictation-download-title">
            {download.status === "success" ? (
              <span className="composer-dictation-check" aria-hidden>
                <svg viewBox="0 0 16 16" width="11" height="11">
                  <path
                    d="M3 8.5 6.5 12 13 4.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            ) : null}
            {download.message}
          </span>
          {pct != null && download.status === "downloading" ? (
            <span className="composer-dictation-download-pct">{pct}%</span>
          ) : null}
        </div>
        {download.error ? (
          <button type="button" className="composer-dictation-retry" onClick={onRetry}>
            Retry
          </button>
        ) : download.status === "success" ? null : (
          <div
            className={pct == null ? "composer-dictation-progress is-indeterminate" : "composer-dictation-progress"}
            role="progressbar"
            aria-label={download.message}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct ?? undefined}
          >
            <span style={pct == null ? undefined : { width: `${pct}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}

export function DictationOverlay({
  levelsRef,
  download,
  onRetry,
  listening = true,
}: {
  levelsRef: { current: number[] };
  download?: DictationDownload | null;
  onRetry?: () => void;
  listening?: boolean;
}) {
  // The transcript itself is live editable text in the composer; the
  // overlay is only the waveform (and the model-download pill). A
  // background download pill outlives dictation: after stop it stands
  // alone, no waveform.
  if (download && (!download.background || !listening)) {
    return (
      <div className="composer-dictation-stack">
        <DictationDownloadPill download={download} onRetry={onRetry} />
      </div>
    );
  }
  return (
    <div className="composer-dictation-stack">
      <div className="composer-dictation-pill">
        <DictationWave levelsRef={levelsRef} />
      </div>
      {download ? <DictationDownloadPill download={download} onRetry={onRetry} /> : null}
    </div>
  );
}
