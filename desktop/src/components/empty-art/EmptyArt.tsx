import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { EMPTY_ART_LOADERS, type EmptyArtName } from "./emptyArtLoaders";

export type EmptyArtEntrance =
  /** Play the entrance the first time this state is shown in the session, then mount at rest. Default. */
  | "once"
  /** Play it on every mount. */
  | "always"
  /** Never play it. Mount at rest. */
  | "never";

export type EmptyArtProps = {
  name: EmptyArtName;
  /** Master switch. false mounts the finished drawing: no entrance, no loop, no hover reverse. Default true. */
  animate?: boolean;
  /** Idle loop, for the states that have one. Starts after the entrance. Default false. */
  loop?: boolean;
  /** Hover plays the entrance backward, leaving plays it forward again, interruptible any time. Default false. */
  hoverReverse?: boolean;
  /** What counts as hovering: the drawing itself (default) or the whole `.empty-state` block. */
  hoverScope?: "art" | "state";
  entrance?: EmptyArtEntrance;
  /** Wait before the entrance starts, so the surface can settle. Hover reverse is not delayed. */
  entranceDelay?: number;
  className?: string;
  style?: CSSProperties;
};

/** Names already shown this session (module scope, so it survives remounts but not a reload). */
const shown = new Set<EmptyArtName>();
const cache = new Map<EmptyArtName, string>();

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/**
 * Isometric empty-state art. The drawing is one inline SVG whose parts are `<g data-part>` groups.
 * All motion is plain CSS (css/empty-art.css) driven by one registered property, --p, that the
 * wrapper transitions between 0 and 1. React only flips `data-in`:
 *   data-in="true"  -> --p goes 0 to 1 (entrance, or leaving after a hover)
 *   data-glide + data-in="false" -> --p eases back to 0.5 (hover reverse, halfway)
 */
export function EmptyArt({
  name,
  animate = true,
  loop = false,
  hoverReverse = false,
  hoverScope = "art",
  entrance = "once",
  entranceDelay = 0,
  className,
  style,
}: EmptyArtProps) {
  const reduced = usePrefersReducedMotion();
  const live = animate && !reduced;
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const ref = useRef<HTMLSpanElement>(null);
  const [markup, setMarkup] = useState<string | null>(() => cache.get(name) ?? null);

  // Decided once per mount: does this mount play the entrance?
  const plays = useRef<boolean | null>(null);
  if (plays.current === null) {
    plays.current = live && (entrance === "always" || (entrance === "once" && !shown.has(name)));
  }
  const [isIn, setIsIn] = useState(!plays.current);
  const [rest, setRest] = useState(!plays.current);
  const [instant, setInstant] = useState(!plays.current);
  const [hidden, setHidden] = useState(false);
  const [glide, setGlide] = useState(false);
  const hovered = useRef(false);

  useEffect(() => {
    let current = true;
    const hit = cache.get(name);
    if (hit) setMarkup(hit);
    else {
      setMarkup(null);
      void EMPTY_ART_LOADERS[name]().then((module) => {
        cache.set(name, module.default);
        if (current) setMarkup(module.default);
      });
    }
    return () => {
      current = false;
    };
  }, [name]);

  // Entrance: one painted frame at --p: 0, then an optional delay, then flip to 1 so the transition runs.
  // `shown` is recorded when the entrance actually starts. StrictMode remounts before that, and
  // cleaning up early must not mark the state as already played.
  useEffect(() => {
    if (!markup) return;
    if (!plays.current) {
      shown.add(name);
      const id = requestAnimationFrame(() => setInstant(false)); // re-enable transitions for hover
      return () => cancelAnimationFrame(id);
    }
    let second = 0;
    let timer = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          shown.add(name);
          if (!hovered.current) setIsIn(true);
        }, entranceDelay);
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      window.clearTimeout(timer);
    };
  }, [markup, name, entranceDelay]);

  // Hover reverse. Pointer events, mouse only: touch has no hover.
  useEffect(() => {
    if (!hoverReverse || !live) return;
    const node = ref.current;
    const target = hoverScope === "state" ? (node?.closest<HTMLElement>(".empty-state") ?? node) : node;
    if (!target) return;
    const enter = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      hovered.current = true;
      setGlide(true);
      setIsIn(false);
    };
    const leave = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      hovered.current = false;
      setGlide(true);
      setIsIn(true);
    };
    target.addEventListener("pointerenter", enter);
    target.addEventListener("pointerleave", leave);
    return () => {
      target.removeEventListener("pointerenter", enter);
      target.removeEventListener("pointerleave", leave);
      setIsIn(true);
    };
  }, [hoverReverse, hoverScope, live, markup]);

  // Loops stop while the window is hidden.
  useEffect(() => {
    if (!loop) return;
    const sync = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [loop]);

  // A safety net in case the transitionend never arrives (tab throttled, element hidden).
  useEffect(() => {
    if (!plays.current || !isIn || rest) return;
    const id = window.setTimeout(() => setRest(true), 1000);
    return () => window.clearTimeout(id);
  }, [isIn, rest]);

  const svg = markup ? markup.replaceAll("z8l-es-", `z8l-es-${uid}-`) : null;
  return (
    <span
      ref={ref}
      className={["es-art", "empty-state-art", className ?? ""].filter(Boolean).join(" ")}
      style={style}
      data-art={name}
      data-in={String(isIn)}
      data-glide={glide ? "" : undefined}
      data-rest={rest ? "true" : undefined}
      data-instant={instant ? "" : undefined}
      data-loop={live && loop ? "on" : "off"}
      data-paused={hidden ? "" : undefined}
      aria-hidden
      onTransitionEnd={(event) => {
        if (event.target !== event.currentTarget || event.propertyName !== "--p") return;
        if (isIn) {
          setRest(true);
          setGlide(false);
        }
      }}
      // eslint-disable-next-line react/no-danger -- generated, trusted markup from this repo
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}

/** The illustration used on a real empty surface: entrance after 0.4s, idle loop, hover reverses it. */
export function EmptyIllustration({
  name,
  hoverScope = "state",
}: {
  name: EmptyArtName;
  hoverScope?: "art" | "state";
}) {
  return <EmptyArt key={name} name={name} loop hoverReverse hoverScope={hoverScope} entranceDelay={400} />;
}
