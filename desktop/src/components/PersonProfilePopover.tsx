import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Globe, MapPin, Pencil, Phone, Plus, X } from "lucide-react";
import {
  applyContactOverride,
  getContactOverrides,
  hasContactOverride,
  setContactOverride,
  useContactOverrides,
  type ContactOverride,
} from "../contactOverrides";
import {
  addDraftEntry,
  draftFromPerson,
  overrideFromDraft,
  removeDraftEntry,
  type ContactEditDraft,
} from "../contactEditDraft";
import { pushActionToast } from "../actionToast";
import { cutSignatureText } from "../../electron/signatureParse.ts";
import { actions, detectedPerson } from "../store";
import {
  addMutedSender,
  isSenderMuted,
  removeMutedSender,
  useAppPrefs,
} from "../appPrefs";
import { normalizeEmail } from "../teamAlignment";
import { stepPersonItem } from "../personPopoverNav";
import type { Person } from "../types";
import { personPreview, personPreviewFocusKey } from "../uiPreview";
import { AttachmentView, type ThreadFile } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { placeAnchoredPopover, placeSubmenu, restoreContextMenuFocus } from "./ContextMenu";



type ListField = "phones" | "websites" | "addresses";

export function ContactEditForm({
  draft,
  onChange,
  onSave,
  onCancel,
  firstFieldRef,
}: {
  draft: ContactEditDraft;
  onChange: (draft: ContactEditDraft) => void;
  onSave: () => void;
  onCancel: () => void;
  firstFieldRef: RefObject<HTMLInputElement | null>;
}) {
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      onSave();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Tab" || event.key.startsWith("Arrow")) {
      // Let inputs move the caret and Tab move between fields instead of the popover's item navigation.
      event.stopPropagation();
    }
  };
  const text = (field: "name" | "email" | "title" | "company", label: string, first = false) => (
    <label className="person-edit-field">
      <span className="person-edit-label">{label}</span>
      <input
        ref={first ? firstFieldRef : undefined}
        className="person-edit-input"
        type={field === "email" ? "email" : "text"}
        value={draft[field]}
        aria-label={label}
        spellCheck={false}
        onChange={(event) => onChange({ ...draft, [field]: event.target.value })}
      />
    </label>
  );
  const list = (field: ListField, label: string, icon: ReactNode) => (
    <div className="person-edit-field">
      <span className="person-edit-label">{label}</span>
      {draft[field].map((value, index) => (
        <div className="person-edit-list-row" key={index}>
          <span className="person-edit-icon" aria-hidden="true">{icon}</span>
          <input
            className="person-edit-input"
            type="text"
            value={value}
            aria-label={draft[field].length > 1 ? `${label} ${index + 1}` : label}
            spellCheck={false}
            onChange={(event) => {
              const next = [...draft[field]];
              next[index] = event.target.value;
              onChange({ ...draft, [field]: next });
            }}
          />
          {draft[field].length > 1 || value ? (
            <button
              type="button"
              className="person-edit-icon-button"
              aria-label={`Remove ${label.toLowerCase()}${draft[field].length > 1 ? ` ${index + 1}` : ""}`}
              title="Remove"
              onClick={() => onChange({ ...draft, [field]: removeDraftEntry(draft[field], index) })}
            >
              <X size={12} strokeWidth={2} />
            </button>
          ) : null}
        </div>
      ))}
      <button
        type="button"
        className="person-edit-add"
        onClick={() => onChange({ ...draft, [field]: addDraftEntry(draft[field]) })}
      >
        <Plus size={12} strokeWidth={2} />
        Add {label.toLowerCase()}
      </button>
    </div>
  );
  return (
    <div className="person-edit" onKeyDown={onKeyDown}>
      {text("name", "Name", true)}
      {text("email", "Email")}
      <div className="person-edit-pair">
        {text("title", "Title")}
        {text("company", "Company")}
      </div>
      {list("phones", "Phone", <Phone size={13} strokeWidth={1.75} />)}
      {list("websites", "Website", <Globe size={13} strokeWidth={1.75} />)}
      {list("addresses", "Address", <MapPin size={13} strokeWidth={1.75} />)}
      <div className="person-edit-actions">
        <button type="button" className="person-edit-cancel" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="person-edit-save" onClick={onSave}>
          Save
        </button>
      </div>
    </div>
  );
}

function EmailCopyButton({ text, selected, onSelect }: { text: string; selected: boolean; onSelect: () => void }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    setCopied(false);
  }, [text]);
  return (
    <button
      type="button"
      className={["person-popover-email-copy", copied ? "is-copied" : "", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
      aria-label={copied ? "Copied email" : "Copy email"}
      title={copied ? "Copied" : "Copy email"}
      data-person-item=""
      data-person-key="copy-email"
      onFocus={onSelect}
      onPointerEnter={onSelect}
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 1200);
          },
          () => undefined,
        );
      }}
    >
      {copied ? <Check size={12} strokeWidth={2.2} aria-hidden /> : <Copy size={12} strokeWidth={1.75} aria-hidden />}
    </button>
  );
}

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

function selectionOffsets(root: HTMLElement): [number, number] | null {
  const sel = root.ownerDocument.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let start = -1;
  let end = -1;
  let cursor = 0;
  let node = walker.nextNode();
  while (node) {
    const len = node.textContent?.length ?? 0;
    if (node === range.startContainer) start = cursor + range.startOffset;
    if (node === range.endContainer) end = cursor + range.endOffset;
    cursor += len;
    node = walker.nextNode();
  }
  if (start < 0 || end <= start) return null;
  return [start, end];
}

function SignatureEditor({
  text,
  onBack,
  onRemove,
}: {
  text: string;
  onBack: () => void;
  onRemove: (next: string) => void;
}) {
  const bodyRef = useRef<HTMLPreElement>(null);
  const [span, setSpan] = useState<[number, number] | null>(null);

  const readSelection = () => {
    const root = bodyRef.current;
    if (!root) return;
    setSpan(selectionOffsets(root));
  };

  return (
    <div className="person-signature">
      <div className="person-signature-bar">
        <button type="button" className="person-signature-back" data-person-item="" data-person-key="signature-back" onClick={onBack}>
          Back
        </button>
        <span className="person-popover-kicker">Signature</span>
      </div>
      <pre
        ref={bodyRef}
        className="person-signature-text"
        onMouseUp={readSelection}
        onKeyUp={readSelection}
      >
        {text}
      </pre>
      {span ? (
        <button
          type="button"
          className="person-signature-remove"
          data-person-item=""
          data-person-key="signature-remove"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onRemove(cutSignatureText(text, span[0], span[1]));
            setSpan(null);
            bodyRef.current?.ownerDocument.getSelection()?.removeAllRanges();
          }}
        >
          Remove from signature
        </button>
      ) : (
        <p className="person-signature-hint">Highlight a part to remove it from the signature.</p>
      )}
    </div>
  );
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
  placement = "anchored",
  preview = false,
  id,
  files = [],
  returnFocus,
  onClose,
  onPointerEnter,
  onPointerLeave,
  onFocusWithin,
  onBlurWithin,
  onNavigateAway,
}: {
  person: Person;
  isSelf: boolean;
  anchor: DOMRect;
  align?: "start" | "end" | "auto";
  /** `side` places the card beside its anchor, flipping at viewport edges. */
  placement?: "anchored" | "side";
  /**
   * Hover/focus preview owned by another popover. It must not steal focus,
   * claim modal semantics, or close itself for outside presses; the owner
   * decides when the preview leaves.
   */
  preview?: boolean;
  id?: string;
  files?: ThreadFile[];
  /** Opener that receives focus and the presence ring after Escape. */
  returnFocus?: HTMLElement | null;
  onClose: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: (event: ReactPointerEvent) => void;
  onFocusWithin?: () => void;
  onBlurWithin?: (relatedTarget: EventTarget | null) => void;
  /** Full profile / new message is about to replace the owning popover. */
  onNavigateAway?: () => void;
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
  const overrides = useContactOverrides();
  const edited = hasContactOverride(person.email, overrides);
  // The opener's person is a snapshot. Saved edits live in the override store, so the open card reads them here.
  const shown = applyContactOverride(detectedPerson(person.email) ?? person, overrides[person.email.toLowerCase()]);
  const [draft, setDraft] = useState<ContactEditDraft | null>(null);
  const [viewingSignature, setViewingSignature] = useState(false);
  const editing = draft !== null;
  const viewingRef = useRef(viewingSignature);
  viewingRef.current = viewingSignature;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const firstFieldRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === ref.current || ref.current?.contains(active)) return;
    restoreRef.current = active;
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos(
      placement === "side"
        ? placeSubmenu(anchor, box.width, box.height)
        : placeAnchoredPopover(anchor, box.width, box.height, align),
    );
    setPlaced(true);
  }, [align, placement, anchor.left, anchor.right, anchor.top, anchor.bottom, person.email, files.length, editing, viewingSignature, draft?.phones.length, draft?.websites.length, draft?.addresses.length]);

  const close = (restore: boolean) => {
    const target = restore ? (returnFocusRef.current ?? restoreRef.current) : null;
    onCloseRef.current();
    if (target) restoreContextMenuFocus(target);
  };

  useLayoutEffect(() => {
    if (!placed || preview) return;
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
  }, [placed, preview, person.email, previewSeed]); // files.length excluded: sync adding a file must not steal focus

  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const node = event.target as Node | null;
      if (node && ref.current?.contains(node)) return;
      const opener = returnFocusRef.current;
      if (opener && node && (opener === node || opener.contains(node))) return;
      const row = opener?.closest(".bubble-row");
      if (node instanceof Element && row?.contains(node) && node.closest("[data-profile-toggle]")) return;
      // Clicking away while editing drops the edit and leaves the popover open.
      if (editingRef.current) {
        setDraft(null);
        return;
      }
      if (viewingRef.current) {
        setViewingSignature(false);
        return;
      }
      // A preview's owner handles dismissal; closing here would race it when
      // the pointer moves between recipient rows or into the side card.
      if (preview) return;
      event.preventDefault();
      close(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      // In edit mode Escape cancels the edit and keeps the popover open.
      if (editingRef.current) {
        setDraft(null);
        return;
      }
      if (viewingRef.current) {
        setViewingSignature(false);
        return;
      }
      close(true);
    };
    const timer = window.setTimeout(() => document.addEventListener("mousedown", onDown, true), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [preview]);

  const rows: { key: string; icon: ReactNode; text: string; href?: string }[] = [];
  const phones = [...new Set([shown.phone, ...(shown.extraPhones ?? []), ...(shown.signaturePhones ?? [])].filter(Boolean))] as string[];
  for (const [index, phone] of phones.entries()) {
    if (phone) rows.push({ key: `phone:${index}`, icon: <Phone size={13} strokeWidth={1.75} />, text: phone });
  }
  for (const [index, website] of [shown.website, ...(shown.extraWebsites ?? [])].entries()) {
    if (!website) continue;
    const href = website.includes("://") ? website : `https://${website}`;
    rows.push({ key: `website:${index}`, icon: <Globe size={13} strokeWidth={1.75} />, text: website, href });
  }
  for (const [index, address] of [shown.address, ...(shown.extraAddresses ?? [])].entries()) {
    if (address) rows.push({ key: `address:${index}`, icon: <MapPin size={13} strokeWidth={1.75} />, text: address });
  }
  const role = [shown.title, shown.company].filter(Boolean).join(" · ");
  const emailAddress = (shown.displayEmail ?? shown.email).trim();

  const toggleMute = () => {
    const key = normalizeEmail(person.email);
    if (exactMuted) removeMutedSender(key);
    else addMutedSender(person.email);
  };

  const startEdit = () => {
    setDraft(draftFromPerson(shown));
    window.requestAnimationFrame(() => firstFieldRef.current?.focus({ preventScroll: true }));
  };

  const saveEdit = () => {
    if (!draft) return;
    const detected = detectedPerson(person.email) ?? person;
    const previous = getContactOverrides()[person.email.toLowerCase()];
    const next = overrideFromDraft(draft, draftFromPerson(detected), previous, person.email);
    setContactOverride(person.email, next);
    setDraft(null);
  };

  const resetEdits = () => {
    const key = person.email.toLowerCase();
    const previous: ContactOverride | undefined = getContactOverrides()[key];
    if (!previous) return;
    setContactOverride(key, null);
    pushActionToast({
      verb: "Contact reset to detected",
      undoable: false,
      action: { label: "Undo", run: () => setContactOverride(key, previous) },
    });
  };

  const activate = (item: HTMLElement | null) => {
    if (!item) return;
    item.focus({ preventScroll: true });
    setSelectedKey(itemKeyOf(item));
  };

  const onPopoverKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (editingRef.current) return;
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

    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Home" || event.key === "End") {
      if (!items.length) return;
      event.preventDefault();
      event.stopPropagation();
      activate(items[stepPersonItem(items.length, active, event.key)] ?? null);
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
      id={id}
      className={["person-popover", editing ? "is-editing" : "", preview ? "is-preview" : ""].filter(Boolean).join(" ")}
      role="dialog"
      aria-modal={preview ? false : true}
      aria-label={isSelf ? "You" : shown.name}
      data-person-preview={preview ? "" : undefined}
      tabIndex={-1}
      style={{
        left: pos.left,
        top: pos.top,
        visibility: placed ? "visible" : "hidden",
        ...(preview ? { zIndex: 110 } : null),
      }}
      onKeyDown={onPopoverKeyDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocus={onFocusWithin}
      onBlur={(event) => onBlurWithin?.(event.relatedTarget)}
    >
      <div className="person-popover-head">
        <Avatar person={shown} size={40} />
        <div className="person-popover-meta">
          <strong>{isSelf ? "You" : shown.name}</strong>
          <div className="person-popover-email-line">
            <button
              type="button"
              className={["person-popover-email", selectedKey === "email" ? "is-selected" : ""].filter(Boolean).join(" ")}
              data-person-item=""
              data-person-key="email"
              title="New message"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!emailAddress) return;
                onNavigateAway?.();
                close(false);
                actions().beginCompose({ to: emailAddress, toEmails: [emailAddress] });
              }}
              onFocus={() => setSelectedKey("email")}
              onPointerEnter={() => setSelectedKey("email")}
            >
              {emailAddress}
            </button>
            {emailAddress ? (
              <EmailCopyButton
                text={emailAddress}
                selected={selectedKey === "copy-email"}
                onSelect={() => setSelectedKey("copy-email")}
              />
            ) : null}
          </div>
          {role ? <span className="person-popover-role">{role}</span> : null}
        </div>
        {!editing ? (
          <button
            type="button"
            className={["person-popover-edit", selectedKey === "edit" ? "is-selected" : ""].filter(Boolean).join(" ")}
            aria-label={`Edit ${isSelf ? "your contact details" : shown.name}`}
            title="Edit contact"
            data-person-item=""
            data-person-key="edit"
            onClick={startEdit}
            onFocus={() => setSelectedKey("edit")}
            onPointerEnter={() => setSelectedKey("edit")}
          >
            <Pencil size={14} strokeWidth={1.9} />
          </button>
        ) : null}
      </div>
      {viewingSignature && !editing ? (
        <SignatureEditor
          text={shown.signatureText ?? ""}
          onBack={() => setViewingSignature(false)}
          onRemove={(next) => actions().lockSignature(shown.email, next, "", "")}
        />
      ) : null}
      {editing && draft ? (
        <ContactEditForm
          draft={draft}
          onChange={setDraft}
          onSave={saveEdit}
          onCancel={() => setDraft(null)}
          firstFieldRef={firstFieldRef}
        />
      ) : !viewingSignature && rows.length > 0 ? (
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
                onClick={(event) => event.stopPropagation()}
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
      ) : null}
      {shown.signatureText && !editing && !viewingSignature ? (
        <button
          type="button"
          className={["person-popover-mute", selectedKey === "signature" ? "is-selected" : ""].filter(Boolean).join(" ")}
          data-person-item=""
          data-person-key="signature"
          onClick={() => setViewingSignature(true)}
          onFocus={() => setSelectedKey("signature")}
          onPointerEnter={() => setSelectedKey("signature")}
        >
          View signature
        </button>
      ) : null}
      {files.length > 0 && !editing && !viewingSignature ? (
        <section className="person-popover-section">
          <div className="person-popover-kicker">Files</div>
          <div className="person-popover-list person-popover-file-list">
            {files.map(({ file, message, copies }) => {
              const key = `file:${file.id}`;
              return (
                <AttachmentView
                  key={file.id}
                  attachment={file}
                  message={message}
                  copies={copies}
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
      {!isSelf && !editing && !viewingSignature ? (
        <button
          type="button"
          className={["person-popover-profile", selectedKey === "profile" ? "is-selected" : ""].filter(Boolean).join(" ")}
          data-person-item=""
          data-person-key="profile"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onNavigateAway?.();
            close(false);
            actions().openContactPage(person.email);
          }}
          onFocus={() => setSelectedKey("profile")}
          onPointerEnter={() => setSelectedKey("profile")}
        >
          View full profile
          <span aria-hidden="true">↵</span>
        </button>
      ) : null}
      {edited && !editing ? (
        <button
          type="button"
          className={["person-popover-reset", selectedKey === "reset" ? "is-selected" : ""].filter(Boolean).join(" ")}
          data-person-item=""
          data-person-key="reset"
          title="Reset to detected"
          aria-label="Reset to detected"
          onClick={resetEdits}
          onFocus={() => setSelectedKey("reset")}
          onPointerEnter={() => setSelectedKey("reset")}
        >
          Reset
        </button>
      ) : null}
      {!isSelf && !editing && !viewingSignature ? (
        <button
          className={["person-popover-mute", exactMuted ? "is-on" : "", selectedKey === "mute" ? "is-selected" : ""].filter(Boolean).join(" ")}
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
    </div>,
    document.body,
  );
}
