import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { LoaderCircle, Pause, Play } from "lucide-react";
import {
  audioPlaybackState,
  formatAudioTime,
  playableAudioSrc,
  seekAudioPlayback,
  subscribeAudioPlayback,
  toggleAudioPlayback,
  waveformPeaks,
  waveformProgressClip,
} from "../audioAttachment";
import { BoundedCache } from "../boundedCache.ts";

export function useAudioPlayback() {
  return useSyncExternalStore(subscribeAudioPlayback, audioPlaybackState, audioPlaybackState);
}

export function PlayGlyph({ playing, loading }: { playing: boolean; loading: boolean }) {
  if (loading) return <LoaderCircle size={18} strokeWidth={2} className="attach-audio-spin" aria-hidden />;
  return playing ? (
    <Pause size={18} strokeWidth={2} fill="currentColor" aria-hidden />
  ) : (
    <Play size={18} strokeWidth={2} fill="currentColor" aria-hidden />
  );
}

/** Bytes of an attachment src. data: is decoded here; the page CSP keeps fetch() off data: URLs. */
export async function bytesFromSrc(src: string): Promise<ArrayBuffer> {
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    const meta = src.slice(5, comma);
    const payload = src.slice(comma + 1);
    if (/;base64/i.test(meta)) {
      const binary = atob(payload.replace(/\s+/g, ""));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    }
    return new TextEncoder().encode(decodeURIComponent(payload)).buffer as ArrayBuffer;
  }
  const response = await fetch(src);
  if (!response.ok) throw new Error("Could not read the file.");
  return response.arrayBuffer();
}

export type Waveform = { peaks: number[]; duration: number };

/** Decoded waveforms by attachment id, so tile and preview share one decode. */
const waveformCache = new BoundedCache<string, Waveform>(128);
const waveformPending = new Map<string, Promise<Waveform | null>>();

function decodeWaveform(id: string, src: string, bars: number): Promise<Waveform | null> {
  const key = `${id}:${bars}`;
  const cached = waveformCache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = waveformPending.get(key);
  if (pending) return pending;
  const run = (async (): Promise<Waveform | null> => {
    const bytes = await bytesFromSrc(src);
    const context = new AudioContext();
    try {
      const buffer = await context.decodeAudioData(bytes);
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
      const wave = { peaks: waveformPeaks(channels, bars), duration: buffer.duration };
      waveformCache.set(key, wave);
      return wave;
    } finally {
      void context.close().catch(() => {});
    }
  })()
    .catch(() => null)
    .finally(() => waveformPending.delete(key));
  waveformPending.set(key, run);
  return run;
}

/**
 * Waveform for an attachment, decoded once and cached. `loadSrc` resolves the bytes;
 * pass null to wait (tile not seen yet, file too big to fetch just for bars).
 */
export function useWaveform(
  id: string,
  bars: number,
  loadSrc: (() => Promise<string | null>) | null,
): Waveform | null {
  const [wave, setWave] = useState<Waveform | null>(() => waveformCache.get(`${id}:${bars}`) ?? null);
  useEffect(() => {
    const cached = waveformCache.get(`${id}:${bars}`);
    if (cached) {
      setWave(cached);
      return;
    }
    if (!loadSrc) return;
    let cancelled = false;
    void loadSrc()
      .then((src) => (src ? decodeWaveform(id, src, bars) : null))
      .then((decoded) => {
        if (!cancelled && decoded) setWave(decoded);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // loadSrc identity changes per render; id/bars are the real inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, bars, Boolean(loadSrc)]);
  return wave;
}

/**
 * Waveform bars with gliding progress: the same bars render twice — muted
 * underneath, saturated accent on top clipped to the progress fraction. The
 * clip edge transitions linearly between timeupdate ticks, so the color
 * sweeps smoothly across bars instead of flipping them one at a time. While
 * scrubbing the transition is off and the edge tracks the pointer exactly.
 */
export function AudioWaveform({
  peaks,
  fraction,
  active,
  scrubbing,
  className,
  minBarPercent,
  ...rest
}: {
  peaks: number[];
  fraction: number;
  active: boolean;
  scrubbing: boolean;
  className?: string;
  minBarPercent: number;
} & HTMLAttributes<HTMLDivElement>) {
  const bars = (played: boolean) => (
    <div className={played ? "attach-audio-wave-layer is-played" : "attach-audio-wave-layer"} aria-hidden>
      {peaks.map((peak, index) => (
        <span key={index} style={{ height: `${Math.max(minBarPercent, peak * 100)}%` }} />
      ))}
    </div>
  );
  const shown = active ? fraction : 0;
  return (
    <div
      className={["attach-audio-wave", scrubbing ? "is-scrubbing" : "", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      {...rest}
    >
      {bars(false)}
      <div
        className="attach-audio-wave-played"
        style={{ clipPath: waveformProgressClip(shown) }}
        aria-hidden
      >
        {bars(true)}
      </div>
      {active && shown > 0 ? (
        <span className="attach-audio-playhead" style={{ left: `${shown * 100}%` }} aria-hidden />
      ) : null}
    </div>
  );
}

const TILE_BARS = 36;
/** Fetching bytes just to draw tile bars stops here; bigger files decode on play/preview. */
const TILE_WAVEFORM_MAX_BYTES = 8_000_000;

/**
 * Audio tile player: time in a reserved top strip (Download/Drive hover actions
 * share that strip on the right, so they never cover the player), then play button
 * on the left and waveform across the tile below it. Playback runs on the shared
 * player, so the preview picks up mid-clip.
 */
export function AudioTilePlayer({
  id,
  filename,
  byteCount,
  seen,
  loadSrc,
}: {
  id: string;
  filename: string;
  byteCount: number;
  seen: boolean;
  loadSrc: () => Promise<string | null>;
}) {
  const playback = useAudioPlayback();
  const active = playback.id === id;
  const fraction = active && playback.duration > 0 ? playback.currentTime / playback.duration : 0;
  const wave = useWaveform(
    id,
    TILE_BARS,
    seen && byteCount <= TILE_WAVEFORM_MAX_BYTES ? loadSrc : null,
  );
  const duration = active && playback.duration > 0 ? playback.duration : (wave?.duration ?? 0);
  const toggle = () =>
    void toggleAudioPlayback(id, async () => {
      const src = await loadSrc();
      return src ? playableAudioSrc(src, filename) : null;
    });

  const [scrubbing, setScrubbing] = useState(false);
  const scrubbingRef = useRef(false);
  const scrubTo = (target: HTMLDivElement, clientX: number) => {
    const rect = target.getBoundingClientRect();
    if (rect.width > 0) seekAudioPlayback(id, (clientX - rect.left) / rect.width);
  };
  const onWavePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (!active || !playback.duration) {
      toggle();
      return;
    }
    event.preventDefault();
    scrubbingRef.current = true;
    setScrubbing(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubTo(event.currentTarget, event.clientX);
  };
  const onWavePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current) scrubTo(event.currentTarget, event.clientX);
  };
  const endScrub = () => {
    scrubbingRef.current = false;
    setScrubbing(false);
  };

  return (
    <div className="attach-audio-tile">
      <span className="attach-audio-tile-time">
        {active && playback.error
          ? "Couldn’t play"
          : duration > 0
            ? formatAudioTime(active && playback.currentTime > 0 ? playback.currentTime : duration)
            : ""}
      </span>
      <button
        type="button"
        className={["attach-audio-play is-tile", active ? "is-active" : ""].filter(Boolean).join(" ")}
        aria-label={active && playback.playing ? `Pause ${filename}` : `Play ${filename}`}
        title={active && playback.error ? "Couldn’t play this file" : undefined}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <PlayGlyph playing={active && playback.playing} loading={active && playback.loading} />
      </button>
      <AudioWaveform
        className="is-tile"
        peaks={wave?.peaks ?? new Array<number>(TILE_BARS).fill(0.12)}
        fraction={fraction}
        active={active}
        scrubbing={scrubbing}
        minBarPercent={10}
        role="slider"
        aria-label={`Seek in ${filename}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(active ? playback.currentTime : 0)}
        aria-valuetext={`${formatAudioTime(active ? playback.currentTime : 0)} of ${formatAudioTime(duration)}`}
        onPointerDown={onWavePointerDown}
        onPointerMove={onWavePointerMove}
        onPointerUp={endScrub}
        onPointerCancel={endScrub}
        onClick={(event) => event.stopPropagation()}
      />
    </div>
  );
}
