import { isCalendarAttachment, visibleAttachments } from "../invites/inviteAttachments";
import { ChevronDown, Eye, Forward, ArrowUpToLine, Maximize2, X } from "lucide-react";
import { Icon } from "../icons";
import { railMatches } from "../fileSearch.ts";
import { thumbKind, wantsThumbDownload } from "../attachmentThumb";
import { isAudioAttachment } from "../audioAttachment";
import { isVideoAttachment } from "../videoAttachment";
import { AudioTilePlayer } from "./AudioAttachment";
import { VideoTileHandoff, type VideoHandoffController } from "./VideoTileHandoff";
import { highlightName } from "./FileSearchViews";
import { ThumbBody } from "./ThumbBody";
import { useSeen } from "./useSeen";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { stepPersonItem } from "../personPopoverNav";
import { eventMatchesShortcut } from "../shortcuts";
import { filesPreview } from "../uiPreview";
import { beginAttachmentDrag, endAttachmentDrag } from "../attachmentDrag";
import { beginNativeAttachmentDrag, canStartNativeAttachmentDrag, primeAttachmentFileDrag } from "../attachmentFileDrag";
import { downloadAttachment, forwardAttachment, saveAttachmentToDrive } from "../attachmentFileActions";
import { desktopAPI, type FetchAttachmentResult } from "../desktopApi";
import driveLogo from "../smartCards/logos/drive.svg";
import { DriveFolderPickDialog } from "./DriveFolderBrowser";
import { DownloadIconMorph, DownloadMenuLabel, DownloadMorphButton, downloadMenuIcon, useDownloadMorph } from "./DownloadMorph";
import { bytes, relativeListTime } from "../format";
import type { Attachment, Message } from "../types";
import { ContextMenu, MenuItem, placeAnchoredPopover, restoreContextMenuFocus } from "./ContextMenu";
import { createPortal } from "react-dom";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState, SurfaceHint } from "./EmptyState";
import { lazyView } from "./lazyView";
import {
  dedupeKey,
  hiddenButtonLabel,
  hiddenPopoverRows,
  hiddenRepeatsFor,
  isHiddenInBubble,
  markDuplicates,
  partKeyOf,
  sentTimesLabel,
  type HiddenRepeat,
  type HiddenRow,
  uniqueFilesInMessages,
  type ThreadFile as DedupedFile,
} from "../attachmentDedupe";
import { revealAttachment, useDedupe, useUniqueFiles } from "../attachmentDedupeState";
import { getAttachmentHashes, mergeAttachmentHashes } from "../attachmentHashStore";
import { isSheetAttachment } from "../sheet/detect";
import { INLINE_SHEET_COLS, INLINE_SHEET_ROWS, sheetToGridHtml } from "../sheet/gridHtml";
import { GridFullScreen } from "./GridFullScreen";

/** The full-screen viewer only loads once a file is opened. */
const AttachmentPreview = lazyView(() => import("./AttachmentPreview"), "AttachmentPreview");

export const preloadAttachmentPreview = AttachmentPreview.preload;

export type ThreadFile = DedupedFile;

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
  // An invite's .ics is shown as the invite card, so it leaves file chips, the rail and dedupe.
  if (message?.invite && isCalendarAttachment(file)) return true;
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

function sentWhen(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** Same list without a hook, for a popover that is built on open. Reads the hashes known right now. */
export function uniqueFilesNow(messages: Message[]): ThreadFile[] {
  if (!messages.some((message) => message.attachments.length > 0)) return [];
  return uniqueFilesInMessages(messages, markDuplicates(messages, getAttachmentHashes(), isHiddenAttachmentChip), isHiddenAttachmentChip);
}

/** Each distinct file in these messages once, with "Sent N times" when it repeats. Re-renders as hashes arrive. */
export function useUniqueThreadFiles(messages: Message[]): ThreadFile[] {
  return useUniqueFiles(messages, isHiddenAttachmentChip);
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

/** True when bytes are only on HubSpot (CRM email) and not loaded locally. */
export function isHubSpotRemoteAttachment(file: Attachment): boolean {
  return Boolean(file.hubspotFileID) && !file.dataURL && !file.fileURL;
}

export function isRemoteAttachment(file: Attachment): boolean {
  return isGmailRemoteAttachment(file) || isHubSpotRemoteAttachment(file);
}

export function remoteAttachmentSource(file: Attachment): string {
  return file.hubspotFileID ? "HubSpot" : "Gmail";
}

export function attachmentPreviewSrc(file: Attachment, message?: Message): string | null {
  if (file.dataURL) return file.dataURL;
  if (file.fileURL) return file.fileURL;
  if (file.gmailAttachmentID || file.hubspotFileID) return null;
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

/** Cache keys of finished downloads by content hash, so a repeat of a file already loaded never goes back to Gmail. */
const cacheKeyByHash = new Map<string, string>();

export function fetchGmailAttachment(file: Attachment, message?: Message): Promise<FetchAttachmentResult | null> {
  const messageID = file.gmailMessageID ?? message?.gmailMessageID;
  const attachmentID = file.gmailAttachmentID;
  const api = desktopAPI();
  if (!messageID || !attachmentID || !api?.fetchAttachment) return Promise.resolve(null);
  const key = `${messageID}:${attachmentID}`;
  const cached = fetchCache.get(key);
  if (cached) return cached;
  const hashId = message ? dedupeKey(file, message) : `${messageID}|${partKeyOf(file)}`;
  const knownHash = hashId ? getAttachmentHashes()[hashId] : undefined;
  const twinKey = knownHash ? cacheKeyByHash.get(knownHash) : undefined;
  const twin = twinKey ? fetchCache.get(twinKey) : undefined;
  if (twin) {
    fetchCache.set(key, twin);
    return twin;
  }
  const pending = api.fetchAttachment({
    gmailMessageID: messageID,
    gmailAttachmentID: attachmentID,
    filename: file.filename,
    partKey: partKeyOf(file),
    byteCount: file.byteCount,
    mimeType: file.mimeType,
  }).then((result) => {
    if (!result || result.error) {
      fetchCache.delete(key);
      if (result?.error) remoteErrorByFileId.set(file.id, result.error);
      return result;
    }
    remoteErrorByFileId.delete(file.id);
    if (result.sha256) {
      cacheKeyByHash.set(result.sha256, key);
      mergeAttachmentHashes({ [`${messageID}|${partKeyOf(file)}`]: result.sha256 });
    }
    return result;
  });
  fetchCache.set(key, pending);
  if (fetchCache.size > 24) {
    const first = fetchCache.keys().next().value;
    if (first && first !== key) fetchCache.delete(first);
  }
  return pending;
}

/** Last remote-fetch failure per attachment, for download error toasts. */
const remoteErrorByFileId = new Map<string, string>();

export function remoteAttachmentError(file: Attachment): string | null {
  return remoteErrorByFileId.get(file.id) ?? file.hubspotAttachmentError ?? null;
}

/**
 * HubSpot CRM attachment bytes. Main mints a fresh signed URL per fetch and
 * returns data-URL bytes; the signed URL never reaches the renderer.
 */
export function fetchHubSpotAttachment(file: Attachment): Promise<FetchAttachmentResult | null> {
  const fileID = file.hubspotFileID;
  const api = desktopAPI();
  if (!fileID || !api?.hubspotFetchAttachment) {
    if (file.hubspotAttachmentError) {
      return Promise.resolve({
        dataURL: "",
        byteCount: file.byteCount,
        mimeType: file.mimeType ?? "",
        error: file.hubspotAttachmentError,
      });
    }
    return Promise.resolve(null);
  }
  const key = `hubspot:${fileID}`;
  const cached = fetchCache.get(key);
  if (cached) return cached;
  const pending = api.hubspotFetchAttachment(fileID).then((result) => {
    if (!result || result.error) {
      fetchCache.delete(key);
      if (result?.error) remoteErrorByFileId.set(file.id, result.error);
      return result;
    }
    remoteErrorByFileId.delete(file.id);
    return result;
  });
  fetchCache.set(key, pending);
  if (fetchCache.size > 24) {
    const first = fetchCache.keys().next().value;
    if (first && first !== key) fetchCache.delete(first);
  }
  return pending;
}

/** Remote bytes from whichever provider holds the file (Gmail or HubSpot). */
export function fetchRemoteAttachment(
  file: Attachment,
  message?: Message,
): Promise<FetchAttachmentResult | null> {
  return file.hubspotFileID ? fetchHubSpotAttachment(file) : fetchGmailAttachment(file, message);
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
  const remote = await fetchRemoteAttachment(file, message);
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

export function isPdfFile(file: Attachment, src: string | null): boolean {
  if (file.filename.toLowerCase().endsWith(".pdf")) return true;
  return mimeFromSrc(src) === "application/pdf";
}

export function isImageFile(file: Attachment, src: string | null): boolean {
  if (thumbKind(file) === "image") return true;
  const mime = mimeFromSrc(src);
  return Boolean(mime?.startsWith("image/") && mime !== "image/svg+xml");
}

export function usePdfPages(src: string | null): { pages: string[]; failed: boolean } {
  const [pages, setPages] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!src) {
      setPages([]);
      setFailed(false);
      return;
    }
    let cancelled = false;
    setFailed(false);
    // pdf.js stays out of the startup chunk. The tile loads it only when a PDF is on screen.
    void import("../pdfPreview").then(({ pdfPageImages }) => pdfPageImages(src)).then(
      (images) => {
        if (!cancelled) setPages(images.map((page) => page.src));
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [src]);
  return { pages, failed };
}

/**
 * Local bytes, or a Gmail fetch so a thumbnail can draw a picture, a PDF page, or a spreadsheet.
 * `enabled` is false until the tile is on screen. `settleMs` waits out typing before a download.
 */
export function useTilePreview(file: Attachment, message?: Message, enabled = true, settleMs = 0) {
  const local = attachmentPreviewSrc(file, message);
  const [src, setSrc] = useState<string | null>(local);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const ready = attachmentPreviewSrc(file, message);
    if (ready) {
      setSrc(ready);
      setLoading(false);
      if (ready.startsWith("data:")) {
        primeAttachmentFileDrag({ id: file.id, filename: file.filename, dataURL: ready });
      }
      return;
    }
    setSrc(null);
    if (!enabled || !wantsThumbDownload(file) || !isRemoteAttachment(file)) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const finish = (result: FetchAttachmentResult | null) => {
      if (cancelled) return;
      setSrc(result?.dataURL ?? null);
      setLoading(false);
      if (result?.dataURL) {
        primeAttachmentFileDrag({ id: file.id, filename: file.filename, dataURL: result.dataURL });
      }
    };
    if (settleMs > 0) {
      const timer = window.setTimeout(() => {
        void fetchRemoteAttachment(file, message).then(finish);
      }, settleMs);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    void fetchRemoteAttachment(file, message).then(finish);
    return () => {
      cancelled = true;
    };
  }, [file, message, enabled, settleMs]);

  return { src, loading };
}

function AttachmentFileMenu({
  file,
  message,
  menu,
  onClose,
}: {
  file: Attachment;
  message?: Message;
  menu: { x: number; y: number; returnTo: HTMLElement | null };
  onClose: () => void;
}) {
  const morph = useDownloadMorph();
  return (
    <ContextMenu x={menu.x} y={menu.y} returnTo={menu.returnTo} onClose={onClose}>
      <MenuItem
        className={["dl-menu-item", morph.phase === "check" || morph.phase === "finder" ? "is-dl-ok" : "", morph.phase === "failed" ? "is-dl-fail" : ""].filter(Boolean).join(" ")}
        icon={downloadMenuIcon(morph.phase)}
        onClick={() => {
          const revealing = morph.phase === "finder";
          void morph.save(() => downloadAttachment(file, message));
          if (revealing) onClose();
        }}
      >
        <DownloadMenuLabel phase={morph.phase} />
      </MenuItem>
      <MenuItem
        icon={<Forward size={14} strokeWidth={1.75} />}
        onClick={() => {
          onClose();
          void forwardAttachment(file, message);
        }}
      >
        Forward
      </MenuItem>
    </ContextMenu>
  );
}

function useAttachmentMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; returnTo: HTMLElement | null } | null>(null);
  const openMenu = (event: { preventDefault(): void; stopPropagation(): void; clientX: number; clientY: number; currentTarget: EventTarget }) => {
    event.preventDefault();
    event.stopPropagation();
    const returnTo = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    setMenu({ x: event.clientX, y: event.clientY, returnTo });
  };
  return { menu, openMenu, closeMenu: () => setMenu(null) };
}

function dragDataURL(file: Attachment, src?: string | null): string | undefined {
  if (file.dataURL) return file.dataURL;
  if (src?.startsWith("data:")) return src;
  return undefined;
}

function stageRequest(file: Attachment, message?: Message, src?: string | null) {
  return {
    id: file.id,
    filename: file.filename,
    dataURL: dragDataURL(file, src),
    gmailMessageID: file.gmailMessageID ?? message?.gmailMessageID,
    gmailAttachmentID: file.gmailAttachmentID,
  };
}

function primeAttachmentDrag(file: Attachment, message?: Message, src?: string | null) {
  const request = stageRequest(file, message, src);
  if (request.dataURL || request.gmailAttachmentID) {
    primeAttachmentFileDrag(request);
    return;
  }
  void loadAttachmentDataURL(file, message).then((dataURL) => {
    if (!dataURL) return;
    primeAttachmentFileDrag({ id: file.id, filename: file.filename, dataURL });
  });
}

function startAttachmentDrag(event: ReactDragEvent, file: Attachment, message?: Message, src?: string | null) {
  event.stopPropagation();
  beginAttachmentDrag(event.dataTransfer, { file, message });
  const request = stageRequest(file, message, src);
  if (!canStartNativeAttachmentDrag(file.id, request.dataURL)) return;
  event.preventDefault();
  beginNativeAttachmentDrag(request);
}

function AttachmentTile({
  file,
  message,
  senderName,
  compact = false,
  copies = 1,
  sends,
  inMessage = 1,
  nameIndexes = [],
}: {
  file: Attachment;
  message: Message;
  senderName?: string;
  nameIndexes?: number[];
  compact?: boolean;
  copies?: number;
  sends?: { file: Attachment; message: Message }[];
  inMessage?: number;
}) {
  const { label } = useDedupe();
  const [sendsOpen, setSendsOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [openerRef, seen] = useSeen<HTMLDivElement>();
  const [drawing, setDrawing] = useState(false);
  const [tileSlot, setTileSlot] = useState<HTMLDivElement | null>(null);
  const [morphLayer, setMorphLayer] = useState<HTMLDivElement | null>(null);
  const videoHandoffRef = useRef<VideoHandoffController>({
    bindHost: () => {},
    bindCard: () => {},
    lift: async () => {},
    land: async () => {},
  });
  const { menu, openMenu, closeMenu } = useAttachmentMenu();
  const { src, loading } = useTilePreview(file, message, seen);
  const video = isVideoAttachment(file);
  const type = attachmentTypeLabel(file);
  const meta = compact
    ? attachmentMetaLine(file, [inMessage > 1 ? `×${inMessage}` : null])
    : copies > 1
      ? attachmentMetaLine(file)
      : attachmentMetaLine(file, [senderName, relativeListTime(message.sentAt)]);

  const openPreview = () => setOpen(true);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openPreview();
  };

  return (
    <>
      <div
        ref={openerRef}
        data-attach-id={file.id}
        className={["attach-tile", compact ? "is-compact" : "", isAudioAttachment(file) ? "is-audio" : "", video ? "is-video" : "", copies > 1 && !compact ? "has-sends" : "", sendsOpen ? "is-sends-open" : "", loading || drawing ? "is-loading" : ""].filter(Boolean).join(" ")}
        role="button"
        tabIndex={0}
        data-ext={type.toLowerCase()}
        data-attach-opener=""
        draggable
        onClick={openPreview}
        onKeyDown={onKeyDown}
        onContextMenu={openMenu}
        onPointerDown={() => {
          primeAttachmentDrag(file, message, src);
          if (video) void preloadAttachmentPreview();
        }}
        onDragStart={(event) => startAttachmentDrag(event, file, message, src)}
        onDragEnd={() => endAttachmentDrag()}
      >
        <div
          ref={video ? setTileSlot : undefined}
          className={isAudioAttachment(file) ? "attach-tile-preview is-audio" : video ? "attach-tile-preview is-video" : "attach-tile-preview"}
        >
          {isAudioAttachment(file) ? (
            <AudioTilePlayer
              id={file.id}
              filename={file.filename}
              byteCount={file.byteCount}
              seen={seen}
              loadSrc={() => (src ? Promise.resolve(src) : loadAttachmentDataURL(file, message))}
            />
          ) : video && src ? (
            <>
              {open ? <div className="video-tile-hold" aria-hidden /> : null}
              <VideoTileHandoff
                src={src}
                filename={file.filename}
                expanded={open}
                tileSlot={tileSlot}
                morphLayer={morphLayer}
                controllerRef={videoHandoffRef}
              />
            </>
          ) : (
            <ThumbBody
              file={file}
              src={src}
              pdfWidth={compact ? 296 : 360}
              onPending={setDrawing}
              fallback={
                <div className="attach-tile-sheet" aria-hidden>
                  <span>{type}</span>
                </div>
              }
            />
          )}
        </div>
        <AttachmentTileActions file={file} message={message} />
        <div className="attach-tile-copy">
          <strong title={file.filename}>{highlightName(file.filename, nameIndexes, "file-name-hit")}</strong>
          <span>{meta}</span>
          {copies > 1 && !compact ? (
            <>
              <button
                type="button"
                className="attach-sent-toggle"
                aria-expanded={sendsOpen}
                onClick={(event) => {
                  event.stopPropagation();
                  setSendsOpen((v) => !v);
                }}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <span>{sentTimesLabel(copies)}</span>
                <ChevronDown size={12} strokeWidth={1.75} aria-hidden />
              </button>
              {sendsOpen && sends ? (
                <ul className="attach-sent-list" onClick={(event) => event.stopPropagation()}>
                  {sends.map(({ file: sent, message: sentIn }) => (
                    <li key={sentIn.id}>
                      <button type="button" className="attach-sent-row" onClick={() => revealAttachment(sentIn.id, sent.id)} title="Show in conversation">
                        <span className="attach-sent-who">{label(sentIn.from)}</span>
                        <span className="attach-sent-when">{sentWhen(sentIn.sentAt)}</span>
                        {sent.filename !== file.filename ? <span className="attach-sent-as">as {sent.filename}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      {open && video ? createPortal(<div className="video-morph-layer" ref={setMorphLayer} />, document.body) : null}
      {open ? (
        <AttachmentPreview
          attachment={file}
          message={message}
          src={src}
          returnFocus={openerRef.current}
          onClose={() => setOpen(false)}
          videoHandoff={
            video
              ? {
                  bindHost: (host) => videoHandoffRef.current.bindHost(host),
                  bindCard: (card) => videoHandoffRef.current.bindCard(card),
                  lift: () => videoHandoffRef.current.lift(),
                  land: () => videoHandoffRef.current.land(),
                }
              : undefined
          }
        />
      ) : null}
      {menu ? <AttachmentFileMenu file={file} message={message} menu={menu} onClose={closeMenu} /> : null}
    </>
  );
}

function AttachmentTileActions({ file, message }: { file: Attachment; message: Message }) {
  const drive = Boolean(desktopAPI()?.driveUpload);
  const [picking, setPicking] = useState(false);
  const morph = useDownloadMorph();
  return (
    <>
      <div
        className="attach-tile-actions"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <DownloadMorphButton
          className="attach-tile-action"
          phase={morph.phase}
          onClick={() => {
            void morph.save(() => downloadAttachment(file, message));
          }}
        />
        {drive ? (
          <button
            type="button"
            className="attach-tile-action is-drive"
            aria-label={`Save ${file.filename} to Google Drive`}
            title="Save to Google Drive"
            onClick={() => setPicking(true)}
          >
            <img src={driveLogo} alt="" />
          </button>
        ) : null}
      </div>
      {picking ? (
        <DriveFolderPickDialog
          onClose={() => setPicking(false)}
          onUse={(folder) => {
            setPicking(false);
            void saveAttachmentToDrive(file, message, folder);
          }}
        />
      ) : null}
    </>
  );
}

function AttachmentThumb({
  file,
  message,
  compact = false,
  onSrc,
}: {
  file: Attachment;
  message?: Message;
  compact?: boolean;
  onSrc?: (src: string | null) => void;
}) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const { src } = useTilePreview(file, message, seen);
  const onSrcRef = useRef(onSrc);
  onSrcRef.current = onSrc;
  useEffect(() => {
    onSrcRef.current?.(src);
  }, [src]);
  const type = attachmentTypeLabel(file);
  return (
    <div ref={ref} className={compact ? "attach-card-thumb is-compact" : "attach-card-thumb"} data-ext={type.toLowerCase()}>
      <ThumbBody
        file={file}
        src={src}
        pdfWidth={64}
        fallback={<span className="attach-card-type" aria-hidden>{type}</span>}
      />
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
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const src = attachmentPreviewSrc(file);
  return (
    <>
      <div className="attach-card is-mini" data-ext={attachmentTypeLabel(file).toLowerCase()}>
        <button
          ref={openerRef}
          type="button"
          className="attach-card-open"
          data-attach-opener=""
          aria-label={`Preview ${file.filename}`}
          title={file.filename}
          onClick={() => setOpen(true)}
        >
          <AttachmentThumb file={file} compact />
          <AttachmentCardBody file={file} meta={attachmentMetaLine(file)} compact />
        </button>
        <button
          type="button"
          className="attach-card-remove"
          aria-label={`Remove ${file.filename}`}
          onClick={onRemove}
        >
          ×
        </button>
      </div>
      {open ? (
        <AttachmentPreview
          attachment={file}
          src={src}
          returnFocus={openerRef.current}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** Quiet "(hidden)" ghost button after the time sent. Opens a small popover on the person-popover shell. */
export function HiddenRepeatsButton({ message }: { message: Message }) {
  const { index } = useDedupe();
  const repeats = hiddenRepeatsFor(message, index, isHiddenAttachmentChip);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (repeats.length === 0) setOpen(false);
  }, [repeats.length]);
  if (repeats.length === 0) return null;
  const n = repeats.length;
  const { title, aria } = hiddenButtonLabel(n);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className="bubble-hidden-btn"
        data-hidden-repeats=""
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={aria}
        title={title}
        onClick={() => setOpen((v) => !v)}
      >
        (hidden)
      </button>
      {open && ref.current ? (
        <HiddenRepeatsPopover repeats={repeats} anchor={ref.current} onClose={(restore) => { setOpen(false); if (restore) restoreContextMenuFocus(ref.current); }} />
      ) : null}
    </>
  );
}

function HiddenDownloadButton({ file, message, name }: { file: Attachment; message: Message; name: string }) {
  const morph = useDownloadMorph();
  return (
    <DownloadIconMorph
      className="hidden-popover-act"
      phase={morph.phase}
      label={name}
      onClick={() => {
        void morph.save(() => downloadAttachment(file, message));
      }}
    />
  );
}

function HiddenRepeatsPopover({ repeats, anchor, onClose }: { repeats: HiddenRepeat[]; anchor: HTMLElement; onClose: (restore: boolean) => void }) {
  const { firstName } = useDedupe();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [placed, setPlaced] = useState(false);
  const [preview, setPreview] = useState<HiddenRow | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos(placeAnchoredPopover(anchor.getBoundingClientRect(), box.width, box.height, "start"));
    setPlaced(true);
  }, [anchor, repeats.length]);
  useLayoutEffect(() => {
    if (!placed) return;
    ref.current?.querySelector<HTMLElement>("[data-hidden-item]")?.focus({ preventScroll: true });
  }, [placed]);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const node = event.target as Node | null;
      if (node && (ref.current?.contains(node) || anchor.contains(node))) return;
      if (node instanceof Element && node.closest(".attach-preview-overlay, [data-z8l-menu]")) return;
      onCloseRef.current(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || preview) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current(true);
    };
    const timer = window.setTimeout(() => document.addEventListener("mousedown", onDown, true), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [anchor, preview]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-hidden-item]") ?? []);
    event.preventDefault();
    items[stepPersonItem(items.length, items.indexOf(document.activeElement as HTMLElement), event.key)]?.focus();
  };
  const rows = hiddenPopoverRows(repeats, firstName);
  const n = repeats.length;
  return createPortal(
    <div
      ref={ref}
      className="person-popover hidden-popover"
      role="dialog"
      aria-label={n === 1 ? "Hidden attachment" : "Hidden attachments"}
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top, visibility: placed ? "visible" : "hidden" }}
      onKeyDown={onKeyDown}
    >
      <section className="person-popover-section">
        <div className="person-popover-kicker">Already in this thread</div>
        <ul className="hidden-popover-list">
          {rows.map((row) => {
            const { file: originalFile, message: originalMessage } = row.original;
            const show = () => {
              onCloseRef.current(false);
              revealAttachment(originalMessage.id, originalFile.id);
            };
            return (
              <li key={row.key} className="hidden-popover-row">
                <button type="button" className="hidden-popover-main" data-hidden-item="" onClick={show} title="Show original in conversation">
                  <AttachmentThumb file={originalFile} message={originalMessage} />
                  <span className="hidden-popover-copy">
                    <strong>{row.name}</strong>
                    <span>{attachmentMetaLine(originalFile, [row.times])}</span>
                    <span className="hidden-popover-why">{row.why}</span>
                    {row.sentAs ? <span className="hidden-popover-why">{row.sentAs}</span> : null}
                  </span>
                </button>
                <span className="hidden-popover-actions">
                  <button type="button" className="hidden-popover-act" data-hidden-item="" aria-label={`Show original ${row.name}`} title="Show original" onClick={show}>
                    <ArrowUpToLine size={14} strokeWidth={1.75} />
                  </button>
                  <button type="button" className="hidden-popover-act" data-hidden-item="" aria-label={`Preview ${row.name}`} title="Preview" onClick={() => setPreview(row)}>
                    <Eye size={14} strokeWidth={1.75} />
                  </button>
                  <HiddenDownloadButton file={originalFile} message={originalMessage} name={row.name} />
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      {preview ? (
        <AttachmentPreview attachment={preview.original.file} message={preview.original.message} src={attachmentPreviewSrc(preview.original.file, preview.original.message)} returnFocus={null} onClose={() => setPreview(null)} />
      ) : null}
    </div>,
    document.body,
  );
}

function SheetInlinePreview({ file, message }: { file: Attachment; message: Message }) {
  const [rootRef, seen] = useSeen<HTMLDivElement>();
  const { src } = useTilePreview(file, message, seen);
  const [html, setHtml] = useState<string | null>(null);
  const [sheetName, setSheetName] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [full, setFull] = useState<string | null>(null);

  useEffect(() => {
    if (!src) {
      setHtml(null);
      return;
    }
    let cancelled = false;
    void import("../sheet/sheetClient")
      .then(({ bytesFromSrc, parseSpreadsheetBytes }) =>
        bytesFromSrc(src).then((bytes) => parseSpreadsheetBytes(bytes, file.filename, file.mimeType ?? null)),
      )
      .then((result) => {
        if (cancelled || !result.ok) {
          if (!cancelled) setHtml(null);
          return;
        }
        const sheet = result.workbook.sheets.find((item) => item.rows.size) ?? result.workbook.sheets[0];
        if (!sheet) {
          setHtml(null);
          return;
        }
        const grid = sheetToGridHtml(sheet, { maxRows: INLINE_SHEET_ROWS, maxCols: INLINE_SHEET_COLS });
        setHtml(grid.html);
        setSheetName(sheet.name);
        setTruncated(grid.truncated || result.workbook.sheets.length > 1);
      })
      .catch(() => {
        if (!cancelled) setHtml(null);
      });
    return () => {
      cancelled = true;
    };
  }, [src, file.filename, file.mimeType]);

  if (!html) return <div ref={rootRef} className="attach-sheet-inline is-pending" />;

  return (
    <div ref={rootRef} className="attach-sheet-inline bubble-body is-html">
      {sheetName ? <div className="attach-sheet-kicker">{truncated ? `${sheetName} · preview` : sheetName}</div> : null}
      <div className="z8l-grid-frame">
        <button
          type="button"
          className="z8l-grid-full"
          data-z8l-grid-full=""
          aria-label="View full screen"
          onClick={() => setFull(html)}
        >
          <Maximize2 size={14} strokeWidth={1.75} aria-hidden />
        </button>
        <div className="z8l-grid-scroll" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      {full ? <GridFullScreen html={full} onClose={() => setFull(null)} /> : null}
    </div>
  );
}

export function AttachmentList({ message }: { message: Message }) {
  const { index } = useDedupe();
  // An invite's .ics is the card above the body, not a file chip.
  const files = visibleAttachments(message).filter((file) => !isHiddenAttachmentChip(file, message));
  if (files.length === 0) return null;
  // Confirmed repeats leave the bubble entirely; the "(hidden)" button in the header lists them.
  const shown = files.filter((file) => !isHiddenInBubble(index.get(file.id)));
  if (shown.length === 0) return null;
  const sheets = shown.filter((file) => isSheetAttachment(file.filename, file.mimeType));
  return (
    <div className="attach-list">
      {sheets.map((file) => (
        <SheetInlinePreview key={`sheet-${file.id}`} file={file} message={message} />
      ))}
      {shown.map((file) => {
        const info = index.get(file.id);
        return <AttachmentTile key={file.id} file={file} message={message} compact inMessage={info?.inMessage ?? 1} />;
      })}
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
  copies = 1,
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
  copies?: number;
  onItemFocus?: () => void;
  onItemPointerEnter?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const { menu, openMenu, closeMenu } = useAttachmentMenu();
  const [liveSrc, setLiveSrc] = useState<string | null>(() => attachmentPreviewSrc(attachment, message));
  const src = liveSrc ?? attachmentPreviewSrc(attachment, message);
  const meta =
    layout === "rail" && copies > 1
      ? attachmentMetaLine(attachment, [sentTimesLabel(copies)])
      : layout === "rail"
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
        draggable
        onClick={() => setOpen(true)}
        onFocus={onItemFocus}
        onPointerEnter={onItemPointerEnter}
        onPointerDown={() => primeAttachmentDrag(attachment, message, src)}
        onContextMenu={openMenu}
        onDragStart={(event) => startAttachmentDrag(event, attachment, message, src)}
        onDragEnd={() => endAttachmentDrag()}
        title={attachment.filename}
      >
        <AttachmentThumb file={attachment} message={message} onSrc={setLiveSrc} />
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
      {menu ? (
        <AttachmentFileMenu file={attachment} message={message} menu={menu} onClose={closeMenu} />
      ) : null}
    </>
  );
}

/** The Files view filter shows once a thread has this many files. Fewer fit on one screen. */
export const RAIL_FILTER_MIN = 6;

export function ThreadAttachmentRail({
  files,
  senderName,
}: {
  files: ThreadFile[];
  senderName: (email: string) => string;
}) {
  const [query, setQuery] = useState(() => filesPreview().filter);
  const inputRef = useRef<HTMLInputElement>(null);
  const showFilter = files.length >= RAIL_FILTER_MIN;
  // Find in threads searches message text, which is not on screen here, so ⌘F goes to the filter.
  useEffect(() => {
    if (!showFilter) return;
    const onKey = (event: KeyboardEvent) => {
      if (!eventMatchesShortcut(event, "findInThread")) return;
      const input = inputRef.current;
      if (!input || input.closest(".is-inactive")) return;
      if (document.querySelector("[aria-modal='true']")) return;
      event.preventDefault();
      event.stopPropagation();
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [showFilter]);
  if (files.length === 0) {
    return (
      <div className="thread-files-empty">
        <EmptyState
          well
          kicker="Files"
          title="No attachments"
          detail="Files shared in this conversation appear here."
          art={<EmptyIllustration name="no-attachments" />}
        />
      </div>
    );
  }
  const filtering = showFilter && Boolean(query.trim());
  const shown = files
    .map((entry) => ({ entry, hit: filtering ? railMatches(entry.file, senderName(entry.message.from), query) : [] }))
    .filter((row): row is { entry: ThreadFile; hit: number[] } => row.hit !== null);
  const clear = () => {
    setQuery("");
    inputRef.current?.focus();
  };
  return (
    <div className="thread-files">
      {showFilter ? (
        <div className="thread-files-filter" role="search">
          <label className={filtering ? "thread-files-well is-filtering" : "thread-files-well"}>
            <Icon name="search" size={13} />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                // First Esc clears the filter; the next one leaves the field.
                event.preventDefault();
                event.stopPropagation();
                if (query) setQuery("");
                else inputRef.current?.blur();
              }}
              placeholder={`Filter ${files.length} files`}
              aria-label={`Filter ${files.length} files by name, type, or sender`}
              spellCheck={false}
              autoComplete="off"
            />
            {filtering ? (
              <>
                {shown.length > 0 ? (
                  <span className="thread-files-count" aria-live="polite">
                    {shown.length} of {files.length}
                  </span>
                ) : null}
                <button type="button" className="thread-files-clear" aria-label="Clear filter" title="Clear filter" onClick={clear}>
                  <X size={13} strokeWidth={1.9} aria-hidden />
                </button>
              </>
            ) : null}
          </label>
        </div>
      ) : null}
      {shown.length === 0 ? (
        <div className="thread-files-empty is-filtered">
          <EmptyState
            title={`No files match \u201c${query.trim()}\u201d`}
            detail="Try part of a file name, a type like pdf or sheet, or who sent it."
            hint={<SurfaceHint label="Clear filter" onClick={clear} />}
          />
        </div>
      ) : (
        <div className="thread-file-rail">
          {shown.map(({ entry: { file, message, copies, sends }, hit }) => (
            <AttachmentTile
              key={file.id}
              file={file}
              message={message}
              senderName={senderName(message.from)}
              copies={copies}
              sends={sends}
              nameIndexes={filtering ? hit : []}
            />
          ))}
        </div>
      )}
    </div>
  );
}
