import { driveReaders } from "./driveDrop.ts";
import type { DriveShareRole } from "./driveFolderAsk.ts";

/** Download-and-attach is only for files strictly under 25 MB. */
export const DRIVE_ATTACH_LIMIT = 25 * 1024 * 1024;

export type DrivePickerFile = {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size: number | null;
  webViewLink: string;
  canDownload?: boolean;
  canShare?: boolean;
};

const GOOGLE_NATIVE = "application/vnd.google-apps.";
const EXPORTABLE_NATIVE = new Set([
  // Shortcuts resolve to their target in the main process, then size-check.
  "application/vnd.google-apps.shortcut",
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.presentation",
  "application/vnd.google-apps.drawing",
  "application/vnd.google-apps.script",
]);

export function isGoogleNative(mimeType: string): boolean {
  return mimeType.startsWith(GOOGLE_NATIVE);
}

/**
 * Why Download & attach is unavailable, or null when it is allowed.
 * Google-native files have no stored size; their export is size-checked
 * after download in the main process, so they stay enabled here.
 */
export function driveAttachDisabledReason(file: DrivePickerFile): string | null {
  if (file.isFolder) return "Folders attach as a link.";
  if (file.canDownload === false) return "Download is turned off for this file. Attach it as a link instead.";
  if (isGoogleNative(file.mimeType)) {
    return EXPORTABLE_NATIVE.has(file.mimeType)
      ? null
      : "This Google file can't be downloaded as an attachment. Attach it as a link instead.";
  }
  if (file.size == null) return "Drive doesn't report this file's size. Attach it as a link instead.";
  if (file.size >= DRIVE_ATTACH_LIMIT) return "25 MB or larger — attach it as a link instead.";
  return null;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    if (ch === "&") return "&amp;";
    if (ch === "<") return "&lt;";
    if (ch === ">") return "&gt;";
    if (ch === '"') return "&quot;";
    return "&#39;";
  });
}

/**
 * A picked Drive link in the draft. The marker tells z8l this link is
 * shared on send/schedule (not by the recipient-change sync that owns
 * uploaded files, which would unshare a pre-existing file's other people).
 */
export function pickedDriveLinkHtml(name: string, url: string): string {
  return `<a href="${escapeHtml(url)}" data-z8l-drive-picked="1">${escapeHtml(name)}</a>&#8203;`;
}

const ANCHOR = /<a\b[^>]*>/gi;
const HREF = /\bhref="([^"]*)"/i;
const PICKED = /\bdata-z8l-drive-picked="1"/i;
const DRIVE_ID = /drive\.google\.com\/(?:file\/d|drive\/(?:u\/\d+\/)?folders)\/([a-zA-Z0-9_-]+)/;

/** File ids of picked Drive links (files and folders) written into a draft. */
export function pickedDriveFileIds(html: string): string[] {
  const ids: string[] = [];
  for (const match of html.matchAll(ANCHOR)) {
    const tag = match[0];
    if (!PICKED.test(tag)) continue;
    const href = HREF.exec(tag)?.[1] ?? "";
    const id = DRIVE_ID.exec(href)?.[1];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export type DriveSendShare = {
  fileId: string;
  shares: Array<{ email: string; role: DriveShareRole }>;
};

/**
 * Who each picked link is shared with on send/schedule: the current To
 * and Cc (never Bcc), at the role chosen in the picker. People added
 * after picking default to Can view.
 */
export function driveSharesForSend(
  html: string,
  to: readonly string[],
  cc: readonly string[],
  rolesByFile: Record<string, Record<string, DriveShareRole>>,
): DriveSendShare[] {
  const readers = driveReaders(to, cc);
  if (!readers.length) return [];
  return pickedDriveFileIds(html).map((fileId) => ({
    fileId,
    shares: readers.map((email) => ({
      email,
      role: rolesByFile[fileId]?.[email] ?? ("reader" as const),
    })),
  }));
}
