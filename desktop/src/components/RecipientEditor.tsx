import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import { COMPOSER_COMMAND_EVENT, composerIsActive, type ComposerCommand } from "../composerCommands";
import { focusComposerField } from "../composerFields";
import { givenNameFrom, initialsFrom } from "../person";
import { stepPersonItem } from "../personPopoverNav";
import { emailGhostSuffix } from "../mailSearch";
import { rankedPeople } from "../recipientRank";
import { placeRecipientTypeahead } from "../recipientTypeaheadPlace";
import {
  beginOverlayGesture,
  overlayPointerHeld,
  recipientHeaderShouldClose,
  type RecipientFocus,
} from "../recipientGesture";
import type { Person } from "../types";
import { recipientSummaryTitle } from "../recipientSummary";
import { isUiPreviewEnv, recipientPreview, type RecipientPreview } from "../uiPreview";
import { Avatar } from "./Avatar";
import { restoreContextMenuFocus } from "./ContextMenu";
import { pushActionToast } from "../actionToast";
import { registerRecipientCommit } from "../recipientCommit";


export type RecipientLane = "to" | "cc" | "bcc";

export type AddressBook = {
  to: string[];
  cc: string[];
  bcc: string[];
};

export type ReplyMode = "reply" | "replyAll" | "forward";

const DRAG_TYPE = "text/plain";
const DRAG_THRESHOLD = 5;

function copyRecipientEmail(email: string) {
  const address = email.trim();
  if (!address) return;
  void navigator.clipboard.writeText(address).then(
    () => pushActionToast({ verb: "Copied email", undoable: false }),
    () => pushActionToast({ verb: "Could not copy email", undoable: false, tone: "error" }),
  );
}
/** Chip label: name at rest, email on chip hover/focus, width animates between. */
function RecipientChipLabel({ name, email }: { name: string; email: string }) {
  const nameRef = useRef<HTMLSpanElement>(null);
  const emailRef = useRef<HTMLSpanElement>(null);
  const [widths, setWidths] = useState<{ name: number; email: number } | null>(null);
  useLayoutEffect(() => {
    const cap = 224; // 14rem, matches .recipient-chip-name max-width
    const measure = (el: HTMLSpanElement | null) =>
      el ? Math.min(Math.ceil(el.scrollWidth), cap) : 0;
    setWidths({ name: measure(nameRef.current), email: measure(emailRef.current) });
  }, [name, email]);
  const showEmail = name.trim().toLowerCase() !== email.trim().toLowerCase();
  return (
    <span
      className={showEmail ? "recipient-chip-label has-email" : "recipient-chip-label"}
      style={
        widths
          ? ({
              "--chip-name-w": `${widths.name}px`,
              "--chip-email-w": `${showEmail ? widths.email : widths.name}px`,
            } as CSSProperties)
          : undefined
      }
    >
      <span ref={nameRef} className="recipient-chip-name is-name">{name}</span>
      {showEmail ? (
        <span ref={emailRef} className="recipient-chip-name is-email" aria-hidden="true">{email}</span>
      ) : null}
    </span>
  );
}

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
  demandExtraLanes = false,
  onPendingTo,
}: {
  to: string[];
  cc: string[];
  bcc: string[];
  people: Person[];
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (next: AddressBook) => void;
  /** New message: Cc and Bcc stay hidden until their button on the To line is clicked. */
  demandExtraLanes?: boolean;
  onPendingTo?: (query: string) => void;
}) {
  const [draggingEmail, setDraggingEmail] = useState<string | null>(null);
  const [hoverLane, setHoverLane] = useState<RecipientLane | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLButtonElement>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const previewSeed = useRef(isUiPreviewEnv() ? recipientPreview() : RECIPIENT_PREVIEW_OFF).current;
  const previewApplied = useRef(false);
  const book = { to: uniquedEmails(to), cc: uniquedEmails(cc), bcc: uniquedEmails(bcc) };
  const bookRef = useRef(book);
  const pendingFocus = useRef<RecipientLane | null>(null);
  const [revealedLanes, setRevealedLanes] = useState({ cc: false, bcc: false });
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

  const revealLane = (lane: "cc" | "bcc") => {
    pendingFocus.current = lane;
    setRevealedLanes((prev) => (prev[lane] ? prev : { ...prev, [lane]: true }));
    if (!expanded) {
      onExpandedChange(true);
      return;
    }
    const input = headerRef.current?.querySelector<HTMLElement>(`[data-recipient-key='${lane}']`);
    if (!input) return;
    pendingFocus.current = null;
    input.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const lane = pendingFocus.current;
    if (!lane || !expanded) return;
    const input = headerRef.current?.querySelector<HTMLElement>(`[data-recipient-key='${lane}']`);
    if (!input) return;
    pendingFocus.current = null;
    input.focus({ preventScroll: true });
  }, [expanded, revealedLanes]);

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

  const showCc = !demandExtraLanes || revealedLanes.cc || book.cc.length > 0 || Boolean(draggingEmail);
  const showBcc = !demandExtraLanes || revealedLanes.bcc || book.bcc.length > 0 || Boolean(draggingEmail);

  const everyone = [...book.to, ...book.cc, ...book.bcc];
  const summaryLabel = (() => {
    const parts: string[] = [];
    if (book.to.length) parts.push(`To ${displayNames(book.to, people, everyone)}`);
    if (book.cc.length) parts.push(`Cc ${displayNames(book.cc, people, everyone)}`);
    if (book.bcc.length) parts.push(`Bcc ${displayNames(book.bcc, people, everyone)}`);
    return parts.length ? parts.join(", ") : "Add recipients";
  })();
  const summaryTitle = recipientSummaryTitle(book);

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
        onClick={() => {
          pendingFocus.current = "to";
          onExpandedChange(true);
        }}
        aria-expanded="false"
        aria-label={summaryLabel}
        title={summaryTitle}
      >
        <span className="recipient-segment">
          <em>To</em>
          {book.to.length ? (
            <span title={book.to.join(", ")}>{displayNames(book.to, people, everyone)}</span>
          ) : null}
        </span>
        {book.cc.length ? (
          <span className="recipient-segment">
            <em>Cc</em>
            <span title={book.cc.join(", ")}>{displayNames(book.cc, people, everyone)}</span>
          </span>
        ) : null}
        {book.bcc.length ? (
          <span className="recipient-segment">
            <em>Bcc</em>
            <span title={book.bcc.join(", ")}>{displayNames(book.bcc, people, everyone)}</span>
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
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        if (next instanceof Element && next.closest(".recipient-typeahead, .mention-menu, .slash-menu")) return;
        window.setTimeout(() => {
          const active = document.activeElement instanceof Element ? document.activeElement : null;
          const focus: RecipientFocus =
            active && headerRef.current?.contains(active)
              ? "header"
              : active?.closest(".recipient-typeahead")
                ? "typeahead"
                : active?.closest(".mention-menu, .slash-menu")
                  ? "menu"
                  : "outside";
          if (
            !recipientHeaderShouldClose({
              held: overlayPointerHeld(),
              dragging: Boolean(sessionRef.current),
              focus,
            })
          ) {
            return;
          }
          onExpandedChange(false);
        }, 0);
      }}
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
          onQueryChange={onPendingTo}
        />
        {demandExtraLanes && (!showCc || !showBcc) ? (
          <div className="recipient-reveals">
            {showCc ? null : (
              <button
                type="button"
                className="recipient-reveal"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => revealLane("cc")}
              >
                Cc
              </button>
            )}
            {showBcc ? null : (
              <button
                type="button"
                className="recipient-reveal"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => revealLane("bcc")}
              >
                Bcc
              </button>
            )}
          </div>
        ) : null}
      </div>
      {showCc ? (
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
      {showBcc ? (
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
  onQueryChange,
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
  onQueryChange?: (query: string) => void;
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
  const ghostPerson = showPicker ? matches[highlight] : undefined;
  const ghostSuffix = ghostPerson ? emailGhostSuffix(query, ghostPerson.email) : null;
  const [menuBox, setMenuBox] = useState({ left: 0, top: 0, maxHeight: 320, above: false });

  useLayoutEffect(() => {
    if (!showPicker) return;
    const place = () => {
      const field = inputRef.current?.closest(".recipient-field");
      if (!(field instanceof HTMLElement)) return;
      const rect = field.getBoundingClientRect();
      setMenuBox(
        placeRecipientTypeahead(
          { left: rect.left, top: rect.top, bottom: rect.bottom },
          { width: window.innerWidth, height: window.innerHeight },
        ),
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [showPicker, matches.length]);

  useLayoutEffect(() => {
    if (!showPicker) return;
    const person = matches[highlight];
    if (!person) return;
    const item = document.getElementById(optionId(typeaheadId, person.email));
    const menu = item?.closest(".recipient-typeahead-list");
    if (!(item instanceof HTMLElement) || !(menu instanceof HTMLElement)) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }, [showPicker, highlight, matches, typeaheadId]);

  useEffect(() => {
    setHighlight((index) => (matches.length ? Math.min(index, matches.length - 1) : 0));
  }, [matches.length]);

  useLayoutEffect(() => {
    if (!seedTypeahead && !seedFocus) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const menu = document.getElementById(typeaheadId);
    (menu ?? input).scrollIntoView({ block: "center", inline: "nearest" });
    const id = window.requestAnimationFrame(() => {
      if (document.activeElement !== input) input.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [seedTypeahead, seedFocus, typeaheadId]);

  const pointerPicked = useRef(false);

  const commitPerson = (person: Person, mode: "now" | "pointer" = "now") => {
    const email = person.email.trim().toLowerCase();
    if (!email.includes("@")) {
      if (mode === "pointer") pointerPicked.current = false;
      return;
    }
    if (!blocked.has(email)) onChange([...emails, email]);
    const closeMenu = () => {
      setQuery("");
      onQueryChange?.("");
      setHighlight(0);
      setListOpen(false);
      setFocused(true);
      inputRef.current?.focus({ preventScroll: true });
    };
    if (mode === "now") {
      closeMenu();
      return;
    }
    beginOverlayGesture(() => {
      closeMenu();
      window.setTimeout(() => {
        pointerPicked.current = false;
      }, 0);
    });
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
    onQueryChange?.("");
    setHighlight(0);
    setListOpen(false);
  };

  const commitHighlighted = () => {
    if (matches[highlight]) commitPerson(matches[highlight]);
    else commitRaw(query);
  };
  const queryRef = useRef(query);
  queryRef.current = query;
  const commitHighlightedRef = useRef(commitHighlighted);
  commitHighlightedRef.current = commitHighlighted;

  useEffect(() => {
    return registerRecipientCommit(() => {
      if (!queryRef.current.trim()) return;
      commitHighlightedRef.current();
    });
  }, []);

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
                title="Drag to To, Cc, or Bcc · Right-click to copy email"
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
                  if (event.button !== 0) return;
                  if ((event.target as HTMLElement).closest("button")) return;
                  event.preventDefault();
                  try {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  } catch {
                    /* synthetic / non-capturing pointers */
                  }
                  onChipPointerDown(email, event);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  copyRecipientEmail(email);
                }}
                onDragStart={(event) => {
                  // Keep pointer events in control — HTML5 drag is cancelled by
                  // Electron/contentEditable. Drop uses the pointer session instead.
                  event.preventDefault();
                }}
              >
                <Avatar person={person} size={16} />
                <RecipientChipLabel name={person.name} email={email} />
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
          <span className="recipient-input-shell">
          <span className="recipient-input-ghostbox">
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
            aria-autocomplete={ghostSuffix ? "both" : "list"}
            onChange={(event) => {
              const next = event.target.value;
              if (next.includes(",")) {
                const parts = next.split(",");
                const last = parts.pop() ?? "";
                for (const part of parts) commitRaw(part);
                setQuery(last);
                onQueryChange?.(last);
              } else {
                setQuery(next);
                onQueryChange?.(next);
              }
              setListOpen(true);
              setHighlight(0);
            }}
            onFocus={() => {
              setFocused(true);
              setListOpen(true);
            }}
            onBlur={() => {
              window.setTimeout(() => {
                if (overlayPointerHeld() || pointerPicked.current) return;
                if (document.activeElement === inputRef.current) return;
                const active = document.activeElement;
                if (active instanceof Element && active.closest(".recipient-typeahead, .mention-menu, .slash-menu")) {
                  return;
                }
                if (queryRef.current.trim()) commitHighlightedRef.current();
                setFocused(false);
                setListOpen(false);
              }, 0);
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
                if (!event.shiftKey && ghostPerson && ghostSuffix) {
                  event.preventDefault();
                  event.stopPropagation();
                  commitPerson(ghostPerson);
                  return;
                }
                if (query.trim()) commitHighlighted();
                if (focusComposerField(event.currentTarget, event.shiftKey ? -1 : 1)) {
                  event.preventDefault();
                  return;
                }
                if (event.shiftKey) {
                  const body = event.currentTarget
                    .closest(".composer-wrap, .compose-new")
                    ?.querySelector<HTMLElement>("[data-composer-field='body']");
                  if (body) {
                    event.preventDefault();
                    body.focus({ preventScroll: true });
                  }
                }
                return;
              }

              if ((showPicker || !query) && matches.length && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
                event.preventDefault();
                event.stopPropagation();
                if (!showPicker) {
                  setListOpen(true);
                  setHighlight(0);
                  return;
                }
                const key = menuBox.above
                  ? event.key === "ArrowDown"
                    ? "ArrowUp"
                    : "ArrowDown"
                  : event.key;
                setHighlight((index) => stepPersonItem(matches.length, index, key));
                return;
              }

              if (showPicker && matches.length && event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                commitHighlighted();
                return;
              }

              if (!query) {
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
          {ghostSuffix ? (
            <span className="recipient-ghost" aria-hidden="true">
              <span className="recipient-ghost-typed">{query}</span>
              <span className="recipient-ghost-rest">{ghostSuffix}</span>
            </span>
          ) : null}
          </span>
          {ghostSuffix ? <span className="shortcut-keycap recipient-ghost-tab">tab</span> : null}
          {ghostSuffix && ghostPerson ? (
            <span className="sr-only">{`Tab accepts ${ghostPerson.email}`}</span>
          ) : null}
          </span>
        </div>
        {showPicker
          ? createPortal(
          <div
            id={typeaheadId}
            className={menuBox.above ? "recipient-typeahead is-above" : "recipient-typeahead"}
            role="listbox"
            aria-label="People"
            style={{ left: menuBox.left, top: menuBox.top, maxHeight: menuBox.maxHeight }}
            onPointerDownCapture={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              const target = event.target;
              if (!(target instanceof Element)) return;
              const option = target.closest("[data-recipient-option]");
              const raw = option?.getAttribute("data-recipient-option");
              if (!raw) {
                beginOverlayGesture(() => inputRef.current?.focus({ preventScroll: true }));
                return;
              }
              if (pointerPicked.current) return;
              const person = matches.find((item) => item.email.toLowerCase() === raw.toLowerCase());
              if (!person) return;
              pointerPicked.current = true;
              commitPerson(person, "pointer");
            }}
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
                      data-recipient-option={person.email}
                      aria-selected={active}
                      className={active ? "recipient-typeahead-item is-active" : "recipient-typeahead-item"}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setHighlight(index)}
                      onClick={() => {
                        if (pointerPicked.current) return;
                        commitPerson(person);
                      }}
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
          </div>,
          document.body,
        )
          : null}
      </div>
    </div>
  );
}
