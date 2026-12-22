/**
 * Inline images in a message body: which ones open in the viewer, what the viewer calls them,
 * and the small bits of math behind the open / close morph and the pager. No DOM here, so it
 * all runs under `node --test`.
 */

/** An image whose shorter rendered side is under this many CSS px stays a plain picture. */
export const INLINE_MIN_PX = 48;

export type Rect = { left: number; top: number; width: number; height: number };

/** Openable means big enough on screen to be worth a closer look. Measured after layout, never from attributes. */
export function isOpenableSize(renderedWidth: number, renderedHeight: number): boolean {
  if (!Number.isFinite(renderedWidth) || !Number.isFinite(renderedHeight)) return false;
  return Math.min(renderedWidth, renderedHeight) >= INLINE_MIN_PX;
}

/** Sources the sanitizer lets through and the viewer can show. */
export function isInlineImageSrc(src: string): boolean {
  const lower = src.trim().toLowerCase();
  if (!lower) return false;
  if (lower.startsWith("cid:")) return true;
  if (lower.startsWith("blob:") || lower.startsWith("z8l-blob:") || lower.startsWith("z8l-img:")) return true;
  if (lower.startsWith("data:image/")) return !lower.startsWith("data:image/svg");
  return lower.startsWith("https://") || lower.startsWith("http://");
}

export function isRemoteImageSrc(src: string): boolean {
  const lower = src.trim().toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://") || lower.startsWith("z8l-img:");
}

/** A cid: that survived to render time was never swapped for the part, so it isn't in the message. */
export function isUnresolvedCid(src: string): boolean {
  return src.trim().toLowerCase().startsWith("cid:");
}

/** Outlook's `image001.png`, `Outlook-abc123.png`, data: URIs and the like say nothing about the picture. */
export function isGenericImageName(name: string | null | undefined): boolean {
  const base = baseName(name ?? "");
  if (!base) return true;
  if (/^data:/i.test(base)) return true;
  if (/^image\d+\.[a-z0-9]+$/i.test(base)) return true;
  if (/^outlook-/i.test(base)) return true;
  if (/^(image|img|photo|picture|unnamed|untitled|attachment|inline)(\.[a-z0-9]+)?$/i.test(base)) return true;
  if (!/\.(png|jpe?g|gif|webp|bmp|heic|avif|tiff?)$/i.test(base)) return true;
  return false;
}

function baseName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^data:/i.test(trimmed)) return trimmed;
  const noQuery = trimmed.split(/[?#]/)[0] ?? "";
  const last = noQuery.split(/[/\\]/).pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** The best filename we know: the cid's local part, a remote path's last segment, or an alt that looks like a file. */
export function inlineImageFilename(src: string, alt?: string | null): string | null {
  const trimmed = src.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("cid:")) {
    const local = trimmed.slice(4).split("@")[0] ?? "";
    return local || null;
  }
  if (isRemoteImageSrc(trimmed)) {
    const name = baseName(trimmed);
    if (name && /\.[a-z0-9]{2,5}$/i.test(name)) return name;
  }
  const altName = (alt ?? "").trim();
  if (altName && /\.(png|jpe?g|gif|webp|bmp|heic|avif|tiff?)$/i.test(altName)) return baseName(altName);
  return null;
}

/** Viewer title: a meaningful filename, otherwise "Image from {sender}". */
export function inlineImageTitle(filename: string | null | undefined, sender: string): string {
  if (filename && !isGenericImageName(filename)) return baseName(filename);
  const who = sender.trim();
  return who ? `Image from ${who}` : "Inline image";
}

const MIME_LABEL: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/jpg": "JPEG",
  "image/gif": "GIF",
  "image/webp": "WEBP",
  "image/bmp": "BMP",
  "image/avif": "AVIF",
  "image/heic": "HEIC",
  "image/tiff": "TIFF",
};

/** PNG / JPEG / … from a data: URI, else from the filename's extension. */
export function inlineImageType(src: string, filename?: string | null): string | null {
  const trimmed = src.trim();
  if (/^data:/i.test(trimmed)) {
    const mime = trimmed.slice(5).split(/[;,]/)[0]?.toLowerCase() ?? "";
    if (MIME_LABEL[mime]) return MIME_LABEL[mime];
    if (mime.startsWith("image/")) return mime.slice(6).toUpperCase();
  }
  const name = filename ?? (isRemoteImageSrc(trimmed) ? baseName(trimmed) : "");
  const ext = /\.([a-z0-9]{2,5})$/i.exec(name ?? "")?.[1]?.toLowerCase();
  if (!ext) return null;
  if (ext === "jpg" || ext === "jpeg") return "JPEG";
  return ext.toUpperCase();
}

/** Decoded size of a base64 data: URI. Null for anything else (remote and blob sizes aren't known up front). */
export function dataUriByteCount(src: string): number | null {
  const trimmed = src.trim();
  if (!/^data:/i.test(trimmed)) return null;
  const comma = trimmed.indexOf(",");
  if (comma < 0) return null;
  const header = trimmed.slice(0, comma);
  const payload = trimmed.slice(comma + 1);
  if (!/;base64$/i.test(header)) {
    try {
      return decodeURIComponent(payload).length;
    } catch {
      return payload.length;
    }
  }
  const clean = payload.replace(/\s+/g, "");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

export function formatImageBytes(count: number): string {
  const kb = 1024;
  const mb = kb * 1024;
  if (count >= mb) return `${(count / mb).toFixed(1)} MB`;
  if (count >= kb) return `${Math.round(count / kb)} KB`;
  return `${count} B`;
}

/** "Dec 7, 12:54 PM" in the given locale and zone (defaults: the user's). */
export function inlineImageDate(iso: string | null | undefined, locale?: string, timeZone?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const day = date.toLocaleDateString(locale ?? "en-US", { month: "short", day: "numeric", timeZone });
  const time = date.toLocaleTimeString(locale ?? "en-US", { hour: "numeric", minute: "2-digit", timeZone });
  return `${day}, ${time}`;
}

/** `PNG · 2240 × 880 · 96 KB · Dec 7, 12:54 PM`. Parts we don't know are left out. */
export function inlineImageMeta(parts: {
  type: string | null;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  date?: string | null;
}): string {
  const dims =
    parts.width && parts.height && parts.width > 0 && parts.height > 0
      ? `${Math.round(parts.width)} × ${Math.round(parts.height)}`
      : null;
  const size = parts.bytes && parts.bytes > 0 ? formatImageBytes(parts.bytes) : null;
  return [parts.type, dims, size, parts.date].filter(Boolean).join(" · ");
}

/** A filename for Download: the real one when meaningful, else a tidy name from the title. */
export function inlineDownloadName(filename: string | null | undefined, title: string, type: string | null): string {
  if (filename && !isGenericImageName(filename)) return baseName(filename);
  const ext = (type ?? "PNG").toLowerCase() === "jpeg" ? "jpg" : (type ?? "PNG").toLowerCase();
  const stem = title.replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").trim() || "Image";
  return `${stem}.${ext}`;
}

/** Host for the link pill (`harborandpine.com`), without `www.`. */
export function linkHost(href: string | null | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname.replace(/^www\./i, "") || null;
  } catch {
    return null;
  }
}

/** Second line of the broken tile. */
export function brokenImageDetail(src: string): string {
  const trimmed = src.trim();
  if (isUnresolvedCid(trimmed)) {
    const local = trimmed.slice(4).split("@")[0] || trimmed.slice(4);
    return `cid:${local} · not in this message`;
  }
  if (isRemoteImageSrc(trimmed)) return linkHost(trimmed) ?? "Remote image";
  return "Embedded image";
}

/** Retry makes sense only for a picture fetched over the network. */
export function canRetryImage(src: string): boolean {
  return isRemoteImageSrc(src);
}

export function openImageLabel(index: number, count: number, sender: string): string {
  const who = sender.trim();
  const base = count > 1 ? `Open image ${index + 1} of ${count}` : "Open image";
  return who ? `${base} from ${who}` : base;
}

export type PagerState = { show: boolean; label: string; canPrev: boolean; canNext: boolean };

/** The pager shows with 2+ openable images and never wraps. */
export function pagerState(index: number, count: number): PagerState {
  const safe = Math.min(Math.max(0, index), Math.max(0, count - 1));
  return {
    show: count >= 2,
    label: `${safe + 1} of ${Math.max(count, 1)}`,
    canPrev: count >= 2 && safe > 0,
    canNext: count >= 2 && safe < count - 1,
  };
}

export function stepPager(index: number, count: number, delta: number): number {
  if (count < 1) return 0;
  return Math.min(Math.max(0, index + delta), count - 1);
}

export type ViewerArrow = "prev" | "next" | "chips" | null;

/**
 * With two or more images ←/→ page and ↑/↓/Home/End keep moving between the footer chips.
 * With one image every arrow keeps moving between chips, as before.
 */
export function viewerArrowAction(key: string, count: number): ViewerArrow {
  if (count >= 2 && key === "ArrowLeft") return "prev";
  if (count >= 2 && key === "ArrowRight") return "next";
  if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown" || key === "Home" || key === "End") {
    return "chips";
  }
  return null;
}

/** The inverse transform that puts a picture laid out at `to` back over `from`. */
export function flipTransform(from: Rect, to: Rect): { x: number; y: number; sx: number; sy: number } {
  const sx = to.width > 0 ? from.width / to.width : 1;
  const sy = to.height > 0 ? from.height / to.height : 1;
  return { x: from.left - to.left, y: from.top - to.top, sx, sy };
}

export function flipTransformCss(from: Rect, to: Rect): string {
  const t = flipTransform(from, to);
  return `translate(${round(t.x)}px, ${round(t.y)}px) scale(${round(t.sx, 4)}, ${round(t.sy, 4)})`;
}

function round(value: number, places = 2): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

/** True when enough of the source sits inside the visible area to fly back to it. */
export function isRectVisible(rect: Rect, view: Rect): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  const left = Math.max(rect.left, view.left);
  const top = Math.max(rect.top, view.top);
  const right = Math.min(rect.left + rect.width, view.left + view.width);
  const bottom = Math.min(rect.top + rect.height, view.top + view.height);
  if (right <= left || bottom <= top) return false;
  const shown = (right - left) * (bottom - top);
  return shown / (rect.width * rect.height) >= 0.25;
}

/** Motion numbers from the handoff, in one place. */
export const MOTION = {
  ease: "cubic-bezier(.2, 0, 0, 1)",
  openMs: 240,
  openScrimMs: 200,
  openChromeDelayMs: 60,
  openChromeMs: 180,
  closeMs: 200,
  closeScrimMs: 160,
  closeChromeMs: 120,
  offscreenCloseMs: 160,
  offscreenScale: 0.96,
  pagerFadeMs: 160,
  pagerSlidePx: 12,
  pagerResizeMs: 200,
  ghostRadiusPx: 6,
  reducedOpenMs: 120,
  reducedCloseMs: 100,
} as const;

/**
 * Keyframes that move the flying picture from one rect to another by its real box, not a scale,
 * so its 6 px corners stay 6 px on every frame instead of shrinking with the scale.
 */
export function ghostKeyframes(from: Rect, to: Rect): Keyframe[] {
  const radius = `${MOTION.ghostRadiusPx}px`;
  const box = (r: Rect): Keyframe => ({
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    borderRadius: radius,
  });
  return [box(from), box(to)];
}

export type Size = { width: number; height: number };

/** The viewer body's size between two pictures, or null when paging doesn't change it. */
export function resizeKeyframes(from: Size, to: Size): Keyframe[] | null {
  if (Math.abs(from.width - to.width) < 0.5 && Math.abs(from.height - to.height) < 0.5) return null;
  return [
    { width: `${from.width}px`, height: `${from.height}px` },
    { width: `${to.width}px`, height: `${to.height}px` },
  ];
}

/** Progress of cubic-bezier(.2, 0, 0, 1) at time fraction t, for tests and the reference curve. */
export function openCurve(t: number): number {
  return cubicBezier(0.2, 0, 0, 1, t);
}

function cubicBezier(x1: number, y1: number, x2: number, y2: number, t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const bx = (u: number) => 3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u ** 2 * (1 - u) + u ** 3;
  const by = (u: number) => 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u ** 2 * (1 - u) + u ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < t) lo = mid;
    else hi = mid;
  }
  return by((lo + hi) / 2);
}
