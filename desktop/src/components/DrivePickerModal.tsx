import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, File, Folder, Search } from "lucide-react";
import { desktopAPI, type DrivePickerItem } from "../desktopApi";
import { driveAttachDisabledReason } from "../drivePicker";
import type { DriveReader, DriveShareRole } from "../driveFolderAsk";
import { formatByteSize } from "../localFileDrop";
import { DriveSharePerson, DriveShareTabs } from "./DriveFolderModal";
import { DriveMark } from "./DriveMark";

type Crumb = { id: string; name: string };
type Phase = "checking" | "grant" | "browse" | "unavailable";

const MY_DRIVE: Crumb = { id: "root", name: "My Drive" };

function itemMeta(item: DrivePickerItem, drives: Crumb[]): string {
  const where = item.driveId
    ? (drives.find((drive) => drive.id === item.driveId)?.name ?? "Shared drive")
    : "My Drive";
  if (item.isFolder) return where;
  const size = item.size == null ? null : formatByteSize(item.size);
  return size ? `${where} · ${size}` : where;
}

/**
 * Insert from Drive: browse or search My Drive and shared drives, then
 * download-and-attach (under 25 MB) or attach a link that is shared with
 * To/Cc on send. Without full Drive access this shows the grant step
 * instead of a broken browser; no list call runs before the grant.
 */
export function DrivePickerModal({
  people,
  onClose,
  onAttach,
  onInsertLink,
}: {
  /** Current To/Cc people. Bcc is never shared. */
  people: DriveReader[];
  onClose: () => void;
  onAttach: (file: { filename: string; mimeType: string; byteCount: number; dataURL: string }) => void;
  onInsertLink: (item: DrivePickerItem, roles: Record<string, DriveShareRole>) => void;
}) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [granting, setGranting] = useState(false);
  const [space, setSpace] = useState<"my" | "shared">("my");
  const [driveId, setDriveId] = useState<string | undefined>();
  const [crumbs, setCrumbs] = useState<Crumb[]>([MY_DRIVE]);
  const [rows, setRows] = useState<DrivePickerItem[]>([]);
  const [drives, setDrives] = useState<Crumb[]>([]);
  const [drivesReady, setDrivesReady] = useState(false);
  const [drivesError, setDrivesError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<DrivePickerItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<DrivePickerItem | null>(null);
  const [shownPicked, setShownPicked] = useState<DrivePickerItem | null>(null);
  const [roles, setRoles] = useState<Record<string, DriveShareRole>>({});
  const [busy, setBusy] = useState<"download" | "link" | null>(null);

  const atDriveList = space === "shared" && !driveId;
  const current = crumbs[crumbs.length - 1] ?? MY_DRIVE;
  const needle = query.trim();
  const visible = useMemo(() => hits ?? rows, [hits, rows]);
  const displayPicked = picked ?? shownPicked;
  const attachReason = displayPicked ? driveAttachDisabledReason(displayPicked) : null;

  // A download or grant in flight finishes first; closing mid-flight
  // would attach after the modal is gone.
  const close = () => {
    if (!busy && !granting) onClose();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy && !granting) onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, busy, granting]);

  useEffect(() => {
    let cancel = false;
    const api = desktopAPI();
    if (!api?.drivePickerStatus || !api.driveListItems) {
      setPhase("unavailable");
      return;
    }
    void api.drivePickerStatus().then(
      (status) => {
        if (cancel) return;
        if (!status.configured) setPhase("unavailable");
        else setPhase(status.granted ? "browse" : "grant");
      },
      () => {
        if (!cancel) setPhase("unavailable");
      },
    );
    return () => {
      cancel = true;
    };
  }, []);

  const grant = async () => {
    if (granting) return;
    setGranting(true);
    setError(null);
    const result = await desktopAPI()?.drivePickerGrant?.();
    setGranting(false);
    if (!result || !result.ok || !result.granted) {
      setError(result && !result.ok ? result.error : "Google did not grant Drive access.");
      return;
    }
    setPhase("browse");
  };

  useEffect(() => {
    if (phase !== "browse") return;
    let cancel = false;
    void desktopAPI()?.driveListDrives?.().then((result) => {
      if (cancel) return;
      setDrivesReady(true);
      if (!result || !result.ok) {
        setDrives([]);
        setDrivesError(result?.error || "Could not open shared drives.");
        return;
      }
      setDrivesError(null);
      setDrives(result.drives);
    });
    return () => {
      cancel = true;
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "browse") return;
    if (atDriveList) {
      setLoading(!drivesReady);
      setError(drivesError);
      setRows(
        drives.map((drive) => ({
          id: drive.id,
          name: drive.name,
          mimeType: "application/vnd.google-apps.folder",
          isFolder: true,
          size: null,
          modifiedTime: null,
          thumbnailLink: null,
          iconLink: null,
          webViewLink: `https://drive.google.com/drive/folders/${drive.id}`,
          driveId: drive.id,
          canDownload: false,
          canShare: false,
        })),
      );
      return;
    }
    let cancel = false;
    setLoading(true);
    setError(null);
    void desktopAPI()?.driveListItems?.({ parentId: current.id, driveId }).then((result) => {
      if (cancel) return;
      setLoading(false);
      if (!result || !result.ok) {
        setRows([]);
        if (result && !result.ok && result.reason === "needs-scope") setPhase("grant");
        else setError(result?.error || "Could not open that folder.");
        return;
      }
      setRows(result.items);
    });
    return () => {
      cancel = true;
    };
  }, [phase, atDriveList, current.id, driveId, drives, drivesError, drivesReady]);

  useEffect(() => {
    if (phase !== "browse" || !needle) {
      setHits(null);
      setSearching(false);
      return;
    }
    let cancel = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void desktopAPI()?.driveSearchItems?.({ query: needle, space }).then((result) => {
        if (cancel) return;
        setSearching(false);
        if (!result || !result.ok) {
          setHits([]);
          if (result && !result.ok && result.reason === "needs-scope") setPhase("grant");
          else setError(result?.error || "Could not search Drive.");
          return;
        }
        setError(null);
        setHits(result.items);
      });
    }, 220);
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [phase, needle, space]);

  const resetPlace = () => {
    setQuery("");
    setHits(null);
    setPicked(null);
    setRoles({});
  };

  const goMyDrive = () => {
    setSpace("my");
    setDriveId(undefined);
    setCrumbs([MY_DRIVE]);
    resetPlace();
  };

  const goShared = () => {
    setSpace("shared");
    setDriveId(undefined);
    setCrumbs([]);
    resetPlace();
  };

  const openFolder = (item: DrivePickerItem) => {
    const row = { id: item.id, name: item.name };
    resetPlace();
    if (hits && item.driveId) {
      const drive = drives.find((entry) => entry.id === item.driveId) ?? {
        id: item.driveId,
        name: "Shared drive",
      };
      setSpace("shared");
      setDriveId(item.driveId);
      setCrumbs(item.id === item.driveId ? [drive] : [drive, row]);
      return;
    }
    if (hits) {
      setSpace("my");
      setDriveId(undefined);
      setCrumbs(item.id === MY_DRIVE.id ? [MY_DRIVE] : [MY_DRIVE, row]);
      return;
    }
    if (atDriveList) {
      setDriveId(item.id);
      setCrumbs([row]);
      return;
    }
    setCrumbs((items) => [...items, row]);
  };

  const goBack = () => {
    resetPlace();
    if (space === "shared" && crumbs.length <= 1) {
      setDriveId(undefined);
      setCrumbs([]);
      return;
    }
    setCrumbs((items) => (items.length > 1 ? items.slice(0, -1) : items));
  };

  const trail = space === "shared" ? [{ id: "shared", name: "Shared drives" }, ...crumbs] : crumbs;
  const canBack = space === "shared" ? Boolean(driveId) : crumbs.length > 1;

  const goCrumb = (index: number) => {
    if (space === "shared" && index === 0) {
      goShared();
      return;
    }
    const crumbIndex = space === "shared" ? index - 1 : index;
    if (crumbIndex < 0 || crumbIndex >= crumbs.length - 1) return;
    resetPlace();
    setCrumbs((items) => items.slice(0, crumbIndex + 1));
  };

  const choose = (item: DrivePickerItem) => {
    if (item.isFolder) {
      openFolder(item);
      return;
    }
    setPicked(item);
    setShownPicked(item);
    setRoles({});
    setError(null);
  };

  const downloadAndAttach = async () => {
    if (!picked || attachReason || busy) return;
    setBusy("download");
    setError(null);
    const result = await desktopAPI()?.driveDownloadFile?.({ fileId: picked.id });
    setBusy(null);
    if (!result || !result.ok) {
      if (result && !result.ok && result.reason === "needs-scope") setPhase("grant");
      else setError(result?.error || "Couldn't download that file.");
      return;
    }
    onAttach({
      filename: result.filename,
      mimeType: result.mimeType,
      byteCount: result.byteCount,
      dataURL: result.dataURL,
    });
  };

  const attachLink = () => {
    if (!picked || busy) return;
    setBusy("link");
    onInsertLink(picked, roles);
  };

  if (typeof document === "undefined") return null;
  const hold = (event: { stopPropagation: () => void }) => event.stopPropagation();

  return createPortal(
    <div
      className="drive-folder-scrim"
      role="presentation"
      onMouseDown={(event) => {
        hold(event);
        if (event.target === event.currentTarget) close();
      }}
      onClick={hold}
      onDoubleClick={hold}
      onPointerDown={hold}
      onContextMenu={hold}
    >
      <div
        className="drive-folder-modal is-browse drive-picker-modal"
        role="dialog"
        aria-label="Insert from Google Drive"
        onMouseDown={hold}
      >
        <div className="drive-folder-title">
          <DriveMark size={22} />
          <h2>Insert from Drive</h2>
        </div>

        {phase === "checking" ? <p className="drive-folder-note">Checking Drive access…</p> : null}

        {phase === "unavailable" ? (
          <>
            <p className="drive-folder-note">
              Drive insert needs the desktop app signed in with Google. It isn't available here.
            </p>
            <div className="drive-folder-actions">
              <button type="button" className="ghost-chip" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : null}

        {phase === "grant" ? (
          <>
            <p className="drive-folder-note">
              To browse Drive, download a file, or share a link, z8l needs full Google Drive
              access. Google will ask you to allow it; nothing is shared until you send.
            </p>
            {error ? <p className="drive-folder-note is-warn">{error}</p> : null}
            <div className="drive-folder-actions">
              <button type="button" className="ghost-chip" disabled={granting} onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="drive-folder-upload drive-picker-grant"
                disabled={granting}
                onClick={() => void grant()}
              >
                {granting ? "Waiting for Google…" : "Grant Drive access"}
              </button>
            </div>
          </>
        ) : null}

        {phase === "browse" ? (
          <>
            <div className="drive-browser">
              <div className="drive-browser-spaces" role="tablist" aria-label="Drive location">
                <span
                  className="drive-browser-space-pill"
                  aria-hidden="true"
                  style={{ transform: space === "shared" ? "translateX(calc(100% + 4px))" : "translateX(0)" }}
                />
                <button
                  type="button"
                  role="tab"
                  aria-selected={space === "my"}
                  className={space === "my" ? "is-on" : ""}
                  onClick={goMyDrive}
                >
                  My Drive
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={space === "shared"}
                  className={space === "shared" ? "is-on" : ""}
                  onClick={goShared}
                >
                  Shared drives
                </button>
              </div>
              <div className="drive-browser-bar">
                <button type="button" className="drive-browser-back" disabled={!canBack} onClick={goBack}>
                  Back
                </button>
                <nav key={trail.map((crumb) => crumb.id).join("/")} className="drive-browser-crumbs" aria-label="Folder path">
                  {trail.map((crumb, index) => {
                    const last = index === trail.length - 1;
                    return (
                      <span key={`${crumb.id}-${index}`} className="drive-browser-crumb">
                        {index > 0 ? <span aria-hidden="true">/</span> : null}
                        {last ? (
                          <strong>{crumb.name}</strong>
                        ) : (
                          <button type="button" onClick={() => goCrumb(index)}>
                            {crumb.name}
                          </button>
                        )}
                      </span>
                    );
                  })}
                </nav>
              </div>
              <div className="drive-browser-tools">
                <Search size={15} aria-hidden="true" className="drive-browser-find-icon" />
                <input
                  className="drive-browser-find"
                  value={query}
                  autoFocus
                  placeholder={space === "shared" ? "Search shared drives" : "Search My Drive"}
                  aria-label={space === "shared" ? "Search shared drives" : "Search My Drive"}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div
                key={`${space}:${driveId ?? ""}:${current.id}:${hits ? "search" : "browse"}`}
                className="drive-browser-pane is-in"
              >
                <div
                  className="drive-browser-list"
                  role="listbox"
                  aria-label={atDriveList ? "Shared drives" : current.name}
                >
                  {searching || (!hits && loading) ? (
                    <p>{searching ? "Searching…" : "Opening…"}</p>
                  ) : null}
                  {!searching && error ? <p className="is-warn">{error}</p> : null}
                  {!searching && !error && visible.length === 0 && (hits !== null || !loading) ? (
                    <p>
                      {hits
                        ? "No files match."
                        : atDriveList
                          ? "No shared drives on this account."
                          : "Nothing in here."}
                    </p>
                  ) : null}
                  {!searching && !(!hits && loading) && !error
                    ? visible.map((item) => (
                        <div
                          key={item.id}
                          className={
                            picked?.id === item.id ? "drive-browser-row is-on" : "drive-browser-row"
                          }
                          role="option"
                          aria-selected={picked?.id === item.id}
                        >
                          <button
                            type="button"
                            className="drive-browser-name"
                            onClick={() => choose(item)}
                            onDoubleClick={() => choose(item)}
                          >
                            {item.isFolder ? (
                              <Folder size={16} aria-hidden="true" />
                            ) : (
                              <File size={16} aria-hidden="true" className="drive-picker-file-icon" />
                            )}
                            <span>
                              {item.name}
                              <small>{itemMeta(item, drives)}</small>
                            </span>
                          </button>
                          {item.isFolder ? (
                            <button
                              type="button"
                              className="drive-browser-enter"
                              aria-label={`Open ${item.name}`}
                              onClick={() => openFolder(item)}
                            >
                              <ChevronRight size={16} aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      ))
                    : null}
                </div>
              </div>
            </div>

            <p className={picked ? "drive-picker-note drive-picker-empty is-hidden" : "drive-picker-note drive-picker-empty"} aria-hidden={Boolean(picked)}>
              Choose a file to download it or attach a link.
            </p>
            <div className={picked ? "drive-picker-choice-shell is-open" : "drive-picker-choice-shell"} aria-hidden={!picked} inert={!picked}>
              <div className="drive-picker-choice-clip">
            {displayPicked ? (
              <section className="drive-picker-choice" aria-label={`Insert ${displayPicked.name}`}>
                <div className="drive-picker-picked">
                  <strong>{displayPicked.name}</strong>
                  <small>{itemMeta(displayPicked, drives)}</small>
                </div>
                <div className="drive-picker-actions">
                  <button
                    type="button"
                    className="drive-picker-action"
                    disabled={!picked || Boolean(attachReason) || busy !== null}
                    title={attachReason ?? undefined}
                    onClick={() => void downloadAndAttach()}
                  >
                    {busy === "download" ? "Downloading…" : "Download & attach"}
                  </button>
                  <button
                    type="button"
                    className="drive-picker-action is-primary"
                    disabled={!picked || busy !== null}
                    onClick={attachLink}
                  >
                    Attach link
                  </button>
                </div>
                {attachReason ? <p className="drive-picker-note">{attachReason}</p> : null}
                <section className="drive-share drive-picker-share">
                  <h3>Who can open the link</h3>
                  {people.length ? (
                    <div className="drive-share-list">
                      {people.map((person) => (
                        <div key={person.email} className="drive-share-row">
                          <DriveSharePerson person={person} />
                          <DriveShareTabs
                            name={person.name || person.email}
                            role={roles[person.email] ?? "reader"}
                            disabled={!picked || busy !== null || !displayPicked.canShare}
                            onChange={(role) =>
                              setRoles((currentRoles) => ({ ...currentRoles, [person.email]: role }))
                            }
                          />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p>No one on To or Cc yet. Anyone you add gets Can view when you send.</p>
                  )}
                  <p className="drive-picker-note">
                    {displayPicked.canShare
                      ? "Shared with To and Cc when you send or schedule. Bcc is not shared, and access the file already has is kept."
                      : "You may not be able to share this file. People who already have access can still open the link."}
                  </p>
                </section>
              </section>
            ) : null}
              </div>
            </div>

            <div className="drive-folder-actions">
              <button type="button" className="ghost-chip" disabled={busy !== null} onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
