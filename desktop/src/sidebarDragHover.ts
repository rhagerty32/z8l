/** A thread drag tells the sidebar where the pointer is, so a closed sidebar can peek open. */

export type SidebarDragPoint = { x: number; y: number };

type Handler = (point: SidebarDragPoint) => void;

let handler: Handler | null = null;

export function bindSidebarDragHover(next: Handler) {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

export function notifySidebarDragHover(point: SidebarDragPoint) {
  handler?.(point);
}
