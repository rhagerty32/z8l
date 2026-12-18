import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Folder, Plus } from "lucide-react";
import { desktopAPI } from "../desktopApi";

type Row = { id: string; name: string; driveId?: string };
type Crumb = { id: string; name: string };

const MY_DRIVE: Crumb = { id: "root", name: "My Drive" };

export function DriveFolderBrowser({ onUse }: { onUse: (folder: { id: string; name: string }) => void }) {
  const [space, setSpace] = useState<"my" | "shared">("my");
  const [driveId, setDriveId] = useState<string | undefined>();
  const [crumbs, setCrumbs] = useState<Crumb[]>([MY_DRIVE]);
  const [dir, setDir] = useState<"in" | "out">("in");
  const [reload, setReload] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [drives, setDrives] = useState<Row[]>([]);
  const [drivesReady, setDrivesReady] = useState(false);
  const [drivesError, setDrivesError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Row[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Row | null>(null);
  const [making, setMaking] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const atDriveList = space === "shared" && !driveId;
  const current = crumbs[crumbs.length - 1] ?? MY_DRIVE;

  useEffect(() => {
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
  }, []);

  useEffect(() => {
    if (atDriveList) {
      setLoading(!drivesReady);
      setError(drivesError);
      setRows(drives);
      return;
    }
    let cancel = false;
    setLoading(true);
    setError(null);
    void desktopAPI()?.driveListFolders?.({ parentId: current.id, driveId }).then((result) => {
      if (cancel) return;
      setLoading(false);
      if (!result || !result.ok) {
        setRows([]);
        setError(result?.error || "Could not open that folder.");
        return;
      }
      setRows(result.folders);
    });
    return () => {
      cancel = true;
    };
  }, [atDriveList, current.id, driveId, drives, drivesError, drivesReady, reload]);

  const needle = query.trim();

  useEffect(() => {
    if (!needle) {
      setHits(null);
      setSearching(false);
      return;
    }
    let cancel = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void desktopAPI()?.driveSearchFolders?.({ query: needle, space }).then((result) => {
        if (cancel) return;
        setSearching(false);
        if (!result || !result.ok) {
          setHits([]);
          setError(result?.error || "Could not search folders.");
          return;
        }
        setError(null);
        setHits(result.folders);
      });
    }, 220);
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [needle, space]);

  const visible = useMemo(() => hits ?? rows, [hits, rows]);

  const trail = space === "shared" ? [{ id: "shared", name: "Shared drives" }, ...crumbs] : crumbs;
  const canBack = space === "shared" ? Boolean(driveId) : crumbs.length > 1;
  const placeKey = atDriveList ? "shared" : `${driveId ?? "my"}:${current.id}`;
  const target = picked ?? (atDriveList ? null : current);

  const goMyDrive = () => {
    setDir("out");
    setSpace("my");
    setDriveId(undefined);
    setCrumbs([MY_DRIVE]);
    setQuery("");
    setPicked(null);
    setMaking(false);
  };

  const goShared = () => {
    setDir("in");
    setSpace("shared");
    setDriveId(undefined);
    setCrumbs([]);
    setQuery("");
    setPicked(null);
    setMaking(false);
  };

  const openRow = (row: Row) => {
    setDir("in");
    setQuery("");
    setHits(null);
    setPicked(null);
    setMaking(false);
    if (hits && row.driveId) {
      const drive = drives.find((item) => item.id === row.driveId) ?? { id: row.driveId, name: "Shared drive" };
      setSpace("shared");
      setDriveId(row.driveId);
      setCrumbs(row.id === row.driveId ? [drive] : [drive, row]);
      return;
    }
    if (hits) {
      setSpace("my");
      setDriveId(undefined);
      setCrumbs(row.id === MY_DRIVE.id ? [MY_DRIVE] : [MY_DRIVE, row]);
      return;
    }
    if (atDriveList) {
      setDriveId(row.id);
      setCrumbs([row]);
      return;
    }
    setCrumbs((items) => [...items, row]);
  };

  const goBack = () => {
    setDir("out");
    setQuery("");
    setPicked(null);
    setMaking(false);
    if (space === "shared" && crumbs.length <= 1) {
      setDriveId(undefined);
      setCrumbs([]);
      return;
    }
    setCrumbs((items) => (items.length > 1 ? items.slice(0, -1) : items));
  };

  const goCrumb = (index: number) => {
    if (space === "shared" && index === 0) {
      goShared();
      setDir("out");
      return;
    }
    const crumbIndex = space === "shared" ? index - 1 : index;
    if (crumbIndex < 0 || crumbIndex >= crumbs.length - 1) return;
    setDir("out");
    setQuery("");
    setPicked(null);
    setMaking(false);
    setCrumbs((items) => items.slice(0, crumbIndex + 1));
  };

  const createFolder = async () => {
    const name = draft.trim();
    if (!name || saving || atDriveList) return;
    setSaving(true);
    setError(null);
    const created = await desktopAPI()?.driveEnsureFolder?.(name, { parentId: current.id });
    setSaving(false);
    if (!created || !created.ok) {
      setError(created?.error || "Could not create that folder.");
      return;
    }
    setDraft("");
    setMaking(false);
    setPicked({ id: created.id, name: created.name });
    setReload((value) => value + 1);
  };

  return (
    <div className="drive-browser">
      <div className="drive-browser-spaces" role="tablist" aria-label="Drive location">
        <button type="button" role="tab" aria-selected={space === "my"} className={space === "my" ? "is-on" : ""} onClick={goMyDrive}>
          My Drive
        </button>
        <button type="button" role="tab" aria-selected={space === "shared"} className={space === "shared" ? "is-on" : ""} onClick={goShared}>
          Shared drives
        </button>
      </div>
      <div className="drive-browser-bar">
        <button type="button" className="drive-browser-back" disabled={!canBack} onClick={goBack}>
          Back
        </button>
        <nav className="drive-browser-crumbs" aria-label="Folder path">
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
        <input
          className="drive-browser-find"
          value={query}
          placeholder={space === "shared" ? "Search shared drives" : "Search My Drive"}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="button" className="drive-browser-new" disabled={atDriveList || saving} onClick={() => setMaking(true)}>
          <Plus size={15} aria-hidden="true" />
          New folder
        </button>
      </div>
      <div key={placeKey} className={dir === "out" ? "drive-browser-pane is-out" : "drive-browser-pane is-in"}>
        <div className="drive-browser-list" role="listbox" aria-label={atDriveList ? "Shared drives" : current.name}>
          {making && !atDriveList ? (
            <form
              className="drive-browser-create"
              onSubmit={(event) => {
                event.preventDefault();
                void createFolder();
              }}
            >
              <Folder size={16} aria-hidden="true" />
              <input
                value={draft}
                autoFocus
                placeholder="Folder name"
                onChange={(event) => setDraft(event.target.value)}
              />
              <button type="submit" disabled={saving || !draft.trim()}>
                Create
              </button>
            </form>
          ) : null}
          {searching || (!hits && loading) ? <p>{searching ? "Searching…" : "Opening…"}</p> : null}
          {!searching && error ? <p className="is-warn">{error}</p> : null}
          {!searching && !error && visible.length === 0 && (hits !== null || !loading) ? (
            <p>{hits ? "No folders match." : atDriveList ? "No shared drives on this account." : "No folders in here."}</p>
          ) : null}
          {!searching && !( !hits && loading) && !error
            ? visible.map((row) => (
                <div key={row.id} className={picked?.id === row.id ? "drive-browser-row is-on" : "drive-browser-row"} role="option" aria-selected={picked?.id === row.id}>
                  <button type="button" className="drive-browser-name" onClick={() => setPicked(row)} onDoubleClick={() => openRow(row)}>
                    <Folder size={16} aria-hidden="true" />
                    <span>
                      {row.name}
                      {hits ? <small>{row.driveId ? (drives.find((drive) => drive.id === row.driveId)?.name ?? "Shared drive") : "My Drive"}</small> : null}
                    </span>
                  </button>
                  <button type="button" className="drive-browser-enter" aria-label={`Open ${row.name}`} onClick={() => openRow(row)}>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              ))
            : null}
        </div>
      </div>
      <button type="button" className="drive-browser-use" disabled={!target} onClick={() => target && onUse(target)}>
        {target ? `Use ${target.name}` : "Choose a folder"}
      </button>
    </div>
  );
}

export function DriveFolderPickDialog({
  onUse,
  onClose,
}: {
  onUse: (folder: { id: string; name: string }) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  if (typeof document === "undefined") return null;
  const hold = (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
  };
  return createPortal(
    <div
      className="drive-folder-scrim"
      role="presentation"
      onMouseDown={(event) => {
        hold(event);
        if (event.target === event.currentTarget) onClose();
      }}
      onClick={hold}
      onDoubleClick={hold}
      onPointerDown={hold}
      onContextMenu={hold}
    >
      <div
        className="drive-folder-modal is-browse"
        role="dialog"
        aria-label="Choose a Drive folder"
        onMouseDown={hold}
      >
        <div className="drive-folder-title">
          <h2>Choose a folder</h2>
        </div>
        <DriveFolderBrowser onUse={onUse} />
        <div className="drive-folder-actions">
          <button type="button" className="ghost-chip" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
