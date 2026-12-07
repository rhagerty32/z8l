import { useMemo } from "react";
import {
  dataUriByteCount,
  inlineDownloadName,
  inlineImageDate,
  inlineImageFilename,
  inlineImageMeta,
  inlineImageTitle,
  inlineImageType,
} from "../inlineImages";
import type { Attachment } from "../types";
import { AttachmentPreview } from "./AttachmentPreview";

/** The attachment viewer in inline-image mode: its own kicker, title and meta, a pager, Download and Copy image. */
export function InlineImageViewer({
  wrappers,
  index,
  sender,
  sentAt,
  onIndex,
  onClose,
}: {
  wrappers: HTMLElement[];
  index: number;
  sender: string;
  sentAt?: string;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const wrapper = wrappers[index] ?? null;
  const img = wrapper?.querySelector<HTMLImageElement>(":scope > img") ?? null;
  const src = img ? img.currentSrc || img.getAttribute("src") || "" : "";
  const info = useMemo(() => {
    const filename = inlineImageFilename(src, img?.getAttribute("alt"));
    const type = inlineImageType(src, filename);
    const title = inlineImageTitle(filename, sender);
    const bytes = dataUriByteCount(src);
    const meta = inlineImageMeta({
      type,
      width: img?.naturalWidth,
      height: img?.naturalHeight,
      bytes,
      date: inlineImageDate(sentAt),
    });
    const attachment: Attachment = {
      id: `inline-image:${index}:${src.length}`,
      filename: inlineDownloadName(filename, title, type),
      byteCount: bytes ?? 0,
      kind: "image",
      dataURL: src,
    };
    return { title, meta, attachment };
  }, [src, img, sender, sentAt, index]);

  if (!wrapper || !src) return null;
  return (
    <AttachmentPreview
      attachment={info.attachment}
      src={src}
      returnFocus={wrapper.classList.contains("is-linked") ? wrapper.closest("a") : wrapper}
      onClose={onClose}
      inline={{
        title: info.title,
        meta: info.meta,
        index,
        count: wrappers.length,
        onPage: onIndex,
        source: (at) => wrappers[at] ?? null,
      }}
    />
  );
}
