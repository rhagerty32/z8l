import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, Copy } from "lucide-react";
import { pushActionToast } from "../actionToast";
import type { GoogleProfile } from "../desktopApi";
import { accountAvatarPerson, personForEmail, withAccountPhoto } from "../format";
import { initialsFrom, selfEmailSet } from "../person";
import { recipientClarity } from "../recipientClarity";
import { aimApex, boxContains, bridgeContains, type MenuBox, type MenuPoint } from "../submenuTriangle";
import { actions } from "../store";
import type { Account, Message, Person } from "../types";
import { Avatar } from "./Avatar";
import { PersonProfilePopover } from "./PersonProfilePopover";

/**
 * Sender name in a thread header, with recipient clarity.
 *
 * When the reader was only Cc'd (or Bcc'd) a small badge sits right of the
 * name; no badge means it was addressed to them. Name + badge are one hover
 * hitbox: hovering (or focusing) opens the To/Cc/Bcc list in a popover that
 * wears the same surface as the existing sender tooltip (.thread-face-tip) —
 * plain rounded rect, no caret tail. Portaled and fixed-positioned so thread
 * scroll clipping can't cut it off and opening it shifts no layout.
 *
 * Recipient rows are interactive: the row opens that person's contact page,
 * the email copies itself, and hovering/focusing a row shows the richer
 * person card beside the list. Keyboard users can Tab/arrow through rows,
 * ArrowRight from an email into the side card, and Escape back out in layers.
 */

type PreviewState = {
  email: string;
  person: Person;
  isSelf: boolean;
  anchor: DOMRect;
  returnFocus: HTMLElement | null;
};

type PreviewBridge = {
  email: string;
  apex: MenuPoint;
  from: MenuBox;
  to: MenuBox;
  pending: {
    email: string;
    person: Person;
    isSelf: boolean;
    row: HTMLElement;
    returnFocus: HTMLElement | null;
  } | null;
};

function snapshotBox(rect: DOMRect): MenuBox {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function fallbackName(email: string): string {
  const local = email.split("@")[0] ?? email;
  const words = local.split(/[._-]+/).filter(Boolean);
  if (words.length === 0) return email;
  return words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  try {
    if (!document.execCommand("copy")) throw new Error("copy failed");
  } finally {
    field.remove();
  }
}

export function RecipientName({
  message,
  people,
  account,
  google,
  outgoing,
  label,
  children,
  onClick,
  onDoubleClick,
}: {
  message: Message;
  people: Record<string, Person>;
  account: Account | null;
  google: GoogleProfile | null;
  outgoing: boolean;
  /** Plain sender label, for the accessible name. */
  label: string;
  children: ReactNode;
  onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onDoubleClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
}) {
  const self = useMemo(() => selfEmailSet(account, google?.email), [account, google]);
  const clarity = useMemo(
    () => recipientClarity(message, self, outgoing),
    [message, self, outgoing],
  );
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [above, setAbove] = useState(false);
  const [placed, setPlaced] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);
  const hitRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);
  const previewTimer = useRef<number | null>(null);
  const copiedTimer = useRef<number | null>(null);
  const suppressed = useRef(false);
  const suppressedPreviewEmail = useRef<string | null>(null);
  const focusWithin = useRef(false);
  const previewFocus = useRef(false);
  const previewRef = useRef<PreviewState | null>(null);
  previewRef.current = preview;
  const lastPointer = useRef<MenuPoint | null>(null);
  const bridge = useRef<PreviewBridge | null>(null);
  const bridgeRestTimer = useRef<number | null>(null);
  const popId = useId();
  const previewId = useId();
  const open = rect !== null && clarity.sections.length > 0;

  const personFor = (email: string): Person => {
    const isSelf = self.has(email.toLowerCase());
    const known = personForEmail(people, email);
    if (isSelf) {
      const selfPerson = accountAvatarPerson(account, google, people);
      if (selfPerson) return { ...selfPerson, email };
      if (known) return withAccountPhoto(known, account, google, people);
    }
    if (known) return known;
    const name = fallbackName(email);
    return { name, email, initials: initialsFrom(name), color: "gray" };
  };

  const clearCloseTimer = () => {
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const clearPreviewTimer = () => {
    if (previewTimer.current != null) window.clearTimeout(previewTimer.current);
    previewTimer.current = null;
  };

  const clearBridge = () => {
    bridge.current = null;
    if (bridgeRestTimer.current != null) window.clearTimeout(bridgeRestTimer.current);
    bridgeRestTimer.current = null;
  };

  const hidePreviewNow = () => {
    clearPreviewTimer();
    clearBridge();
    setPreview(null);
  };

  const hideNow = () => {
    clearCloseTimer();
    hidePreviewNow();
    setRect(null);
  };

  const show = () => {
    if (suppressed.current) return;
    clearCloseTimer();
    setRect((prev) => prev ?? hitRef.current?.getBoundingClientRect() ?? null);
  };

  const pointerInsideOwn = (): boolean => {
    const point = lastPointer.current;
    if (!point) return false;
    const boxes = [hitRef.current, popRef.current, document.getElementById(previewId)];
    return boxes.some((el) => {
      if (!el) return false;
      const box = snapshotBox(el.getBoundingClientRect());
      // The preview card's invisible CSS bridge extends 16px sideways and
      // 6px vertically; count that margin as inside the card.
      if (el.id === previewId) {
        box.left -= 16;
        box.right += 16;
        box.top -= 6;
        box.bottom += 6;
      }
      return boxContains(box, point);
    });
  };

  const hideSoon = () => {
    if (focusWithin.current) return;
    clearCloseTimer();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      if (!focusWithin.current && !bridge.current && !pointerInsideOwn()) hideNow();
    }, previewRef.current ? 420 : 140);
  };

  const showPreviewNow = (
    email: string,
    person: Person,
    isSelf: boolean,
    row: HTMLElement,
    returnFocus: HTMLElement | null,
  ) => {
    if (suppressedPreviewEmail.current === email.toLowerCase()) return;
    clearCloseTimer();
    clearPreviewTimer();
    clearBridge();
    const popRect = popRef.current?.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    // Anchor to the whole recipients list, not the row inside it, so the
    // person card sits beside the list instead of covering its edge. The
    // 6px expansion leaves a 2px visual gap after placeSubmenu's overlap.
    const anchor = popRect
      ? new DOMRect(popRect.left - 6, rowRect.top, popRect.width + 12, rowRect.height)
      : rowRect;
    setPreview({ email, person, isSelf, anchor, returnFocus });
  };

  const schedulePreview = (
    email: string,
    person: Person,
    isSelf: boolean,
    row: HTMLElement,
    returnFocus: HTMLElement | null,
  ) => {
    if (suppressedPreviewEmail.current === email.toLowerCase()) return;
    clearCloseTimer();
    clearPreviewTimer();
    previewTimer.current = window.setTimeout(() => {
      previewTimer.current = null;
      showPreviewNow(email, person, isSelf, row, returnFocus);
    }, 160);
  };

  const restoreFocusedPreview = (): boolean => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return false;
    const row = active.closest<HTMLElement>("[data-rc-row]");
    const email = row?.dataset.rcEmail;
    if (!row || !email || !popRef.current?.contains(row)) return false;
    const primary = row.querySelector<HTMLElement>("[data-rc-person]");
    showPreviewNow(email, personFor(email), self.has(email.toLowerCase()), row, primary);
    return true;
  };

  const schedulePreviewHide = () => {
    if (bridge.current) return;
    clearPreviewTimer();
    previewTimer.current = window.setTimeout(() => {
      previewTimer.current = null;
      if (bridge.current) return;
      // A keyboard-focused row owns its preview even if the pointer wandered
      // over another row/card and then left.
      if (previewFocus.current && restoreFocusedPreview()) return;
      if (!previewFocus.current && !pointerInsideOwn()) setPreview(null);
    }, 420);
  };

  const armBridgeRest = () => {
    if (bridgeRestTimer.current != null) window.clearTimeout(bridgeRestTimer.current);
    bridgeRestTimer.current = window.setTimeout(() => {
      bridgeRestTimer.current = null;
      const active = bridge.current;
      const point = lastPointer.current;
      if (!active?.pending || !point) return;
      // Resting on the crossed row means the pointer chose that row after
      // all; only then does its preview replace the card being aimed at.
      if (!boxContains(snapshotBox(active.pending.row.getBoundingClientRect()), point)) return;
      const pending = active.pending;
      clearBridge();
      showPreviewNow(pending.email, pending.person, pending.isSelf, pending.row, pending.returnFocus);
    }, 420);
  };

  /**
   * Safe-triangle hover intent: the card's buttons sit well below its row, so
   * the natural diagonal path crosses sibling rows. While the pointer stays
   * inside the triangle from the previewed row to the card, crossed rows do
   * not steal or hide the preview.
   */
  const armBridge = (
    point: MenuPoint,
    pending: PreviewBridge["pending"] = null,
  ): boolean => {
    const current = previewRef.current;
    if (!current) return false;
    const card = document.getElementById(previewId);
    const currentRow = Array.from(
      popRef.current?.querySelectorAll<HTMLElement>("[data-rc-row]") ?? [],
    ).find((candidate) => candidate.dataset.rcEmail?.toLowerCase() === current.email.toLowerCase());
    if (!card || !currentRow) return false;
    const from = snapshotBox(currentRow.getBoundingClientRect());
    const to = snapshotBox(card.getBoundingClientRect());
    to.left -= 16;
    to.right += 16;
    to.top -= 6;
    to.bottom += 6;
    const apex = aimApex(point, lastPointer.current, from);
    if (!bridgeContains(point, apex, from, to)) {
      clearBridge();
      return false;
    }
    bridge.current = { email: current.email, apex, from, to, pending };
    clearCloseTimer();
    clearPreviewTimer();
    armBridgeRest();
    return true;
  };

  const bridgeHoldsFor = (
    email: string,
    person: Person,
    isSelf: boolean,
    row: HTMLElement,
    returnFocus: HTMLElement | null,
    point: MenuPoint,
  ): boolean => {
    const current = previewRef.current;
    if (!current || current.email.toLowerCase() === email.toLowerCase()) return false;
    return armBridge(point, { email, person, isSelf, row, returnFocus });
  };

  /**
   * Leaving a surface while a preview is open: if the pointer is heading
   * into the corridor toward the card, hold everything open until it lands
   * (the window tracker releases it if it leaves the corridor). Only a
   * pointer already outside the corridor starts the hide timers.
   */
  const leaveTowardCard = (point: MenuPoint) => {
    lastPointer.current = point;
    if (previewRef.current && armBridge(point)) return;
    schedulePreviewHide();
    hideSoon();
  };

  const isInsideOwn = (target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) return false;
    return Boolean(
      hitRef.current?.contains(target) ||
        popRef.current?.contains(target) ||
        document.getElementById(previewId)?.contains(target),
    );
  };

  const handleBlur = (event: ReactFocusEvent<HTMLElement>) => {
    const related = event.relatedTarget;
    if (related instanceof Node && document.getElementById(previewId)?.contains(related)) {
      focusWithin.current = true;
      previewFocus.current = true;
      clearCloseTimer();
      clearPreviewTimer();
      return;
    }
    if (related instanceof Node && popRef.current?.contains(related)) {
      focusWithin.current = true;
      previewFocus.current = true;
      clearCloseTimer();
      return;
    }
    if (related instanceof Node && hitRef.current?.contains(related)) {
      focusWithin.current = true;
      previewFocus.current = false;
      hidePreviewNow();
      return;
    }
    focusWithin.current = false;
    previewFocus.current = false;
    suppressed.current = false;
    suppressedPreviewEmail.current = null;
    hideNow();
  };

  const openContact = (email: string) => {
    focusWithin.current = false;
    previewFocus.current = false;
    hideNow();
    actions().openContactPage(email);
  };

  const copyEmail = async (email: string) => {
    try {
      await copyText(email);
      setCopiedEmail(email.toLowerCase());
      if (copiedTimer.current != null) window.clearTimeout(copiedTimer.current);
      if (bridgeRestTimer.current != null) window.clearTimeout(bridgeRestTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopiedEmail(null), 1600);
      pushActionToast({ verb: "Email copied", detail: email, undoable: false });
    } catch {
      pushActionToast({
        verb: "Couldn't copy email",
        detail: email,
        tone: "error",
        undoable: false,
      });
    }
  };

  const focusRecipientItem = (which: "first" | "last") => {
    const items = popRef.current?.querySelectorAll<HTMLElement>("[data-rc-person]");
    const target = which === "first" ? items?.[0] : items?.[items.length - 1];
    target?.focus({ preventScroll: true });
  };

  // Flip above the name when the list would run off the bottom.
  useLayoutEffect(() => {
    if (!open || !rect) {
      setPlaced(false);
      setAbove(false);
      return;
    }
    const height = popRef.current?.offsetHeight ?? 0;
    setAbove(rect.bottom + 6 + height > window.innerHeight - 8 && rect.top > height + 14);
    setPlaced(true);
  }, [open, rect]);

  useEffect(() => {
    if (!open) return;
    const onScroll = (event: Event) => {
      // Scrolling inside the popover (long lists) keeps it open; the side
      // card's anchor would go stale, so only the preview closes.
      if (event.target instanceof Node && popRef.current?.contains(event.target)) {
        hidePreviewNow();
        return;
      }
      if (
        event.target instanceof Node &&
        document.getElementById(previewId)?.contains(event.target)
      ) {
        return;
      }
      hideNow();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const active = document.activeElement;
      const activeInCard =
        active instanceof Node && document.getElementById(previewId)?.contains(active);
      // The person card handles Escape itself when focus is inside it,
      // restoring focus to the recipient row.
      if (preview && activeInCard) return;
      event.preventDefault();
      event.stopPropagation();
      const activeInOwn =
        active instanceof Node &&
        (popRef.current?.contains(active) || hitRef.current?.contains(active));
      if (preview) {
        suppressedPreviewEmail.current = preview.email.toLowerCase();
        const returnFocus = preview.returnFocus;
        hidePreviewNow();
        if (activeInOwn) returnFocus?.focus({ preventScroll: true });
        return;
      }
      suppressed.current = true;
      focusWithin.current = false;
      previewFocus.current = false;
      hideNow();
      if (activeInOwn) hitRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", hideNow);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", hideNow);
      window.removeEventListener("keydown", onKey, true);
    };
    // hideNow/hidePreviewNow only touch refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, preview, previewId]);

  useEffect(
    () => () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
      if (previewTimer.current != null) window.clearTimeout(previewTimer.current);
      if (copiedTimer.current != null) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  // While a bridge is armed the pointer may be outside both popovers (the
  // gap, or over crossed rows), so track it at the window: entering the card
  // or returning to the previewed row keeps the preview, leaving the
  // triangle releases it to whatever row is under the pointer.
  useEffect(() => {
    if (!preview) return;
    const onMove = (event: PointerEvent) => {
      const point = { x: event.clientX, y: event.clientY };
      lastPointer.current = point;
      const active = bridge.current;
      if (!active) return;
      if (pointerInsideOwn()) {
        // Back inside our own surfaces. A pending crossed row keeps its
        // bridge so resting on it can still switch the preview.
        if (!active.pending) {
          clearBridge();
          clearCloseTimer();
          clearPreviewTimer();
        }
        return;
      }
      if (bridgeContains(point, active.apex, active.from, active.to)) {
        armBridgeRest();
        return;
      }
      const pending = active.pending;
      clearBridge();
      const under = document.elementFromPoint(point.x, point.y);
      const row = under instanceof Element ? under.closest<HTMLElement>("[data-rc-row]") : null;
      const email = row?.dataset.rcEmail;
      if (row && email && popRef.current?.contains(row)) {
        if (email.toLowerCase() !== previewRef.current?.email.toLowerCase()) {
          const target =
            pending && pending.email.toLowerCase() === email.toLowerCase()
              ? pending
              : {
                  email,
                  person: personFor(email),
                  isSelf: self.has(email.toLowerCase()),
                  row,
                  returnFocus: row.querySelector<HTMLElement>("[data-rc-person]"),
                };
          schedulePreview(target.email, target.person, target.isSelf, target.row, target.returnFocus);
        }
        return;
      }
      schedulePreviewHide();
      hideSoon();
    };
    window.addEventListener("pointermove", onMove, true);
    return () => window.removeEventListener("pointermove", onMove, true);
    // personFor/self/schedule* read current refs and props each render; the
    // listener rebinds whenever the previewed person changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.email, previewId]);

  const onSenderKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (clarity.sections.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      suppressed.current = false;
      show();
      window.requestAnimationFrame(() =>
        focusRecipientItem(event.key === "ArrowDown" ? "first" : "last"),
      );
      return;
    }
    if (event.key === "Tab" && !event.shiftKey && open) {
      event.preventDefault();
      event.stopPropagation();
      focusRecipientItem("first");
    }
  };

  const onPopKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const pop = popRef.current;
    if (!pop) return;
    const items = Array.from(pop.querySelectorAll<HTMLElement>("[data-rc-item]"));
    const peopleItems = Array.from(pop.querySelectorAll<HTMLElement>("[data-rc-person]"));
    const target = event.target instanceof HTMLElement ? event.target : null;
    const row = target?.closest<HTMLElement>("[data-rc-row]");
    const email = row?.dataset.rcEmail;

    if (event.key === "Tab") {
      if (items.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const current = target ? items.indexOf(target) : -1;
      const next = event.shiftKey
        ? items[current <= 0 ? items.length - 1 : current - 1]
        : items[current < 0 || current === items.length - 1 ? 0 : current + 1];
      next?.focus({ preventScroll: true });
      return;
    }

    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      event.stopPropagation();
      focusRecipientItem(event.key === "Home" ? "first" : "last");
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!row || peopleItems.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const primary = row.querySelector<HTMLElement>("[data-rc-person]");
      const current = primary ? peopleItems.indexOf(primary) : -1;
      if (event.key === "ArrowUp" && target?.dataset.rcCopy != null) {
        primary?.focus({ preventScroll: true });
        return;
      }
      const nextIndex =
        event.key === "ArrowDown"
          ? current < 0 || current === peopleItems.length - 1
            ? 0
            : current + 1
          : current <= 0
            ? peopleItems.length - 1
            : current - 1;
      peopleItems[nextIndex]?.focus({ preventScroll: true });
      return;
    }

    if (event.key === "ArrowRight" && row && email) {
      event.preventDefault();
      event.stopPropagation();
      if (target?.dataset.rcPerson != null) {
        row.querySelector<HTMLElement>("[data-rc-copy]")?.focus({ preventScroll: true });
        return;
      }
      if (target?.dataset.rcCopy != null) {
        suppressedPreviewEmail.current = null;
        const primary = row.querySelector<HTMLElement>("[data-rc-person]");
        showPreviewNow(email, personFor(email), self.has(email.toLowerCase()), row, primary);
        window.requestAnimationFrame(() => {
          document
            .getElementById(previewId)
            ?.querySelector<HTMLElement>("[data-person-item]")
            ?.focus({ preventScroll: true });
        });
      }
      return;
    }

    if (event.key === "ArrowLeft" && row && target?.dataset.rcCopy != null) {
      event.preventDefault();
      event.stopPropagation();
      row.querySelector<HTMLElement>("[data-rc-person]")?.focus({ preventScroll: true });
    }
  };

  const width = 356;
  const left = rect
    ? Math.max(8, Math.min(rect.left, window.innerWidth - Math.min(width, window.innerWidth - 16) - 8))
    : 0;

  return (
    <>
      <button
        ref={hitRef}
        type="button"
        className={open ? "rc-hit is-open inline-flex items-center gap-2" : "rc-hit inline-flex items-center gap-2"}
        aria-label={clarity.badge ? `${label}, you were ${clarity.badge}'d` : label}
        aria-haspopup={clarity.sections.length > 0 ? "dialog" : undefined}
        aria-expanded={clarity.sections.length > 0 ? open : undefined}
        aria-controls={open ? popId : undefined}
        onMouseEnter={show}
        onMouseLeave={(event) => {
          suppressed.current = false;
          if (previewRef.current) {
            leaveTowardCard({ x: event.clientX, y: event.clientY });
          } else {
            hideSoon();
          }
        }}
        onFocus={(event) => {
          focusWithin.current = true;
          if (isInsideOwn(event.relatedTarget) && event.relatedTarget !== hitRef.current) {
            previewFocus.current = false;
            hidePreviewNow();
          }
          show();
        }}
        onBlur={handleBlur}
        onKeyDown={onSenderKeyDown}
        onClick={(event) => {
          focusWithin.current = false;
          previewFocus.current = false;
          hideNow();
          onClick?.(event);
        }}
        onDoubleClick={(event) => {
          focusWithin.current = false;
          previewFocus.current = false;
          hideNow();
          onDoubleClick?.(event);
        }}
      >
        <strong className="bubble-name">{children}</strong>
        {clarity.badge ? <span className="rc-badge inline-flex items-center whitespace-nowrap">{clarity.badge}</span> : null}
      </button>
      {open && rect
        ? createPortal(
            <div
              ref={popRef}
              id={popId}
              role="dialog"
              aria-modal="false"
              aria-label="Recipients"
              className="rc-pop"
              style={{
                left,
                ...(above
                  ? { bottom: window.innerHeight - rect.top + 6 }
                  : { top: rect.bottom + 6 }),
                visibility: placed ? undefined : "hidden",
              }}
              onMouseEnter={show}
              onMouseMove={(event) => {
                lastPointer.current = { x: event.clientX, y: event.clientY };
              }}
              onMouseLeave={(event) =>
                leaveTowardCard({ x: event.clientX, y: event.clientY })
              }
              onFocus={() => {
                focusWithin.current = true;
                previewFocus.current = true;
                clearCloseTimer();
              }}
              onBlur={handleBlur}
              onKeyDown={onPopKeyDown}
            >
              <div className="rc-pop-head flex items-center px-2 text-xs">
                <span>Recipients</span>
                {clarity.pill ? (
                  <span className={clarity.relation === "to" || clarity.relation === "sent" ? "rc-pill is-plain inline-flex items-center whitespace-nowrap px-2 py-1" : "rc-pill inline-flex items-center whitespace-nowrap px-2 py-1"}>
                    {clarity.pill}
                  </span>
                ) : null}
              </div>
              {clarity.sections.map((section) => (
                <div key={section.key}>
                  <div className="rc-sec px-2">
                    {section.label.toUpperCase()} <span>{section.emails.length}</span>
                  </div>
                  {section.emails.map((email) => {
                    const person = personFor(email);
                    const isSelf = self.has(email.toLowerCase());
                    const copied = copiedEmail === email.toLowerCase();
                    const previewing = preview?.email.toLowerCase() === email.toLowerCase();
                    return (
                      <div
                        key={email}
                        data-rc-row=""
                        data-rc-email={email}
                        className={[
                          "rc-row group grid cursor-pointer grid-cols-[26px_minmax(0,1fr)] gap-x-2 px-2 transition-colors hover:bg-[var(--hover)] focus-within:bg-[var(--hover)]",
                          isSelf ? "is-you" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        style={previewing ? { background: "var(--hover)" } : undefined}
                        title={`Open contact page for ${person.name}`}
                        onMouseEnter={(event) => {
                          const row = event.currentTarget;
                          const returnFocus = row.querySelector<HTMLElement>("[data-rc-person]");
                          if (
                            bridgeHoldsFor(email, person, isSelf, row, returnFocus, {
                              x: event.clientX,
                              y: event.clientY,
                            })
                          ) {
                            return;
                          }
                          schedulePreview(email, person, isSelf, row, returnFocus);
                        }}
                        onMouseLeave={(event) => {
                          if (suppressedPreviewEmail.current === email.toLowerCase()) {
                            suppressedPreviewEmail.current = null;
                          }
                          if (previewRef.current?.email.toLowerCase() === email.toLowerCase()) {
                            leaveTowardCard({ x: event.clientX, y: event.clientY });
                          } else {
                            schedulePreviewHide();
                          }
                        }}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (
                            event.target instanceof Element &&
                            event.target.closest("[data-rc-copy]")
                          ) {
                            return;
                          }
                          openContact(email);
                        }}
                      >
                        <span className="row-span-2 self-center">
                          <Avatar person={person} size={26} title="" />
                        </span>
                        <button
                          type="button"
                          data-rc-item=""
                          data-rc-person=""
                          className="rc-who min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                          aria-label={`Open contact page for ${person.name}`}
                          aria-describedby={previewing ? previewId : undefined}
                          onFocus={(event) => {
                            const row = event.currentTarget.closest<HTMLElement>("[data-rc-row]");
                            if (row) {
                              showPreviewNow(email, person, isSelf, row, event.currentTarget);
                            }
                          }}
                          onBlur={(event) => {
                            const row = event.currentTarget.closest<HTMLElement>("[data-rc-row]");
                            if (
                              suppressedPreviewEmail.current === email.toLowerCase() &&
                              !(event.relatedTarget instanceof Node && row?.contains(event.relatedTarget))
                            ) {
                              suppressedPreviewEmail.current = null;
                            }
                          }}
                        >
                          <b className="flex items-center gap-2">
                            <span className="truncate">{person.name}</span>
                            {isSelf ? <span className="rc-you inline-flex items-center whitespace-nowrap">you</span> : null}
                          </b>
                        </button>
                        <button
                          type="button"
                          data-rc-item=""
                          data-rc-copy=""
                          className="rc-mail flex max-w-full cursor-pointer items-center gap-1 justify-self-start border-0 bg-transparent p-0 text-left hover:text-[var(--text)] focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)]"
                          aria-label={copied ? `Copied ${email}` : `Copy ${email}`}
                          aria-describedby={previewing ? previewId : undefined}
                          title={copied ? "Copied" : `Copy ${email}`}
                          onFocus={(event) => {
                            const row = event.currentTarget.closest<HTMLElement>("[data-rc-row]");
                            const primary = row?.querySelector<HTMLElement>("[data-rc-person]") ?? null;
                            if (row) showPreviewNow(email, person, isSelf, row, primary);
                          }}
                          onBlur={(event) => {
                            const row = event.currentTarget.closest<HTMLElement>("[data-rc-row]");
                            if (
                              suppressedPreviewEmail.current === email.toLowerCase() &&
                              !(event.relatedTarget instanceof Node && row?.contains(event.relatedTarget))
                            ) {
                              suppressedPreviewEmail.current = null;
                            }
                          }}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            void copyEmail(email);
                          }}
                        >
                          <span className="truncate">{email}</span>
                          {copied ? (
                            <Check size={12} strokeWidth={2.4} aria-hidden="true" className="shrink-0 text-[var(--action-text)]" />
                          ) : (
                            <Copy
                              size={12}
                              strokeWidth={1.9}
                              aria-hidden="true"
                              className="shrink-0 opacity-0 transition-opacity group-hover:opacity-70 group-focus-within:opacity-70"
                            />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
      {open && preview ? (
        <PersonProfilePopover
          key={preview.email.toLowerCase()}
          id={previewId}
          person={preview.person}
          isSelf={preview.isSelf}
          anchor={preview.anchor}
          placement="side"
          preview
          returnFocus={preview.returnFocus}
          onClose={() => {
            suppressedPreviewEmail.current = preview.email.toLowerCase();
            hidePreviewNow();
          }}
          onPointerEnter={() => {
            clearBridge();
            clearCloseTimer();
            clearPreviewTimer();
          }}
          onPointerLeave={(event) =>
            leaveTowardCard({ x: event.clientX, y: event.clientY })
          }
          onFocusWithin={() => {
            focusWithin.current = true;
            previewFocus.current = true;
            clearCloseTimer();
            clearPreviewTimer();
          }}
          onBlurWithin={(relatedTarget) => {
            handleBlur({ relatedTarget } as ReactFocusEvent<HTMLElement>);
          }}
          onNavigateAway={() => {
            focusWithin.current = false;
            previewFocus.current = false;
            hideNow();
          }}
        />
      ) : null}
    </>
  );
}
