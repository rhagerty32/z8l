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
  loading ??= import("./threadMotionRuntime").then((mod) => {
    runtime = mod;
    mod.installExpandMotion();
    return mod;
  });
  return loading;
}

if (typeof window !== "undefined") void loadThreadMotion();

const hot = (import.meta as ImportMeta & { hot?: { accept: (dep: string, cb: () => void) => void } }).hot;
if (hot) {
  hot.accept("./threadMotionRuntime", () => {
    runtime?.uninstallExpandMotion();
    runtime = null;
    loading = null;
    void loadThreadMotion();
  });
}

export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
