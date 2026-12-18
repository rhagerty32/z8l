/** Resize math for a photo in the composer. Corners and edges keep the aspect ratio. */

export const IMAGE_RESIZE_HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;

export type ImageResizeHandle = (typeof IMAGE_RESIZE_HANDLES)[number];

export const IMAGE_RESIZE_MIN = 48;

const HANDLE_SIGN: Record<ImageResizeHandle, { x: number; y: number }> = {
  nw: { x: -1, y: -1 },
  n: { x: 0, y: -1 },
  ne: { x: 1, y: -1 },
  e: { x: 1, y: 0 },
  se: { x: 1, y: 1 },
  s: { x: 0, y: 1 },
  sw: { x: -1, y: 1 },
  w: { x: -1, y: 0 },
};

export function resizeImageBox(input: {
  width: number;
  height: number;
  handle: ImageResizeHandle;
  dx: number;
  dy: number;
  min?: number;
  maxWidth: number;
  maxHeight: number;
}): { width: number; height: number } {
  const width = input.width;
  const height = input.height;
  if (!(width > 0) || !(height > 0)) return { width: Math.round(width) || 0, height: Math.round(height) || 0 };
  const min = input.min ?? IMAGE_RESIZE_MIN;
  const sign = HANDLE_SIGN[input.handle];
  const scaleW = sign.x ? (width + input.dx * sign.x) / width : 1;
  const scaleH = sign.y ? (height + input.dy * sign.y) / height : 1;
  let raw = 1;
  if (sign.x && sign.y) raw = Math.abs(scaleW - 1) >= Math.abs(scaleH - 1) ? scaleW : scaleH;
  else if (sign.x) raw = scaleW;
  else raw = scaleH;
  const minScale = Math.max(min / width, min / height);
  const maxW = input.maxWidth > 0 ? input.maxWidth : width;
  const maxH = input.maxHeight > 0 ? input.maxHeight : height;
  const maxScale = Math.min(maxW / width, maxH / height);
  const scale = Math.min(Math.max(raw, minScale), Math.max(maxScale, minScale));
  const nextWidth = Math.round(width * scale);
  const nextHeight = Math.max(1, Math.round(nextWidth / (width / height)));
  return { width: nextWidth, height: nextHeight };
}

/** Shrink a photo that is taller or wider than the composer can show. */
export function containComposerImage(img: HTMLImageElement, maxWidth: number, maxHeight: number): boolean {
  if (!(maxWidth >= IMAGE_RESIZE_MIN) || !(maxHeight >= 1)) return false;
  const rect = img.getBoundingClientRect();
  const width = rect.width || Number(img.getAttribute("width")) || 0;
  const height = rect.height || Number(img.getAttribute("height")) || 0;
  if (!(width > 0) || !(height > 0)) return false;
  if (width <= maxWidth + 1 && height <= maxHeight + 1) return false;
  const scale = Math.min(maxWidth / width, maxHeight / height);
  applyComposerImageSize(img, width * scale, height * scale);
  return true;
}

export function applyComposerImageSize(img: HTMLImageElement, width: number, height: number) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  img.setAttribute("width", String(w));
  img.setAttribute("height", String(h));
  img.style.width = `${w}px`;
  img.style.height = "auto";
  img.style.maxWidth = "100%";
  img.removeAttribute("data-z8l-fit");
}

export function composerImageMaxWidth(editor: HTMLElement): number {
  const style = getComputedStyle(editor);
  const pad = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  return Math.floor(editor.clientWidth - pad);
}

/**
 * Reply composer height. A photo uses the tall cap so the field can grow with it.
 * The expand button uses that same cap.
 */
export function composerEditorCap(input: {
  expanded: boolean;
  hasImage: boolean;
  threadHeight: number;
  collapsed: number;
  expandedMin: number;
  expandedMax: number;
}): number {
  const room = Math.max(
    input.expandedMin,
    Math.min(Math.round(input.threadHeight * 0.62), input.expandedMax),
  );
  if (input.expanded || input.hasImage) return room;
  return input.collapsed;
}

/** The part of a photo that sits inside the composer. The resize box uses this. */
export function visibleImageBox(
  image: { left: number; top: number; right: number; bottom: number },
  clip: { left: number; top: number; right: number; bottom: number },
): { left: number; top: number; width: number; height: number } | null {
  const left = Math.max(image.left, clip.left);
  const top = Math.max(image.top, clip.top);
  const right = Math.min(image.right, clip.right);
  const bottom = Math.min(image.bottom, clip.bottom);
  const width = right - left;
  const height = bottom - top;
  if (width < 2 || height < 2) return null;
  return { left, top, width, height };
}

/** Write the on-screen size for a new photo so the draft matches the editor. */
export function fitMarkedComposerImage(img: HTMLImageElement, maxWidth: number, maxHeight = Infinity): boolean {
  if (!img.hasAttribute("data-z8l-fit")) return false;
  if (!img.naturalWidth || !img.naturalHeight) return false;
  if (!Number.isFinite(maxWidth) || maxWidth < IMAGE_RESIZE_MIN) return false;
  if (!(maxHeight > 0)) return false;
  const scale = Math.min(1, maxWidth / img.naturalWidth, maxHeight / img.naturalHeight);
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  applyComposerImageSize(img, width, height);
  return true;
}

export function editorImageLimit(
  editor: HTMLElement,
  image: HTMLImageElement,
  input: { expanded: boolean; collapsed: number; expandedMin: number; expandedMax: number },
): { maxWidth: number; maxHeight: number } {
  const host = editor.closest(".thread-pane, .thread-workspace, .compose-new");
  const threadHeight = host?.clientHeight ?? window.innerHeight;
  const cap = editor.closest(".compose-new")
    ? Math.max(input.collapsed, Math.round(threadHeight * 0.7))
    : composerEditorCap({
        expanded: input.expanded,
        hasImage: true,
        threadHeight,
        collapsed: input.collapsed,
        expandedMin: input.expandedMin,
        expandedMax: input.expandedMax,
      });
  return imageFitLimit(editor, image, cap);
}

/** Room left for a photo once the composer grows to `cap`. */
export function imageFitLimit(editor: HTMLElement, image: HTMLImageElement, cap: number): { maxWidth: number; maxHeight: number } {
  const style = getComputedStyle(editor);
  const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
  const imageStyle = getComputedStyle(image);
  const marginY = (Number.parseFloat(imageStyle.marginTop) || 0) + (Number.parseFloat(imageStyle.marginBottom) || 0);
  const imageBox = image.offsetHeight + marginY;
  const other = Math.max(0, editor.scrollHeight - padY - imageBox);
  return {
    maxWidth: Math.max(IMAGE_RESIZE_MIN, Math.floor(editor.clientWidth - padX)),
    maxHeight: Math.max(IMAGE_RESIZE_MIN, Math.floor(cap - padY - other - marginY)),
  };
}

export function rangeKeepsComposerImage(range: Range, img: HTMLImageElement): boolean {
  if (range.startContainer === img || range.endContainer === img) return true;
  const parent = img.parentNode;
  if (parent && range.startContainer === parent && range.endContainer === parent) {
    const index = [...parent.childNodes].indexOf(img);
    if (index >= range.startOffset && index < range.endOffset) return true;
  }
  try {
    return range.intersectsNode(img);
  } catch {
    return false;
  }
}

export function watchComposerImageFit(
  root: ParentNode,
  limit: () => { maxWidth: number; maxHeight: number },
  onFit: () => void,
) {
  const fit = (node: HTMLImageElement, attempt: number) => {
    if (!node.isConnected || !node.hasAttribute("data-z8l-fit")) return;
    if (!node.naturalWidth || !node.naturalHeight) return;
    const box = limit();
    if (fitMarkedComposerImage(node, box.maxWidth, box.maxHeight)) {
      onFit();
      return;
    }
    if (attempt < 2) requestAnimationFrame(() => fit(node, attempt + 1));
  };
  for (const node of root.querySelectorAll("img[data-z8l-fit]")) {
    if (!(node instanceof HTMLImageElement)) continue;
    const start = () => fit(node, 0);
    if (node.complete && node.naturalWidth) start();
    else node.addEventListener("load", start, { once: true });
  }
}
