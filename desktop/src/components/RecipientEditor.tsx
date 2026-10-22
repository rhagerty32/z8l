import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, X } from "lucide-react";
import { COMPOSER_COMMAND_EVENT, composerIsActive, type ComposerCommand } from "../composerCommands";
import { focusComposerField } from "../composerFields";
import { givenNameFrom, initialsFrom } from "../person";
import { stepPersonItem } from "../personPopoverNav";
import { formatShortcutLabel, useShortcutBindings, type ShortcutBinding } from "../shortcuts";
import type { Person } from "../types";
import { isUiPreviewEnv, recipientPreview, type RecipientPreview } from "../uiPreview";
import { Avatar } from "./Avatar";
import { restoreContextMenuFocus } from "./ContextMenu";
import { ShortcutKeys } from "./ShortcutHint";

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };

export type RecipientLane = "to" | "cc" | "bcc";

export type AddressBook = {
  to: string[];
  cc: string[];
  bcc: string[];
};

export type ReplyMode = "reply" | "replyAll";

const DRAG_TYPE = "text/plain";
const DRAG_THRESHOLD = 5;
const RECIPIENT_PREVIEW_OFF: RecipientPreview = {
  mode: "off",
  lane: "to",
  query: "",
  active: 0,
  item: "",
};

/** One compose surface owns a `?recipients=` seed, across collapsed and expanded mounts. */
let recipientPreviewOwner: HTMLElement | null = null;

function previewSurface(node: HTMLElement | null): HTMLElement | null {
  if (!node || node.closest(".is-inactive")) return null;
  return node.closest<HTMLElement>(".composer-addressing, .compose-fields") ?? node;
}

function claimRecipientPreview(node: HTMLElement | null, preview: RecipientPreview): boolean {
  if (preview.mode === "off") return false;
  const surface = previewSurface(node);
  if (!surface) return false;
  if (recipientPreviewOwner && recipientPreviewOwner !== surface) return false;
  recipientPreviewOwner = surface;
  return true;
}

export function recipientLaneFromPoint(x: number, y: number): RecipientLane | null {
  const node = document.elementFromPoint(x, y)?.closest("[data-recipient-lane]");
  const lane = node?.getAttribute("data-recipient-lane");
  if (lane === "to" || lane === "cc" || lane === "bcc") return lane;
  return null;
}

export function uniquedEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const key = raw.trim().toLowerCase();
    if (!key.includes("@") || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

export function applyRecipientMove(email: string, lane: RecipientLane, book: AddressBook): AddressBook {
  const key = email.trim().toLowerCase();
  if (!key.includes("@")) return book;
  const stripped = {
    to: book.to.filter((item) => item.toLowerCase() !== key),
    cc: book.cc.filter((item) => item.toLowerCase() !== key),
    bcc: book.bcc.filter((item) => item.toLowerCase() !== key),
  };
  stripped[lane] = [...stripped[lane], key];
  return stripped;
}

export function replyAddressing(opts: {
  mode: ReplyMode;
  room: string[];
  primary?: string | null;
}): AddressBook {
  const room = uniquedEmails(opts.room);
  const primary = opts.primary?.trim().toLowerCase();
  const primaryInRoom = primary && room.includes(primary) ? primary : null;
  if (opts.mode === "reply") {
    if (primaryInRoom) return { to: [primaryInRoom], cc: [], bcc: [] };
    return { to: room, cc: [], bcc: [] };
  }
  if (primaryInRoom) {
    return { to: [primaryInRoom], cc: room.filter((email) => email !== primaryInRoom), bcc: [] };
  }
  return { to: room, cc: [], bcc: [] };
}

export function inferReplyMode(book: AddressBook, room: string[]): ReplyMode {
  if (book.to.length === 1 && book.cc.length === 0 && book.bcc.length === 0 && room.length > 1) {
    return "reply";
  }
  return "replyAll";
}

export function personForEmail(email: string, people: Record<string, Person> | Person[]): Person {
  const key = email.trim().toLowerCase();
  const list = Array.isArray(people) ? people : Object.values(people);
  const found = list.find((person) => person.email.toLowerCase() === key);
  if (found) return found;
  const local = key.split("@")[0] ?? key;
  return {
    name: email.trim() || key,
    email: key,
    initials: initialsFrom(local),
    color: "gray",
  };
}

export function rankedPeople(query: string, people: Person[], excluding: Set<string>): Person[] {
  const skipped = new Set([...excluding].map((item) => item.toLowerCase()));
  const candidates = people.filter((person) => !skipped.has(person.email.toLowerCase()));
  const q = query.trim().toLowerCase();
  if (!q) {
    return [...candidates].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })).slice(0, 8);
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  return candidates
    .map((person) => {
      const rank = rankPerson(person, tokens);
      return rank == null ? null : { rank, person };
    })
    .filter((item): item is { rank: number; person: Person } => Boolean(item))
    .sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.person.name.localeCompare(b.person.name, undefined, { sensitivity: "base" });
    })
    .slice(0, 8)
    .map((item) => item.person);
}

function rankPerson(person: Person, tokens: string[]): number | null {
  let worst = 0;
  for (const token of tokens) {
    const score = tokenRank(token, person.name.toLowerCase(), person.email.toLowerCase());
    if (score == null) return null;
    worst = Math.max(worst, score);
  }
  return worst;
}

function tokenRank(token: string, name: string, email: string): number | null {
  if (email === token) return 0;
  if (name === token) return 1;
  if (email.startsWith(token)) return 2;
  if (name.startsWith(token)) return 3;
  if (name.split(/\s+/).some((part) => part.startsWith(token))) return 4;
  if (email.includes(token)) return 5;
  if (name.includes(token)) return 6;
  return null;
}

function optionId(typeaheadId: string, email: string): string {
  return `${typeaheadId}-${email.replace(/[^a-z0-9]+/gi, "-")}`;
}

function looksLikeEmail(query: string): boolean {
  const parts = query.split("@");
  return parts.length === 2 && Boolean(parts[0]) && (parts[1]?.includes(".") ?? false);
}

function displayNames(emails: string[], people: Person[], everyone: string[]): string {
  const firsts = everyone.map((email) => givenNameFrom(personForEmail(email, people).name));
  const useFirst = new Set(firsts).size === firsts.length;
  return emails
    .map((email) => {
      const name = personForEmail(email, people).name;
      return useFirst ? givenNameFrom(name) : name;
    })
    .join(", ");
}

export function RecipientHeader({
  to,
  cc,
  bcc,
  people,
  expanded,
  onExpandedChange,
  onChange,
}: {
  to: string[];
  cc: string[];
  bcc: string[];
  people: Person[];
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (next: AddressBook) => void;
}) {
  const [draggingEmail, setDraggingEmail] = useState<string | null>(null);
  const [hoverLane, setHoverLane] = useState<RecipientLane | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLButtonElement>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const focusSummary = useRef(false);
  const previewSeed = useRef(isUiPreviewEnv() ? recipientPreview() : RECIPIENT_PREVIEW_OFF).current;
  const previewApplied = useRef(false);
  const book = { to: uniquedEmails(to), cc: uniquedEmails(cc), bcc: uniquedEmails(bcc) };
  const bookRef = useRef(book);
  const bindings = useShortcutBindings();
  const seedLane =
    previewSeed.mode === "focus" || previewSeed.mode === "typeahead" ? previewSeed.lane : null;
  const [ccOpen, setCcOpen] = useState(book.cc.length > 0 || seedLane === "cc");
  const [bccOpen, setBccOpen] = useState(book.bcc.length > 0 || seedLane === "bcc");
  const pendingFocus = useRef<RecipientLane | null>(null);
  bookRef.current = book;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const sessionRef = useRef<{
    email: string;
    startX: number;
    startY: number;
    active: boolean;
    dropped: boolean;
  } | null>(null);

  useEffect(() => {
    if (draggingEmail) onExpandedChange(true);
  }, [draggingEmail, onExpandedChange]);

  useEffect(() => {
    if (book.cc.length > 0) setCcOpen(true);
  }, [book.cc.length]);

  useEffect(() => {
    if (book.bcc.length > 0) setBccOpen(true);
  }, [book.bcc.length]);

  const revealLane = (lane: "cc" | "bcc") => {
    if (lane === "cc") setCcOpen(true);
    else setBccOpen(true);
    pendingFocus.current = lane;
    if (!expanded) onExpandedChange(true);
  };

  useLayoutEffect(() => {
    const lane = pendingFocus.current;
    if (!lane || !expanded) return;
    const input = headerRef.current?.querySelector<HTMLElement>(`[data-recipient-key='${lane}']`);
    if (!input) return;
    pendingFocus.current = null;
    input.focus({ preventScroll: true });
  }, [expanded, ccOpen, bccOpen]);

  useEffect(() => {
    const onCommand = (event: Event) => {
      const name = (event as CustomEvent<ComposerCommand>).detail;
      if (name !== "reveal-cc" && name !== "reveal-bcc") return;
      const node = surfaceRef.current;
      const wrap = node?.closest<HTMLElement>(".composer-wrap") ?? null;
      if (!composerIsActive(wrap)) return;
      revealLane(name === "reveal-cc" ? "cc" : "bcc");
    };
    window.addEventListener(COMPOSER_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(COMPOSER_COMMAND_EVENT, onCommand);
  });

  useLayoutEffect(() => {
    if (expanded || !focusSummary.current) return;
    focusSummary.current = false;
    restoreContextMenuFocus(summaryRef.current);
  }, [expanded]);

  useLayoutEffect(() => {
    if (previewApplied.current) return;
    if (!claimRecipientPreview(surfaceRef.current, previewSeed)) return;
    const node = surfaceRef.current;
    if (!node) return;
    if (previewSeed.mode === "home" || previewSeed.mode === "return") {
      if (expanded) {
        onExpandedChange(false);
        return;
      }
      previewApplied.current = true;
      node.scrollIntoView({ block: "center", inline: "nearest" });
      if (previewSeed.mode === "return") restoreContextMenuFocus(summaryRef.current);
      return;
    }
    if (!expanded) {
      onExpandedChange(true);
      return;
    }
    previewApplied.current = true;
  }, [expanded, onExpandedChange, previewSeed]);

  useLayoutEffect(() => {
    if (!expanded || previewSeed.mode !== "focus" || previewSeed.item !== "done") return;
    if (!claimRecipientPreview(surfaceRef.current, previewSeed)) return;
    const done = headerRef.current?.querySelector<HTMLElement>("[data-recipient-key='done']");
    if (!done) return;
    done.focus({ preventScroll: true });
    done.scrollIntoView({ block: "center", inline: "nearest" });
  }, [expanded, previewSeed]);

  const collapseHeader = () => {
    focusSummary.current = true;
    onExpandedChange(false);
  };

  const receive = (email: string, lane: RecipientLane) => {
    onChange(applyRecipientMove(email, lane, bookRef.current));
    setDraggingEmail(null);
    setHoverLane(null);
    setGhost(null);
  };

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (!session) return;
      if (!session.active) {
        if (Math.hypot(event.clientX - session.startX, event.clientY - session.startY) < DRAG_THRESHOLD) return;
        session.active = true;
        setDraggingEmail(session.email);
      }
      setHoverLane(recipientLaneFromPoint(event.clientX, event.clientY));
      setGhost({ x: event.clientX, y: event.clientY });
    };
    const onUp = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (!session) return;
      if (session.active && !session.dropped) {
        const lane = recipientLaneFromPoint(event.clientX, event.clientY);
        if (lane) {
          session.dropped = true;
          onChangeRef.current(applyRecipientMove(session.email, lane, bookRef.current));
        }
      }
      sessionRef.current = null;
      setDraggingEmail(null);
      setHoverLane(null);
      setGhost(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  const beginChipPointer = (email: string, event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    sessionRef.current = {
      email,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      dropped: false,
    };
  };

  const dropOnLane = (email: string, lane: RecipientLane) => {
    const session = sessionRef.current;
    if (session) session.dropped = true;
    receive(email, lane);
    sessionRef.current = null;
  };

  const summaryLabel = (() => {
    const parts: string[] = [];
    if (book.to.length) parts.push(`To ${displayNames(book.to, people, [...book.to, ...book.cc, ...book.bcc])}`);
    if (book.cc.length) parts.push(`Cc ${displayNames(book.cc, people, [...book.to, ...book.cc, ...book.bcc])}`);
    if (book.bcc.length) parts.push(`Bcc ${displayNames(book.bcc, people, [...book.to, ...book.cc, ...book.bcc])}`);
    return parts.length ? parts.join(", ") : "Add recipients";
  })();

  if (!expanded) {
    return (
      <button
        ref={(node) => {
          summaryRef.current = node;
          surfaceRef.current = node;
        }}
        type="button"
        className="recipient-summary"
        data-recipient-opener=""
        onClick={() => onExpandedChange(true)}
        aria-expanded="false"
        aria-label={summaryLabel}
        title="Edit recipients"
      >
        <span className="recipient-segment">
          <em>To</em>
          <span>{book.to.length ? displayNames(book.to, people, [...book.to, ...book.cc, ...book.bcc]) : "Recipients"}</span>
        </span>
        {book.cc.length ? (
          <span className="recipient-segment">
            <em>Cc</em>
            <span>{displayNames(book.cc, people, [...book.to, ...book.cc, ...book.bcc])}</span>
          </span>
        ) : null}
        {book.bcc.length ? (
          <span className="recipient-segment">
            <em>Bcc</em>
            <span>{displayNames(book.bcc, people, [...book.to, ...book.cc, ...book.bcc])}</span>
          </span>
        ) : null}
        <ChevronDown size={12} strokeWidth={2} className="recipient-summary-chevron" aria-hidden />
      </button>
    );
  }

  const ghostName = draggingEmail ? personForEmail(draggingEmail, people).name : "";

  return (
    <div
      ref={(node) => {
        headerRef.current = node;
        surfaceRef.current = node;
      }}
      className="recipient-header"
    >
      <div className="recipient-row">
        <RecipientEditor
          lane="to"
          label="To"
          emails={book.to}
          people={people}
          excluding={[...book.cc, ...book.bcc]}
          draggingEmail={draggingEmail}
          dropTargeted={hoverLane === "to"}
          onChipPointerDown={beginChipPointer}
          onReceive={(email) => dropOnLane(email, "to")}
          onChange={(emails) => onChange({ ...book, to: emails })}
        />
        {!ccOpen || !bccOpen ? (
          <div className="recipient-reveals">
            {!ccOpen ? (
              <button
                type="button"
                className="recipient-reveal"
                tabIndex={-1}
                title={`Cc (${formatShortcutLabel(bindings.revealCc)})`}
                onClick={() => revealLane("cc")}
              >
                Cc
                <span className="recipient-reveal-hint">
                  <ShortcutKeys binding={bindings.revealCc} />
                </span>
              </button>
            ) : null}
            {!bccOpen ? (
              <button
                type="button"
                className="recipient-reveal"
                tabIndex={-1}
                title={`Bcc (${formatShortcutLabel(bindings.revealBcc)})`}
                onClick={() => revealLane("bcc")}
              >
                Bcc
                <span className="recipient-reveal-hint">
                  <ShortcutKeys binding={bindings.revealBcc} />
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
        <button
          type="button"
          className="recipient-done"
          data-recipient-key="done"
          tabIndex={-1}
          onClick={collapseHeader}
        >
          Done
        </button>
      </div>
      {ccOpen ? (
        <RecipientEditor
          lane="cc"
          label="Cc"
          emails={book.cc}
          people={people}
          excluding={[...book.to, ...book.bcc]}
          draggingEmail={draggingEmail}
          dropTargeted={hoverLane === "cc"}
          onChipPointerDown={beginChipPointer}
          onReceive={(email) => dropOnLane(email, "cc")}
          onChange={(emails) => onChange({ ...book, cc: emails })}
        />
      ) : null}
      {bccOpen ? (
        <RecipientEditor
          lane="bcc"
          label="Bcc"
          emails={book.bcc}
          placeholder="Hidden from other recipients"
          people={people}
          excluding={[...book.to, ...book.cc]}
          draggingEmail={draggingEmail}
          dropTargeted={hoverLane === "bcc"}
          onChipPointerDown={beginChipPointer}
          onReceive={(email) => dropOnLane(email, "bcc")}
          onChange={(emails) => onChange({ ...book, bcc: emails })}
        />
      ) : null}
      {ghost && draggingEmail ? (
        <div className="recipient-drag-ghost" style={{ left: ghost.x + 8, top: ghost.y + 8 }}>
          {ghostName}
        </div>
      ) : null}
    </div>
  );
}

export function RecipientEditor({
  lane,
  label,
  emails,
  placeholder = "Name or email",
  people,
  excluding,
  draggingEmail,
  dropTargeted,
  onChipPointerDown,
  onReceive,
  onChange,
}: {
  lane: RecipientLane;
  label: string;
  emails: string[];
  placeholder?: string;
  people: Person[];
  excluding: string[];
  draggingEmail: string | null;
  dropTargeted: boolean;
  onChipPointerDown: (email: string, event: ReactPointerEvent) => void;
  onReceive: (email: string) => void;
  onChange: (emails: string[]) => void;
}) {
  const previewSeed = useRef(isUiPreviewEnv() ? recipientPreview() : RECIPIENT_PREVIEW_OFF).current;
  const seedTypeahead = previewSeed.mode === "typeahead" && previewSeed.lane === lane;
  const seedFocus = previewSeed.mode === "focus" && previewSeed.lane === lane && previewSeed.item !== "done";
  const [query, setQuery] = useState(seedTypeahead ? previewSeed.query : "");
  const [highlight, setHighlight] = useState(seedTypeahead ? previewSeed.active : 0);
  const [focused, setFocused] = useState(seedTypeahead);
  const [listOpen, setListOpen] = useState(seedTypeahead);
  const dragEnterCount = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const typeaheadId = `recipient-typeahead-${lane}`;

  const blocked = useMemo(
    () => new Set([...excluding, ...emails].map((item) => item.toLowerCase())),
    [excluding, emails],
  );
  const matches = useMemo(() => {
    let ranked = rankedPeople(query, people, blocked);
    const trimmed = query.trim();
    const key = trimmed.toLowerCase();
    if (looksLikeEmail(trimmed) && !ranked.some((person) => person.email.toLowerCase() === key)) {
      ranked = [personForEmail(trimmed, people), ...ranked];
    }
    return ranked;
  }, [query, people, blocked]);

  const sourceKey = draggingEmail?.toLowerCase() ?? null;
  const showPicker = focused && listOpen && matches.length > 0;

  useEffect(() => {
    setHighlight((index) => (matches.length ? Math.min(index, matches.length - 1) : 0));
  }, [matches.length]);

  useLayoutEffect(() => {
    if (!seedTypeahead && !seedFocus) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const menu = input.closest(".recipient-field")?.querySelector(".recipient-typeahead");
    (menu ?? input).scrollIntoView({ block: "center", inline: "nearest" });
    const id = window.requestAnimationFrame(() => {
      if (document.activeElement !== input) input.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [seedTypeahead, seedFocus]);

  const commitPerson = (person: Person) => {
    const email = person.email.toLowerCase();
    if (!blocked.has(email)) onChange([...emails, email]);
    setQuery("");
    setHighlight(0);
    setListOpen(false);
    inputRef.current?.focus();
  };

  const commitRaw = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const q = trimmed.toLowerCase();
    const person =
      people.find((item) => item.email.toLowerCase() === q) ??
      people.find((item) => item.name.toLowerCase() === q) ??
      matches[0];
    if (person) {
      commitPerson(person);
      return;
    }
    if (trimmed.includes("@") && !blocked.has(q)) onChange([...emails, q]);
    setQuery("");
    setHighlight(0);
    setListOpen(false);
  };

  const commitHighlighted = () => {
    if (matches[highlight]) commitPerson(matches[highlight]);
    else commitRaw(query);
  };

  const acceptDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    dragEnterCount.current = 0;
    const transferred = event.dataTransfer.getData(DRAG_TYPE) || event.dataTransfer.getData("text/plain");
    const email = (draggingEmail || transferred).trim();
    if (email) onReceive(email);
  };

  const focusChip = (index: number) => {
    const chips = inputRef.current
      ?.closest(".recipient-chips")
      ?.querySelectorAll<HTMLElement>("[data-recipient-chip]");
    const chip = chips?.[index];
    chip?.focus({ preventScroll: true });
  };

  const removeChip = (index: number) => {
    const next = emails.filter((_, item) => item !== index);
    onChange(next);
    const focusIndex = Math.min(index, next.length - 1);
    window.requestAnimationFrame(() => {
      if (focusIndex < 0) inputRef.current?.focus();
      else focusChip(focusIndex);
    });
  };

  const laneClass = dropTargeted ? "recipient-lane is-drop" : "recipient-lane";

  return (
    <div
      className={laneClass}
      data-recipient-lane={lane}
      onDragEnter={(event) => {
        event.preventDefault();
        dragEnterCount.current += 1;
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }}
      onDragLeave={() => {
        dragEnterCount.current -= 1;
        if (dragEnterCount.current < 0) dragEnterCount.current = 0;
      }}
      onDrop={acceptDrop}
    >
      <span className="recipient-label">{label}</span>
      <div className="recipient-field" onClick={() => inputRef.current?.focus()}>
        <div className="recipient-chips">
          {emails.map((email, chipIndex) => {
            const isSource = sourceKey === email.toLowerCase();
            const person = personForEmail(email, people);
            return (
              <span
                key={email}
                className={["recipient-chip", isSource ? "is-source" : ""].filter(Boolean).join(" ")}
                data-recipient-chip=""
                tabIndex={-1}
                draggable
                aria-label={`${person.name}, ${email}`}
                title={`${email}\nDrag to To, Cc, or Bcc`}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.key === "Process") return;
                  if (event.key === "ArrowLeft") {
                    event.preventDefault();
                    event.stopPropagation();
                    if (chipIndex > 0) focusChip(chipIndex - 1);
                    return;
                  }
                  if (event.key === "ArrowRight" || (event.key === "Tab" && !event.shiftKey)) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.key === "ArrowRight" && chipIndex < emails.length - 1) focusChip(chipIndex + 1);
                    else inputRef.current?.focus();
                    return;
                  }
                  if (event.key === "Tab" && event.shiftKey) {
                    event.preventDefault();
                    event.stopPropagation();
                    const input = inputRef.current;
                    if (input && !focusComposerField(input, -1)) input.focus();
                    return;
                  }
                  if (event.key === "Backspace" || event.key === "Delete") {
                    event.preventDefault();
                    event.stopPropagation();
                    removeChip(chipIndex);
                  }
                }}
                onPointerDown={(event) => {
                  if ((event.target as HTMLElement).closest("button")) return;
                  event.preventDefault();
                  try {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  } catch {
                    /* synthetic / non-capturing pointers */
                  }
                  onChipPointerDown(email, event);
                }}
                onDragStart={(event) => {
                  // Keep pointer events in control — HTML5 drag is cancelled by
                  // Electron/contentEditable. Drop uses the pointer session instead.
                  event.preventDefault();
                }}
              >
                <Avatar person={person} size={16} />
                <span className="recipient-chip-name">{person.name}</span>
                <button
                  type="button"
                  tabIndex={-1}
                  draggable={false}
                  aria-label={`Remove ${email}`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    removeChip(chipIndex);
                  }}
                >
                  <X size={10} strokeWidth={2.5} />
                </button>
              </span>
            );
          })}
          <input
            ref={inputRef}
            className="recipient-input"
            data-recipient-key={lane}
            data-composer-field={lane}
            value={query}
            placeholder={emails.length ? "" : placeholder}
            role="combobox"
            aria-expanded={showPicker}
            aria-controls={showPicker ? typeaheadId : undefined}
            aria-activedescendant={
              showPicker && matches[highlight] ? optionId(typeaheadId, matches[highlight].email) : undefined
            }
            aria-autocomplete="list"
            onChange={(event) => {
              const next = event.target.value;
              if (next.includes(",")) {
                const parts = next.split(",");
                const last = parts.pop() ?? "";
                for (const part of parts) commitRaw(part);
                setQuery(last);
                setListOpen(last.trim().length > 0);
              } else {
                setQuery(next);
                setListOpen(next.trim().length > 0);
              }
              setHighlight(0);
            }}
            onFocus={() => {
              setFocused(true);
              if (query.trim()) setListOpen(true);
            }}
            onBlur={() => {
              window.setTimeout(() => {
                setFocused(false);
                setListOpen(false);
              }, 120);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key === "Process") return;

              if (event.key === "Escape") {
                if (!showPicker) return;
                event.preventDefault();
                event.stopPropagation();
                setListOpen(false);
                return;
              }

              if (event.key === "Tab" && !event.altKey && !event.metaKey && !event.ctrlKey) {
                if (!event.shiftKey && (showPicker || query.trim())) {
                  event.preventDefault();
                  commitHighlighted();
                  return;
                }
                if (focusComposerField(event.currentTarget, event.shiftKey ? -1 : 1)) {
                  event.preventDefault();
                }
                return;
              }

              if (showPicker && matches.length) {
                if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                  event.preventDefault();
                  setHighlight((index) => stepPersonItem(matches.length, index, event.key));
                  return;
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitHighlighted();
                  return;
                }
              }

              if (!query) {
                if (event.key === "ArrowDown" && matches.length) {
                  event.preventDefault();
                  setListOpen(true);
                  setHighlight(0);
                  return;
                }
                if (event.key === "ArrowLeft" && emails.length) {
                  event.preventDefault();
                  focusChip(emails.length - 1);
                  return;
                }
                if ((event.key === "Backspace" || event.key === "Delete") && emails.length) {
                  event.preventDefault();
                  onChange(emails.slice(0, -1));
                  return;
                }
              }

              if (event.key === "Enter" && query.trim()) {
                event.preventDefault();
                commitHighlighted();
              }
            }}
          />
        </div>
        {showPicker ? (
          <div
            id={typeaheadId}
            className="recipient-typeahead"
            role="listbox"
            aria-label="People"
          >
            <div className="recipient-typeahead-head">
              <span className="recipient-typeahead-kicker">People</span>
            </div>
            <div className="recipient-typeahead-well">
              <div className="recipient-typeahead-list">
                {matches.map((person, index) => {
                  const active = index === highlight;
                  return (
                    <button
                      key={person.email}
                      id={optionId(typeaheadId, person.email)}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={active}
                      className={active ? "recipient-typeahead-item is-active" : "recipient-typeahead-item"}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setHighlight(index)}
                      onClick={() => commitPerson(person)}
                    >
                      <Avatar person={person} size={22} />
                      <span className="recipient-typeahead-copy">
                        <strong>{person.name}</strong>
                        <em>{person.email}</em>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <footer className="recipient-typeahead-footer">
              <p className="recipient-typeahead-hints">
                <span>
                  <ShortcutKeys binding={UP_BINDING} />
                  <ShortcutKeys binding={DOWN_BINDING} />
                  move
                </span>
                <span>
                  <ShortcutKeys binding={ENTER_BINDING} />
                  <ShortcutKeys binding={TAB_BINDING} />
                  add
                </span>
                <span>
                  <ShortcutKeys binding={ESCAPE_BINDING} />
                  close
                </span>
              </p>
            </footer>
          </div>
        ) : null}
      </div>
    </div>
  );
}
