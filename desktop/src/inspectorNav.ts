/** Keyboard movement inside the inspector. */

export type InspectorCommand =
  | { type: "move"; index: number }
  | { type: "open"; index: number }
  | { type: "back" }
  | { type: "noop" };

type KeyInput = {
  key: string;
  shift?: boolean;
  meta?: boolean;
  alt?: boolean;
  ctrl?: boolean;
};

function shiftedMove(key: string): boolean {
  return (
    key === "j" ||
    key === "J" ||
    key === "k" ||
    key === "K" ||
    key === "ArrowDown" ||
    key === "ArrowUp" ||
    key === "ArrowLeft" ||
    key === "ArrowRight"
  );
}

function wrap(count: number, index: number): number {
  return ((index % count) + count) % count;
}

/**
 * Keys the inspector owns while it is focused.
 * J and K match ↓ and ↑. ↵ and Space run the focused row. ⎋ leaves.
 * Shifted movement is swallowed so it does not fall through to the thread list.
 */
export function inspectorKeyAction(
  count: number,
  current: number,
  input: KeyInput,
): { handled: boolean; command: InspectorCommand } {
  const key = input.key;
  if (input.meta || input.alt || input.ctrl) return { handled: false, command: { type: "noop" } };
  if (key === "Escape") return { handled: true, command: { type: "back" } };
  if (input.shift && shiftedMove(key)) return { handled: true, command: { type: "noop" } };

  const idle = { handled: true, command: { type: "noop" as const } };
  const move = (index: number) => {
    if (count <= 0) return idle;
    return { handled: true, command: { type: "move" as const, index: wrap(count, index) } };
  };

  if (key === "ArrowDown" || key === "j" || key === "J" || key === "ArrowRight") {
    return move(current < 0 ? 0 : current + 1);
  }
  if (key === "ArrowUp" || key === "k" || key === "K" || key === "ArrowLeft") {
    return move(current < 0 ? count - 1 : current - 1);
  }
  if (key === "Home") return move(0);
  if (key === "End") return move(Math.max(count - 1, 0));
  if (key === "Tab") {
    if (count <= 0) return { handled: false, command: { type: "noop" } };
    const delta = input.shift ? -1 : 1;
    return move(current < 0 ? (input.shift ? count - 1 : 0) : current + delta);
  }
  if (key === "Enter" || key === " ") {
    if (count <= 0) return idle;
    const index = current < 0 ? 0 : current;
    return { handled: true, command: { type: "open", index } };
  }
  return { handled: false, command: { type: "noop" } };
}
