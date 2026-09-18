import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Building2, Globe, Mail, MapPin, Phone } from "lucide-react";
import {
  addMutedSender,
  isSenderMuted,
  removeMutedSender,
  useAppPrefs,
} from "../appPrefs";
import { normalizeEmail } from "../teamAlignment";
import { hasSignatureDetails } from "../personProfile";
import type { Person } from "../types";
import { AttachmentView, type ThreadFile } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { EmptyState } from "./EmptyState";
import { placeAnchoredPopover } from "./ContextMenu";

/** Prefer the circular face — `.bubble-avatar` stretches the full row height. */
export function profileAnchorRect(root: HTMLElement | null): DOMRect | null {
  if (!root) return null;
  const face = root.querySelector<HTMLElement>(".avatar");
  return (face ?? root).getBoundingClientRect();
}

export function PersonProfilePopover({
  person,
  isSelf,
  anchor,
  align = "auto",
  files = [],
  onClose,
}: {
  person: Person;
  isSelf: boolean;
  anchor: DOMRect;
  align?: "start" | "end" | "auto";
  files?: ThreadFile[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [placed, setPlaced] = useState(false);
  const prefs = useAppPrefs();
  const exactMuted = prefs.mutedSenders.includes(normalizeEmail(person.email));
  const senderMuted = isSenderMuted(person.email);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos(placeAnchoredPopover(anchor, box.width, box.height, align));
    setPlaced(true);
  }, [align, anchor.left, anchor.right, anchor.top, anchor.bottom, person.email]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const node = event.target as Node | null;
      if (node && ref.current?.contains(node)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const timer = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const rows: { icon: ReactNode; text: string; href?: string }[] = [
    { icon: <Mail size={13} strokeWidth={1.75} />, text: person.email, href: `mailto:${person.email}` },
  ];
  if (person.phone) rows.push({ icon: <Phone size={13} strokeWidth={1.75} />, text: person.phone });
  if (person.company) rows.push({ icon: <Building2 size={13} strokeWidth={1.75} />, text: person.company });
  if (person.website) {
    const href = person.website.includes("://") ? person.website : `https://${person.website}`;
    rows.push({ icon: <Globe size={13} strokeWidth={1.75} />, text: person.website, href });
  }
  if (person.address) rows.push({ icon: <MapPin size={13} strokeWidth={1.75} />, text: person.address });

  const toggleMute = () => {
    const key = normalizeEmail(person.email);
    if (exactMuted) removeMutedSender(key);
    else addMutedSender(person.email);
  };

  return createPortal(
    <div
      ref={ref}
      className="person-popover"
      role="dialog"
      aria-label={isSelf ? "You" : person.name}
      style={{ left: pos.left, top: pos.top, visibility: placed ? "visible" : "hidden" }}
    >
      <div className="person-popover-head">
        <Avatar person={person} size={36} />
        <div className="person-popover-meta">
          <span className="person-popover-kicker">Profile</span>
          <strong>{isSelf ? "You" : person.name}</strong>
          {person.title ? <span>{person.title}</span> : null}
        </div>
      </div>
      <section className="inspector-well person-popover-well">
        <div className="inspector-kicker">Details</div>
        <div className="person-popover-rows">
          {rows.map((row) =>
            row.href ? (
              <a key={row.text} className="person-popover-row" href={row.href} onClick={(e) => e.stopPropagation()}>
                {row.icon}
                <span>{row.text}</span>
              </a>
            ) : (
              <div key={row.text} className="person-popover-row">
                {row.icon}
                <span>{row.text}</span>
              </div>
            ),
          )}
        </div>
        {!hasSignatureDetails(person) ? (
          <EmptyState
            compact
            align="start"
            title="No extra contact details"
            detail="Title, phone, and company appear here when we find them."
          />
        ) : null}
        {!isSelf ? (
          <div className="inspector-actions person-popover-actions">
            <button
              className="ghost-chip inspector-chip"
              type="button"
              disabled={senderMuted && !exactMuted}
              title={senderMuted && !exactMuted ? "Muted by a domain rule in Settings" : undefined}
              onClick={toggleMute}
            >
              {exactMuted ? "Unmute sender" : "Mute sender"}
            </button>
          </div>
        ) : null}
      </section>
      {files.length > 0 ? (
        <section className="inspector-well person-popover-well">
          <div className="inspector-kicker">Files</div>
          <div className="inspector-file-list person-popover-file-list">
            {files.map(({ file, message }) => (
              <AttachmentView key={file.id} attachment={file} message={message} layout="rail" />
            ))}
          </div>
        </section>
      ) : null}
    </div>,
    document.body,
  );
}
