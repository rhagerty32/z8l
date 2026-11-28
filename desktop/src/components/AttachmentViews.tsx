import { useRef, useState } from "react";
import { desktopAPI, type FetchAttachmentResult } from "../desktopApi";
import { bytes, relativeListTime } from "../format";
import type { Attachment, Message } from "../types";
import { EmptyState } from "./EmptyState";
import { lazyView } from "./lazyView";

/** The full-screen viewer only loads once a file is opened. */
const AttachmentPreview = lazyView(() => import("./AttachmentPreview"), "AttachmentPreview");

export const preloadAttachmentPreview = AttachmentPreview.preload;

export type ThreadFile = { file: Attachment; message: Message };

/** An image embedded in message HTML: base64 in older caches, a z8l-blob URL once stored in the blob store. */
const DATA_IMAGE = /(?:data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+|z8l-blob:\/\/local\/[a-f0-9]{64}\.[a-z]+)/g;
const fetchCache = new Map<string, Promise<FetchAttachmentResult | null>>();

export function isJunkAttachmentFilename(filename: string): boolean {
  const base = filename.trim().split(/[/\\]/).pop() ?? filename;
  return /^~wrd\d+/i.test(base) || /^~wrl\d+/i.test(base);
}

export function isOutlookInlineImageName(filename: string): boolean {
  const base = filename.trim().split(/[/\\]/).pop() ?? filename;
  return /^image\d{3}\.(png|jpe?g|gif|bmp|wmz)$/i.test(base);
}

export function isHiddenAttachmentChip(file: Attachment, message?: Message): boolean {
  if (isJunkAttachmentFilename(file.filename)) return true;
  if (!message || !isOutlookInlineImageName(file.filename)) return false;
  const html = `${message.htmlBody ?? ""}\n${message.rawHtmlBody ?? ""}`;
  if (/\bcid:/i.test(html)) return false;
  return /data:image\/|z8l-blob:\/\//i.test(html);
}

export function filesInMessages(messages: Message[]): ThreadFile[] {
  return messages.flatMap((message) =>
    message.attachments
      .filter((file) => !isHiddenAttachmentChip(file, message))
      .map((file) => ({ file, message })),
  );
}

export function attachmentTypeLabel(file: Attachment): string {
  const dot = file.filename.lastIndexOf(".");
  if (dot > 0) return file.filename.slice(dot + 1).toUpperCase();
  return file.kind === "image" ? "Image" : "File";
}

/** True when bytes are only on Gmail and have not been loaded locally. */
export function isGmailRemoteAttachment(file: Attachment): boolean {
  return Boolean(file.gmailAttachmentID) && !file.dataURL && !file.fileURL;
}

export function attachmentPreviewSrc(file: Attachment, message?: Message): string | null {
  if (file.dataURL) return file.dataURL;
  if (file.fileURL) return file.fileURL;
  if (file.gmailAttachmentID) return null;
  if (file.kind !== "image" || !message) return null;
  return dataUrlFromMessage(message, file.filename);
}

function dataUrlFromMessage(message: Message, filename: string): string | null {
  const html = `${message.htmlBody ?? ""}\n${message.body}`;
  const tags = html.match(/<img\b[^>]*>/gi) ?? [];
  const stem = filename.toLowerCase();
  for (const tag of tags) {
    const src = tag.match(/src\s*=\s*["']((?:data:image\/|z8l-blob:\/\/)[^"']+)["']/i)?.[1];
    if (!src) continue;
    if (tag.toLowerCase().includes(stem) || tag.toLowerCase().includes(stem.replace(/\.[a-z0-9]+$/, ""))) {
      return src;
    }
  }
  const urls = html.match(DATA_IMAGE) ?? [];
  return urls.length === 1 ? urls[0] : null;
}

export function fetchGmailAttachment(file: Attachment, message?: Message): Promise<FetchAttachmentResult | null> {
  const messageID = file.gmailMessageID ?? message?.gmailMessageID;
  const attachmentID = file.gmailAttachmentID;
  const api = desktopAPI();
  if (!messageID || !attachmentID || !api?.fetchAttachment) return Promise.resolve(null);
  const key = `${messageID}:${attachmentID}`;
  const cached = fetchCache.get(key);
  if (cached) return cached;
  const pending = api.fetchAttachment({
    gmailMessageID: messageID,
    gmailAttachmentID: attachmentID,
    filename: file.filename,
  }).then((result) => {
    if (!result) fetchCache.delete(key);
    return result;
  });
  fetchCache.set(key, pending);
  if (fetchCache.size > 24) {
    const first = fetchCache.keys().next().value;
    if (first && first !== key) fetchCache.delete(first);
  }
  return pending;
}

/** Load attachment bytes as a data URL for outbound integrations (e.g. Slack). */
export async function loadAttachmentDataURL(
  file: Attachment,
  message?: Message,
): Promise<string | null> {
  if (file.dataURL) return file.dataURL;
  if (file.fileURL) {
    try {
      const response = await fetch(file.fileURL);
      const blob = await response.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }
  const remote = await fetchGmailAttachment(file, message);
  return remote?.dataURL ?? null;
}

export function mimeFromSrc(src: string | null): string | null {
  if (!src?.startsWith("data:")) return null;
  return src.slice(5).split(";")[0] ?? null;
}

export function attachmentMetaLine(
  file: Attachment,
  extras: (string | null | undefined)[] = [],
): string {
  const parts = [
    attachmentTypeLabel(file),
    file.byteCount > 0 ? bytes(file.byteCount) : null,
    ...extras,
  ].filter(Boolean);
  return parts.join(" · ");
}

function AttachmentThumb({
  file,
  src,
  compact = false,
}: {
  file: Attachment;
  src: string | null;
  compact?: boolean;
}) {
  const type = attachmentTypeLabel(file);
  const image = Boolean(src) && (file.kind === "image" || Boolean(mimeFromSrc(src)?.startsWith("image/")));
  return (
    <div className={compact ? "attach-card-thumb is-compact" : "attach-card-thumb"} data-ext={type.toLowerCase()}>
      {image && src ? (
        <img src={src} alt="" />
      ) : (
        <span className="attach-card-type" aria-hidden>{type}</span>
      )}
    </div>
  );
}

function AttachmentCardBody({
  file,
  meta,
  compact = false,
}: {
  file: Attachment;
  meta?: string;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "attach-card-copy is-compact" : "attach-card-copy"}>
      <strong title={file.filename}>{file.filename}</strong>
      <span>{meta ?? attachmentMetaLine(file)}</span>
    </div>
  );
}

export function ComposerAttachmentChip({
  file,
  onRemove,
}: {
  file: Attachment;
  onRemove: () => void;
}) {
  const src = attachmentPreviewSrc(file);
  return (
    <div className="attach-card is-mini" data-ext={attachmentTypeLabel(file).toLowerCase()}>
      <AttachmentThumb file={file} src={src} compact />
      <AttachmentCardBody file={file} meta={attachmentMetaLine(file)} compact />
      <button
        type="button"
        className="attach-card-remove"
        aria-label={`Remove ${file.filename}`}
        onClick={onRemove}
      >
        ×
      </button>
    </div>
  );
}

export function AttachmentList({ message }: { message: Message }) {
  const files = message.attachments.filter((file) => !isHiddenAttachmentChip(file, message));
  if (files.length === 0) return null;
  return (
    <div className="attach-list">
      {files.map((file) => (
        <AttachmentView key={file.id} attachment={file} message={message} />
      ))}
    </div>
  );
}

export function AttachmentView({
  attachment,
  message,
  layout = "chip",
  senderName,
  className,
  itemKey,
  inspectable = false,
  onItemFocus,
  onItemPointerEnter,
}: {
  attachment: Attachment;
  message?: Message;
  layout?: "chip" | "rail";
  senderName?: string;
  className?: string;
  itemKey?: string;
  inspectable?: boolean;
  onItemFocus?: () => void;
  onItemPointerEnter?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const src = attachmentPreviewSrc(attachment, message);
  const meta =
    layout === "rail"
      ? attachmentMetaLine(attachment, [
          senderName,
          message ? relativeListTime(message.sentAt) : null,
        ])
      : attachmentMetaLine(attachment);
  const cardClass = ["attach-card", layout === "rail" ? "is-rail" : "", className].filter(Boolean).join(" ");

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        className={cardClass}
        data-ext={attachmentTypeLabel(attachment).toLowerCase()}
        data-attach-opener=""
        data-person-item={itemKey ? "" : undefined}
        data-person-key={itemKey}
        data-inspector-item={inspectable ? "" : undefined}
        data-inspector-key={inspectable ? itemKey : undefined}
        onClick={() => setOpen(true)}
        onFocus={onItemFocus}
        onPointerEnter={onItemPointerEnter}
        title={attachment.filename}
      >
        <AttachmentThumb file={attachment} src={src} />
        <AttachmentCardBody file={attachment} meta={meta} />
      </button>
      {open ? (
        <AttachmentPreview
          attachment={attachment}
          message={message}
          src={src}
          returnFocus={openerRef.current}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

export function ThreadAttachmentRail({
  files,
  senderName,
}: {
  files: ThreadFile[];
  senderName: (email: string) => string;
}) {
  if (files.length === 0) {
    return (
      <div className="thread-files-empty">
        <EmptyState
          well
          icon="paperclip"
          kicker="Files"
          title="No attachments"
          detail="Files shared in this conversation appear here."
        />
      </div>
    );
  }
  return (
    <div className="thread-file-rail">
      {files.map(({ file, message }) => (
        <AttachmentView
          key={file.id}
          attachment={file}
          message={message}
          layout="rail"
          senderName={senderName(message.from)}
        />
      ))}
    </div>
  );
}
