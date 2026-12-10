/** File rows for the command bar and the Files view filter (#34). */
import { useState, type ReactNode } from "react";
import { thumbKind } from "../attachmentThumb";
import { attachmentMetaLine, attachmentTypeLabel, useTilePreview } from "./AttachmentViews";
import { ThumbBody } from "./ThumbBody";
import { useSeen } from "./useSeen";
import type { Attachment, Message } from "../types";
import { lazyView } from "./lazyView";

export const SearchAttachmentPreview = lazyView(() => import("./AttachmentPreview"), "AttachmentPreview");

/** A row must stay on screen this long before its thumbnail is fetched, so typing does not start downloads. */
const THUMB_SETTLE_MS = 220;
/** Drawn 34 px; the bitmap is the PDF at this width so it stays sharp at 2x. */
const THUMB_CSS_WIDTH = 34;

/** 34 px thumb: the picture, page 1, the top of a spreadsheet, or the file type on a neutral well. */
export function FileHitThumb({ file, message }: { file: Attachment; message: Message }) {
  const [ref, seen] = useSeen<HTMLSpanElement>("0px");
  const { src } = useTilePreview(file, message, seen, THUMB_SETTLE_MS);
  const [ready, setReady] = useState(false);
  const kind = thumbKind(file);
  const type = attachmentTypeLabel(file);
  return (
    <span
      ref={ref}
      className={["file-hit-thumb", ready && kind === "pdf" ? "is-page" : "", ready && kind === "sheet" ? "is-sheet" : "", ready ? "" : "is-type"].filter(Boolean).join(" ")}
      data-ext={type.toLowerCase()}
      aria-hidden
    >
      <ThumbBody
        file={file}
        src={src}
        pdfWidth={THUMB_CSS_WIDTH}
        onReady={setReady}
        fallback={<span>{type.length > 4 ? type.slice(0, 4) : type}</span>}
      />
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
