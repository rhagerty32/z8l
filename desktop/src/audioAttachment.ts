import type { Attachment } from "./types.ts";

/**
 * Audio attachments (voicemail MP3s and friends) play inline: a hover play button on the tile,
 * a waveform with scrubbing in the preview. One shared player, so starting a clip anywhere
 * pauses whatever was playing.
 */

/** Extensions Chromium can actually decode. AMR/MIDI stay type-label files. */
const AUDIO_EXT = /\.(mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|weba)$/i;
const AUDIO_MIME = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/aac",
  "audio/ogg",
  "audio/opus",
  "audio/flac",
  "audio/x-flac",
  "audio/webm",
]);

export function isAudioAttachment(file: Pick<Attachment, "filename" | "mimeType">): boolean {
  const mime = (file.mimeType ?? "").split(";")[0].trim().toLowerCase();
  if (AUDIO_MIME.has(mime)) return true;
  // Extension wins over a missing or generic MIME type, like thumbnails.
  return AUDIO_EXT.test(file.filename);
}

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  wave: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  weba: "audio/webm",
};

/**
 * A data URL a media element will actually play. Fetched attachments used to arrive as
 * application/octet-stream (the mime sniffer didn't know audio), and Chromium refuses those
 * in an <audio> element even though decodeAudioData reads the same bytes fine — the waveform
 * drew, playback failed. Rewrite a generic mime from the filename; leave real ones alone.
 */
export function playableAudioSrc(src: string, filename: string): string {
  if (!src.startsWith("data:")) return src;
  const comma = src.indexOf(",");
  if (comma < 0) return src;
  const header = src.slice(5, comma);
  const mime = header.split(";")[0].trim().toLowerCase();
  if (AUDIO_MIME.has(mime)) return src;
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const named = AUDIO_MIME_BY_EXT[ext];
  if (!named) return src;
  const params = header.includes(";") ? header.slice(header.indexOf(";")) : "";
  return `data:${named}${params}${src.slice(comma)}`;
}

/** "0:07", "3:42", "1:02:05". Unknown or non-finite durations read as 0:00. */
export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * Downsample decoded channel data to `bars` peak values in 0..1, normalized to the loudest bar
 * so quiet voicemail still draws a full-height waveform. Silence stays flat (all zeros).
 */
export function waveformPeaks(channels: readonly Float32Array[], bars: number): number[] {
  const peaks = new Array<number>(Math.max(0, bars)).fill(0);
  const length = channels.reduce((max, channel) => Math.max(max, channel.length), 0);
  if (!length || bars <= 0) return peaks;
  const perBar = length / bars;
  let loudest = 0;
  for (let bar = 0; bar < bars; bar++) {
    const start = Math.floor(bar * perBar);
    const end = Math.max(start + 1, Math.floor((bar + 1) * perBar));
    let peak = 0;
    for (const channel of channels) {
      for (let i = start; i < end && i < channel.length; i++) {
        const value = Math.abs(channel[i]);
        if (value > peak) peak = value;
      }
    }
    peaks[bar] = peak;
    if (peak > loudest) loudest = peak;
  }
  if (loudest > 0) {
    for (let bar = 0; bar < bars; bar++) peaks[bar] /= loudest;
  }
  return peaks;
}

/**
 * Clip for the played waveform layer: the accent bars are revealed up to the
 * progress fraction with a continuously moving edge, so playback glides across
 * the bars instead of recoloring them one chunk at a time. A CSS transition on
 * clip-path interpolates between timeupdate ticks.
 */
export function waveformProgressClip(fraction: number): string {
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  return `inset(0 ${((1 - clamped) * 100).toFixed(3)}% 0 0)`;
}

export type AudioPlaybackState = {
  /** Attachment id loaded in the shared player, or null when nothing has played. */
  id: string | null;
  playing: boolean;
  /** Fetching bytes or buffering before playback can start. */
  loading: boolean;
  currentTime: number;
  duration: number;
  error: boolean;
};

const IDLE: AudioPlaybackState = {
  id: null,
  playing: false,
  loading: false,
  currentTime: 0,
  duration: 0,
  error: false,
};

let state: AudioPlaybackState = IDLE;
let element: HTMLAudioElement | null = null;
let loadedSrc: string | null = null;
const listeners = new Set<() => void>();

function setState(patch: Partial<AudioPlaybackState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function subscribeAudioPlayback(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function audioPlaybackState(): AudioPlaybackState {
  return state;
}

function ensureElement(): HTMLAudioElement {
  if (element) return element;
  const audio = new Audio();
  audio.preload = "metadata";
  audio.addEventListener("play", () => setState({ playing: true, loading: false, error: false }));
  audio.addEventListener("pause", () => setState({ playing: false }));
  audio.addEventListener("waiting", () => {
    if (state.playing) setState({ loading: true });
  });
  audio.addEventListener("playing", () => setState({ playing: true, loading: false }));
  audio.addEventListener("timeupdate", () => setState({ currentTime: audio.currentTime }));
  audio.addEventListener("loadedmetadata", () =>
    setState({ duration: Number.isFinite(audio.duration) ? audio.duration : 0 }),
  );
  audio.addEventListener("durationchange", () =>
    setState({ duration: Number.isFinite(audio.duration) ? audio.duration : 0 }),
  );
  audio.addEventListener("ended", () => setState({ playing: false, currentTime: 0 }));
  audio.addEventListener("error", () => {
    if (state.id) setState({ playing: false, loading: false, error: true });
  });
  element = audio;
  return audio;
}

/**
 * Play or pause an attachment. `loadSrc` resolves playable bytes (data URL or file URL) through
 * the app's existing attachment fetch; it only runs when this attachment isn't already loaded.
 */
export async function toggleAudioPlayback(
  id: string,
  loadSrc: () => Promise<string | null>,
): Promise<void> {
  const audio = ensureElement();
  if (state.id === id && loadedSrc) {
    if (audio.paused) {
      setState({ loading: true, error: false });
      try {
        await audio.play();
      } catch {
        setState({ playing: false, loading: false, error: true });
      }
    } else {
      audio.pause();
    }
    return;
  }
  // Switching clips stops the old one immediately, even while the new bytes load.
  audio.pause();
  loadedSrc = null;
  setState({ id, playing: false, loading: true, currentTime: 0, duration: 0, error: false });
  const src = await loadSrc().catch(() => null);
  if (state.id !== id) return; // Another clip took over while loading.
  if (!src) {
    setState({ loading: false, error: true });
    return;
  }
  loadedSrc = src;
  audio.src = src;
  try {
    await audio.play();
  } catch {
    if (state.id === id) setState({ playing: false, loading: false, error: true });
  }
}

/** Pause the shared audio player so a video can take the speakers. */
export function pauseAudioPlayback(): void {
  if (!element || element.paused) return;
  element.pause();
}

/** Seek the loaded clip to a 0..1 fraction. No-op for any other attachment. */
export function seekAudioPlayback(id: string, fraction: number): void {
  if (!element || state.id !== id || !state.duration) return;
  const time = Math.min(1, Math.max(0, fraction)) * state.duration;
  element.currentTime = time;
  setState({ currentTime: time });
}
