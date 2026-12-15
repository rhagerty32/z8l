/** Trackpad pinch arrives as a wheel event with the control key held. */

const MIN_ZOOM = 0.65;
const MAX_ZOOM = 2.5;

export function nextGridZoom(current: number, deltaY: number, deltaMode: number): number {
  const lines = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const next = current * Math.exp(-lines * 0.008);
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
}

export function installGridPinch(): () => void {
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const scroll = target.closest(".z8l-grid-scroll, .z8l-grid-stage-scroll");
    if (!(scroll instanceof HTMLElement)) return;
    const table = scroll.querySelector("table.z8l-grid");
    if (!(table instanceof HTMLElement)) return;
    event.preventDefault();
    const current = Number(table.dataset.zoom || "1") || 1;
    const next = nextGridZoom(current, event.deltaY, event.deltaMode);
    if (next === current) return;
    const rect = scroll.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const contentX = (scroll.scrollLeft + x) / current;
    const contentY = (scroll.scrollTop + y) / current;
    table.style.zoom = String(next);
    table.dataset.zoom = String(next);
    scroll.scrollLeft = contentX * next - x;
    scroll.scrollTop = contentY * next - y;
  };
  window.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => window.removeEventListener("wheel", onWheel, { capture: true });
}
