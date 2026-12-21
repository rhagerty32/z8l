/**
 * Holding the next/previous conversation key (J/K by default, or ↑/↓ in the list) keeps moving
 * through threads. The OS decides when repeats start and how fast they arrive, which on a fast
 * repeat setting flies past threads faster than the list can paint them. This gate caps accepted
 * repeats at one move per HOLD_REPEAT_MS. A fresh press is never throttled, so deliberate taps
 * stay one-for-one, and the most recent direction wins if both keys end up held at once.
 */
export const HOLD_REPEAT_MS = 50;

let lastDirection: 1 | -1 | null = null;
let lastAcceptedAt = Number.NEGATIVE_INFINITY;

/**
 * Whether this keydown should move the selection. Pass the event's `repeat` flag: the first
 * press of a hold always moves, repeats move only once the interval since the last accepted
 * move has elapsed, and a repeat in the other direction never moves (that key was superseded
 * by a fresher press).
 */
export function acceptNavRepeat(direction: 1 | -1, repeat: boolean, now = Date.now()): boolean {
  if (!repeat) {
    lastDirection = direction;
    lastAcceptedAt = now;
    return true;
  }
  if (direction !== lastDirection) return false;
  if (now - lastAcceptedAt < HOLD_REPEAT_MS) return false;
  lastAcceptedAt = now;
  return true;
}

export function resetNavRepeat() {
  lastDirection = null;
  lastAcceptedAt = Number.NEGATIVE_INFINITY;
}
