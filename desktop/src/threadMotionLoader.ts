/**
 * Thread motion is decoration, so it loads after the thread is up. Until it lands, changes are
 * instant; nothing animates on a first render anyway.
 */
export type ThreadMotionRuntime = typeof import("./threadMotionRuntime");

let runtime: ThreadMotionRuntime | null = null;
let loading: Promise<ThreadMotionRuntime> | null = null;

export function threadMotionRuntime(): ThreadMotionRuntime | null {
  return runtime;
}

export function loadThreadMotion(): Promise<ThreadMotionRuntime> {
  loading ??= import("./threadMotionRuntime").then((mod) => (runtime = mod));
  return loading;
}

export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
