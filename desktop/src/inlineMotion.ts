/** Web Animations helper for the inline viewer. */

type Animatable = {
  animate?: (keyframes: Keyframe[], options: KeyframeAnimationOptions) => Pick<Animation, "finished" | "cancel">;
};

/**
 * Runs one animation with fill "both" so nothing flashes between frames, then cancels it once it
 * finishes so no finished fill is left holding styles on the element. Resolves after the cancel.
 * Callers that end hidden (closing) hide or remove the element in the same task, before a paint.
 */
export function animateOnce(el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
  const target = el as unknown as Animatable;
  if (typeof target.animate !== "function") return Promise.resolve();
  const run = target.animate(keyframes, { fill: "both", ...options });
  const done = () => {
    run.cancel();
  };
  return run.finished.then(done, done);
}
