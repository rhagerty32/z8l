import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi";
import { isUiPreviewEnv } from "./uiPreview";

export type SlackState = {
  configured: boolean;
  oauthConfigured: boolean;
  teamName: string;
  userName: string;
  connecting: boolean;
};

const listeners = new Set<() => void>();

const DEFAULTS: SlackState = {
  configured: false,
  oauthConfigured: false,
  teamName: "",
  userName: "",
  connecting: false,
};

const PREVIEW_SLACK: SlackState = {
  configured: true,
  oauthConfigured: true,
  teamName: "z8l preview",
  userName: "ryan",
  connecting: false,
};

let snapshot: SlackState = isUiPreviewEnv() ? { ...PREVIEW_SLACK } : { ...DEFAULTS };
let previewOverride: boolean | null = isUiPreviewEnv() ? true : null;

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeSlack(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSlack(): SlackState {
  return snapshot;
}

function setSlack(next: Partial<SlackState>) {
  snapshot = { ...snapshot, ...next };
  emit();
}

export async function refreshSlackStatus() {
  if (isUiPreviewEnv()) {
    setSlack({
      configured: previewOverride !== false,
      oauthConfigured: true,
      teamName: "z8l preview",
      userName: "ryan",
      connecting: false,
    });
    return;
  }
  const api = desktopAPI();
  if (!api?.slackStatus) {
    setSlack({ ...DEFAULTS });
    return;
  }
  try {
    const status = await api.slackStatus();
    setSlack({
      configured: Boolean(status?.configured),
      oauthConfigured: Boolean(status?.oauthConfigured),
      teamName: status?.teamName ?? "",
      userName: status?.userName ?? "",
      connecting: false,
    });
  } catch {
    setSlack({ ...DEFAULTS, connecting: false });
  }
}

export async function connectSlack() {
  if (isUiPreviewEnv()) {
    previewOverride = true;
    await refreshSlackStatus();
    return;
  }
  const api = desktopAPI();
  if (!api?.slackConnect) {
    throw new Error("Slack needs the Electron app.");
  }
  setSlack({ connecting: true });
  try {
    const status = await api.slackConnect();
    setSlack({
      configured: Boolean(status?.configured),
      oauthConfigured: Boolean(status?.oauthConfigured),
      teamName: status?.teamName ?? "",
      userName: status?.userName ?? "",
      connecting: false,
    });
  } catch (error) {
    setSlack({ connecting: false });
    throw error;
  }
}

export async function disconnectSlack() {
  if (isUiPreviewEnv()) {
    previewOverride = false;
    await refreshSlackStatus();
    return;
  }
  const api = desktopAPI();
  if (!api?.slackDisconnect) {
    setSlack({ ...DEFAULTS });
    return;
  }
  const status = await api.slackDisconnect();
  setSlack({
    configured: Boolean(status?.configured),
    oauthConfigured: Boolean(status?.oauthConfigured),
    teamName: status?.teamName ?? "",
    userName: status?.userName ?? "",
    connecting: false,
  });
}

export function cancelSlackConnect() {
  desktopAPI()?.slackCancel?.();
  setSlack({ connecting: false });
}

export function useSlack() {
  return useSyncExternalStore(subscribeSlack, getSlack, getSlack);
}

export const SLACK_PREVIEW_CONVERSATIONS = [
  { id: "C001", kind: "dm" as const, name: "Alex Saunders (you)", subtitle: "Direct message", isPrivate: true },
  { id: "C002", kind: "channel" as const, name: "sales-leads", subtitle: "Channel", isPrivate: false },
  { id: "C003", kind: "channel" as const, name: "product", subtitle: "Channel", isPrivate: false },
  { id: "C004", kind: "dm" as const, name: "Jordan Lee", subtitle: "Direct message", isPrivate: true },
];
