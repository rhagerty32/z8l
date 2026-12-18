import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  IMAGE_RESIZE_HANDLES,
  IMAGE_RESIZE_MIN,
  applyComposerImageSize,
  resizeImageBox,
  visibleImageBox,
  type ImageResizeHandle,
} from "../composerImageResize";

const CURSOR: Record<ImageResizeHandle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};

const LABEL: Record<ImageResizeHandle, string> = {
  nw: "Resize from the top left",
  n: "Resize from the top",
  ne: "Resize from the top right",
  e: "Resize from the right",
  se: "Resize from the bottom right",
  s: "Resize from the bottom",
  sw: "Resize from the bottom left",
  w: "Resize from the left",
};

type Box = { left: number; top: number; width: number; height: number };

export function ComposerImageFrame({
  editor,
  image,
  limit,
  onLive,
  onHold,
  onCommit,
  onGone,
}: {
  editor: HTMLElement;
  image: HTMLImageElement;
  limit: () => { maxWidth: number; maxHeight: number };
  onLive: () => void;
  onHold: () => void;
  onCommit: (changed: boolean) => void;
  onGone: () => void;
}) {
  const [box, setBox] = useState<Box | null>(null);
  const [dragSize, setDragSize] = useState<{ width: number; height: number } | null>(null);
  const limitRef = useRef(limit);
  const onLiveRef = useRef(onLive);
  const onHoldRef = useRef(onHold);
  const onCommitRef = useRef(onCommit);
  const onGoneRef = useRef(onGone);
  limitRef.current = limit;
  onLiveRef.current = onLive;
  onHoldRef.current = onHold;
  onCommitRef.current = onCommit;
  onGoneRef.current = onGone;
  const dragRef = useRef<{ cleanup: () => void } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      if (!image.isConnected) {
        onGoneRef.current();
        return;
      }
      setBox(visibleImageBox(image.getBoundingClientRect(), editor.getBoundingClientRect()));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(editor);
    observer.observe(image);
    editor.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer.disconnect();
      editor.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [editor, image]);

  useEffect(() => {
    return () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      drag.cleanup();
      onCommitRef.current(false);
    };
  }, []);

  if (!box || box.width < 2 || box.height < 2) return null;

  const startDrag = (event: ReactPointerEvent, handle: ImageResizeHandle) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = image.getBoundingClientRect();
    if (start.width < 2 || start.height < 2) return;
    const origin = { x: event.clientX, y: event.clientY, width: start.width, height: start.height };
    const widthBefore = image.getAttribute("width");
    const heightBefore = image.getAttribute("height");
    onHoldRef.current();
    const previousCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = CURSOR[handle];
    let changed = false;
    const move = (ev: PointerEvent) => {
      const cap = limitRef.current();
      const next = resizeImageBox({
        width: origin.width,
        height: origin.height,
        handle,
        dx: ev.clientX - origin.x,
        dy: ev.clientY - origin.y,
        min: IMAGE_RESIZE_MIN,
        maxWidth: cap.maxWidth,
        maxHeight: cap.maxHeight,
      });
      applyComposerImageSize(image, next.width, next.height);
      changed = image.getAttribute("width") !== widthBefore || image.getAttribute("height") !== heightBefore;
      onLiveRef.current();
      setBox(visibleImageBox(image.getBoundingClientRect(), editor.getBoundingClientRect()));
      setDragSize(next);
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      document.documentElement.style.cursor = previousCursor;
      dragRef.current = null;
      setDragSize(null);
      onCommitRef.current(changed);
    };
    dragRef.current = {
      cleanup: () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        document.documentElement.style.cursor = previousCursor;
        setDragSize(null);
      },
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  const shown = dragSize ?? { width: Math.round(box.width), height: Math.round(box.height) };

  return createPortal(
    <div
      className="composer-img-frame"
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
    >
      {IMAGE_RESIZE_HANDLES.map((handle) => (
        <div
          key={handle}
          className={`composer-img-handle is-${handle}`}
          role="button"
          tabIndex={-1}
          aria-label={LABEL[handle]}
          style={{ cursor: CURSOR[handle] }}
          onPointerDown={(event) => startDrag(event, handle)}
        />
      ))}
      {dragSize ? (
        <span className="composer-img-size">
          {shown.width} × {shown.height}
        </span>
      ) : null}
    </div>,
    document.body,
  );
}
