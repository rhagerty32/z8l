import { useSyncExternalStore } from "react";
import type { HubSpotRecord } from "./desktopApi";

const EMPTY: HubSpotRecord[] = [];
const listeners = new Set<() => void>();
const selected = new Map<string, HubSpotRecord[]>();

function emit() {
  for (const listener of listeners) listener();
}

function recordKey(record: Pick<HubSpotRecord, "kind" | "id">) {
  return `${record.kind}:${record.id}`;
}

export function subscribeHubSpotDraft(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getHubSpotAssociations(draftId: string): HubSpotRecord[] {
  return selected.get(draftId) ?? EMPTY;
}

export function setHubSpotAssociations(draftId: string, records: HubSpotRecord[]) {
  const seen = new Set<string>();
  const next: HubSpotRecord[] = [];
  for (const record of records) {
    const key = recordKey(record);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(record);
  }
  if (next.length) selected.set(draftId, next);
  else selected.delete(draftId);
  emit();
}

export function toggleHubSpotAssociation(draftId: string, record: HubSpotRecord) {
  const current = getHubSpotAssociations(draftId);
  const key = recordKey(record);
  const exists = current.some((item) => recordKey(item) === key);
  setHubSpotAssociations(
    draftId,
    exists ? current.filter((item) => recordKey(item) !== key) : [...current, record],
  );
}

export function takeHubSpotAssociations(draftId: string): HubSpotRecord[] {
  const current = getHubSpotAssociations(draftId);
  selected.delete(draftId);
  emit();
  return current;
}

export function useHubSpotAssociations(draftId: string) {
  return useSyncExternalStore(
    subscribeHubSpotDraft,
    () => getHubSpotAssociations(draftId),
    () => getHubSpotAssociations(draftId),
  );
}

export function kindLabel(kind: HubSpotRecord["kind"]) {
  if (kind === "contact") return "Contact";
  if (kind === "company") return "Company";
  return "Deal";
}
