import type { CrmAttachment, CrmEmail } from "./desktopApi.ts";
import type { Attachment } from "./types.ts";

/**
 * HubSpot logs every file on an engagement, including the logo/headshot/
 * social icons that were inline in the sender's signature. Gmail hides
 * those as inline parts; HubSpot hands them back as ordinary Files API
 * attachments, so filter them here before they become attachment tiles.
 * Real documents are never filtered, and a descriptively named image
 * (a screenshot, a site photo) stays unless it is referenced from the
 * signature block itself.
 */

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|svg|heic|tiff?)$/i;
const EXPLICIT_SIGNATURE =
  /(signature|sign[-_ ]?off|logo|banner|brandmark|wordmark|avatar|headshot|profile[-_ ]?(pic|photo|image)|social|facebook|instagram|linkedin|twitter|youtube|tiktok|spacer|tracking[-_ ]?pixel|pixel)/i;
const GENERIC_INLINE =
  /^(image\d*|img[-_]?\d*|inline[-_]?\d*|unnamed|noname|outlook[-_]?\d*|oledata\d*|attachment\d*|cid[-_:].*)$/i;

function isImage(file: CrmAttachment): boolean {
  return (
    (file.fileType ?? "").toUpperCase() === "IMG" ||
    (file.mimeType ?? "").toLowerCase().startsWith("image/") ||
    IMAGE_EXT.test(file.filename)
  );
}

function stem(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").toLowerCase();
}

/** Index in the HTML where this file is referenced inline, or -1. */
function inlineReferenceIndex(file: CrmAttachment, html: string): number {
  if (!html) return -1;
  const haystack = html.toLowerCase();
  const name = file.filename.toLowerCase();
  const base = stem(file.filename);
  const needles = [name, `cid:${base}`, `cid:${name}`];
  // A bare stem only counts when it is distinctive enough not to match
  // ordinary words in the body ("logo" in prose is not a reference).
  if (base.length >= 6 && /[-_\d]/.test(base)) needles.push(base);
  let best = -1;
  for (const needle of needles) {
    const index = haystack.indexOf(needle);
    if (index >= 0 && (best < 0 || index < best)) best = index;
  }
  return best;
}

/** True when the inline reference sits after the signature starts. */
function referencedFromSignature(
  file: CrmAttachment,
  email: CrmEmail,
  signature: string,
): boolean {
  const html = email.html ?? "";
  const refIndex = inlineReferenceIndex(file, html);
  if (refIndex < 0) return false;
  const haystack = html.toLowerCase();
  const markers = [
    ...(signature ? signature.split("\n") : []),
    email.fromName ?? "",
    email.from ?? "",
  ]
    .map((line) => line.trim().toLowerCase())
    .filter((line) => line.length >= 4);
  return markers.some((marker) => {
    const index = haystack.indexOf(marker);
    return index >= 0 && index < refIndex && refIndex - index < 6000;
  });
}

function signatureSized(file: CrmAttachment): boolean {
  if (file.byteCount > 0 && file.byteCount <= 150_000) return true;
  const { width, height } = file;
  if (width && height) {
    if (width <= 700 && height <= 300) return true; // logo / banner strip
    if (width <= 320 && height <= 320) return true; // headshot / avatar
  }
  return false;
}

export function isCrmSignatureAttachment(
  file: CrmAttachment,
  email: CrmEmail,
  signature = "",
): boolean {
  if (!isImage(file)) return false;
  const referenced = inlineReferenceIndex(file, email.html ?? "") >= 0;
  const fromSignature = referencedFromSignature(file, email, signature);
  const small = signatureSized(file);
  const base = stem(file.filename);
  if (EXPLICIT_SIGNATURE.test(base) && (referenced || small)) return true;
  if (GENERIC_INLINE.test(base) && (referenced || file.byteCount <= 100_000)) return true;
  // Outlook-style inline parts that only show up inside the signature block.
  if (fromSignature && (small || GENERIC_INLINE.test(base))) return true;
  // Tiny referenced images are icons/pixels, not content someone attached.
  if (referenced && file.byteCount > 0 && file.byteCount < 12_000 && !/screenshot|photo|scan/i.test(base)) {
    return true;
  }
  return false;
}

/** Attachments worth showing as tiles: real files, signature images removed. */
export function visibleCrmAttachments(email: CrmEmail, signature = ""): CrmAttachment[] {
  return (email.attachments ?? []).filter(
    (file) => !isCrmSignatureAttachment(file, email, signature),
  );
}

/** Visible attachment count; raw provider count when metadata is absent (GHL). */
export function crmAttachmentCount(email: CrmEmail, signature = ""): number {
  return email.attachments ? visibleCrmAttachments(email, signature).length : email.attachmentCount;
}

/** Gmail-shaped attachment so preview/download/thumbnail UI is shared. */
export function crmAttachmentToAttachment(file: CrmAttachment): Attachment {
  const image = isImage(file);
  return {
    id: `hubspot:${file.id}`,
    filename: file.filename || "HubSpot attachment",
    byteCount: file.byteCount,
    kind: image ? "image" : "file",
    mimeType: file.mimeType,
    hubspotFileID: file.id,
    hubspotAttachmentError: file.unavailableReason,
  };
}
