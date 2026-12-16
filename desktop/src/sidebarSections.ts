/** Whether the Labels and Spaces groups are folded. The top unread total skips a folded group. */

export type SidebarSections = {
  labelsCollapsed: boolean;
  spacesCollapsed: boolean;
};

const listeners = new Set<() => void>();

let current: SidebarSections = { labelsCollapsed: false, spacesCollapsed: false };

export function getSidebarSections(): SidebarSections {
  return current;
}

export function subscribeSidebarSections(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setSidebarSections(next: SidebarSections): void {
  if (next.labelsCollapsed === current.labelsCollapsed && next.spacesCollapsed === current.spacesCollapsed) return;
  current = next;
  for (const listener of listeners) listener();
}
