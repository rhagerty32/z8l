import { useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { desktopAPI, type DrivePreview, type DrivePreviewItem } from "../desktopApi";
import { extractDriveLinks, type DriveLink } from "../driveLinks";
import { DriveMark } from "./DriveMark";

type CardState =
  | { phase: "loading" }
  | { phase: "needs-scope" }
  | { phase: "denied" }
  | { phase: "error"; message: string }
  | { phase: "ok"; preview: DrivePreview };

/** Settled previews by Drive id, so scrolling a thread does not refetch. */
const settled = new Map<string, CardState>();
const inflight = new Map<string, Promise<CardState>>();

async function loadPreview(link: DriveLink, enable: boolean): Promise<CardState> {
  const api = desktopAPI()?.drivePreview;
  if (!api) return { phase: "error", message: "Drive preview needs the Electron app." };
  if (!enable) {
    const hit = settled.get(link.id);
    if (hit) return hit;
    const pending = inflight.get(link.id);
    if (pending) return pending;
  }
  const request = (async (): Promise<CardState> => {
    try {
      const result = await api({ id: link.id, enable });
      if (result.ok) return { phase: "ok", preview: result.preview };
      if (result.reason === "needs-scope") return { phase: "needs-scope" };
      if (result.reason === "denied") return { phase: "denied" };
      return { phase: "error", message: result.error };
    } catch {
      return { phase: "error", message: "Couldn't load this Drive preview." };
    }
  })();
  if (!enable) {
    inflight.set(link.id, request);
    void request.finally(() => inflight.delete(link.id));
  }
  const state = await request;
  // needs-scope is not settled: enabling from any card should light up the rest.
  if (state.phase === "ok" || state.phase === "denied") settled.set(link.id, state);
  return state;
}

function mimeLabel(item: DrivePreviewItem): string {
  const mime = item.mimeType;
  if (item.isFolder) return "Folder";
  if (mime === "application/vnd.google-apps.document") return "Google Doc";
  if (mime === "application/vnd.google-apps.spreadsheet") return "Google Sheet";
  if (mime === "application/vnd.google-apps.presentation") return "Google Slides";
  if (mime === "application/vnd.google-apps.form") return "Google Form";
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return "Image";
  if (mime.startsWith("video/")) return "Video";
  if (mime.startsWith("audio/")) return "Audio";
  const subtype = mime.split("/")[1]?.replace(/^vnd\.[^.]+\./, "").replace(/[-_.]/g, " ");
  return subtype ? subtype.charAt(0).toUpperCase() + subtype.slice(1) : "File";
}

function sizeLabel(size: number | null): string | null {
  if (size == null) return null;
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / 1024;
  let unit = units[0]!;
  for (let i = 1; value >= 1024 && i < units.length; i += 1) {
    value /= 1024;
    unit = units[i]!;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

function modifiedLabel(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const day = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `Modified ${day}`;
}

function metaLine(item: DrivePreviewItem): string {
  return [mimeLabel(item), sizeLabel(item.size), modifiedLabel(item.modifiedTime)]
    .filter(Boolean)
    .join(" · ");
}

function Thumb({ item, large }: { item: DrivePreviewItem; large?: boolean }) {
  const [thumbFailed, setThumbFailed] = useState(false);
  const [iconFailed, setIconFailed] = useState(false);
  if (item.thumbnailLink && !thumbFailed) {
    return (
      <img
        className={large ? "drive-preview-thumb is-large" : "drive-preview-thumb"}
        src={item.thumbnailLink}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setThumbFailed(true)}
      />
    );
  }
  if (item.iconLink && !iconFailed) {
    return (
      <img
        className="drive-preview-icon"
        src={item.iconLink}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setIconFailed(true)}
      />
    );
  }
  return (
    <span className="drive-preview-icon is-mark" aria-hidden>
      <DriveMark size={large ? 28 : 20} />
    </span>
  );
}

const CHILDREN_SHOWN = 8;

function DrivePreviewCard({ link }: { link: DriveLink }) {
  const [state, setState] = useState<CardState>(() => settled.get(link.id) ?? { phase: "loading" });
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    let live = true;
    void loadPreview(link, false).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [link]);

  const enable = () => {
    setEnabling(true);
    void loadPreview(link, true).then((next) => {
      setEnabling(false);
      setState(next);
    });
  };

  const item = state.phase === "ok" ? state.preview.item : null;
  const href = item?.webViewLink ?? link.url;
  const title = item?.name ?? (link.kind === "folder" ? "Google Drive folder" : "Google Drive file");

  return (
    <div
      className="drive-preview"
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <a className="drive-preview-head" href={href} target="_blank" rel="noreferrer noopener">
        {item ? (
          <Thumb item={item} large />
        ) : (
          <span className="drive-preview-icon is-mark" aria-hidden>
            <DriveMark size={28} />
          </span>
        )}
        <span className="drive-preview-titles">
          <span className="drive-preview-name">{title}</span>
          <span className="drive-preview-meta">
            {state.phase === "loading" && "Loading preview…"}
            {state.phase === "ok" && metaLine(item!)}
            {state.phase === "needs-scope" && "See what's inside without leaving z8l."}
            {state.phase === "denied" && "You don't have access — open in Drive to request it."}
            {state.phase === "error" && state.message}
          </span>
        </span>
        <ExternalLink className="drive-preview-open" size={14} strokeWidth={1.75} aria-hidden />
      </a>

      {state.phase === "needs-scope" ? (
        <div className="drive-preview-actions">
          <button type="button" className="drive-preview-enable" onClick={enable} disabled={enabling}>
            {enabling ? "Waiting for Google…" : "Enable Drive preview"}
          </button>
          <span>z8l will ask Google for Drive access to read shared links.</span>
        </div>
      ) : null}

      {state.phase === "error" ? (
        <div className="drive-preview-actions">
          <button
            type="button"
            className="drive-preview-enable"
            onClick={() => {
              setState({ phase: "loading" });
              void loadPreview(link, false).then(setState);
            }}
          >
            Retry
          </button>
        </div>
      ) : null}

      {state.phase === "ok" && item?.isFolder ? (
        state.preview.childrenUnavailable ? (
          <p className="drive-preview-note">Couldn't list this folder's contents.</p>
        ) : state.preview.children.length === 0 ? (
          <p className="drive-preview-note">This folder is empty.</p>
        ) : (
          <ul className="drive-preview-children">
            {state.preview.children.slice(0, CHILDREN_SHOWN).map((child) => (
              <li key={child.id}>
                <a href={child.webViewLink} target="_blank" rel="noreferrer noopener">
                  <Thumb item={child} />
                  <span className="drive-preview-child-name">{child.name}</span>
                  <span className="drive-preview-child-meta">{metaLine(child)}</span>
                </a>
              </li>
            ))}
            {state.preview.children.length > CHILDREN_SHOWN || state.preview.hasMore ? (
              <li className="drive-preview-more">
                <a href={href} target="_blank" rel="noreferrer noopener">
                  {state.preview.hasMore
                    ? "More in Drive"
                    : `+${state.preview.children.length - CHILDREN_SHOWN} more in Drive`}
                </a>
              </li>
            ) : null}
          </ul>
        )
      ) : null}
    </div>
  );
}

/**
 * Preview cards for Drive/Docs links in a message, below the bubble.
 * Plain body first; HTML hrefs only when the body has no Drive link, so
 * quoted history in the HTML part does not re-card old links.
 */
export function DriveLinkPreviews({ body, html }: { body: string; html?: string | null }) {
  const links = useMemo(() => {
    const fromBody = extractDriveLinks(body);
    return fromBody.length ? fromBody : extractDriveLinks(html);
  }, [body, html]);
  if (!links.length || !desktopAPI()?.drivePreview) return null;
  return (
    <div className="drive-previews">
      {links.map((link) => (
        <DrivePreviewCard key={link.id} link={link} />
      ))}
    </div>
  );
}
