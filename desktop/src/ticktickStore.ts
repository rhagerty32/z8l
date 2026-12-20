import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi";
import { isUiPreviewEnv } from "./uiPreview";

export type TickTickState = {
  configured: boolean;
};

const listeners = new Set<() => void>();
let snapshot: TickTickState = { configured: isUiPreviewEnv() };

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeTickTick(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTickTick(): TickTickState {
  return snapshot;
}

function setTickTick(next: TickTickState) {
  snapshot = next;
  emit();
}

export async function refreshTickTickStatus() {
  if (isUiPreviewEnv()) {
    setTickTick({ configured: true });
    return;
  }
  const api = desktopAPI();
  if (!api?.ticktickStatus) {
    setTickTick({ configured: false });
    return;
  }
  try {
    const status = await api.ticktickStatus();
    setTickTick({ configured: Boolean(status?.configured) });
  } catch {
    setTickTick({ configured: false });
  }
}

export async function saveTickTickToken(token: string) {
  if (isUiPreviewEnv()) {
    setTickTick({ configured: Boolean(token.trim()) });
    return;
  }
  const api = desktopAPI();
  if (!api?.ticktickSetToken) throw new Error("TickTick needs the Electron app.");
  const status = await api.ticktickSetToken(token);
  setTickTick({ configured: Boolean(status?.configured) });
}

export async function disconnectTickTick() {
  if (isUiPreviewEnv()) {
    setTickTick({ configured: false });
    return;
  }
  const api = desktopAPI();
  if (!api?.ticktickDisconnect) {
    setTickTick({ configured: false });
    return;
  }
  const status = await api.ticktickDisconnect();
  setTickTick({ configured: Boolean(status?.configured) });
}

export function useTickTick() {
  return useSyncExternalStore(subscribeTickTick, getTickTick, getTickTick);
}

export const TICKTICK_PREVIEW_PROJECTS = [
  { id: "inbox", name: "Inbox" },
  { id: "work", name: "Work" },
];

export const TICKTICK_PREVIEW_TAGS = [
  { name: "work", label: "Work", color: "#F18181" },
  { name: "urgent", label: "Urgent", color: "#FFB000" },
];
