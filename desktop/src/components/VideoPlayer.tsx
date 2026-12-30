import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  LoaderCircle,
  Maximize,
  Minimize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { pauseAudioPlayback } from "../audioAttachment";
import {
  bufferedFraction,
  formatPlaybackRate,
  formatVideoTime,
  fractionAtTime,
  PLAYBACK_RATES,
  scrubFrameKey,
  scrubPreviewLeft,
  timeAtFraction,
} from "../videoAttachment";
import { eventMatchesShortcut } from "../shortcuts";
import { captureVideoFrame, useVideoPoster, videoMediaUrl } from "../videoFrames";

const HUD_HIDE_MS = 2400;
const PREVIEW_WIDTH = 168;
const COMPACT_PREVIEW_WIDTH = 88;
const SEEK_STEP = 5;

type FrameCache = Map<number, string>;

let activeVideo: HTMLVideoElement | null = null;

function claimPlayback(video: HTMLVideoElement) {
  pauseAudioPlayback();
  if (activeVideo && activeVideo !== video) activeVideo.pause();
  activeVideo = video;
}

export function VideoPlayer({
  src,
  filename,
  compact = false,
  autoPlay = false,
  poster = null,
}: {
  src: string;
  filename: string;
  compact?: boolean;
  autoPlay?: boolean;
  poster?: string | null;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimer = useRef<number>(0);
  const grabberRef = useRef<HTMLVideoElement | null>(null);
  const grabQueue = useRef(Promise.resolve());
  const framesRef = useRef<FrameCache>(new Map());
  const pendingHover = useRef<number | null>(null);
  const grabbing = useRef(false);

  const [media, setMedia] = useState<{ url: string; revoke: boolean } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [hud, setHud] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [hover, setHover] = useState<{ fraction: number; x: number } | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    const next = videoMediaUrl(src, filename);
    setMedia(next);
    framesRef.current = new Map();
    setPreview(null);
    return () => {
      if (next.revoke) URL.revokeObjectURL(next.url);
    };
  }, [src, filename]);

  useEffect(() => {
    if (!media) return;
    const grabber = document.createElement("video");
    grabber.muted = true;
    grabber.playsInline = true;
    grabber.preload = "auto";
    grabber.src = media.url;
    grabberRef.current = grabber;
    return () => {
      grabber.removeAttribute("src");
      grabber.load();
      grabberRef.current = null;
    };
  }, [media]);

  const showHud = useCallback((hold = false) => {
    setHud(true);
    window.clearTimeout(hideTimer.current);
    if (hold) return;
    hideTimer.current = window.setTimeout(() => {
      const video = videoRef.current;
      if (video && !video.paused && !scrubbing && !speedOpen && !volumeOpen) setHud(false);
    }, HUD_HIDE_MS);
  }, [scrubbing, speedOpen, volumeOpen]);

  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  useEffect(() => {
    if (!speedOpen) return;
    const onPointer = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && root.contains(event.target)) {
        if ((event.target as HTMLElement).closest?.(".video-player-speed")) return;
      }
      setSpeedOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [speedOpen]);

  const syncFromVideo = () => {
    const video = videoRef.current;
    if (!video) return;
    setCurrent(video.currentTime);
    setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    setBuffered(bufferedFraction(video.buffered, video.duration));
    setMuted(video.muted || video.volume === 0);
    setVolume(video.volume);
    setRate(video.playbackRate || 1);
  };

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video || error) return;
    if (video.paused) {
      claimPlayback(video);
      setLoading(true);
      try {
        await video.play();
      } catch {
        setError(true);
        setLoading(false);
      }
    } else {
      video.pause();
    }
    showHud(video.paused);
  };

  const seekTo = (time: number) => {
    const video = videoRef.current;
    if (!video || !duration) return;
    video.currentTime = Math.min(duration, Math.max(0, time));
    setCurrent(video.currentTime);
  };

  const fractionFromEvent = (target: HTMLElement, clientX: number) => {
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const pumpPreview = () => {
    const grabber = grabberRef.current;
    const next = pendingHover.current;
    if (!grabber || next === null || grabbing.current) return;
    pendingHover.current = null;
    grabbing.current = true;
    grabQueue.current = grabQueue.current
      .then(() => captureVideoFrame(grabber, next, PREVIEW_WIDTH * 2))
      .then((frame) => {
        if (!frame) return;
        framesRef.current.set(next, frame);
        setPreview(frame);
      })
      .catch(() => {})
      .finally(() => {
        grabbing.current = false;
        if (pendingHover.current !== null) pumpPreview();
      });
  };

  const requestPreview = (time: number) => {
    const key = scrubFrameKey(time);
    const cached = framesRef.current.get(key);
    if (cached) {
      setPreview(cached);
      return;
    }
    pendingHover.current = key;
    pumpPreview();
  };

  const onTimelinePointer = (event: ReactPointerEvent<HTMLDivElement>, seek: boolean) => {
    const fraction = fractionFromEvent(event.currentTarget, event.clientX);
    const rect = event.currentTarget.getBoundingClientRect();
    setHover({ fraction, x: event.clientX - rect.left });
    requestPreview(timeAtFraction(duration, fraction));
    if (seek) seekTo(timeAtFraction(duration, fraction));
    showHud(true);
  };

  const onTimelineDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setScrubbing(true);
    onTimelinePointer(event, true);
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 1;
    syncFromVideo();
    showHud();
  };

  const changeVolume = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = value;
    video.muted = value === 0;
    syncFromVideo();
    showHud(true);
  };

  const changeRate = (value: number) => {
    const video = videoRef.current;
    if (video) video.playbackRate = value;
    setRate(value);
    setSpeedOpen(false);
    showHud();
  };

  const toggleFullscreen = async () => {
    const root = rootRef.current;
    if (!root) return;
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      /* Fullscreen can fail in a nested preview. */
    }
    showHud();
  };

  const played = fractionAtTime(duration, current);
  const remain = Math.max(0, duration - current);
  const previewWidth = compact ? COMPACT_PREVIEW_WIDTH : PREVIEW_WIDTH;
  const previewLeft = hover ? scrubPreviewLeft(hover.fraction, hoverTrackWidth(rootRef.current), previewWidth) : 0;

  return (
    <div
      ref={rootRef}
      className={["video-player", compact ? "is-compact" : "", hud || !playing ? "is-hud" : "", playing ? "is-playing" : "", fullscreen ? "is-fullscreen" : ""].filter(Boolean).join(" ")}
      tabIndex={0}
      onPointerMove={() => showHud()}
      onPointerLeave={() => {
        setHover(null);
        if (playing && !scrubbing && !speedOpen && !volumeOpen) setHud(false);
      }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === " " || eventMatchesShortcut(event.nativeEvent, "videoPlayPause")) {
          event.preventDefault();
          event.stopPropagation();
          void togglePlay();
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          event.stopPropagation();
          seekTo(current + SEEK_STEP);
          showHud();
        } else if (event.key === "ArrowLeft") {
          event.preventDefault();
          event.stopPropagation();
          seekTo(current - SEEK_STEP);
          showHud();
        } else if (eventMatchesShortcut(event.nativeEvent, "videoMute")) {
          event.preventDefault();
          toggleMute();
        } else if (eventMatchesShortcut(event.nativeEvent, "videoFullscreen")) {
          event.preventDefault();
          void toggleFullscreen();
        }
      }}
    >
      {poster && !playing && current === 0 ? (
        <img className="video-player-poster" src={poster} alt="" draggable={false} />
      ) : null}

      {media ? (
        <video
          ref={videoRef}
          className="video-player-media"
          src={media.url}
          poster={poster ?? undefined}
          playsInline
          preload="auto"
          onClick={() => void togglePlay()}
          onPlay={() => {
            const video = videoRef.current;
            if (video) claimPlayback(video);
            setPlaying(true);
            setLoading(false);
            showHud();
          }}
          onPause={() => {
            setPlaying(false);
            setHud(true);
          }}
          onWaiting={() => setLoading(true)}
          onPlaying={() => setLoading(false)}
          onTimeUpdate={syncFromVideo}
          onProgress={syncFromVideo}
          onLoadedMetadata={() => {
            const video = videoRef.current;
            if (video) video.playbackRate = rate;
            syncFromVideo();
            setLoading(false);
            if (autoPlay) void togglePlay();
          }}
          onEnded={() => {
            setPlaying(false);
            setHud(true);
            setCurrent(0);
            const video = videoRef.current;
            if (video) video.currentTime = 0;
          }}
          onError={() => {
            setError(true);
            setLoading(false);
            setPlaying(false);
          }}
        />
      ) : null}

      {error ? <div className="video-player-error">Couldn’t play this video</div> : null}

      {!playing && !error ? (
        <button
          type="button"
          className="video-player-hero"
          aria-label={`Play ${filename}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            void togglePlay();
          }}
        >
          {loading ? <LoaderCircle size={compact ? 22 : 28} className="video-player-spin" /> : <Play size={compact ? 22 : 28} fill="currentColor" />}
        </button>
      ) : null}

      <div className="video-player-hud" aria-hidden={!hud && playing}>
        <div className="video-player-shade" />
        <div className="video-player-bar">
          <button
            type="button"
            className="video-player-btn"
            data-attach-item=""
            aria-label={playing ? `Pause ${filename}` : `Play ${filename}`}
            onClick={() => void togglePlay()}
          >
            {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
          <span className="video-player-time">{formatVideoTime(current)}</span>
          <div
            className={["video-player-timeline", scrubbing ? "is-scrubbing" : "", hover ? "is-hover" : ""].filter(Boolean).join(" ")}
            role="slider"
            aria-label={`Seek in ${filename}`}
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(current)}
            aria-valuetext={`${formatVideoTime(current)} of ${formatVideoTime(duration)}`}
            onPointerDown={onTimelineDown}
            onPointerMove={(event) => onTimelinePointer(event, scrubbing)}
            onPointerUp={() => {
              setScrubbing(false);
              showHud();
            }}
            onPointerCancel={() => setScrubbing(false)}
            onPointerLeave={() => {
              if (!scrubbing) setHover(null);
            }}
          >
            <div className="video-player-track">
              <span className="video-player-buffered" style={{ width: `${buffered * 100}%` }} />
              <span className="video-player-played" style={{ width: `${played * 100}%` }} />
              <span className="video-player-knob" style={{ left: `${played * 100}%` }} />
            </div>
            {hover && duration > 0 ? (
              <div className="video-player-peek" style={{ left: previewLeft }}>
                {preview ? <img src={preview} alt="" /> : <span className="video-player-peek-wait" />}
                <em>{formatVideoTime(timeAtFraction(duration, hover.fraction))}</em>
              </div>
            ) : null}
          </div>
          <span className="video-player-time is-remain">-{formatVideoTime(remain)}</span>
          <div
            className={volumeOpen ? "video-player-volume is-open" : "video-player-volume"}
            onPointerEnter={() => {
              setVolumeOpen(true);
              showHud(true);
            }}
            onPointerLeave={() => {
              setVolumeOpen(false);
              showHud();
            }}
          >
            <button
              type="button"
              className="video-player-btn"
              data-attach-item=""
              aria-label={muted ? "Unmute" : "Mute"}
              onClick={toggleMute}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <div className="video-player-volume-pop">
              <input
                className="video-player-slider"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Volume"
                aria-orientation="vertical"
                onChange={(event) => changeVolume(Number(event.target.value))}
              />
            </div>
          </div>
          <div className={speedOpen ? "video-player-speed is-open" : "video-player-speed"}>
            <button
              type="button"
              className="video-player-btn video-player-speed-btn"
              data-attach-item=""
              aria-label={`Playback speed ${formatPlaybackRate(rate)}`}
              aria-expanded={speedOpen}
              aria-haspopup="menu"
              onClick={() => {
                setSpeedOpen((open) => !open);
                showHud(true);
              }}
            >
              {formatPlaybackRate(rate)}
            </button>
            {speedOpen ? (
              <div className="video-player-speed-menu" role="menu" aria-label="Playback speed">
                {PLAYBACK_RATES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="menuitemradio"
                    aria-checked={option === rate}
                    className={option === rate ? "is-active" : undefined}
                    onClick={() => changeRate(option)}
                  >
                    {formatPlaybackRate(option)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="video-player-btn"
            data-attach-item=""
            aria-label={fullscreen ? "Exit full screen" : "Full screen"}
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
          </button>
        </div>
      </div>

      {playing && !hud ? (
        <div className="video-player-mini" aria-hidden>
          <span style={{ width: `${played * 100}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function hoverTrackWidth(root: HTMLDivElement | null): number {
  return root?.querySelector<HTMLElement>(".video-player-timeline")?.getBoundingClientRect().width ?? 0;
}

export function VideoTilePlayer({
  src,
  filename,
  expanded = false,
}: {
  src: string;
  filename: string;
  expanded?: boolean;
}) {
  const poster = useVideoPoster(src, filename, true);
  return <VideoPlayer src={src} filename={filename} compact={!expanded} poster={poster} />;
}
