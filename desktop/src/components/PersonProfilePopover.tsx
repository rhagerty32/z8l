import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Building2, Globe, Mail, MapPin, Phone } from "lucide-react";
import { hasSignatureDetails } from "../personProfile";
import type { Person } from "../types";
import { Avatar } from "./Avatar";
import { placeContextMenu } from "./ContextMenu";

export function PersonProfilePopover({
  person,
  isSelf,
  anchor,
  onClose,
}: {
  person: Person;
  isSelf: boolean;
  anchor: DOMRect;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 8 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos(placeContextMenu(anchor.left, anchor.bottom + 8, box.width, box.height));
  }, [anchor.left, anchor.bottom, anchor.width, person.email]);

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

  return createPortal(
    <div
      ref={ref}
      className="person-popover"
      role="dialog"
      aria-label={isSelf ? "You" : person.name}
      style={{ left: pos.left, top: pos.top }}
    >
      <div className="person-popover-head">
        <Avatar person={person} size={40} />
        <div className="person-popover-meta">
          <strong>{isSelf ? "You" : person.name}</strong>
          {person.title ? <span>{person.title}</span> : null}
        </div>
      </div>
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
        {!hasSignatureDetails(person) ? <p className="person-popover-empty">No signature details yet</p> : null}
      </div>
    </div>,
    document.body,
  );
}
