import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Users } from "lucide-react";
import type { Person } from "../types";
import { eventMatchesShortcut } from "../shortcuts";
import { placeComposerPopover, restoreComposerTrigger } from "./ComposerSizeMenu";
import {
  composerReview,
  computeSendAt,
  defaultGroup,
  delayChoices,
  normalizeEmail,
  overlappingReviewers,
  quietMoveOffer,
  resolveReviewers,
  scheduleLine,
  reviewReady,
  setComposerReview,
  settingsFor,
  updateComposerReview,
  uniqueEmails,
  useReviewWindow,
  type ReviewDelay,
} from "../reviewWindow";


export function ReviewMenu({
  accountId,
  reviewKey,
  recipientEmails,
  people,
  reviewOn,
  disabled = false,
}: {
  accountId: string;
  reviewKey: string;
  recipientEmails: string[];
  people: Person[];
  reviewOn: boolean;
  /** Same predicate as Send / Schedule send: recipient + real content. */
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);
  const didFocus = useRef(false);
  const wasOn = useRef(reviewOn);
  const [pos, setPos] = useState({ left: 0, top: 0, placed: false });

  // Becoming un-sendable (recipient/body removed) closes the popover too:
  // all three actions disable together.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!wasOn.current && reviewOn) setOpen(true);
    if (!reviewOn) setOpen(false);
    wasOn.current = reviewOn;
  }, [reviewOn]);

  const close = (restore: boolean) => {
    restoreFocus.current = restore;
    setOpen(false);
  };

  const updatePosition = () => {
    const trigger = triggerRef.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const rect = trigger.getBoundingClientRect();
    const next = placeComposerPopover(rect, popover.offsetWidth, popover.offsetHeight);
    setPos((prev) =>
      prev.left === next.left && prev.top === next.top && prev.placed ? prev : { left: next.left, top: next.top, placed: true },
    );
  };

  useLayoutEffect(() => {
    if (!open) {
      setPos((prev) => (prev.placed ? { ...prev, placed: false } : prev));
      return;
    }
    updatePosition();
    const popover = popoverRef.current;
    const ro = new ResizeObserver(updatePosition);
    if (popover) ro.observe(popover);
    const raf = window.requestAnimationFrame(updatePosition);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open || !restoreFocus.current) return;
    restoreFocus.current = false;
    restoreComposerTrigger(triggerRef.current);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      event.preventDefault();
      close(true);
    };
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      const inside =
        target instanceof Node &&
        (popoverRef.current?.contains(target) || triggerRef.current?.contains(target));
      if (!inside) return;
      if (event.key === "Escape") {
        if (popoverRef.current?.querySelector("[data-review-field-open]")) return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if (event.key !== "Tab") return;
      const root = popoverRef.current;
      if (!root) return;
      const items = [...root.querySelectorAll<HTMLElement>("button, input, select, textarea")].filter(
        (el) => !el.hasAttribute("disabled") && el.tabIndex >= 0,
      );
      if (!items.length) return;
      const current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const index = current ? items.indexOf(current) : -1;
      event.preventDefault();
      event.stopPropagation();
      const next = items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length];
      next?.focus({ preventScroll: true });
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !pos.placed) {
      if (!open) didFocus.current = false;
      return;
    }
    if (didFocus.current) return;
    didFocus.current = true;
    popoverRef.current?.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
  }, [open, pos.placed]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={reviewOn ? "composer-review-toggle is-on" : open ? "composer-review-toggle is-open" : "composer-review-toggle"}
        data-shortcut="toggleReview"
        data-composer-tool=""
        aria-pressed={reviewOn}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Review Window"
        title="Review Window"
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (open) {
            close(true);
            return;
          }
          const current = composerReview(reviewKey, accountId);
          if (!current.enabled && reviewReady(accountId, current)) {
            setComposerReview(reviewKey, accountId, { enabled: true });
          }
          setOpen(true);
        }}
      >
        <Users size={15} strokeWidth={1.75} aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              className="review-popover"
              data-z8l-menu=""
              role="dialog"
              aria-label="Review Window"
              style={{ left: pos.left, top: pos.top, visibility: pos.placed ? "visible" : "hidden" }}
            >
              <ReviewBar
                accountId={accountId}
                reviewKey={reviewKey}
                recipientEmails={recipientEmails}
                people={people}
              />
              <button
                type="button"
                className="review-popover-off"
                onClick={() => {
                  if (reviewOn) setComposerReview(reviewKey, accountId, { enabled: false });
                  close(true);
                }}
              >
                Cancel
              </button>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

export function ReviewBar({
  accountId,
  reviewKey,
  recipientEmails,
  people,
}: {
  accountId: string;
  reviewKey: string;
  recipientEmails: string[];
  people: Person[];
}) {
  const data = useReviewWindow();
  const review = data.composer[reviewKey] ?? composerReview(reviewKey, accountId);
  const settings = data.settings.find((item) => item.accountId === accountId) ?? settingsFor(accountId);
  const groups = data.groups.filter((group) => group.accountId === accountId);
  const group = groups.find((item) => item.id === review.groupId) ?? defaultGroup(accountId);
  const reviewers = resolveReviewers(group, review.extraEmails);
  const overlap = overlappingReviewers(reviewers, recipientEmails);
  const now = useNow();
  const sendAt = review.quietAccepted
    ? quietMoveOffer(computeSendAt(review.delay, now, settings.timeZone), settings.quietHours, settings.timeZone)?.moveTo ??
      computeSendAt(review.delay, now, settings.timeZone)
    : computeSendAt(review.delay, now, settings.timeZone);
  const offer = review.quietAccepted ? null : quietMoveOffer(sendAt, settings.quietHours, settings.timeZone);
  const acceptRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!offer) return;
    acceptRef.current?.focus();
  }, [offer?.moveTo.getTime()]);

  const onBarKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!eventMatchesShortcut(event, "reviewAcceptQuiet")) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
    if (!offer) return;
    event.preventDefault();
    acceptQuiet();
  };

  const acceptQuiet = () => {
    if (!offer) return;
    setComposerReview(reviewKey, accountId, { quietAccepted: true });
  };

  return (
    <div className="review-bar" onKeyDown={onBarKey}>
      <div className="review-bar-row">
        <ReviewFieldMenu
          label="Group"
          value={group?.id ?? ""}
          options={
            groups.length === 0
              ? [{ id: "", label: "No groups yet" }]
              : groups.map((item) => ({
                  id: item.id,
                  label: item.isDefault ? `${item.name} · default` : item.name,
                }))
          }
          onChange={(id) => updateComposerReview(reviewKey, accountId, { groupId: id || null })}
        />
        <ReviewFieldMenu
          label="Delay"
          value={String(review.delay)}
          options={delayChoices().map((choice) => ({ id: String(choice.id), label: choice.label }))}
          onChange={(id) =>
            updateComposerReview(reviewKey, accountId, {
              delay: parseDelay(id),
              quietAccepted: false,
            })
          }
        />
        <ReviewerAdd
          people={people}
          existing={reviewers}
          onAdd={(email) =>
            updateComposerReview(reviewKey, accountId, { extraEmails: uniqueEmails([...review.extraEmails, email]) })
          }
        />
      </div>
      {review.extraEmails.length > 0 ? (
        <div className="review-chips">
          {review.extraEmails.map((email) => (
            <button
              key={email}
              type="button"
              className="review-chip"
              onClick={() =>
                updateComposerReview(reviewKey, accountId, {
                  extraEmails: review.extraEmails.filter((item) => item !== email),
                })
              }
            >
              {email} <span aria-hidden>×</span>
              <span className="sr-only">Remove {email}</span>
            </button>
          ))}
        </div>
      ) : null}
      <p className="review-line">{scheduleLine(sendAt, settings.timeZone, now)}</p>
      {reviewers.length === 0 ? (
        <div className="review-note" role="status">
          <strong>No reviewers yet</strong>
          <span>Add a group in Settings, or add someone here. Review stays off until then.</span>
        </div>
      ) : null}
      {overlap.length > 0 ? (
        <p className="review-line is-warn">
          {overlap.join(", ")} {overlap.length === 1 ? "is" : "are"} also on the real email. They still get the preview.
        </p>
      ) : null}
      {offer ? (
        <div className="review-quiet">
          <p>
            Ends at {offer.endsLabel}. Move to {offer.moveLabel}?
          </p>
          <button ref={acceptRef} type="button" className="review-quiet-accept" onClick={acceptQuiet}>
            Move
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function ReviewFieldMenu({
  label,
  value,
  options,
  onChange,
  showLabel = true,
  className,
  navRow = false,
}: {
  label: string;
  value: string;
  options: { id: string; label: string; detail?: string; icon?: ReactNode }[];
  onChange: (id: string) => void;
  showLabel?: boolean;
  className?: string;
  /** Settings row marker so arrow keys can move between controls when the menu is closed. */
  navRow?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.id === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root) return;
      const items = [...root.querySelectorAll<HTMLButtonElement>("[data-review-option]")];
      const active = document.activeElement instanceof HTMLButtonElement ? items.indexOf(document.activeElement) : -1;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        root.querySelector<HTMLButtonElement>(".review-field-trigger")?.focus({ preventScroll: true });
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
      if (!root.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : event.key === "ArrowDown"
              ? active < 0
                ? 0
                : (active + 1) % items.length
              : active <= 0
                ? items.length - 1
                : active - 1;
      items[next]?.focus({ preventScroll: true });
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const selected =
      rootRef.current?.querySelector<HTMLButtonElement>('[data-review-option][aria-selected="true"]') ??
      rootRef.current?.querySelector<HTMLButtonElement>("[data-review-option]");
    selected?.focus({ preventScroll: true });
  }, [open]);

  return (
    <div
      className={className ? `review-field ${className}` : "review-field"}
      ref={rootRef}
      data-review-field-open={open ? "" : undefined}
    >
      {showLabel ? <span>{label}</span> : null}
      <button
        type="button"
        className="review-field-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        data-review-row={navRow ? "" : undefined}
        onClick={() => setOpen((currentOpen) => !currentOpen)}
        onKeyDown={(event) => {
          if (open) return;
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {current?.icon ? <span className="review-field-icon">{current.icon}</span> : null}
        <span>{current?.label ?? "—"}</span>
        <ChevronDown size={13} strokeWidth={1.75} aria-hidden />
      </button>
      {open ? (
        <div className="review-field-menu" role="listbox" aria-label={label}>
          {options.map((option) => {
            const selected = option.id === value;
            return (
              <button
                key={option.id || label}
                type="button"
                role="option"
                data-review-option=""
                aria-selected={selected}
                className={selected ? "is-checked" : ""}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                }}
              >
                {option.icon ? <span className="review-field-icon">{option.icon}</span> : null}
                {option.detail ? (
                  <span className="review-field-option-copy">
                    <span>{option.label}</span>
                    <em>{option.detail}</em>
                  </span>
                ) : (
                  <span>{option.label}</span>
                )}
                {selected ? <Check size={13} strokeWidth={2.25} aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function parseDelay(value: string): ReviewDelay {
  if (value === "tomorrow_9am" || value === "until_approved") return value;
  const minutes = Number(value);
  if (minutes === 15 || minutes === 60 || minutes === 180) return minutes;
  return 60;
}

function ReviewerAdd({
  people,
  existing,
  onAdd,
}: {
  people: Person[];
  existing: string[];
  onAdd: (email: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const taken = useMemo(() => new Set(existing.map(normalizeEmail)), [existing]);
  const matches = people
    .filter((person) => !taken.has(normalizeEmail(person.email)))
    .filter((person) => {
      const q = query.trim().toLowerCase();
      if (!q) return false;
      return person.email.toLowerCase().includes(q) || person.name.toLowerCase().includes(q);
    })
    .slice(0, 5);

  const commit = (email: string) => {
    const next = normalizeEmail(email);
    if (!next.includes("@")) return;
    onAdd(next);
    setQuery("");
    setActive(0);
  };

  return (
    <label className="review-field review-field-grow">
      <span>Also</span>
      <input
        aria-label="Add a reviewer"
        placeholder="Add reviewer"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!matches.length) return;
            event.preventDefault();
            const delta = event.key === "ArrowDown" ? 1 : -1;
            setActive((index) => (index + delta + matches.length) % matches.length);
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            const pick = matches[active];
            commit(pick?.email ?? query);
          }
        }}
      />
      {matches.length > 0 ? (
        <span className="review-suggest" role="listbox">
          {matches.map((person, index) => (
            <button
              key={person.email}
              type="button"
              role="option"
              aria-selected={index === active}
              className={index === active ? "is-active" : ""}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => commit(person.email)}
            >
              {person.name} · {person.email}
            </button>
          ))}
        </span>
      ) : null}
    </label>
  );
}

function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

export function useMinuteNow(): Date {
  return useNow();
}
