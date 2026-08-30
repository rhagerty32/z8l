import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { bytes } from "../format";
import { Icon } from "../icons";
import { actions } from "../store";
import type { Attachment, Message } from "../types";

const DATA_IMAGE = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g;

/** Gmail-linked parts stay filename-only — never fetch attachment bytes. */
export function isGmailRemoteAttachment(file: Attachment): boolean {
  return Boolean(file.gmailAttachmentID);
}

export function attachmentPreviewSrc(file: Attachment, message?: Message): string | null {
  if (isGmailRemoteAttachment(file)) return null;
  if (file.dataURL) return file.dataURL;
  if (file.fileURL) return file.fileURL;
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

export function AttachmentList({ message }: { message: Message }) {
  if (message.attachments.length === 0) return null;
  return (
    <div className="attach-list">
      {message.attachments.map((file) => (
        <AttachmentView key={file.id} attachment={file} message={message} />
      ))}
    </div>
  );
}

export function AttachmentView({
  attachment,
  message,
}: {
  attachment: Attachment;
  message?: Message;
}) {
  const [open, setOpen] = useState(false);
  const src = attachmentPreviewSrc(attachment, message);

  return (
    <>
      {attachment.kind === "image" && src ? (
        <button type="button" className="attach-image" onClick={() => setOpen(true)} title={attachment.filename}>
          <img src={src} alt={attachment.filename} />
          <span>{attachment.filename}</span>
        </button>
      ) : (
        <button type="button" className="attach is-button" onClick={() => setOpen(true)} title={attachment.filename}>
          <Icon name="paperclip" size={13} />
          {attachment.filename}
          {attachment.byteCount > 0 ? <em>{bytes(attachment.byteCount)}</em> : null}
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
  const remote = isGmailRemoteAttachment(attachment);
  const canDownload = Boolean(src) && !remote;
  const threadID = message?.conversationID ?? null;
  const pdf = Boolean(src) && isPdfAttachment(attachment, src);
  const image = Boolean(src) && (attachment.kind === "image" || Boolean(mimeFromSrc(src)?.startsWith("image/")));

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

  const download = () => {
    if (!src || remote) return;
    downloadLocal(src, attachment.filename);
  };

  const forward = () => {
    actions().beginCompose({
      attachments: [attachment],
      subject: attachment.filename ? `Fwd: ${attachment.filename}` : "",
    });
    onClose();
  };

  const attachToThread = () => {
    if (!threadID) return;
    actions().addDraftAttachment(threadID, attachment);
    onClose();
  };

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
          <strong id="attach-preview-title">{attachment.filename}</strong>
          <button className="ghost-chip" type="button" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="attach-preview-body">
          {image && src ? (
            <img className="attach-preview-img" src={src} alt={attachment.filename} />
          ) : pdf && src ? (
            <iframe className="attach-preview-pdf" title={attachment.filename} src={src} />
          ) : (
            <div className="attach-preview-placeholder">
              <Icon name="paperclip" size={28} />
              <strong>{attachment.filename}</strong>
              <span>{typeLabel(attachment, src)}</span>
              {attachment.byteCount > 0 ? <em>{bytes(attachment.byteCount)}</em> : null}
              {remote || !src ? <em>Not available locally</em> : null}
            </div>
          )}
        </div>
        <div className="attach-preview-actions">
          <button
            className="ghost-chip"
            type="button"
            disabled={!canDownload}
            title={canDownload ? "Download" : "Not available locally"}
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
