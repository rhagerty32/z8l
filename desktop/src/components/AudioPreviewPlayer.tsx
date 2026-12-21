import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  formatAudioTime,
  playableAudioSrc,
  seekAudioPlayback,
  toggleAudioPlayback,
} from "../audioAttachment";
import { AudioWaveform, PlayGlyph, useAudioPlayback, useWaveform } from "./AudioAttachment";

const WAVEFORM_BARS = 72;

/**
 * Preview player: waveform with click/drag scrubbing, play/pause, elapsed / duration.
 * Shares the tile's player, so opening the preview mid-clip doesn't restart it.
 * Progress glides across the bars (see AudioWaveform); while scrubbing the
 * glide edge tracks the pointer exactly.
 */
export function AudioPreviewPlayer({ id, src, filename }: { id: string; src: string; filename: string }) {
  const playback = useAudioPlayback();
  const wave = useWaveform(id, WAVEFORM_BARS, () => Promise.resolve(src));
  const scrubbingRef = useRef(false);
  const [scrubbing, setScrubbing] = useState(false);
  const active = playback.id === id;
  const fraction = active && playback.duration > 0 ? playback.currentTime / playback.duration : 0;
  const duration = active && playback.duration > 0 ? playback.duration : (wave?.duration ?? 0);

  const scrubTo = (target: HTMLDivElement, clientX: number) => {
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return;
    seekAudioPlayback(id, (clientX - rect.left) / rect.width);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!active) return; // Nothing loaded yet; the play button starts it.
    event.preventDefault();
    scrubbingRef.current = true;
    setScrubbing(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubTo(event.currentTarget, event.clientX);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current) scrubTo(event.currentTarget, event.clientX);
  };
  const endScrub = () => {
    scrubbingRef.current = false;
    setScrubbing(false);
  };

  return (
    <div className="attach-audio-player">
      <button
        type="button"
        className="attach-audio-play is-large"
        data-attach-item=""
        data-attach-key="play"
        aria-label={active && playback.playing ? `Pause ${filename}` : `Play ${filename}`}
        onClick={() => void toggleAudioPlayback(id, () => Promise.resolve(playableAudioSrc(src, filename)))}
      >
        <PlayGlyph playing={active && playback.playing} loading={active && playback.loading} />
      </button>
      <div className="attach-audio-main">
        <AudioWaveform
          className={active ? "is-seekable" : ""}
          peaks={wave?.peaks ?? new Array<number>(WAVEFORM_BARS).fill(0.12)}
          fraction={fraction}
          active={active}
          scrubbing={scrubbing}
          minBarPercent={8}
          role="slider"
          aria-label={`Seek in ${filename}`}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(active ? playback.currentTime : 0)}
          aria-valuetext={`${formatAudioTime(active ? playback.currentTime : 0)} of ${formatAudioTime(duration)}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
        />
        <div className="attach-audio-times">
          <span>{formatAudioTime(active ? playback.currentTime : 0)}</span>
          <span>{active && playback.error ? "Couldn’t play this file" : formatAudioTime(duration)}</span>
        </div>
      </div>
    </div>
  );
}
