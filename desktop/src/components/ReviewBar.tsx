import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Person } from "../types";
import { eventMatchesShortcut } from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";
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
  setComposerReview,
  settingsFor,
  uniqueEmails,
  useReviewWindow,
  type ReviewDelay,
} from "../reviewWindow";

const ACCEPT: { key: "y" } = { key: "y" };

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
        <label className="review-field">
          <span>Group</span>
          <select
            aria-label="Reviewer group"
            value={group?.id ?? ""}
            onChange={(event) => setComposerReview(reviewKey, accountId, { groupId: event.target.value || null })}
          >
            {groups.length === 0 ? <option value="">No groups yet</option> : null}
            {groups.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.isDefault ? " · default" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="review-field">
          <span>Delay</span>
          <select
            aria-label="Review delay"
            value={String(review.delay)}
            onChange={(event) =>
              setComposerReview(reviewKey, accountId, {
                delay: parseDelay(event.target.value),
                quietAccepted: false,
              })
            }
          >
            {delayChoices().map((choice) => (
              <option key={String(choice.id)} value={String(choice.id)}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
        <ReviewerAdd
          people={people}
          existing={reviewers}
          onAdd={(email) =>
            setComposerReview(reviewKey, accountId, { extraEmails: uniqueEmails([...review.extraEmails, email]) })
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
                setComposerReview(reviewKey, accountId, {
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
        <p className="review-line is-warn">No reviewers yet. Add a group in Settings, or this send falls back to Send later.</p>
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
            <ShortcutKeys binding={ACCEPT} />
          </button>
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
