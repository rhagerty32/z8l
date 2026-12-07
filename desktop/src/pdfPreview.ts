import { BoundedCache } from "./boundedCache.ts";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

const cache = new Map<string, Promise<PdfPageImage[]>>();
const MAX_PAGES = 12;

function bytesFromDataUrl(src: string): Uint8Array | null {
  const comma = src.indexOf(",");
  if (!src.startsWith("data:") || comma < 0) return null;
  const meta = src.slice(5, comma);
  const payload = src.slice(comma + 1);
  try {
    if (/;base64/i.test(meta)) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(payload));
  } catch {
    return null;
  }
}

export async function bytesFromSrc(src: string): Promise<Uint8Array> {
  const inline = bytesFromDataUrl(src);
  if (inline) return inline;
  const response = await fetch(src);
  if (!response.ok) throw new Error("Could not read the file.");
  return new Uint8Array(await response.arrayBuffer());
}

/** CSS pixels for one PDF point, so a page is shown at its real size. */
const CSS_PX_PER_PT = 96 / 72;

export type PdfPageImage = {
  src: string;
  /** Layout size in CSS pixels. The bitmap is denser so it stays sharp on screen. */
  width: number;
  height: number;
  /** Page size in PDF points (rotation applied). The text layer scales from these. */
  pointWidth: number;
  pointHeight: number;
};

async function renderPages(src: string): Promise<PdfPageImage[]> {
  const data = await bytesFromSrc(src);
  // PDF.js 6 no longer has `isEvalSupported` (it never evals font code now), and a document
  // is closed through its loading task.
  const task = getDocument({ data, useSystemFonts: true });
  const doc = await task.promise;
  const count = Math.min(doc.numPages, MAX_PAGES);
  const images: PdfPageImage[] = [];
  const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
  try {
    for (let number = 1; number <= count; number++) {
      const page = await doc.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: CSS_PX_PER_PT * dpr });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const canvasContext = canvas.getContext("2d");
      if (!canvasContext) continue;
      canvasContext.fillStyle = "#ffffff";
      canvasContext.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext, viewport }).promise;
      images.push({
        src: canvas.toDataURL("image/jpeg", 0.92),
        width: Math.max(1, Math.ceil(base.width * CSS_PX_PER_PT)),
        height: Math.max(1, Math.ceil(base.height * CSS_PX_PER_PT)),
        pointWidth: base.width,
        pointHeight: base.height,
      });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  if (!images.length) throw new Error("Could not draw the page.");
  return images;
}

/** First pages of a PDF, as images. Cached so the tile and the viewer share one render. */
export function pdfPageImages(src: string): Promise<PdfPageImage[]> {
  const cached = cache.get(src);
  if (cached) return cached;
  const pending = renderPages(src).catch((error: unknown) => {
    cache.delete(src);
    throw error;
  });
  cache.set(src, pending);
  return pending;
}

/** Search-result thumbnails: page 1 only, drawn at the size it is shown. Kept apart from the full-page cache above. */
const thumbs = new BoundedCache<string, Promise<string>>(200);
const THUMB_PARALLEL = 2;
let thumbRunning = 0;
const thumbWaiting: (() => void)[] = [];

/** pdf.js draws on the main thread, so a screen of results draws two pages at a time, not twenty. */
async function inThumbQueue<T>(task: () => Promise<T>): Promise<T> {
  if (thumbRunning >= THUMB_PARALLEL) await new Promise<void>((resolve) => thumbWaiting.push(resolve));
  thumbRunning += 1;
  try {
    return await task();
  } finally {
    thumbRunning -= 1;
    thumbWaiting.shift()?.();
  }
}

async function renderFirstPage(src: string, cssWidth: number): Promise<string> {
  const data = await bytesFromSrc(src);
  const task = getDocument({ data, useSystemFonts: true });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: (cssWidth * dpr) / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) throw new Error("Could not draw the page.");
    canvasContext.fillStyle = "#ffffff";
    canvasContext.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext, viewport }).promise;
    page.cleanup();
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    await task.destroy();
  }
}

/** Page 1 of a PDF as a small JPEG, `cssWidth` CSS pixels wide. Cached by source and size. */
export function pdfFirstPageThumb(src: string, cssWidth = 68): Promise<string> {
  const key = `${cssWidth}:${src}`;
  const cached = thumbs.get(key);
  if (cached) return cached;
  const pending = inThumbQueue(() => renderFirstPage(src, cssWidth)).catch((error: unknown) => {
    thumbs.delete(key);
    throw error;
  });
  thumbs.set(key, pending);
  return pending;
}
