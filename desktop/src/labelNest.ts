import {
  canNestLabel,
  joinLabelPath,
  labelParentName,
  labelPath,
  missingAncestorNames,
  nestLabelName,
  renameCascade,
  siblingLabelName,
  type LabelTreeNode,
} from "./labelTree.ts";
import { moveSidebarItem, orderSidebarItems } from "./sidebarOrder.ts";

/** Nest, un-nest, and rename nested Gmail labels. Store cascade rename keeps descendants in sync. */

export const LABEL_DROP_EDGE_RATIO = 0.28;

export type LabelDropHit =
  | { kind: "root"; targetId: null }
  | { kind: "nest"; targetId: string }
  | { kind: "sibling"; targetId: string; edge: "before" | "after" };

export type LabelNestApi = {
  createUserLabel: (name: string) => Promise<unknown>;
  renameUserLabel: (id: string, name: string) => Promise<void>;
  nestUserLabel?: (id: string, nextName: string) => Promise<void>;
};

export function sanitizeCollapsedLabelIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function orderLabelTree<T extends { id: string; name: string }>(
  nodes: readonly LabelTreeNode<T>[],
  savedOrder: readonly string[],
): LabelTreeNode<T>[] {
  const ordered = orderSidebarItems(nodes, savedOrder, (node) => node.label.id);
  return ordered.map((node) => ({
    ...node,
    children: orderLabelTree(node.children, savedOrder),
  }));
}

export function renamedLabelPath(fullName: string, leaf: string): string {
  const nextLeaf = leaf.trim();
  const parent = labelParentName(fullName);
  if (!parent) return nextLeaf;
  return joinLabelPath([...labelPath(parent), nextLeaf]);
}

export function labelRowDropKind(
  top: number,
  height: number,
  clientY: number,
): "before" | "nest" | "after" {
  if (height <= 0) return "nest";
  const y = clientY - top;
  if (y < height * LABEL_DROP_EDGE_RATIO) return "before";
  if (y > height * (1 - LABEL_DROP_EDGE_RATIO)) return "after";
  return "nest";
}

export function labelDropHit(
  rows: readonly { id: string; top: number; height: number }[],
  clientY: number,
  overRoot: boolean,
): LabelDropHit {
  if (overRoot || rows.length === 0) return { kind: "root", targetId: null };
  for (const row of rows) {
    if (clientY >= row.top && clientY <= row.top + row.height) {
      const zone = labelRowDropKind(row.top, row.height, clientY);
      if (zone === "nest") return { kind: "nest", targetId: row.id };
      return { kind: "sibling", targetId: row.id, edge: zone };
    }
  }
  if (clientY < rows[0]!.top) return { kind: "sibling", targetId: rows[0]!.id, edge: "before" };
  const last = rows[rows.length - 1]!;
  return { kind: "sibling", targetId: last.id, edge: "after" };
}

export function destinationParentName(
  hit: LabelDropHit,
  labels: readonly { id: string; name: string }[],
): string | null | undefined {
  if (hit.kind === "root") return null;
  const target = labels.find((label) => label.id === hit.targetId);
  if (!target) return undefined;
  if (hit.kind === "nest") return target.name;
  return labelParentName(target.name);
}

export function nextNameForLabelDrop(
  dragName: string,
  hit: LabelDropHit,
  labels: readonly { id: string; name: string }[],
): string | null {
  if (hit.kind === "root") {
    if (!canNestLabel(dragName, null)) return null;
    return nestLabelName(dragName, null);
  }
  const target = labels.find((label) => label.id === hit.targetId);
  if (!target) return null;
  if (hit.kind === "nest") {
    if (!canNestLabel(dragName, target.name)) return null;
    return nestLabelName(dragName, target.name);
  }
  const parent = labelParentName(target.name);
  if (!canNestLabel(dragName, parent)) return null;
  return siblingLabelName(dragName, target.name);
}

export function siblingIdsForParent<T extends { id: string; name: string }>(
  labels: readonly T[],
  parentName: string | null,
): string[] {
  return labels
    .filter(
      (label) =>
        (labelParentName(label.name)?.toLowerCase() ?? null) === (parentName?.toLowerCase() ?? null),
    )
    .map((label) => label.id);
}

export function siblingDropIndex(
  siblingIds: readonly string[],
  dragId: string,
  targetId: string,
  edge: "before" | "after",
): number {
  if (targetId === dragId) {
    const at = siblingIds.indexOf(dragId);
    return at < 0 ? siblingIds.length : at;
  }
  const without = siblingIds.filter((id) => id !== dragId);
  const targetIndex = without.indexOf(targetId);
  if (targetIndex < 0) return without.length;
  return edge === "before" ? targetIndex : targetIndex + 1;
}

export function replaceIdsInOrder(
  saved: readonly string[],
  previousGroup: readonly string[],
  nextGroup: readonly string[],
  allIds: readonly string[],
): string[] {
  const group = new Set(previousGroup);
  const queue = [...nextGroup];
  const out: string[] = [];
  const seen = new Set<string>();
  const source = saved.length ? saved : [...previousGroup, ...allIds];
  for (const id of source) {
    if (group.has(id)) {
      const next = queue.shift();
      if (next && !seen.has(next)) {
        out.push(next);
        seen.add(next);
      }
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  for (const id of queue) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  for (const id of allIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function labelsForSettingsTree<T extends { id: string; name: string }>(
  labels: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...labels];
  const byName = new Map(labels.map((label) => [label.name.toLowerCase(), label]));
  const keep = new Set<string>();
  for (const label of labels) {
    const hay = `${label.name} ${label.name.replaceAll("/", " › ")}`.toLowerCase();
    if (!hay.includes(needle)) continue;
    keep.add(label.id);
    let parent = labelParentName(label.name);
    while (parent) {
      const ancestor = byName.get(parent.toLowerCase());
      if (ancestor) keep.add(ancestor.id);
      parent = labelParentName(parent);
    }
  }
  return labels.filter((label) => keep.has(label.id));
}

function nameTaken(name: string, labels: readonly { id: string; name: string }[], exceptId?: string): boolean {
  const key = name.toLowerCase();
  return labels.some((label) => label.id !== exceptId && label.name.toLowerCase() === key);
}

export async function ensureMissingAncestors(
  name: string,
  labels: readonly { id: string; name: string }[],
  createUserLabel: (name: string) => Promise<unknown>,
): Promise<void> {
  const existing = labels.map((label) => label.name);
  const missing = missingAncestorNames(name, existing).filter(
    (ancestor) => !existing.some((item) => item.toLowerCase() === ancestor.toLowerCase()),
  );
  for (const ancestor of missing) {
    await createUserLabel(ancestor);
  }
}

export async function applyNestedLabelName(
  id: string,
  nextName: string,
  labels: readonly { id: string; name: string }[],
  api: LabelNestApi,
): Promise<void> {
  const trimmed = nextName.trim();
  if (!trimmed) throw new Error("Enter a label name.");
  const current = labels.find((label) => label.id === id);
  if (!current) throw new Error("That label is gone.");
  if (current.name === trimmed) return;
  if (nameTaken(trimmed, labels, id)) {
    throw new Error(`A label named “${trimmed}” already exists.`);
  }

  await ensureMissingAncestors(trimmed, labels, api.createUserLabel);

  const cascade = renameCascade(current.name, trimmed, labels);
  if (typeof api.nestUserLabel === "function" && cascade.length <= 1) {
    await api.nestUserLabel(id, trimmed);
    return;
  }

  await api.renameUserLabel(id, trimmed);
}

export function movedSiblingOrder(
  siblingIds: readonly string[],
  dragId: string,
  toIndex: number,
): string[] {
  return moveSidebarItem(siblingIds, dragId, toIndex);
}

export function insertDraggedSibling(
  siblingIds: readonly string[],
  dragId: string,
  targetId: string,
  edge: "before" | "after",
): string[] {
  const without = siblingIds.filter((id) => id !== dragId);
  const insert = siblingDropIndex(siblingIds, dragId, targetId, edge);
  without.splice(insert, 0, dragId);
  return without;
}

export function placeLabelInOrder(
  saved: readonly string[],
  allIds: readonly string[],
  dragId: string,
  nextSiblingIds: readonly string[],
): string[] {
  const without = (saved.length ? saved : allIds).filter((id) => id !== dragId);
  const siblingSet = new Set(nextSiblingIds);
  const queue = nextSiblingIds.filter((id) => id !== dragId);
  const out: string[] = [];
  const seen = new Set<string>();
  let placedDrag = false;
  for (const id of without) {
    if (siblingSet.has(id)) {
      if (!placedDrag && nextSiblingIds.indexOf(dragId) <= nextSiblingIds.indexOf(id)) {
        out.push(dragId);
        seen.add(dragId);
        placedDrag = true;
      }
      if (!seen.has(id)) {
        out.push(id);
        seen.add(id);
      }
      queue.shift();
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  if (!placedDrag) {
    const lastSibling = [...out].reverse().find((id) => siblingSet.has(id) && id !== dragId);
    if (lastSibling) {
      const at = out.indexOf(lastSibling) + 1;
      out.splice(at, 0, dragId);
    } else {
      out.push(dragId);
    }
    seen.add(dragId);
  }
  for (const id of allIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
