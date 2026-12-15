import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { lazyView } from "./lazyView";

/** The viewer chrome lives with the attachment viewer's chunk, so none of it loads at startup. */
const InlineImageViewer = lazyView(() => import("./InlineImageViewer"), "InlineImageViewer");

type DomModule = typeof import("../inlineImageDom");
let domModule: DomModule | null = null;
let domLoading: Promise<DomModule> | null = null;
/** The markup code loads the first time a message body has a picture, not with the app. */
function loadDom(): Promise<DomModule> {
  domLoading ??= import("../inlineImageDom").then(
    (mod) => (domModule = mod),
    (error: unknown) => {
      domLoading = null;
      throw error;
    },
  );
  return domLoading;
}

export function preloadInlineImageViewer(): Promise<unknown> {
  return Promise.all([InlineImageViewer.preload(), loadDom()]);
}

/**
 * Inline image zoom for one message body. Marks up the openable pictures after every render of the
 * HTML, keeps them in step with their rendered size, and opens the viewer on the clicked one. The
 * pager covers this message's openable pictures, in DOM order.
 */
export function useInlineImageZoom(
  rootRef: RefObject<HTMLElement | null>,
  html: string,
  sender: string,
  sentAt: string | undefined,
) {
  const [open, setOpen] = useState<{ index: number; wrappers: HTMLElement[] } | null>(null);
  const senderRef = useRef(sender);
  senderRef.current = sender;

  const openAt = useCallback((wrapper: HTMLElement) => {
    const root = rootRef.current;
    if (!root || !domModule) return;
    const wrappers = domModule.openableWrappers(root);
    const index = wrappers.indexOf(wrapper);
    if (index < 0) return;
    void InlineImageViewer.preload().catch(() => {});
    setOpen({ index, wrappers });
  }, [rootRef]);

  const [domReady, setDomReady] = useState(() => domModule !== null);
  const hasImages = html.includes("<img");
  useEffect(() => {
    if (!hasImages || domReady) return;
    let live = true;
    void loadDom().then(
      () => live && setDomReady(true),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [hasImages, domReady]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const dom = domModule;
    if (!root || !dom || !hasImages || !domReady) return;
    const { clickIntent, keyIntent, markBroken, retryBroken, syncInlineImages } = dom;
    let frame = 0;
    const sync = () => {
      frame = 0;
      syncInlineImages(root, senderRef.current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };
    sync();
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLImageElement) schedule();
    };
    const onError = (event: Event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement) || !root.contains(img)) return;
      if (img.naturalWidth > 0) return;
      markBroken(img);
      schedule();
    };
    const onClick = (event: MouseEvent) => {
      const intent = clickIntent(event.target, event.altKey);
      if (!intent) return;
      event.preventDefault();
      event.stopPropagation();
      if (intent.kind === "retry") {
        retryBroken(intent.tile);
        schedule();
        return;
      }
      openAt(intent.wrapper);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || event.metaKey || event.ctrlKey) return;
      const wrapper = keyIntent(event.target, event.key, event.altKey);
      if (!wrapper) return;
      event.preventDefault();
      event.stopPropagation();
      openAt(wrapper);
    };
    // Option on a linked picture shows the zoom cursor, so the pointer says what a click will do.
    const onModifier = (event: KeyboardEvent) => {
      root.classList.toggle("is-alt-down", event.altKey);
    };
    const onBlur = () => root.classList.remove("is-alt-down");
    root.addEventListener("load", onLoad, true);
    root.addEventListener("error", onError, true);
    root.addEventListener("click", onClick);
    root.addEventListener("keydown", onKeyDown);
    window.addEventListener("keydown", onModifier, true);
    window.addEventListener("keyup", onModifier, true);
    window.addEventListener("blur", onBlur);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(schedule);
      observer.observe(root);
    }
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      root.removeEventListener("load", onLoad, true);
      root.removeEventListener("error", onError, true);
      root.removeEventListener("click", onClick);
      root.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keydown", onModifier, true);
      window.removeEventListener("keyup", onModifier, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [rootRef, html, openAt, hasImages, domReady]);

  // New HTML means new pictures. A viewer pointing at the old ones closes.
  useEffect(() => {
    setOpen(null);
  }, [html]);

  if (!open) return null;
  return (
    <InlineImageViewer
      wrappers={open.wrappers}
      index={open.index}
      sender={sender}
      sentAt={sentAt}
      onIndex={(index) => setOpen((current) => (current ? { ...current, index } : current))}
      onClose={() => setOpen(null)}
    />
  );
}
