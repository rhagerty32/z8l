import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { desktopAPI, type FetchAttachmentResult } from "../desktopApi";
import { bytes, relativeListTime } from "../format";
import { actions } from "../store";
import { EmptyState } from "./EmptyState";
import type { Attachment, Message } from "../types";

export type ThreadFile = { file: Attachment; message: Message };

const DATA_IMAGE = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;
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
  return /data:image\//i.test(html);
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
    const src = tag.match(/src\s*=\s*["'](data:image\/[^"']+)["']/i)?.[1];
    if (!src) continue;
    if (tag.toLowerCase().includes(stem) || tag.toLowerCase().includes(stem.replace(/\.[a-z0-9]+$/, ""))) {
      return src;
    }
  }
  const urls = html.match(DATA_IMAGE) ?? [];
  return urls.length === 1 ? urls[0] : null;
}

function fetchGmailAttachment(file: Attachment, message?: Message): Promise<FetchAttachmentResult | null> {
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

function downloadLocal(src: string, filename: string) {
  const a = document.createElement("a");
  a.href = src;
  a.download = filename;
  a.rel = "noreferrer";
  a.click();
}

function mimeFromSrc(src: string | null): string | null {
  if (!src?.startsWith("data:")) return null;
  return src.slice(5).split(";")[0] ?? null;
}

function isPdfAttachment(file: Attachment, src: string | null): boolean {
  if (file.filename.toLowerCase().endsWith(".pdf")) return true;
  const mime = mimeFromSrc(src);
  return mime === "application/pdf";
}

function typeLabel(file: Attachment, src: string | null): string {
  const mime = mimeFromSrc(src);
  if (mime) return mime;
  const dot = file.filename.lastIndexOf(".");
  if (dot > 0) return file.filename.slice(dot + 1).toUpperCase();
  return file.kind === "image" ? "Image" : "File";
}

function attachmentMetaLine(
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
}: {
  attachment: Attachment;
  message?: Message;
  layout?: "chip" | "rail";
  senderName?: string;
}) {
  const [open, setOpen] = useState(false);
  const src = attachmentPreviewSrc(attachment, message);
  const meta =
    layout === "rail"
      ? attachmentMetaLine(attachment, [
          senderName,
          message ? relativeListTime(message.sentAt) : null,
        ])
      : attachmentMetaLine(attachment);

  return (
    <>
      {layout === "rail" ? (
        <button
          type="button"
          className="attach-card is-rail"
          data-ext={attachmentTypeLabel(attachment).toLowerCase()}
          onClick={() => setOpen(true)}
          title={attachment.filename}
        >
          <AttachmentThumb file={attachment} src={src} />
          <AttachmentCardBody file={attachment} meta={meta} />
        </button>
      ) : (
        <button
          type="button"
          className="attach-card"
          data-ext={attachmentTypeLabel(attachment).toLowerCase()}
          onClick={() => setOpen(true)}
          title={attachment.filename}
        >
          <AttachmentThumb file={attachment} src={src} />
          <AttachmentCardBody file={attachment} meta={meta} />
        </button>
      )}
      {open ? (
        <AttachmentPreview
          attachment={attachment}
          message={message}
          src={src}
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

function AttachmentPreview({
  attachment,
  message,
  src,
  onClose,
}: {
  attachment: Attachment;
  message?: Message;
  src: string | null;
  onClose: () => void;
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(src);
  const [status, setStatus] = useState<"ready" | "loading" | "error">(src ? "ready" : "loading");
  const threadID = message?.conversationID ?? null;
  const previewSrc = loadedSrc ?? src;
  const pdf = Boolean(previewSrc) && isPdfAttachment(attachment, previewSrc);
  const image = Boolean(previewSrc) && (attachment.kind === "image" || Boolean(mimeFromSrc(previewSrc)?.startsWith("image/")));
  const canDownload = Boolean(previewSrc);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (src) {
      setLoadedSrc(src);
      setStatus("ready");
      return;
    }
    let cancelled = false;
    setStatus("loading");
    void fetchGmailAttachment(attachment, message).then((result) => {
      if (cancelled) return;
      if (result?.dataURL) {
        setLoadedSrc(result.dataURL);
        setStatus("ready");
        return;
      }
      setStatus("error");
    });
    return () => {
      cancelled = true;
    };
  }, [attachment, message, src]);

  const download = () => {
    if (!previewSrc) return;
    downloadLocal(previewSrc, attachment.filename);
  };

  const usable = previewSrc ? { ...attachment, dataURL: previewSrc } : attachment;

  const forward = () => {
    actions().beginCompose({
      attachments: [usable],
      subject: attachment.filename ? `Fwd: ${attachment.filename}` : "",
    });
    onClose();
  };

  const attachToThread = () => {
    if (!threadID) return;
    actions().addDraftAttachment(threadID, usable);
    onClose();
  };

  const meta = attachmentMetaLine(attachment);
  const missingLabel =
    status === "loading"
      ? "Loading from Gmail…"
      : isGmailRemoteAttachment(attachment)
        ? "Couldn’t load from Gmail"
        : "Not available locally";
  const missingTone =
    status === "loading"
      ? "loading"
      : status === "error" && isGmailRemoteAttachment(attachment)
        ? "error"
        : "default";

  let body: ReactNode;
  if (image && previewSrc) {
    body = <img className="attach-preview-img" src={previewSrc} alt={attachment.filename} />;
  } else if (pdf && previewSrc) {
    body = <iframe className="attach-preview-pdf" title={attachment.filename} src={previewSrc} />;
  } else if (status === "loading") {
    body = (
      <EmptyState
        well
        compact
        icon="paperclip"
        tone="loading"
        title="Loading preview"
        detail="Fetching this file from Gmail…"
      />
    );
  } else if (!previewSrc) {
    body = (
      <EmptyState
        well
        compact
        icon="paperclip"
        tone={missingTone}
        title={missingLabel}
        detail={
          isGmailRemoteAttachment(attachment)
            ? "Check the connection and try again."
            : "This file isn’t stored on this Mac yet."
        }
      />
    );
  } else {
    body = (
      <EmptyState
        well
        compact
        icon="paperclip"
        kicker={attachmentTypeLabel(attachment)}
        title="No inline preview"
        detail={meta || typeLabel(attachment, previewSrc)}
      />
    );
  }

  return createPortal(
    <div className="attach-preview-overlay" role="presentation" onClick={onClose}>
      <div
        className="attach-preview-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="attach-preview-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="attach-preview-header">
          <div className="attach-preview-heading">
            <span className="attach-preview-kicker">Attachment</span>
            <strong id="attach-preview-title" title={attachment.filename}>
              {attachment.filename}
            </strong>
            {meta ? <span className="attach-preview-meta">{meta}</span> : null}
          </div>
          <button className="ghost-chip" type="button" onClick={onClose}>
            Close
            <kbd className="shortcut-keycap">Esc</kbd>
          </button>
        </header>
        <div className="attach-preview-body">{body}</div>
        <div className="attach-preview-actions">
          <button
            className="ghost-chip"
            type="button"
            disabled={!canDownload}
            title={canDownload ? "Download" : missingLabel}
            onClick={download}
          >
            Download
          </button>
          <button className="ghost-chip" type="button" onClick={forward}>
            Forward
          </button>
          <button
            className="ghost-chip"
            type="button"
            disabled={!threadID}
            title={threadID ? "Attach to this thread’s reply" : "No thread"}
            onClick={attachToThread}
          >
            Attach to this thread
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
