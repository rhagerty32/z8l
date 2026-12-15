/**
 * DOM side of inline image zoom. The sanitized message HTML is set with innerHTML, so the openable
 * pictures are marked up after the fact: each one gets a `.inline-img` wrapper with the expand chip
 * (and a link pill when it sits in a link), and a picture that fails to load becomes a quiet tile.
 * Kept free of React so it runs under happy-dom in `npm test`.
 */
import {
  brokenImageDetail,
  canRetryImage,
  isInlineImageSrc,
  isOpenableSize,
  isUnresolvedCid,
  linkHost,
  openImageLabel,
} from "./inlineImages.ts";

export const INLINE_IMG_CLASS = "inline-img";
const BROKEN_CLASS = "inline-img-broken";
const SVG_NS = "http://www.w3.org/2000/svg";

/** lucide maximize-2, image-off, arrow-up-right and rotate-ccw, drawn the way lucide-react draws them. */
const ICONS: Record<"maximize" | "imageOff" | "arrowUpRight" | "rotateCcw", [string, Record<string, string>][]> = {
  maximize: [
    ["path", { d: "M15 3h6v6" }],
    ["path", { d: "m21 3-7 7" }],
    ["path", { d: "m3 21 7-7" }],
    ["path", { d: "M9 21H3v-6" }],
  ],
  imageOff: [
    ["line", { x1: "2", x2: "22", y1: "2", y2: "22" }],
    ["path", { d: "M10.41 10.41a2 2 0 1 1-2.83-2.83" }],
    ["line", { x1: "13.5", x2: "6", y1: "13.5", y2: "21" }],
    ["line", { x1: "18", x2: "21", y1: "12", y2: "15" }],
    ["path", { d: "M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59" }],
    ["path", { d: "M21 15V5a2 2 0 0 0-2-2H9" }],
  ],
  arrowUpRight: [
    ["path", { d: "M7 7h10v10" }],
    ["path", { d: "M7 17 17 7" }],
  ],
  rotateCcw: [
    ["path", { d: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }],
    ["path", { d: "M3 3v5h5" }],
  ],
};

function icon(doc: Document, name: keyof typeof ICONS, size: number): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  for (const [k, v] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.75",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  })) {
    svg.setAttribute(k, v);
  }
  for (const [tag, attrs] of ICONS[name]) {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  }
  return svg;
}

/** The link an image sits in, when it has a real web address. */
export function imageLink(img: Element): HTMLAnchorElement | null {
  const link = img.closest("a[href]") as HTMLAnchorElement | null;
  if (!link) return null;
  return linkHost(link.getAttribute("href")) ? link : null;
}

export function isWrapped(img: HTMLImageElement): boolean {
  return Boolean(img.parentElement?.classList.contains(INLINE_IMG_CLASS));
}

/** Wrap one picture. The wrapper takes over the picture's margin and radius, so nothing moves. */
export function wrapInlineImage(img: HTMLImageElement): HTMLElement {
  if (isWrapped(img)) return img.parentElement as HTMLElement;
  const doc = img.ownerDocument;
  const wrapper = doc.createElement("span");
  wrapper.className = INLINE_IMG_CLASS;
  wrapper.setAttribute("data-inline-img", "");
  const link = imageLink(img);
  if (link) {
    wrapper.classList.add("is-linked");
  } else {
    wrapper.setAttribute("role", "button");
    wrapper.setAttribute("tabindex", "0");
  }
  img.parentNode?.insertBefore(wrapper, img);
  wrapper.appendChild(img);

  const chips = doc.createElement("span");
  chips.className = "inline-img-chips";
  if (link) {
    const pill = doc.createElement("span");
    pill.className = "inline-img-link";
    pill.setAttribute("aria-hidden", "true");
    pill.setAttribute("data-host", linkHost(link.getAttribute("href")) ?? "");
    pill.appendChild(icon(doc, "arrowUpRight", 12));
    chips.appendChild(pill);
  }
  const chip = doc.createElement("button");
  chip.type = "button";
  chip.className = "inline-img-expand";
  chip.setAttribute("aria-label", "Open image");
  chip.setAttribute("title", "Open image");
  chip.setAttribute("tabindex", "-1");
  chip.setAttribute("data-inline-img-open", "");
  chip.appendChild(icon(doc, "maximize", 14));
  chips.appendChild(chip);
  wrapper.appendChild(chips);
  return wrapper;
}

export function unwrapInlineImage(wrapper: HTMLElement): HTMLImageElement | null {
  const img = wrapper.querySelector<HTMLImageElement>(":scope > img");
  if (!img) return null;
  wrapper.parentNode?.insertBefore(img, wrapper);
  wrapper.remove();
  return img;
}

const brokenSources = new WeakMap<HTMLElement, HTMLImageElement>();

/** Swap a picture that didn't load for the quiet tile. Retry shows only for remote pictures. */
export function markBroken(img: HTMLImageElement): HTMLElement {
  const doc = img.ownerDocument;
  const src = img.getAttribute("src") ?? "";
  const detail = brokenImageDetail(src);
  const target = isWrapped(img) ? (img.parentElement as HTMLElement) : img;
  const tile = doc.createElement("span");
  tile.className = BROKEN_CLASS;
  tile.setAttribute("data-inline-img-broken", "");
  tile.setAttribute("role", "img");
  tile.setAttribute("aria-label", `Image didn’t load. ${detail}`);
  tile.appendChild(icon(doc, "imageOff", 16));
  const text = doc.createElement("span");
  text.className = "inline-img-broken-text";
  // Text comes from attributes through CSS, so thread find, select and copy skip the tile.
  text.setAttribute("data-title", "Image didn’t load");
  text.setAttribute("data-detail", detail);
  text.setAttribute("aria-hidden", "true");
  tile.appendChild(text);
  if (canRetryImage(src)) {
    const retry = doc.createElement("button");
    retry.type = "button";
    retry.className = "inline-img-retry";
    retry.setAttribute("data-inline-img-retry", "");
    retry.setAttribute("aria-label", "Retry");
    retry.setAttribute("data-label", "Retry");
    retry.appendChild(icon(doc, "rotateCcw", 12));
    tile.appendChild(retry);
  }
  target.parentNode?.insertBefore(tile, target);
  target.remove();
  const fresh = doc.createElement("img");
  for (const attr of Array.from(img.attributes)) fresh.setAttribute(attr.name, attr.value);
  brokenSources.set(tile, fresh);
  return tile;
}

/** Put the picture back for another try. */
export function retryBroken(tile: HTMLElement): HTMLImageElement | null {
  const img = brokenSources.get(tile);
  if (!img) return null;
  brokenSources.delete(tile);
  tile.parentNode?.insertBefore(img, tile);
  tile.remove();
  return img;
}

/** A picture that failed (or never could load) before we got to it. A picture that already painted stays. */
export function looksBroken(img: HTMLImageElement): boolean {
  if (img.naturalWidth > 0) return false;
  const src = img.getAttribute("src") ?? "";
  if (isUnresolvedCid(src)) return true;
  return img.complete && Boolean(src);
}

export type MeasureImage = (img: HTMLImageElement) => { width: number; height: number };

const defaultMeasure: MeasureImage = (img) => {
  const r = img.getBoundingClientRect();
  return { width: r.width, height: r.height };
};

/**
 * Bring every picture in `root` in line with its rendered size: wrap the openable ones, unwrap the
 * ones that shrank under the threshold, tile the broken ones, then number the openable ones in DOM
 * order for their labels. Returns the openable wrappers.
 */
export function syncInlineImages(root: HTMLElement, sender: string, measure: MeasureImage = defaultMeasure): HTMLElement[] {
  for (const img of Array.from(root.querySelectorAll<HTMLImageElement>("img"))) {
    if (img.closest(`.${BROKEN_CLASS}`)) continue;
    const src = img.getAttribute("src") ?? "";
    if (!isInlineImageSrc(src)) continue;
    if (looksBroken(img)) {
      markBroken(img);
      continue;
    }
    const loaded = img.complete && img.naturalWidth > 0;
    const size = loaded ? measure(img) : { width: 0, height: 0 };
    const openable = loaded && isOpenableSize(size.width, size.height);
    if (openable) wrapInlineImage(img);
    else if (isWrapped(img)) unwrapInlineImage(img.parentElement as HTMLElement);
  }
  const wrappers = openableWrappers(root);
  wrappers.forEach((wrapper, index) => {
    const label = openImageLabel(index, wrappers.length, sender);
    if (wrapper.classList.contains("is-linked")) {
      wrapper.removeAttribute("aria-label");
      wrapper.querySelector(".inline-img-expand")?.setAttribute("aria-label", label);
    } else {
      wrapper.setAttribute("aria-label", label);
    }
    wrapper.setAttribute("data-inline-index", String(index));
  });
  return wrappers;
}

export function openableWrappers(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`.${INLINE_IMG_CLASS}`));
}

export type InlineOpenIntent = { kind: "open"; wrapper: HTMLElement } | { kind: "retry"; tile: HTMLElement } | null;

/**
 * What a click inside the message body means. A plain click on a linked picture still follows
 * the link; the chip or an Option-click opens the viewer instead.
 */
export function clickIntent(target: EventTarget | null, altKey: boolean): InlineOpenIntent {
  if (!(target instanceof Element)) return null;
  const retry = target.closest("[data-inline-img-retry]");
  if (retry) {
    const tile = retry.closest<HTMLElement>("[data-inline-img-broken]");
    return tile ? { kind: "retry", tile } : null;
  }
  const wrapper = target.closest<HTMLElement>(`.${INLINE_IMG_CLASS}`);
  if (!wrapper) return null;
  if (target.closest("[data-inline-img-open]")) return { kind: "open", wrapper };
  if (wrapper.classList.contains("is-linked")) return altKey ? { kind: "open", wrapper } : null;
  return { kind: "open", wrapper };
}

/** Enter or Space on an image opens it. On a link around an image, Enter follows the link and Option-Enter opens it. */
export function keyIntent(target: EventTarget | null, key: string, altKey: boolean): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  if (key !== "Enter" && key !== " ") return null;
  if (target.classList.contains(INLINE_IMG_CLASS) && !target.classList.contains("is-linked")) return target as HTMLElement;
  if (target.tagName === "A" && key === "Enter" && altKey) {
    return target.querySelector<HTMLElement>(`.${INLINE_IMG_CLASS}`);
  }
  return null;
}
