import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pushActionToast } from "../actionToast";
import { desktopAPI } from "../desktopApi";
import type { DriveReader, DriveShareRole } from "../driveFolderAsk";
import { DriveSharePerson, DriveShareTabs } from "./DriveFolderModal";

export type DriveAccessPerson = DriveReader;

function placeAccessCard(x: number, y: number, width: number, height: number): { left: number; top: number } {
  const margin = 12;
  let nextLeft = x;
  let nextTop = y + 8;
  if (nextLeft + width > window.innerWidth - margin) nextLeft = window.innerWidth - margin - width;
  if (nextLeft < margin) nextLeft = margin;
  if (nextTop + height > window.innerHeight - margin) nextTop = y - height - 8;
  if (nextTop < margin) nextTop = margin;
  return { left: nextLeft, top: nextTop };
}

export function DriveLinkAccess({
  fileId,
  people,
  x,
  y,
  onClose,
}: {
  fileId: string;
  people: DriveAccessPerson[];
  x: number;
  y: number;
  onClose: () => void;
}) {
  const [roles, setRoles] = useState<Record<string, DriveShareRole>>({});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(() => placeAccessCard(x, y, 420, 240));
  const roster = people.map((person) => person.email).join("\0");

  useEffect(() => {
    let stop = false;
    const emails = roster ? roster.split("\0") : [];
    void desktopAPI()?.driveListShares?.({ fileId }).then((result) => {
      if (stop) return;
      if (!result || !result.ok) {
        setError(result?.error || "Couldn't load access");
        setReady(true);
        return;
      }
      const next: Record<string, DriveShareRole> = {};
      for (const email of emails) {
        next[email] = result.people.find((item) => item.email === email)?.role ?? "reader";
      }
      setRoles(next);
      setReady(true);
    });
    return () => {
      stop = true;
    };
  }, [fileId, roster]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".drive-access-popover")) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  useLayoutEffect(() => {
    const el = popRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos(placeAccessCard(x, y, rect.width, rect.height));
  }, [x, y, ready, people.length, error]);

  const change = (email: string, role: DriveShareRole) => {
    const previous = roles[email] ?? "reader";
    setRoles((current) => ({ ...current, [email]: role }));
    void desktopAPI()?.driveSetShare?.({ fileId, email, role }).then((result) => {
      if (result?.ok) return;
      setRoles((current) => ({ ...current, [email]: previous }));
      pushActionToast({ verb: result?.error || "Couldn't update that person's access", undoable: false, tone: "error" });
    });
  };

  return createPortal(
    <div ref={popRef} className="drive-access-popover" role="dialog" aria-label="Who can open this" style={{ left: pos.left, top: pos.top }}>
      <h3>Who can open this</h3>
      {!ready ? <p>Loading access…</p> : null}
      {error ? <p className="is-warn">{error}</p> : null}
      {ready && !error && people.length === 0 ? <p>No one on To or Cc.</p> : null}
      {ready && !error
        ? people.map((person) => (
            <div key={person.email} className="drive-share-row">
              <DriveSharePerson person={person} />
              <DriveShareTabs
                name={person.name}
                role={roles[person.email] ?? "reader"}
                disabled={false}
                onChange={(role) => change(person.email, role)}
              />
            </div>
          ))
        : null}
    </div>,
    document.body,
  );
}
