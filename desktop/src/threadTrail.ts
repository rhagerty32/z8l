/**
 * Threads the user opened, newest at the end. The mouse back and forward buttons walk this
 * anywhere in the app, including from one thread straight to the previous one.
 */

export type ThreadTrail = { back: string[]; forward: string[] };

const LIMIT = 50;

export function emptyThreadTrail(): ThreadTrail {
  return { back: [], forward: [] };
}

/** `from` is the thread that was open. Opening the same thread again does not grow the trail. */
export function rememberThread(trail: ThreadTrail, from: string | null, to: string): ThreadTrail {
  if (!from || from === to) return trail;
  const back = [...trail.back, from];
  if (back.length > LIMIT) back.splice(0, back.length - LIMIT);
  return { back, forward: [] };
}

export function stepThreadBack(trail: ThreadTrail, current: string | null): { trail: ThreadTrail; id: string } | null {
  if (trail.back.length === 0) return null;
  const back = trail.back.slice(0, -1);
  const id = trail.back[trail.back.length - 1]!;
  const forward = current && current !== id ? [...trail.forward, current] : trail.forward;
  return { trail: { back, forward }, id };
}

export function stepThreadForward(trail: ThreadTrail, current: string | null): { trail: ThreadTrail; id: string } | null {
  if (trail.forward.length === 0) return null;
  const forward = trail.forward.slice(0, -1);
  const id = trail.forward[trail.forward.length - 1]!;
  const back = current && current !== id ? [...trail.back, current] : trail.back;
  return { trail: { back, forward }, id };
}

let trail = emptyThreadTrail();
let applying = false;
let readCurrent: () => string | null = () => null;
let openThread: (id: string) => void = () => {};

/** The store registers these once it exists, so this file does not import the store. */
export function bindThreadTrail(read: () => string | null, open: (id: string) => void): void {
  readCurrent = read;
  openThread = open;
}

export function noteThreadVisit(from: string | null, to: string): void {
  if (applying) return;
  trail = rememberThread(trail, from, to);
}

export function resetThreadTrailForTests(): void {
  trail = emptyThreadTrail();
  applying = false;
}

function go(step: { trail: ThreadTrail; id: string } | null): boolean {
  if (!step) return false;
  trail = step.trail;
  applying = true;
  try {
    openThread(step.id);
  } finally {
    applying = false;
  }
  return true;
}

export function goThreadBack(): boolean {
  return go(stepThreadBack(trail, readCurrent()));
}

export function goThreadForward(): boolean {
  return go(stepThreadForward(trail, readCurrent()));
}

/** Capture the mouse back and forward buttons before the window treats them as browser history. */
export function installThreadTrail(onBackMissed?: () => void): () => void {
  let lastAct = 0;
  const down = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
  };
  const up = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    const now = Date.now();
    if (now - lastAct < 50) return;
    lastAct = now;
    if (event.button === 3) {
      if (!goThreadBack()) onBackMissed?.();
    } else {
      goThreadForward();
    }
  };
  window.addEventListener("mousedown", down, true);
  window.addEventListener("mouseup", up, true);
  window.addEventListener("auxclick", up, true);
  return () => {
    window.removeEventListener("mousedown", down, true);
    window.removeEventListener("mouseup", up, true);
    window.removeEventListener("auxclick", up, true);
  };
}
