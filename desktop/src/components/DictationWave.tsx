import { useEffect, useRef } from "react";
import { dictationBubbles } from "../dictationAudio";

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

export function DictationOverlay({
  text,
  stable,
  levelsRef,
  downloadHint,
}: {
  text: string;
  stable: string;
  levelsRef: { current: number[] };
  downloadHint?: string | null;
}) {
  const bubbles = dictationBubbles(stable, text);
  return (
    <div className="composer-dictation-stack">
      <div className="composer-dictation-pill">
        <DictationWave levelsRef={levelsRef} />
      </div>
      {downloadHint ? (
        <div className="composer-dictation-download" role="status">
          {downloadHint}
        </div>
      ) : null}
      {bubbles.map((bubble, index) => (
        <div
          key={`${index}-${bubble.live ? "live" : "done"}`}
          className={bubble.live ? "composer-dictation-bubble is-live" : "composer-dictation-bubble"}
          role="status"
        >
          {bubble.text}
        </div>
      ))}
    </div>
  );
}
