import { peelEmail } from "./emailPeel.ts";

/** Google Drive / Docs links found in a message body, for link-preview cards. */

export type DriveLink = {
  id: string;
  kind: "folder" | "file";
  /** Canonical URL to open in Drive. */
  url: string;
};

const ID = /^[A-Za-z0-9_-]{10,128}$/;
const CANDIDATE = /(?:https?:\/\/)?(?:drive|docs)\.google\.com\/[^\s<>"'()[\]]+/gi;
const MAX_LINKS = 3;

function parseCandidate(raw: string): DriveLink | null {
  const cleaned = raw.replace(/[.,;:!?]+$/, "");
  let url: URL;
  try {
    url = new URL(cleaned.startsWith("http") ? cleaned : `https://${cleaned}`);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const folderAt = parts.indexOf("folders");
  if (url.hostname === "drive.google.com" && folderAt >= 0) {
    const id = parts[folderAt + 1] ?? "";
    if (ID.test(id)) return { id, kind: "folder", url: `https://drive.google.com/drive/folders/${id}` };
    return null;
  }
  const dAt = parts.indexOf("d");
  if (dAt > 0) {
    const id = parts[dAt + 1] ?? "";
    if (!ID.test(id)) return null;
    if (url.hostname === "docs.google.com") {
      const type = parts.find((part) =>
        ["document", "spreadsheets", "presentation", "forms", "drawings"].includes(part),
      );
      if (!type) return null;
      return { id, kind: "file", url: `https://docs.google.com/${type}/d/${id}/edit` };
    }
    if (parts[dAt - 1] === "file") {
      return { id, kind: "file", url: `https://drive.google.com/file/d/${id}/view` };
    }
    return null;
  }
  if (url.hostname === "drive.google.com" && (parts[0] === "open" || parts[0] === "uc")) {
    const id = url.searchParams.get("id") ?? "";
    if (ID.test(id)) return { id, kind: "file", url: `https://drive.google.com/file/d/${id}/view` };
  }
  return null;
}

/**
 * Drive links in the given texts, deduped by file id, first-seen order.
 * HTML entities are decoded first so `href="…?usp=sharing&amp;…"` parses.
 */
export function extractDriveLinks(...texts: Array<string | null | undefined>): DriveLink[] {
  const out: DriveLink[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    const decoded = text.replace(/&amp;/gi, "&");
    for (const match of decoded.matchAll(CANDIDATE)) {
      const link = parseCandidate(match[0]);
      if (!link || seen.has(link.id)) continue;
      seen.add(link.id);
      out.push(link);
      if (out.length >= MAX_LINKS) return out;
    }
  }
  return out;
}

/**
 * Cards for one bubble. Plain body first. HTML hrefs only from the visible
 * reply, so quoted history does not re-card the original Drive files.
 */
export function driveLinksForPreview(body: string, html?: string | null): DriveLink[] {
  const fromBody = extractDriveLinks(body);
  if (fromBody.length) return fromBody;
  if (!html) return [];
  return extractDriveLinks(peelEmail(html).visibleHtml);
}
