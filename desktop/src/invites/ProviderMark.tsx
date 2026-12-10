import { CalendarDays, CalendarX2, MapPin } from "lucide-react";
import type { InviteProvider } from "../types";
import meetUrl from "./marks/meet.svg?url";
import teamsUrl from "./marks/teams.svg?url";
import webexUrl from "./marks/webex.svg?url";
import zoomUrl from "./marks/zoom.svg?url";

const MARK: Partial<Record<InviteProvider, { src: string; ratio: number }>> = {
  meet: { src: meetUrl, ratio: 176 / 138 },
  teams: { src: teamsUrl, ratio: 36 / 38 },
  webex: { src: webexUrl, ratio: 55.6 / 40.2 },
  // Zoom's mark is its wordmark: chips and the card header show it instead of the word.
  zoom: { src: zoomUrl, ratio: 90.6 / 20.6 },
};

/** True when the mark already says the provider's name (Zoom's wordmark). */
export function markIsWordmark(provider: InviteProvider): boolean {
  return provider === "zoom";
}

/** Official provider marks (as files, so their gradient ids never clash between rows). */
export function ProviderMark({ provider, size = 14, canceled = false }: { provider: InviteProvider; size?: number; canceled?: boolean }) {
  if (canceled) return <CalendarX2 className="inv-mark is-icon" width={size} height={size} strokeWidth={1.8} aria-hidden />;
  const mark = MARK[provider];
  if (mark) {
    const height = provider === "zoom" ? Math.round(size * 0.72) : size;
    return (
      <img
        className={`inv-mark is-${provider}`}
        src={mark.src}
        width={Math.round(height * mark.ratio)}
        height={height}
        alt=""
        aria-hidden
        draggable={false}
      />
    );
  }
  const Icon = provider === "inPerson" ? MapPin : CalendarDays;
  return <Icon className="inv-mark is-icon" width={size} height={size} strokeWidth={1.8} aria-hidden />;
}
