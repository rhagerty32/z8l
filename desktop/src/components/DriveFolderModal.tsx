import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { getAppPrefs } from "../appPrefs";
import { desktopAPI } from "../desktopApi";
import { finishDriveFolderAsk, rememberDriveFolder, useDriveFolderAsk, type DriveFolderChoice, type DriveReader, type DriveShareRole } from "../driveFolderAsk";
import { initialsFrom } from "../person";
import type { Person } from "../types";
import { Avatar } from "./Avatar";
import { DriveFolderBrowser } from "./DriveFolderBrowser";
import { DriveMark } from "./DriveMark";

const SHARE_ROLES: Array<{ id: DriveShareRole; label: string }> = [
  { id: "reader", label: "Can view" },
  { id: "commenter", label: "Can comment" },
  { id: "writer", label: "Can edit" },
];

export function DriveSharePerson({ person }: { person: DriveReader }) {
  const name = person.name || person.email;
  const face: Person = {
    name,
    email: person.email,
    initials: person.initials || initialsFrom(name),
    color: person.color ?? "gray",
    pictureURL: person.pictureURL,
  };
  return (
    <div className="drive-share-person">
      <Avatar person={face} size={28} />
      <span className="drive-share-who">
        <strong>{name}</strong>
        <small>{person.email}</small>
      </span>
    </div>
  );
}

export function DriveShareTabs({
  name,
  role,
  disabled,
  onChange,
}: {
  name: string;
  role: DriveShareRole;
  disabled: boolean;
  onChange: (role: DriveShareRole) => void;
}) {
  const index = Math.max(0, SHARE_ROLES.findIndex((item) => item.id === role));
  return (
    <div className="drive-share-tabs" role="tablist" aria-label={`Access for ${name}`}>
      <span className="drive-share-pill" style={{ transform: `translateX(${index * 100}%)` }} />
      {SHARE_ROLES.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={item.id === role}
          disabled={disabled}
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function DriveFolderHost() {
  const ask = useDriveFolderAsk();
  if (!ask) return null;
  return <DriveFolderModal key={ask.token} ask={ask} />;
}

function DriveFolderModal({ ask }: { ask: NonNullable<ReturnType<typeof useDriveFolderAsk>> }) {
  const saved = getAppPrefs().driveFolder;
  const [selected, setSelected] = useState<DriveFolderChoice | null>(saved);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [keep, setKeep] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [roles, setRoles] = useState<Record<string, DriveShareRole>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (browsing) {
        setBrowsing(false);
        return;
      }
      finishDriveFolderAsk(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [browsing]);

  const chooseSaved = (folder: DriveFolderChoice) => {
    setCreating(false);
    setSelected(folder);
  };

  const createFolder = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    const created = await desktopAPI()?.driveEnsureFolder?.(trimmed);
    setBusy(false);
    if (!created || !created.ok) {
      setError(created?.error || "Couldn't create that folder");
      return;
    }
    const folder = { id: created.id, name: created.name };
    setSelected(folder);
    setCreating(false);
  };

  const useBrowsed = (folder: DriveFolderChoice) => {
    setCreating(false);
    setSelected(folder);
    setBrowsing(false);
    setError(null);
  };

  const upload = () => {
    if (!selected) return;
    rememberDriveFolder(selected, keep);
    const shares = ask.readers.map((person) => ({ email: person.email, role: roles[person.email] ?? "reader" }));
    void ask.upload(selected, shares);
    finishDriveFolderAsk(true);
  };

  const choices = [selected, saved && selected?.id !== saved.id ? saved : null].filter((folder): folder is DriveFolderChoice => Boolean(folder));

  if (typeof document === "undefined") return null;
  return createPortal(
      <div className="drive-folder-scrim" role="presentation" onMouseDown={() => finishDriveFolderAsk(false)}>
      <div
        className={browsing ? "drive-folder-modal is-browse" : "drive-folder-modal"}
        role="dialog"
        aria-label="Where should this file go?"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="drive-folder-title">
          <DriveMark size={22} />
          <h2>Where should this file go?</h2>
        </div>
        <p className="drive-folder-note">{ask.fileLabel}</p>
        <section className="drive-share">
          <h3>Who can open this</h3>
          {ask.readers.length ? (
            <div className="drive-share-list">
              {ask.readers.map((person) => (
                <div key={person.email} className="drive-share-row">
                  <DriveSharePerson person={person} />
                  <DriveShareTabs
                    name={person.name || person.email}
                    role={roles[person.email] ?? "reader"}
                    disabled={busy}
                    onChange={(role) => setRoles((current) => ({ ...current, [person.email]: role }))}
                  />
                </div>
              ))}
            </div>
          ) : (
            <p>No one on To or Cc. This file stays private to you.</p>
          )}
        </section>
        {browsing ? (
          <DriveFolderBrowser onUse={useBrowsed} />
        ) : (
          choices.map((folder) => (
            <button
              key={folder.id}
              type="button"
              className={selected?.id === folder.id && !creating ? "drive-folder-choice is-on" : "drive-folder-choice"}
              disabled={busy}
              onClick={() => chooseSaved(folder)}
            >
              <span>
                {folder.name}
                <small>My Drive / {folder.name}</small>
              </span>
            </button>
          ))
        )}
        {browsing ? null : creating ? (
          <form
            className="drive-folder-create"
            onSubmit={(event) => {
              event.preventDefault();
              void createFolder();
            }}
          >
            <input
              value={name}
              autoFocus
              placeholder="Folder name"
              onChange={(event) => setName(event.target.value)}
            />
            <button type="submit" className="ghost-chip" disabled={busy || !name.trim()}>
              Create
            </button>
          </form>
        ) : (
          <button type="button" className="drive-folder-choice" disabled={busy} onClick={() => setCreating(true)}>
            Create a folder
          </button>
        )}
        {browsing ? null : (
          <button type="button" className="drive-folder-choice" disabled={busy} onClick={() => setBrowsing(true)}>
            Choose another folder
          </button>
        )}
        {error ? <p className="drive-folder-note is-warn">{error}</p> : null}
        <label className="drive-folder-keep">
          <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
          Use this folder next time
        </label>
        <div className="drive-folder-actions">
          <button type="button" className="ghost-chip" onClick={() => finishDriveFolderAsk(false)}>
            Cancel
          </button>
          <button type="button" className="drive-folder-upload" disabled={!selected || busy} onClick={upload}>
            Upload
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
