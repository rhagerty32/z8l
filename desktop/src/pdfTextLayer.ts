import { getDocument, normalizeUnicode, TextLayer, type PDFDocumentLoadingTask, type PDFDocumentProxy } from "pdfjs-dist";
import { bytesFromSrc } from "./pdfPreview.ts";
import { cleanCopiedPdfText } from "./previewText.ts";
import "./pdfTextLayer.css";

/**
 * Selectable text over the attachment viewer's page images, using pdf.js's own text layer.
 * Loaded on demand and built one page at a time as pages scroll into view. The page images stay
 * as they are; this only adds invisible, selectable spans on top of them.
 */

/** Documents kept open for the text layer, oldest first. Two covers the open viewer plus the last one. */
const MAX_OPEN_DOCS = 2;
type OpenDoc = { task: PDFDocumentLoadingTask | null; doc: Promise<PDFDocumentProxy> };
const docs = new Map<string, OpenDoc>();

function openDoc(src: string): Promise<PDFDocumentProxy> {
  const open = docs.get(src);
  if (open) {
    docs.delete(src);
    docs.set(src, open);
    return open.doc;
  }
  const entry: OpenDoc = { task: null, doc: Promise.resolve(null as unknown as PDFDocumentProxy) };
  entry.doc = bytesFromSrc(src).then((data) => {
    entry.task = getDocument({ data, useSystemFonts: true });
    return entry.task.promise;
  });
  entry.doc.catch(() => {
    if (docs.get(src) === entry) docs.delete(src);
  });
  docs.set(src, entry);
  while (docs.size > MAX_OPEN_DOCS) {
    const [oldest, stale] = docs.entries().next().value as [string, OpenDoc];
    docs.delete(oldest);
    void stale.doc.then(() => stale.task?.destroy(), () => undefined);
  }
  return entry.doc;
}

const pageTextCache = new Map<string, Promise<string[]>>();

/** Plain text of every page, in order. Same strings the text layer paints, so find can run before a page is on screen. */
export function pdfPagePlainText(src: string): Promise<string[]> {
  const cached = pageTextCache.get(src);
  if (cached) return cached;
  const pending = openDoc(src)
    .then(async (doc) => {
      const pages: string[] = [];
      for (let number = 1; number <= doc.numPages; number++) {
        const page = await doc.getPage(number);
        const content = await page.getTextContent();
        let text = "";
        for (const item of content.items) {
          if ("str" in item && typeof item.str === "string") text += item.str;
        }
        pages.push(text);
      }
      return pages;
    })
    .catch((error: unknown) => {
      pageTextCache.delete(src);
      throw error;
    });
  pageTextCache.set(src, pending);
  while (pageTextCache.size > MAX_OPEN_DOCS) {
    const oldest = pageTextCache.keys().next().value;
    if (oldest === undefined || oldest === src) break;
    pageTextCache.delete(oldest);
  }
  return pending;
}

/** Close the document the text layer opened for `src`, once its viewer is gone. */
export function closePdfTextDocument(src: string): void {
  const entry = docs.get(src);
  pageTextCache.delete(src);
  if (!entry) return;
  docs.delete(src);
  void entry.doc.then(() => entry.task?.destroy(), () => undefined);
}

export type PdfTextLayerHandle = { done: Promise<void>; cancel: () => void };

/**
 * Build the text layer for one page (1-based) into `container`. The container must sit exactly over
 * the page image and carry `--total-scale-factor` (CSS px per PDF point at zoom 1).
 */
export function renderPdfTextLayer(src: string, pageNumber: number, container: HTMLElement): PdfTextLayerHandle {
  let cancelled = false;
  let layer: TextLayer | null = null;
  const done = (async () => {
    const doc = await openDoc(src);
    if (cancelled) return;
    const page = await doc.getPage(pageNumber);
    if (cancelled) return;
    const viewport = page.getViewport({ scale: 1 });
    container.replaceChildren();
    layer = new TextLayer({
      textContentSource: page.streamTextContent({ includeMarkedContent: true, disableNormalization: true }),
      container,
      viewport,
    });
    await layer.render();
    if (cancelled) return;
    // pdf.js's selection helper: drags past the last line stop here instead of jumping to the page top.
    const end = document.createElement("div");
    end.className = "endOfContent";
    container.append(end);
    container.dataset.textReady = "true";
  })();
  done.catch(() => undefined);
  return {
    done,
    cancel: () => {
      cancelled = true;
      layer?.cancel();
    },
  };
}

/** Plain text for the clipboard, cleaned the way pdf.js's viewer does it. */
export function pdfClipboardText(selected: string): string {
  return cleanCopiedPdfText(selected, normalizeUnicode);
}
