import { useSyncExternalStore } from "react";
import { mergeSidebarOrder, moveSidebarItem, orderSidebarItems, sanitizeSidebarIdOrder } from "./sidebarOrder.ts";

export const PLUGIN_HEADER_IDS = ["grok", "muse", "slack", "linear", "ticktick", "gohighlevel"] as const;
export type PluginHeaderId = (typeof PLUGIN_HEADER_IDS)[number];

const STORAGE_KEY = "z8l.pluginHeaderOrder";
const ID_SET = new Set<string>(PLUGIN_HEADER_IDS);

const listeners = new Set<() => void>();
let order: PluginHeaderId[] = load();

function isPluginHeaderId(value: string): value is PluginHeaderId {
  return ID_SET.has(value);
}

export function sanitizePluginHeaderOrder(value: unknown): PluginHeaderId[] {
  return sanitizeSidebarIdOrder(value).filter(isPluginHeaderId);
}

export function orderedPluginHeaderIds(saved: readonly string[] = order): PluginHeaderId[] {
  return orderSidebarItems(PLUGIN_HEADER_IDS, sanitizePluginHeaderOrder(saved), (id) => id);
}

export function movePluginHeader(ids: readonly string[], fromId: string, toIndex: number): PluginHeaderId[] {
  return sanitizePluginHeaderOrder(moveSidebarItem(ids, fromId, toIndex));
}

export function mergePluginHeaderOrder(previous: readonly string[], visibleOrdered: readonly string[]): PluginHeaderId[] {
  return sanitizePluginHeaderOrder(mergeSidebarOrder(previous, PLUGIN_HEADER_IDS, visibleOrdered));
}

/** Slot before the icon whose midpoint is still to the right of the pointer. */
export function pluginHeaderDropIndex(items: readonly { left: number; width: number }[], clientX: number): number {
  for (let i = 0; i < items.length; i += 1) {
    const mid = items[i].left + items[i].width / 2;
    if (clientX < mid) return i;
  }
  return items.length;
}

export function pluginHeaderDropEdge(index: number, count: number, toIndex: number): "before" | "after" | null {
  if (count <= 0) return null;
  if (toIndex <= index && toIndex < count) return index === toIndex ? "before" : null;
  if (toIndex >= count && index === count - 1) return "after";
  return null;
}

function load(): PluginHeaderId[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...PLUGIN_HEADER_IDS];
    return orderedPluginHeaderIds(sanitizePluginHeaderOrder(JSON.parse(raw) as unknown));
  } catch {
    return [...PLUGIN_HEADER_IDS];
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function getPluginHeaderOrder(): PluginHeaderId[] {
  return order;
}

export function reloadPluginHeaderOrder(): void {
  order = load();
  emit();
}

export function subscribePluginHeaderOrder(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePluginHeaderOrder(): PluginHeaderId[] {
  return useSyncExternalStore(subscribePluginHeaderOrder, getPluginHeaderOrder, getPluginHeaderOrder);
}

export function setPluginHeaderOrder(next: readonly string[]) {
  order = orderedPluginHeaderIds(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(order));
  } catch {
    /* ignore */
  }
  emit();
}
