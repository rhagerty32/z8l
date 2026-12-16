/** Where focus sits when the recipient block considers closing. */
export type RecipientFocus = "header" | "typeahead" | "menu" | "outside";

/**
 * The block closes only after a real click away.
 * A people-list gesture and a chip drag keep it open.
 */
export function recipientHeaderShouldClose(input: {
  held: boolean;
  dragging: boolean;
  focus: RecipientFocus;
}): boolean {
  if (input.held || input.dragging) return false;
  return input.focus === "outside";
}

let holds = 0;

/** True while a people-list press is still finishing. */
export function overlayPointerHeld(): boolean {
  return holds > 0;
}

/**
 * Own the rest of this press.
 * The list stays up through click, so the press cannot fall through and close the recipient block.
 * `onDone` runs once, after that click or after a short fallback.
 */
export function beginOverlayGesture(onDone: () => void): void {
  holds += 1;
  let ended = false;
  let fallback = 0;

  const finish = () => {
    if (ended) return;
    ended = true;
    window.clearTimeout(fallback);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("mouseup", onMouseUp, true);
    window.removeEventListener("click", onClick, true);
    try {
      onDone();
    } finally {
      window.setTimeout(() => {
        holds = Math.max(0, holds - 1);
      }, 0);
    }
  };

  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const onPointerUp = (event: Event) => {
    swallow(event);
    fallback = window.setTimeout(finish, 80);
  };

  const onMouseUp = (event: Event) => {
    swallow(event);
  };

  const onClick = (event: Event) => {
    swallow(event);
    finish();
  };

  const onCancel = () => {
    finish();
  };

  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("mouseup", onMouseUp, true);
  window.addEventListener("click", onClick, true);
}
