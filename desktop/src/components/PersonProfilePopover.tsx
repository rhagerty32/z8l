import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Building2, Globe, Mail, MapPin, Phone } from "lucide-react";
import {
  addMutedSender,
  isSenderMuted,
  removeMutedSender,
  useAppPrefs,
} from "../appPrefs";
import type { ShortcutBinding } from "../shortcuts";
import { normalizeEmail } from "../teamAlignment";
import { stepPersonItem } from "../personPopoverNav";
import { hasSignatureDetails } from "../personProfile";
import type { Person } from "../types";
import { personPreview, personPreviewFocusKey } from "../uiPreview";
import { AttachmentView, type ThreadFile } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { EmptyState } from "./EmptyState";
import { placeAnchoredPopover, restoreContextMenuFocus } from "./ContextMenu";
import { ShortcutKeys } from "./ShortcutHint";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

function actionableControls(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-person-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    return el.offsetParent !== null;
  });
}

function itemKeyOf(el: HTMLElement | null): string | null {
  return el?.dataset.personKey ?? null;
}

function previewItem(items: HTMLElement[], key: string | null): HTMLElement | null {
  if (!key) return null;
  const exact = items.find((el) => el.dataset.personKey === key);
  if (exact) return exact;
  if (key === "file") return items.find((el) => (el.dataset.personKey ?? "").startsWith("file:")) ?? null;
  return null;
}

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
  returnFocus,
  onClose,
}: {
  person: Person;
  isSelf: boolean;
  anchor: DOMRect;
  align?: "start" | "end" | "auto";
  files?: ThreadFile[];
  /** Opener that receives focus and the presence ring after Escape. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(returnFocus ?? null);
  returnFocusRef.current = returnFocus ?? null;
  const previewSeed = useRef(personPreview()).current;
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [placed, setPlaced] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const prefs = useAppPrefs();
  const exactMuted = prefs.mutedSenders.includes(normalizeEmail(person.email));
  const senderMuted = isSenderMuted(person.email);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === ref.current || ref.current?.contains(active)) return;
    restoreRef.current = active;
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos(placeAnchoredPopover(anchor, box.width, box.height, align));
    setPlaced(true);
  }, [align, anchor.left, anchor.right, anchor.top, anchor.bottom, person.email, files.length]);

  const close = (restore: boolean) => {
    const target = restore ? (returnFocusRef.current ?? restoreRef.current) : null;
    onCloseRef.current();
    if (target) restoreContextMenuFocus(target);
  };

  useLayoutEffect(() => {
    if (!placed) return;
    const items = actionableControls(ref.current);
    const seeded = previewItem(items, personPreviewFocusKey(previewSeed));
    const first = seeded ?? items[0] ?? null;
    const target = first ?? ref.current;
    target?.focus({ preventScroll: true });
    if (first) setSelectedKey(itemKeyOf(first));
    const id = window.requestAnimationFrame(() => {
      if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [placed, person.email, files.length, previewSeed]);

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const node = event.target as Node | null;
      if (node && ref.current?.contains(node)) return;
      event.preventDefault();
      close(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    const timer = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const rows: { key: string; icon: ReactNode; text: string; href?: string }[] = [
    { key: "email", icon: <Mail size={13} strokeWidth={1.75} />, text: person.email, href: `mailto:${person.email}` },
  ];
  if (person.phone) rows.push({ key: "phone", icon: <Phone size={13} strokeWidth={1.75} />, text: person.phone });
  if (person.company) rows.push({ key: "company", icon: <Building2 size={13} strokeWidth={1.75} />, text: person.company });
  if (person.website) {
    const href = person.website.includes("://") ? person.website : `https://${person.website}`;
    rows.push({ key: "website", icon: <Globe size={13} strokeWidth={1.75} />, text: person.website, href });
  }
  if (person.address) rows.push({ key: "address", icon: <MapPin size={13} strokeWidth={1.75} />, text: person.address });

  const toggleMute = () => {
    const key = normalizeEmail(person.email);
    if (exactMuted) removeMutedSender(key);
    else addMutedSender(person.email);
  };

  const activate = (item: HTMLElement | null) => {
    if (!item) return;
    item.focus({ preventScroll: true });
    setSelectedKey(itemKeyOf(item));
  };

  const onPopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const items = actionableControls(ref.current);
    const active = event.target instanceof HTMLElement ? items.indexOf(event.target) : -1;

    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      if (!items.length) {
        ref.current?.focus({ preventScroll: true });
        return;
      }
      activate(items[stepPersonItem(items.length, active, "Tab", event.shiftKey)] ?? null);
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "j" || event.key === "J" || event.key === "k" || event.key === "K" || event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End") {
      if (!items.length) return;
      event.preventDefault();
      event.stopPropagation();
      const key = event.key === "j" || event.key === "J" ? "ArrowDown" : event.key === "k" || event.key === "K" ? "ArrowUp" : event.key;
      activate(items[stepPersonItem(items.length, active, key)] ?? null);
      return;
    }

    if (event.key === " " && event.target instanceof HTMLAnchorElement && items.includes(event.target)) {
      event.preventDefault();
      event.target.click();
    }
  };

  const rowClass = (key: string, href?: string) =>
    [
      "person-popover-row",
      href ? "is-action" : "",
      selectedKey === key ? "is-selected" : "",
    ]
      .filter(Boolean)
      .join(" ");

  const muteNote =
    senderMuted && !exactMuted ? "Domain" : exactMuted ? "On" : null;

  return createPortal(
    <div
      ref={ref}
      className="person-popover"
      role="dialog"
      aria-modal="true"
      aria-label={isSelf ? "You" : person.name}
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top, visibility: placed ? "visible" : "hidden" }}
      onKeyDown={onPopoverKeyDown}
    >
      <div className="person-popover-head">
        <Avatar person={person} size={36} />
        <div className="person-popover-meta">
          <span className="person-popover-kicker">Profile</span>
          <strong>{isSelf ? "You" : person.name}</strong>
          {person.title ? <span>{person.title}</span> : null}
        </div>
      </div>
      <section className="person-popover-section">
        <div className="person-popover-kicker">Details</div>
        <div className="person-popover-list" role="list">
          {rows.map((row) =>
            row.href ? (
              <a
                key={row.key}
                className={rowClass(row.key, row.href)}
                href={row.href}
                role="listitem"
                data-person-item=""
                data-person-key={row.key}
                onClick={(e) => e.stopPropagation()}
                onFocus={() => setSelectedKey(row.key)}
                onPointerEnter={() => setSelectedKey(row.key)}
              >
                {row.icon}
                <span>{row.text}</span>
              </a>
            ) : (
              <div key={row.key} className={rowClass(row.key)} role="listitem">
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
            detail="Title, phone, and company appear when they are in the signature."
          />
        ) : null}
        {!isSelf ? (
          <button
            className={
              [
                "person-popover-chip",
                exactMuted ? "is-on" : "",
                selectedKey === "mute" ? "is-selected" : "",
              ]
                .filter(Boolean)
                .join(" ")
            }
            type="button"
            data-person-item=""
            data-person-key="mute"
            disabled={senderMuted && !exactMuted}
            title={senderMuted && !exactMuted ? "Muted by a domain rule in Settings" : undefined}
            onClick={toggleMute}
            onFocus={() => setSelectedKey("mute")}
            onPointerEnter={() => setSelectedKey("mute")}
          >
            {exactMuted ? "Unmute sender" : "Mute sender"}
            {muteNote ? <span className="person-popover-chip-note">{muteNote}</span> : null}
          </button>
        ) : null}
      </section>
      {files.length > 0 ? (
        <section className="person-popover-section">
          <div className="person-popover-kicker">Files</div>
          <div className="person-popover-list person-popover-file-list">
            {files.map(({ file, message }) => {
              const key = `file:${file.id}`;
              return (
                <AttachmentView
                  key={file.id}
                  attachment={file}
                  message={message}
                  layout="rail"
                  itemKey={key}
                  className={selectedKey === key ? "is-selected" : undefined}
                  onItemFocus={() => setSelectedKey(key)}
                  onItemPointerEnter={() => setSelectedKey(key)}
                />
              );
            })}
          </div>
        </section>
      ) : null}
      <footer className="person-popover-footer">
        <span>
          <ShortcutKeys binding={UP_BINDING} />
          <ShortcutKeys binding={DOWN_BINDING} />
          <ShortcutKeys binding={TAB_BINDING} />
          move
        </span>
        <span>
          <ShortcutKeys binding={ENTER_BINDING} />
          open
        </span>
        <span>
          <ShortcutKeys binding={ESCAPE_BINDING} />
          close
        </span>
      </footer>
    </div>,
    document.body,
  );
}
