export const DRIVE_FILE_LIMIT = 20 * 1024 * 1024;

export type DropSide = "attach" | "drive";

/** Left half attaches. The midpoint and the right half upload. */
export function dropSide(pointerX: number, paneLeft: number, paneWidth: number): DropSide {
  if (paneWidth <= 0) return "attach";
  return pointerX < paneLeft + paneWidth / 2 ? "attach" : "drive";
}

/** A file over 20 MB uploads even when it lands on the attach side. */
export function attachOrDrive(byteCount: number, side: DropSide): DropSide {
  if (side === "drive" || byteCount > DRIVE_FILE_LIMIT) return "drive";
  return "attach";
}

/** The file id in a Drive link, when the URL is one. */
export function driveFileIdFromUrl(url: string): string | null {
  const match = /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/.exec(url);
  return match?.[1] ?? null;
}

/**
 * File ids of Drive links z8l uploaded into a reply draft. Picked links
 * (data-z8l-drive-picked) are left out: the recipient-change sync that
 * reads this removes everyone who is not on To/Cc, which must never run
 * on a pre-existing file. Picked links share on send instead.
 */
export function driveFileIds(html: string): string[] {
  const ids: string[] = [];
  const pattern = /<a\b[^>]*\bhref="[^"]*drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)[^"]*"[^>]*>/gi;
  let match = pattern.exec(html);
  while (match) {
    const id = match[1];
    if (id && !/\bdata-z8l-drive-picked="1"/i.test(match[0]) && !ids.includes(id)) ids.push(id);
    match = pattern.exec(html);
  }
  return ids;
}

/** To and Cc only. Bcc stays off the Drive share list. */
export function driveReaders(to: readonly string[], cc: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...to, ...cc]) {
    const email = raw.trim().toLowerCase();
    if (!email.includes("@") || email.includes(" ") || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}
