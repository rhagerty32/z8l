/** Web Animations helper for the inline viewer. */

type Animatable = {
  animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => Pick<Animation, "finished" | "cancel">;
};

const SKIP_END = new Set(["offset", "easing", "composite"]);

/** Write the last keyframe onto the element so cancelling the fill does not restore the start. */
function pinEndState(el: Element, keyframes: Keyframe[]) {
  const end = keyframes[keyframes.length - 1];
  if (!end || typeof end !== "object" || Array.isArray(end)) return;
  if (!("style" in el)) return;
  const style = (el as HTMLElement).style;
  if (!style?.setProperty) return;
  for (const [prop, value] of Object.entries(end)) {
    if (value == null || SKIP_END.has(prop)) continue;
    const name = prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
    style.setProperty(name, String(value));
  }
}

/**
 * Runs one animation with fill "both" so nothing flashes between frames, then cancels it once it
 * finishes so no finished fill is left holding styles on the element. The last keyframe is pinned
 * first: a short fade must not pop back to full opacity while a longer close is still running.
 * Resolves after the cancel.
 */
export function animateOnce(el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
  const target = el as unknown as Animatable;
  if (typeof target.animate !== "function") return Promise.resolve();
  const run = target.animate(keyframes, { fill: "both", ...options });
  const done = () => {
    pinEndState(el, keyframes);
    run.cancel();
  };
  return run.finished.then(done, done);
}
