import { useSyncExternalStore } from "react";

/**
 * Dev-only live-typing simulation (Settings › Labs, dev builds only).
 *
 * One click fakes up to two opted-in typists in the open thread so Ryan can
 * see group ghosts, icon states, and pause without a second person. The
 * fake peers are injected into the local typing snapshot with correct pair
 * rooms, so the real gating/render path runs; they are labeled
 * "(simulated)", nothing is broadcast for them, and the sender side never
 * streams a real draft to a simulated peer. Turn it off in Labs; it also
 * clears when the thread changes. This module is inert unless a dev-gated
 * caller flips it on.
 */

let simulated = false;
const listeners = new Set<() => void>();

export function setTypingSimulation(on: boolean): void {
  if (simulated === on) return;
  simulated = on;
  for (const listener of listeners) listener();
}

export function typingSimulationOn(): boolean {
  return simulated;
}

export function useTypingSimulation(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => simulated,
    () => false,
  );
}

/**
 * Which participants to fake: Dean and Cooper first when they are in the
 * thread (Ryan's usual test partners), otherwise the first other
 * participants. At most two, so a group shows multiple simultaneous ghosts.
 */
export function simulatedPeerEmails(
  otherParticipants: string[],
  nameForEmail: (email: string) => string,
): string[] {
  const preferred = ["dean", "cooper"];
  const ranked = [...otherParticipants].sort((a, b) => {
    const rank = (email: string) => {
      const name = nameForEmail(email).toLowerCase();
      const at = preferred.findIndex((want) => name.startsWith(want) || email.startsWith(`${want}@`));
      return at === -1 ? preferred.length : at;
    };
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  return ranked.slice(0, 2);
}

/** Rich-text frames each simulated typist writes, then holds, then clears. */
export const SIMULATED_FRAMES: string[][] = [
  [
    "<div>Hey —</div>",
    "<div>Hey — <strong>simulated</strong> typist here.</div>",
    "<div>Hey — <strong>simulated</strong> typist here.</div><div>Testing <em>group live typing</em>…</div>",
    "<div>Hey — <strong>simulated</strong> typist here.</div><div>Testing <em>group live typing</em> with formatting,</div><div>and a second line.</div>",
  ],
  [
    "<div>Second typist joining…</div>",
    "<div>Second typist joining…</div><ul><li>rich text</li></ul>",
    "<div>Second typist joining…</div><ul><li>rich text</li><li>lists and <a href=\"https://example.com\">links</a></li></ul>",
  ],
];

/** Frame for a typist at a tick: writes, holds a few ticks, clears, repeats. */
export function simulatedFrame(typistIndex: number, tick: number): string {
  return simulatedStreamFrame(typistIndex, tick).html;
}

/** Frame plus sent flag: after writing, the typist "sends" and the ghost holds. */
export function simulatedStreamFrame(
  typistIndex: number,
  tick: number,
): { html: string; sent: boolean } {
  const frames = SIMULATED_FRAMES[typistIndex % SIMULATED_FRAMES.length]!;
  const offset = typistIndex * 2;
  const cycle = frames.length + 6;
  const at = (tick + offset) % cycle;
  if (at < frames.length) return { html: frames[at]!, sent: false };
  if (at < frames.length + 4) return { html: frames[frames.length - 1]!, sent: at >= frames.length + 2 };
  return { html: "", sent: false };
}
