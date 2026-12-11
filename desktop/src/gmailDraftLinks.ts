/** Which Gmail draft id belongs to a composer. Shared by the sync loop and send. */

const STORAGE_KEY = "z8l.gmailDraftLinks.v1";

export type GmailDraftLink = {
  draftId: string;
  gmailMessageID: string;
  fingerprint: string;
};

const paused = new Set<string>();
const epoch = new Map<string, number>();

/** A send started. An in-flight save must not write a second draft. */
export function bumpGmailDraftEpoch(key: string) {
  const next = (epoch.get(key) ?? 0) + 1;
  epoch.set(key, next);
  return next;
}

export function gmailDraftEpoch(key: string): number {
  return epoch.get(key) ?? 0;
}

export function gmailDraftFingerprint(parts: {
  html: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  threadId: string;
  files: string[];
}): string {
  return JSON.stringify([parts.html, parts.to, parts.cc, parts.bcc, parts.subject, parts.threadId, parts.files, "br"]);
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readGmailDraftLinks(): Record<string, GmailDraftLink> {
  const raw = storage()?.getItem(STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, GmailDraftLink> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const row = value as GmailDraftLink;
      if (typeof row.draftId !== "string") continue;
      out[key] = {
        draftId: row.draftId,
        gmailMessageID: typeof row.gmailMessageID === "string" ? row.gmailMessageID : "",
        fingerprint: typeof row.fingerprint === "string" ? row.fingerprint : "",
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeGmailDraftLinks(links: Record<string, GmailDraftLink>) {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(links));
  } catch {
    /* the in-memory copy in the sync loop still lasts this session */
  }
}

export function peekGmailDraftLink(key: string): GmailDraftLink | undefined {
  return readGmailDraftLinks()[key];
}

export function putGmailDraftLink(key: string, link: GmailDraftLink) {
  const links = readGmailDraftLinks();
  links[key] = link;
  writeGmailDraftLinks(links);
}

export function forgetGmailDraftLink(key: string) {
  const links = readGmailDraftLinks();
  if (!links[key]) return;
  delete links[key];
  writeGmailDraftLinks(links);
}

export function pauseGmailDraft(key: string) {
  paused.add(key);
}

export function resumeGmailDraft(key: string) {
  paused.delete(key);
}

export function gmailDraftPaused(key: string): boolean {
  return paused.has(key);
}
