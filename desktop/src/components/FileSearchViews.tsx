/** File rows for the command bar and the Files view filter (#34). */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  attachmentMetaLine,
  attachmentPreviewSrc,
  attachmentTypeLabel,
  fetchGmailAttachment,
  isGmailRemoteAttachment,
  isImageFile,
  isPdfFile,
} from "./AttachmentViews";
import type { Attachment, Message } from "../types";
import { lazyView } from "./lazyView";

export const SearchAttachmentPreview = lazyView(() => import("./AttachmentPreview"), "AttachmentPreview");

/** Files bigger than this keep their type label until opened; a thumbnail is not worth the download. */
export const THUMB_MAX_BYTES = 15 * 1024 * 1024;
/** A row must stay on screen this long before its thumbnail is fetched, so typing does not start downloads. */
const THUMB_SETTLE_MS = 220;
/** Drawn 34 px; the bitmap is the PDF at this width so it stays sharp at 2x. */
const THUMB_CSS_WIDTH = 34;

/** Only Gmail-only images and PDFs under the cap get a thumbnail. Local files always do. */
export function wantsGmailThumb(file: Attachment): boolean {
  if (!isGmailRemoteAttachment(file)) return false;
  if (file.byteCount > THUMB_MAX_BYTES) return false;
  return file.kind === "image" || file.filename.toLowerCase().endsWith(".pdf");
}

/** True once the element has been on screen, and stays true. A row scrolled far out of the list never loads. */
function useSeen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setSeen(true);
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen];
}

function useHitPreview(file: Attachment, message: Message, seen: boolean): string | null {
  const local = attachmentPreviewSrc(file, message);
  const [remote, setRemote] = useState<string | null>(null);
  useEffect(() => {
    setRemote(null);
    if (local || !seen || !wantsGmailThumb(file)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchGmailAttachment(file, message).then((result) => {
        if (!cancelled) setRemote(result?.dataURL ?? null);
      });
    }, THUMB_SETTLE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [file, message, local, seen]);
  return local ?? remote;
}

/** 34 px thumb: the image, page 1 of a PDF, or the file type on a neutral well. */
export function FileHitThumb({ file, message }: { file: Attachment; message: Message }) {
  const [ref, seen] = useSeen<HTMLSpanElement>();
  const src = useHitPreview(file, message, seen);
  const image = Boolean(src) && isImageFile(file, src);
  const pdf = Boolean(src) && isPdfFile(file, src);
  const [page, setPage] = useState<string | null>(null);
  useEffect(() => {
    setPage(null);
    if (!pdf || !src || !seen) return;
    let cancelled = false;
    void import("../pdfPreview")
      .then(({ pdfFirstPageThumb }) => pdfFirstPageThumb(src, THUMB_CSS_WIDTH))
      .then(
        (url) => {
          if (!cancelled) setPage(url);
        },
        () => {},
      );
    return () => {
      cancelled = true;
    };
  }, [pdf, src, seen]);
  const type = attachmentTypeLabel(file);
  const shown = image ? src : page;
  return (
    <span
      ref={ref}
      className={["file-hit-thumb", pdf && shown ? "is-page" : "", shown ? "" : "is-type"].filter(Boolean).join(" ")}
      data-ext={type.toLowerCase()}
      aria-hidden
    >
      {shown ? <img src={shown} alt="" draggable={false} /> : <span>{type.length > 4 ? type.slice(0, 4) : type}</span>}
    </span>
  );
}

/** `PDF · 212 KB · Maya Chen · Northline brand refresh: SOW v3` */
export function fileHitMeta(file: Attachment, sender: string, subject: string): string {
  return attachmentMetaLine(file, [sender, subject]);
}

/** Wrap the characters at `indexes` (a file name's match positions) in a highlight span. */
export function highlightName(text: string, indexes: number[], className = "command-palette-hit"): ReactNode {
  if (!indexes.length) return text;
  const marks = new Set(indexes);
  const out: ReactNode[] = [];
  let buf = "";
  let on = false;
  const flush = (key: string) => {
    if (!buf) return;
    out.push(
      on ? (
        <span key={key} className={className}>
          {buf}
        </span>
      ) : (
        buf
      ),
    );
    buf = "";
  };
  for (let i = 0; i < text.length; i++) {
    const next = marks.has(i);
    if (next !== on) flush(`h${i}`);
    on = next;
    buf += text[i];
  }
  flush("end");
  return out;
}
