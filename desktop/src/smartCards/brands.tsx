import driveLogo from "./logos/drive.svg";
import figmaLogo from "./logos/figma.svg";
import githubLogo from "./logos/github.svg";
import linearLogo from "./logos/linear.svg";
import marriottLogo from "./logos/marriott.svg";
import substackLogo from "./logos/substack.svg";
import targetLogo from "./logos/target.svg";
import unitedLogo from "./logos/unitedairlines.svg";
import type { SmartCardKind } from "./types.ts";

const EASY_LOGOS: Partial<Record<SmartCardKind, string>> = {
  drive: driveLogo,
  github: githubLogo,
  linear: linearLogo,
  figma: figmaLogo,
  newsletter: substackLogo,
  order: targetLogo,
  flight: unitedLogo,
  hotel: marriottLogo,
};

export function SmartCardBrandMark({ kind, className }: { kind: SmartCardKind; className?: string }) {
  const src = EASY_LOGOS[kind];
  if (!src) return null;
  return <img className={className} src={src} alt="" width={16} height={16} draggable={false} />;
}

export function MonogramMark({ initials, className }: { initials: string; className?: string }) {
  return (
    <span className={className} aria-hidden>
      {initials}
    </span>
  );
}