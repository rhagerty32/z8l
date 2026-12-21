import { useSyncExternalStore } from "react";
import { desktopAPI } from "./desktopApi";
import { readLinearDefaultTeamId, writeLinearDefaultTeamId } from "./linearTeam";
import { isUiPreviewEnv } from "./uiPreview";

export type LinearState = {
  configured: boolean;
  oauthConfigured: boolean;
  userName: string;
  organizationName: string;
  connecting: boolean;
  defaultTeamId: string;
};

const listeners = new Set<() => void>();

function loadDefaultTeamId(): string {
  try {
    return readLinearDefaultTeamId(localStorage);
  } catch {
    return "";
  }
}

const DEFAULTS: LinearState = {
  configured: false,
  oauthConfigured: false,
  userName: "",
  organizationName: "",
  connecting: false,
  defaultTeamId: "",
};

const PREVIEW: LinearState = {
  configured: true,
  oauthConfigured: true,
  userName: "Ryan",
  organizationName: "z8l preview",
  connecting: false,
  defaultTeamId: "",
};

let snapshot: LinearState = isUiPreviewEnv()
  ? { ...PREVIEW, defaultTeamId: loadDefaultTeamId() }
  : { ...DEFAULTS, defaultTeamId: loadDefaultTeamId() };
let previewOverride: boolean | null = isUiPreviewEnv() ? true : null;

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeLinear(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLinear(): LinearState {
  return snapshot;
}

function setLinear(next: Partial<LinearState>) {
  snapshot = { ...snapshot, ...next };
  emit();
}

export async function refreshLinearStatus() {
  if (isUiPreviewEnv()) {
    setLinear({
      configured: previewOverride !== false,
      oauthConfigured: true,
      userName: "Ryan",
      organizationName: "z8l preview",
      connecting: false,
    });
    return;
  }
  const api = desktopAPI();
  if (!api?.linearStatus) {
    setLinear({ ...DEFAULTS, defaultTeamId: snapshot.defaultTeamId });
    return;
  }
  try {
    const status = await api.linearStatus();
    setLinear({
      configured: Boolean(status?.configured),
      oauthConfigured: Boolean(status?.oauthConfigured),
      userName: status?.userName ?? "",
      organizationName: status?.organizationName ?? "",
      connecting: false,
    });
  } catch {
    setLinear({ ...DEFAULTS, connecting: false, defaultTeamId: snapshot.defaultTeamId });
  }
}

export async function connectLinear() {
  if (isUiPreviewEnv()) {
    previewOverride = true;
    await refreshLinearStatus();
    return;
  }
  const api = desktopAPI();
  if (!api?.linearConnect) throw new Error("Linear needs the Electron app.");
  setLinear({ connecting: true });
  try {
    const status = await api.linearConnect();
    setLinear({
      configured: Boolean(status?.configured),
      oauthConfigured: Boolean(status?.oauthConfigured),
      userName: status?.userName ?? "",
      organizationName: status?.organizationName ?? "",
      connecting: false,
    });
  } catch (error) {
    setLinear({ connecting: false });
    throw error;
  }
}

export async function disconnectLinear() {
  if (isUiPreviewEnv()) {
    previewOverride = false;
    await refreshLinearStatus();
    return;
  }
  const api = desktopAPI();
  if (!api?.linearDisconnect) {
    setLinear({ ...DEFAULTS, defaultTeamId: snapshot.defaultTeamId });
    return;
  }
  const status = await api.linearDisconnect();
  setLinear({
    configured: Boolean(status?.configured),
    oauthConfigured: Boolean(status?.oauthConfigured),
    userName: status?.userName ?? "",
    organizationName: status?.organizationName ?? "",
    connecting: false,
  });
}

export function cancelLinearConnect() {
  desktopAPI()?.linearCancel?.();
  setLinear({ connecting: false });
}

export function setLinearDefaultTeamId(teamId: string) {
  let defaultTeamId = teamId.trim();
  try {
    defaultTeamId = writeLinearDefaultTeamId(localStorage, defaultTeamId);
  } catch {
    /* ignore quota / private mode */
  }
  setLinear({ defaultTeamId });
}

export function useLinear() {
  return useSyncExternalStore(subscribeLinear, getLinear, getLinear);
}

export const LINEAR_PREVIEW_ISSUES = [
  { id: "i1", identifier: "LIN-128", title: "Login loop on the iPad", url: "", state: "In Progress", teamId: "t1" },
  { id: "i2", identifier: "LIN-96", title: "Receipt emails land in Promotions", url: "", state: "Todo", teamId: "t1" },
  { id: "i3", identifier: "LIN-74", title: "Archive does not clear Waiting", url: "", state: "Done", teamId: "t1" },
];

export const LINEAR_PREVIEW_TEAMS = [
  { id: "t1", key: "LIN", name: "Product" },
  { id: "t2", key: "OPS", name: "Ops" },
];
