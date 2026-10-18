import { PANEL_LAYOUT, clamp } from "./panelLayout.ts";

export const THREAD_LAYOUT = {
  minPane: PANEL_LAYOUT.threadMin,
  gutter: 8,
  hysteresis: 28,
  band: 0.22,
  edge: 1 / 3,
  pairMinWidth: PANEL_LAYOUT.threadMin * 2,
  wideMinWidth: 900,
  dragThreshold: 5,
} as const;

export type LayoutKind = "row" | "row3" | "stack" | "grid";
export type StackEdge = "top" | "bottom";

export type ThreadLayout = {
  kind: LayoutKind;
  ids: string[];
  stack?: StackEdge;
};

export type LayoutRatios = {
  col0: number;
  col1: number;
  row: number;
};

export const DEFAULT_RATIOS: LayoutRatios = {
  col0: 0.5,
  col1: 1 / 3,
  row: 0.5,
};

export type PlaceZone =
  | { type: "row"; side: "left" | "right" }
  | { type: "row3"; slot: "start" | "mid" | "end" }
  | { type: "stack"; edge: StackEdge }
  | { type: "grid" }
  | { type: "swap"; targetID: string }
  | { type: "eject" };

export function zoneKey(zone: PlaceZone | null): string {
  if (!zone) return "none";
  if (zone.type === "row") return zone.side === "left" ? "row-left" : "row-right";
  if (zone.type === "row3") return `row3-${zone.slot}`;
  if (zone.type === "stack") return zone.edge === "top" ? "stack-top" : "stack-bottom";
  if (zone.type === "swap") return "swap";
  return zone.type;
}

export function overlayLabel(zone: PlaceZone | null): string {
  if (!zone) return "";
  if (zone.type === "row") return zone.side === "left" ? "Add left split" : "Add right split";
  if (zone.type === "row3") {
    if (zone.slot === "mid") return "Insert in the middle";
    return "Three across";
  }
  if (zone.type === "stack") return zone.edge === "top" ? "Full width on top" : "Full width below";
  if (zone.type === "grid") return "Add to grid";
  if (zone.type === "swap") return "Swap";
  return "Return to inbox";
}

export function isMultiLayout(layout: ThreadLayout | null | undefined): boolean {
  return (layout?.ids.length ?? 0) >= 2;
}

export function layoutHasID(layout: ThreadLayout | null | undefined, id: string): boolean {
  return Boolean(layout?.ids.includes(id));
}

export function splitSlotFor(
  layout: ThreadLayout | null | undefined,
  id: string,
): { kind: LayoutKind; index: number; stack?: StackEdge; label: string } | null {
  if (!isMultiLayout(layout) || !layout) return null;
  const index = layout.ids.indexOf(id);
  if (index < 0) return null;
  return { kind: layout.kind, index, stack: layout.stack, label: splitSlotLabel(layout, index) };
}

export function splitSlotLabel(layout: ThreadLayout, index: number): string {
  if (layout.kind === "row") return index === 0 ? "Left pane" : "Right pane";
  if (layout.kind === "row3") return index === 0 ? "Left pane" : index === 1 ? "Middle pane" : "Right pane";
  if (layout.kind === "stack") {
    if (layout.stack === "bottom") {
      return index === 0 ? "Bottom pane" : index === 1 ? "Top left pane" : "Top right pane";
    }
    return index === 0 ? "Top pane" : index === 1 ? "Bottom left pane" : "Bottom right pane";
  }
  return index === 0
    ? "Top left pane"
    : index === 1
      ? "Top right pane"
      : index === 2
        ? "Bottom left pane"
        : "Bottom right pane";
}

export function uniqueIDs(ids: string[]): string[] {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  return next;
}

export function normalizeLayout(layout: ThreadLayout | null): ThreadLayout | null {
  if (!layout) return null;
  const ids = uniqueIDs(layout.ids);
  if (ids.length < 2) return null;
  if (ids.length === 2) return { kind: "row", ids };
  if (ids.length === 3) {
    if (layout.kind === "stack") return { kind: "stack", ids, stack: layout.stack === "bottom" ? "bottom" : "top" };
    return { kind: "row3", ids };
  }
  return { kind: "grid", ids: ids.slice(0, 4) };
}

export function retainLayout(
  layout: ThreadLayout | null,
  present: (id: string) => boolean,
): ThreadLayout | null {
  if (!layout) return null;
  return normalizeLayout({ ...layout, ids: layout.ids.filter(present) });
}

export function ejectPane(layout: ThreadLayout | null, id: string): ThreadLayout | null {
  if (!layout || !layout.ids.includes(id)) return layout;
  if (layout.kind === "row") return null;
  if (layout.kind === "row3" || layout.kind === "stack") {
    return normalizeLayout({ kind: "row", ids: layout.ids.filter((item) => item !== id) });
  }
  const [tl, tr, bl, br] = layout.ids;
  if (id === tl) return { kind: "stack", ids: [tr, bl, br], stack: "top" };
  if (id === tr) return { kind: "stack", ids: [tl, bl, br], stack: "top" };
  if (id === bl) return { kind: "stack", ids: [br, tl, tr], stack: "bottom" };
  return { kind: "stack", ids: [bl, tl, tr], stack: "bottom" };
}

export function replaceFocused(
  layout: ThreadLayout | null,
  selectedID: string | null,
  nextID: string,
): ThreadLayout | null {
  if (!layout || !selectedID) return layout;
  if (layout.ids.includes(nextID)) return layout;
  return normalizeLayout({
    ...layout,
    ids: layout.ids.map((id) => (id === selectedID ? nextID : id)),
  });
}

export function placePane(
  layout: ThreadLayout | null,
  selectedID: string | null,
  draggedID: string,
  zone: PlaceZone | null,
): { layout: ThreadLayout | null; selectedID: string } | null {
  if (!zone || !draggedID) return null;
  const inLayout = layoutHasID(layout, draggedID);

  if (zone.type === "eject") {
    if (!inLayout || !layout) return null;
    const next = ejectPane(layout, draggedID);
    const selected =
      selectedID === draggedID ? (next?.ids[0] ?? layout.ids.find((id) => id !== draggedID) ?? draggedID) : (selectedID ?? draggedID);
    return { layout: next, selectedID: selected };
  }

  if (zone.type === "swap") {
    if (!layout) return null;
    if (draggedID === zone.targetID) return null;
    if (inLayout) {
      const ids = layout.ids.map((id) => {
        if (id === draggedID) return zone.targetID;
        if (id === zone.targetID) return draggedID;
        return id;
      });
      return { layout: { ...layout, ids }, selectedID: draggedID };
    }
    if (layout.kind === "grid") {
      return {
        layout: { ...layout, ids: layout.ids.map((id) => (id === zone.targetID ? draggedID : id)) },
        selectedID: draggedID,
      };
    }
    return null;
  }

  if (inLayout && layout) return moveExisting(layout, draggedID, zone, selectedID);

  if (zone.type === "row") {
    if (layout || !selectedID || selectedID === draggedID) return null;
    const ids = zone.side === "left" ? [draggedID, selectedID] : [selectedID, draggedID];
    return { layout: { kind: "row", ids }, selectedID: draggedID };
  }

  if (zone.type === "row3") {
    if (!layout || layout.kind !== "row") return null;
    const [a, b] = layout.ids;
    const ids =
      zone.slot === "start" ? [draggedID, a, b] : zone.slot === "end" ? [a, b, draggedID] : [a, draggedID, b];
    return { layout: { kind: "row3", ids }, selectedID: draggedID };
  }

  if (zone.type === "stack") {
    if (!layout || layout.kind !== "row") return null;
    return {
      layout: { kind: "stack", ids: [draggedID, layout.ids[0], layout.ids[1]], stack: zone.edge },
      selectedID: draggedID,
    };
  }

  if (zone.type === "grid") {
    if (!layout || layout.ids.length !== 3) return null;
    if (layout.kind === "row3") {
      return { layout: { kind: "grid", ids: [...layout.ids, draggedID] }, selectedID: draggedID };
    }
    if (layout.stack === "bottom") {
      return {
        layout: { kind: "grid", ids: [layout.ids[1], layout.ids[2], layout.ids[0], draggedID] },
        selectedID: draggedID,
      };
    }
    return {
      layout: { kind: "grid", ids: [layout.ids[0], draggedID, layout.ids[1], layout.ids[2]] },
      selectedID: draggedID,
    };
  }

  return null;
}

function moveExisting(
  layout: ThreadLayout,
  draggedID: string,
  zone: PlaceZone,
  selectedID: string | null,
): { layout: ThreadLayout | null; selectedID: string } | null {
  if (zone.type === "stack") {
    const others = layout.ids.filter((id) => id !== draggedID);
    if (others.length !== 2) return null;
    return {
      layout: { kind: "stack", ids: [draggedID, others[0], others[1]], stack: zone.edge },
      selectedID: draggedID,
    };
  }
  if (zone.type === "row3" && (layout.kind === "row3" || layout.kind === "stack")) {
    const others = layout.ids.filter((id) => id !== draggedID);
    if (others.length !== 2) return null;
    const ids =
      zone.slot === "start"
        ? [draggedID, others[0], others[1]]
        : zone.slot === "end"
          ? [others[0], others[1], draggedID]
          : [others[0], draggedID, others[1]];
    return { layout: { kind: "row3", ids }, selectedID: draggedID };
  }
  if (zone.type === "row" && layout.kind === "row") {
    const other = layout.ids.find((id) => id !== draggedID);
    if (!other) return null;
    const ids = zone.side === "left" ? [draggedID, other] : [other, draggedID];
    return { layout: { kind: "row", ids }, selectedID: draggedID };
  }
  return selectedID === draggedID ? null : { layout, selectedID: draggedID };
}

export function sameZone(a: PlaceZone | null, b: PlaceZone | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "row" && b.type === "row") return a.side === b.side;
  if (a.type === "row3" && b.type === "row3") return a.slot === b.slot;
  if (a.type === "stack" && b.type === "stack") return a.edge === b.edge;
  if (a.type === "swap" && b.type === "swap") return a.targetID === b.targetID;
  return a.type === b.type;
}

export function zoneFromPoint(
  x: number,
  y: number,
  workspace: { left: number; top: number; width: number; height: number },
  layout: ThreadLayout | null,
  draggedID: string,
  prev: PlaceZone | null,
  extras: {
    list?: { left: number; top: number; width: number; height: number } | null;
    panes?: { id: string; rect: { left: number; top: number; width: number; height: number } }[];
  } = {},
): PlaceZone | null {
  const inLayout = layoutHasID(layout, draggedID);
  if (inLayout && extras.list && contains(extras.list, x, y)) {
    return { type: "eject" };
  }
  if (!contains(workspace, x, y)) return null;

  const pane = extras.panes?.find((item) => contains(item.rect, x, y));
  if (inLayout && layout?.kind === "grid" && pane && pane.id !== draggedID) {
    return { type: "swap", targetID: pane.id };
  }

  if (!layout) {
    if (workspace.width < THREAD_LAYOUT.pairMinWidth) return null;
    return rowZone(x, workspace, prev);
  }

  if (layout.kind === "row") {
    if (inLayout) return rowZone(x, workspace, prev);
    const stacked = stackBand(y, workspace, prev);
    if (stacked) return stacked;
    return row3Zone(x, workspace, prev);
  }

  if (layout.kind === "row3" || layout.kind === "stack") {
    if (inLayout) {
      const stacked = stackBand(y, workspace, prev);
      if (stacked) return stacked;
      return row3Zone(x, workspace, prev);
    }
    if (workspace.width < THREAD_LAYOUT.wideMinWidth && layout.kind === "row3") {
      return keepIf(prev, (zone) => zone.type === "grid");
    }
    return { type: "grid" };
  }

  if (layout.kind === "grid") {
    if (pane && pane.id !== draggedID) return { type: "swap", targetID: pane.id };
    return null;
  }

  return null;
}

function rowZone(
  x: number,
  rect: { left: number; width: number },
  prev: PlaceZone | null,
): PlaceZone {
  const mid = rect.left + rect.width / 2;
  const h = THREAD_LAYOUT.hysteresis;
  if (prev?.type === "row" && prev.side === "left" && x < mid + h) return prev;
  if (prev?.type === "row" && prev.side === "right" && x > mid - h) return prev;
  return { type: "row", side: x < mid ? "left" : "right" };
}

function row3Zone(
  x: number,
  rect: { left: number; width: number },
  prev: PlaceZone | null,
): PlaceZone {
  const rel = (x - rect.left) / rect.width;
  const edge = THREAD_LAYOUT.edge;
  const pad = 0.04;
  if (prev?.type === "row3") {
    if (prev.slot === "start" && rel < edge + pad) return prev;
    if (prev.slot === "end" && rel > 1 - edge - pad) return prev;
    if (prev.slot === "mid" && rel >= edge - pad && rel <= 1 - edge + pad) return prev;
  }
  if (rel < edge) return { type: "row3", slot: "start" };
  if (rel > 1 - edge) return { type: "row3", slot: "end" };
  return { type: "row3", slot: "mid" };
}

function stackBand(
  y: number,
  rect: { top: number; height: number },
  prev: PlaceZone | null,
): PlaceZone | null {
  const rel = (y - rect.top) / rect.height;
  const band = THREAD_LAYOUT.band;
  const pad = 0.04;
  if (prev?.type === "stack" && prev.edge === "top" && rel < band + pad) return prev;
  if (prev?.type === "stack" && prev.edge === "bottom" && rel > 1 - band - pad) return prev;
  if (rel < band) return { type: "stack", edge: "top" };
  if (rel > 1 - band) return { type: "stack", edge: "bottom" };
  return null;
}

function keepIf(prev: PlaceZone | null, match: (zone: PlaceZone) => boolean): PlaceZone | null {
  return prev && match(prev) ? prev : null;
}

function contains(
  rect: { left: number; top: number; width: number; height: number },
  x: number,
  y: number,
): boolean {
  return x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height;
}

export function readLayoutRatios(raw: unknown): LayoutRatios {
  const value = raw && typeof raw === "object" ? (raw as Partial<LayoutRatios>) : {};
  return {
    col0: clampRatio(value.col0, DEFAULT_RATIOS.col0),
    col1: clampRatio(value.col1, DEFAULT_RATIOS.col1),
    row: clampRatio(value.row, DEFAULT_RATIOS.row),
  };
}

function clampRatio(raw: unknown, fallback: number): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return clamp(value, 0.15, 0.7);
}

export function applyLayoutVars(
  kind: LayoutKind | "single",
  ratios: LayoutRatios,
  width: number,
  height: number,
) {
  const min = THREAD_LAYOUT.minPane;
  const gutter = THREAD_LAYOUT.gutter;
  const root = document.documentElement;

  const write = (name: string, value: number) => {
    root.style.setProperty(name, `${Math.max(0.01, Math.round(value * 1000) / 1000)}fr`);
  };

  if (kind === "row3") {
    const usable = Math.max(min * 3, width - gutter * 2);
    const parts = clampThree(ratios.col0, ratios.col1, usable, min);
    write("--split-col-0", parts[0] / usable);
    write("--split-col-1", parts[1] / usable);
    write("--split-col-2", parts[2] / usable);
  } else {
    const usable = Math.max(min * 2, width - gutter);
    const left = clamp(ratios.col0 * usable, min, usable - min);
    write("--split-col-0", left / usable);
    write("--split-col-1", (usable - left) / usable);
    root.style.setProperty("--split-col-0-px", `${Math.round(left)}px`);
    root.style.setProperty("--split-col-1-px", `${Math.round(usable - left)}px`);
    root.style.setProperty("--thread-split", String(Math.round((left / usable) * 1000) / 1000));
    root.style.setProperty("--thread-split-a", `${Math.round((left / usable) * 1000) / 1000}fr`);
    root.style.setProperty("--thread-split-b", `${Math.round(((usable - left) / usable) * 1000) / 1000}fr`);
  }

  if (kind === "stack" || kind === "grid") {
    const usable = Math.max(min * 2, height - gutter);
    const top = clamp(ratios.row * usable, min, usable - min);
    write("--split-row-0", top / usable);
    write("--split-row-1", (usable - top) / usable);
  }
}

function clampThree(col0: number, col1: number, usable: number, min: number): [number, number, number] {
  let a = col0 * usable;
  let b = col1 * usable;
  let c = usable - a - b;
  a = Math.max(min, a);
  b = Math.max(min, b);
  c = Math.max(min, c);
  const sum = a + b + c;
  if (sum === usable) return [a, b, c];
  const scale = usable / sum;
  return [a * scale, b * scale, c * scale];
}

export function paneCount(layout: ThreadLayout | null | undefined): number {
  return layout?.ids.length ?? 1;
}

export function threadReserve(layout: ThreadLayout | null | undefined): number {
  const cols = layout?.kind === "row3" ? 3 : layout?.kind === "grid" || layout?.kind === "row" || layout?.kind === "stack" ? 2 : 1;
  return THREAD_LAYOUT.minPane * cols + THREAD_LAYOUT.gutter * Math.max(0, cols - 1);
}
