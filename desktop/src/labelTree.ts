export function labelPath(name: string): string[] {
  return name.split("/");
}

export function labelLeaf(name: string): string {
  const parts = labelPath(name);
  return parts[parts.length - 1] ?? name;
}

export function labelParentName(name: string): string | null {
  const parts = labelPath(name);
  if (parts.length < 2) return null;
  return joinLabelPath(parts.slice(0, -1));
}

export function joinLabelPath(parts: readonly string[]): string {
  return parts.join("/");
}

export function labelDisplayPath(name: string): string {
  return labelPath(name).join(" › ");
}

export function isSystemLabelPath(name: string): boolean {
  return name.trim().toLowerCase().startsWith("z8l/");
}

export type LabelTreeNode<T extends { id: string; name: string }> = {
  label: T;
  depth: number;
  children: LabelTreeNode<T>[];
};

function compareLabelNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

export function buildLabelTree<T extends { id: string; name: string }>(
  labels: readonly T[],
): LabelTreeNode<T>[] {
  const visible = labels.filter((label) => !isSystemLabelPath(label.name));
  const byName = new Map<string, T>();
  for (const label of visible) {
    byName.set(label.name, label);
  }

  const childrenByParent = new Map<string, T[]>();
  const roots: T[] = [];

  for (const label of visible) {
    const parentName = labelParentName(label.name);
    if (parentName !== null && byName.has(parentName)) {
      const siblings = childrenByParent.get(parentName);
      if (siblings) siblings.push(label);
      else childrenByParent.set(parentName, [label]);
    } else {
      roots.push(label);
    }
  }

  const toNode = (label: T, depth: number): LabelTreeNode<T> => {
    const children = (childrenByParent.get(label.name) ?? [])
      .slice()
      .sort((a, b) => compareLabelNames(a.name, b.name))
      .map((child) => toNode(child, depth + 1));
    return { label, depth, children };
  };

  return roots
    .slice()
    .sort((a, b) => compareLabelNames(a.name, b.name))
    .map((label) => toNode(label, 0));
}

export function flattenLabelTree<T extends { id: string; name: string }>(
  nodes: readonly LabelTreeNode<T>[],
  collapsedIds: ReadonlySet<string>,
): { label: T; depth: number; hasChildren: boolean }[] {
  const rows: { label: T; depth: number; hasChildren: boolean }[] = [];

  const walk = (node: LabelTreeNode<T>) => {
    const hasChildren = node.children.length > 0;
    rows.push({ label: node.label, depth: node.depth, hasChildren });
    if (hasChildren && !collapsedIds.has(node.label.id)) {
      for (const child of node.children) walk(child);
    }
  };

  for (const node of nodes) walk(node);
  return rows;
}

export function descendantLabels<T extends { id: string; name: string }>(
  name: string,
  labels: readonly T[],
): T[] {
  const prefix = `${name}/`;
  return labels.filter((label) => label.name.startsWith(prefix));
}

export function canNestLabel(dragName: string, targetName: string | null): boolean {
  if (isSystemLabelPath(dragName)) return false;
  if (targetName === null) return true;
  if (isSystemLabelPath(targetName)) return false;
  if (dragName === targetName) return false;
  if (targetName.startsWith(`${dragName}/`)) return false;
  return true;
}

export function nestLabelName(dragName: string, targetName: string | null): string {
  const leaf = labelLeaf(dragName);
  if (targetName === null) return leaf;
  return joinLabelPath([...labelPath(targetName), leaf]);
}

export function siblingLabelName(dragName: string, siblingName: string): string {
  const leaf = labelLeaf(dragName);
  const parent = labelParentName(siblingName);
  if (parent === null) return leaf;
  return joinLabelPath([...labelPath(parent), leaf]);
}

export function renameCascade(
  oldName: string,
  newName: string,
  labels: readonly { id: string; name: string }[],
): { id: string; name: string }[] {
  const prefix = `${oldName}/`;
  const renamed: { id: string; name: string; depth: number }[] = [];

  for (const label of labels) {
    if (label.name === oldName) {
      renamed.push({ id: label.id, name: newName, depth: labelPath(label.name).length });
    } else if (label.name.startsWith(prefix)) {
      renamed.push({
        id: label.id,
        name: `${newName}${label.name.slice(oldName.length)}`,
        depth: labelPath(label.name).length,
      });
    }
  }

  renamed.sort((a, b) => a.depth - b.depth || compareLabelNames(a.name, b.name));
  return renamed.map(({ id, name }) => ({ id, name }));
}

export function missingAncestorNames(name: string, existingNames: readonly string[]): string[] {
  if (isSystemLabelPath(name)) return [];
  const parts = labelPath(name);
  if (parts.length < 2) return [];

  const existing = new Set(existingNames);
  const missing: string[] = [];
  for (let i = 1; i < parts.length; i += 1) {
    const ancestor = joinLabelPath(parts.slice(0, i));
    if (isSystemLabelPath(ancestor)) continue;
    if (!existing.has(ancestor)) missing.push(ancestor);
  }
  return missing;
}
