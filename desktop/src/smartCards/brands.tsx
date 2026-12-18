import driveLogo from "./logos/drive.svg";
import figmaLogo from "./logos/figma.svg";
import geminiLogo from "./logos/gemini.svg";
import githubLogo from "./logos/github.svg";
import linearLogo from "./logos/linear.svg";
import marriottLogo from "./logos/marriott.svg";
import readAiLogo from "./logos/readai.svg";
import substackLogo from "./logos/substack.svg";
import targetLogo from "./logos/target.svg";
import unitedLogo from "./logos/unitedairlines.svg";
import hubspotLogo from "../assets/hubspot.webp";
import type { SmartCardKind } from "./types.ts";

const NOTES_LOGOS: Record<string, string> = {
  Gemini: geminiLogo,
  "Read AI": readAiLogo,
};

/** Product mark for a meeting-notes vendor. Absent vendors keep the letter monogram. */
export function notesVendorLogo(source: string): string | null {
  return NOTES_LOGOS[source] ?? null;
}

/** A product face for a company mailbox, used in place of the letter. */
export function senderProductLogo(email: string): string | undefined {
  const host = email.split("@")[1]?.toLowerCase() ?? "";
  if (host === "hubspot.com" || host.endsWith(".hubspot.com")) return hubspotLogo;
  if (host === "read.ai" || host.endsWith(".read.ai")) return readAiLogo;
  return undefined;
}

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