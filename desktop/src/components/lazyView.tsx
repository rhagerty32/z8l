import { lazy, Suspense, type ComponentType, type JSX, type ReactNode } from "react";

type PropsOf<C> = C extends (props: infer P) => ReactNode ? P : never;

export type LazyView<P> = ((props: P) => JSX.Element) & {
  /** Fetch the chunk ahead of first use, such as while the app is idle. */
  preload: () => Promise<unknown>;
};

/**
 * Code-split one named export of a module. The chunk loads on first render, or earlier
 * through `preload`. Once it has arrived the component renders directly, so a later
 * mount does not flash the Suspense fallback.
 *
 *   const SettingsModal = lazyView(() => import("./SettingsModal"), "SettingsModal");
 */
export function lazyView<M extends Record<string, unknown>, K extends keyof M & string>(
  load: () => Promise<M>,
  name: K,
  fallback: ReactNode = null,
): LazyView<PropsOf<M[K]>> {
  type P = PropsOf<M[K]>;
  let ready: ComponentType<P> | null = null;
  let pending: Promise<unknown> | null = null;
  const preload = () => {
    pending ??= load()
      .then((module) => {
        ready = module[name] as unknown as ComponentType<P>;
      })
      .catch((error: unknown) => {
        // A failed fetch must not stick. The next render, or Try again, loads it fresh.
        pending = null;
        throw error;
      });
    return pending;
  };
  // The tree stays Suspense + lazy so a parent re-render never remounts the view. When
  // `preload` has already won, hand lazy a synchronous thenable so the first render
  // resolves in place instead of committing the fallback for a frame.
  const Lazy = lazy<ComponentType<P>>(() => {
    if (ready) {
      const component = ready;
      return { then: (resolve: (value: { default: ComponentType<P> }) => void) => resolve({ default: component }) } as Promise<{
        default: ComponentType<P>;
      }>;
    }
    return preload().then(() => ({ default: ready as ComponentType<P> }));
  });
  const View = ((props: P) => (
    <Suspense fallback={fallback}>
      <Lazy {...(props as JSX.IntrinsicAttributes & P & object)} />
    </Suspense>
  )) as LazyView<P>;
  View.preload = preload;
  return View;
}
