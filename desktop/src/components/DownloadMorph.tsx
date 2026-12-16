import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, Folder } from "lucide-react";
import { revealDownloadedFile } from "../downloadSave";

export type DownloadPhase = "idle" | "saving" | "check" | "finder" | "failed";

const FINDER = "Show in Finder";
const CHECK_MS = 760;

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useDownloadMorph() {
  const [phase, setPhase] = useState<DownloadPhase>("idle");
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const pathRef = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const save = async (work: () => Promise<string | null>) => {
    if (phaseRef.current === "saving" || phaseRef.current === "check") return;
    if (phaseRef.current === "finder" && pathRef.current) {
      await revealDownloadedFile(pathRef.current);
      return;
    }
    window.clearTimeout(timer.current);
    pathRef.current = null;
    phaseRef.current = "saving";
    setPhase("saving");
    let saved: string | null = null;
    try {
      saved = await work();
    } catch {
      saved = null;
    }
    if (!saved) {
      phaseRef.current = "failed";
      setPhase("failed");
      timer.current = window.setTimeout(() => {
        phaseRef.current = "idle";
        setPhase("idle");
      }, 1400);
      return;
    }
    pathRef.current = saved;
    if (reducedMotion()) {
      phaseRef.current = "finder";
      setPhase("finder");
      return;
    }
    phaseRef.current = "check";
    setPhase("check");
    timer.current = window.setTimeout(() => {
      phaseRef.current = "finder";
      setPhase("finder");
    }, CHECK_MS);
  };

  return { phase, save };
}

function CheckMark() {
  return (
    <svg className="dl-check-svg" viewBox="0 0 16 16" aria-hidden>
      <circle className="ring" cx="8" cy="8" r="7" />
      <path className="tick" d="M5.05 8.15 7.05 10.15 11.05 6.05" />
    </svg>
  );
}

function MorphLayers({ phase, idle, badge = true }: { phase: DownloadPhase; idle: string; badge?: boolean }) {
  return (
    <span className="dl-morph-stack" data-phase={phase}>
      <span className="dl-morph-layer is-label">{idle}</span>
      {badge ? (
        <span className="dl-morph-layer is-check">
          <CheckMark />
        </span>
      ) : null}
      <span className="dl-morph-layer is-finder">{FINDER}</span>
      <span className="dl-morph-layer is-fail">Couldn’t download</span>
    </span>
  );
}

/** A download control. The box stays the width of the longest label. */
export function DownloadMorphButton({
  className,
  phase,
  disabled,
  onClick,
  onFocus,
  onPointerEnter,
  onPointerLeave,
  selected,
  title,
}: {
  className?: string;
  phase: DownloadPhase;
  disabled?: boolean;
  onClick: () => void;
  onFocus?: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  selected?: boolean;
  title?: string;
}) {
  const label = phase === "finder" ? FINDER : phase === "failed" ? "Couldn’t download" : phase === "saving" ? "Downloading" : "Download";
  return (
    <button
      type="button"
      className={["dl-morph", "ghost-chip", selected ? "is-selected" : "", phase === "saving" ? "is-download-busy" : "", className ?? ""].filter(Boolean).join(" ")}
      data-attach-item=""
      data-attach-key="download"
      data-phase={phase}
      aria-label={label}
      title={title}
      disabled={disabled}
      aria-busy={phase === "saving" || phase === "check" || undefined}
      onClick={onClick}
      onFocus={onFocus}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <span className="dl-morph-sizer" aria-hidden>
        <span>{FINDER}</span>
        <span>Couldn’t download</span>
      </span>
      <MorphLayers phase={phase} idle="Download" />
      {phase === "saving" ? (
        <span className="attach-download-bar" role="progressbar" aria-label="Downloading">
          <span />
        </span>
      ) : null}
    </button>
  );
}

/** Icon-sized control. The box stays 26px. */
export function DownloadIconMorph({
  className,
  phase,
  label,
  onClick,
}: {
  className: string;
  phase: DownloadPhase;
  label: string;
  onClick: () => void;
}) {
  const title = phase === "finder" ? FINDER : phase === "failed" ? "Couldn’t download" : phase === "saving" ? "Downloading" : "Download";
  return (
    <button
      type="button"
      className={className}
      data-hidden-item=""
      data-phase={phase}
      aria-label={phase === "finder" ? `${FINDER}: ${label}` : `${title} ${label}`}
      title={title}
      aria-busy={phase === "saving" || phase === "check" || undefined}
      onClick={onClick}
    >
      <span className="dl-icon-stack" data-phase={phase}>
        <Download size={14} strokeWidth={1.75} />
        <CheckMark />
        <Folder size={14} strokeWidth={1.75} />
      </span>
    </button>
  );
}

export function downloadMenuIcon(phase: DownloadPhase): ReactNode {
  if (phase === "check") return <CheckMark />;
  if (phase === "finder") return <Folder size={14} strokeWidth={1.75} />;
  if (phase === "failed") return <Download size={14} strokeWidth={1.75} />;
  return <Download size={14} strokeWidth={1.75} />;
}

export function DownloadMenuLabel({ phase }: { phase: DownloadPhase }) {
  return <MorphLayers phase={phase} idle="Download" badge={false} />;
}
