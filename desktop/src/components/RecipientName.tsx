import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { GoogleProfile } from "../desktopApi";
import { accountAvatarPerson, personForEmail, withAccountPhoto } from "../format";
import { initialsFrom, selfEmailSet } from "../person";
import { recipientClarity } from "../recipientClarity";
import type { Account, Message, Person } from "../types";
import { Avatar } from "./Avatar";

/**
 * Sender name in a thread header, with recipient clarity.
 *
 * When the reader was only Cc'd (or Bcc'd) a small badge sits right of the
 * name; no badge means it was addressed to them. Name + badge are one hover
 * hitbox: hovering (or focusing) opens the To/Cc/Bcc list in a popover that
 * wears the same surface as the existing sender tooltip (.thread-face-tip) —
 * plain rounded rect, no caret tail. Portaled and fixed-positioned so thread
 * scroll clipping can't cut it off and opening it shifts no layout.
 */

function fallbackName(email: string): string {
  const local = email.split("@")[0] ?? email;
  const words = local.split(/[._-]+/).filter(Boolean);
  if (words.length === 0) return email;
  return words.map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");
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
  const hitRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);
  const suppressed = useRef(false);
  const popId = useId();
  const open = rect !== null && clarity.sections.length > 0;

  const show = () => {
    if (suppressed.current) return;
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    setRect((prev) => prev ?? hitRef.current?.getBoundingClientRect() ?? null);
  };
  const hideSoon = () => {
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setRect(null), 140);
  };
  const hideNow = () => {
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    setRect(null);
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
      // Scrolling inside the popover (long lists) keeps it open.
      if (event.target instanceof Node && popRef.current?.contains(event.target)) return;
      hideNow();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      suppressed.current = true;
      hideNow();
    };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", hideNow);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", hideNow);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useEffect(
    () => () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    },
    [],
  );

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
        aria-describedby={open ? popId : undefined}
        onMouseEnter={show}
        onMouseLeave={() => {
          suppressed.current = false;
          hideSoon();
        }}
        onFocus={show}
        onBlur={() => {
          suppressed.current = false;
          hideNow();
        }}
        onClick={(event) => {
          hideNow();
          onClick?.(event);
        }}
        onDoubleClick={(event) => {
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
              role="tooltip"
              className="rc-pop"
              style={{
                left,
                ...(above
                  ? { bottom: window.innerHeight - rect.top + 6 }
                  : { top: rect.bottom + 6 }),
                visibility: placed ? undefined : "hidden",
              }}
              onMouseEnter={show}
              onMouseLeave={hideSoon}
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
                    return (
                      <div key={email} className={isSelf ? "rc-row is-you flex items-center gap-2 px-2" : "rc-row flex items-center gap-2 px-2"}>
                        <Avatar person={person} size={26} title="" />
                        <span className="rc-who flex-1 min-w-0">
                          <b className="flex items-center gap-2">
                            <span className="truncate">{person.name}</span>
                            {isSelf ? <span className="rc-you inline-flex items-center whitespace-nowrap">you</span> : null}
                          </b>
                          <span className="rc-mail block truncate">{email}</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
