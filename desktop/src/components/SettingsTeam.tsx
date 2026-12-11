import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { addTeamMember, removeTeamMember, useAppPrefs } from "../appPrefs";
import { initialsFrom } from "../person";
import { stepPersonItem } from "../personPopoverNav";
import type { AppState } from "../store";
import { domainOf, isValidEmail, normalizeEmail, workDomains } from "../teamAlignment";
import type { Person } from "../types";
import { Avatar } from "./Avatar";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState } from "./EmptyState";
import { GeneralSection } from "./SettingsGeneral";

const LIST = "team-people";

function rowKey(id: string) {
  return `${LIST}:${id}`;
}

export function SettingsTeam({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const paneRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const selfEmails = state.account ? [state.account.email] : [];
  const domains = workDomains(selfEmails);
  const pending = pendingDomainTeamEmails(state, prefs.teamEmails, domains);
  const people = prefs.teamEmails.map((email) => personFor(state, email));
  const ids = people.map((person) => person.email);
  const drafting = draft.trim().length > 0;

  const focusRow = (id: string | undefined) => {
    if (!id) return;
    setFocusedId(id);
    const row = rowRefs.current.get(rowKey(id));
    const target = row?.querySelector<HTMLElement>("[data-general-control='action']");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  const activateRow = (row: HTMLElement | null) => {
    const action = row?.querySelector<HTMLButtonElement>("[data-general-control='action']:not([disabled])");
    action?.click();
  };

  useEffect(() => {
    if (!drafting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !paneRef.current?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      setDraft("");
      setStatus("");
      queueMicrotask(() => inputRef.current?.focus({ preventScroll: true }));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drafting]);

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const inRow = target.closest<HTMLElement>("[data-general-id]");
    const inAdd = target.closest<HTMLElement>("[data-general-add]");
    const typing = Boolean(target.closest("input, textarea"));

    if ((event.key === "Backspace" || event.key === "Delete") && inRow && !typing) {
      event.preventDefault();
      event.stopPropagation();
      activateRow(inRow);
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && inRow && !typing && target.dataset.generalControl !== "action") {
      event.preventDefault();
      event.stopPropagation();
      activateRow(inRow);
      return;
    }

    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    if (!inRow && !inAdd) return;
    if (!ids.length) return;

    event.preventDefault();
    event.stopPropagation();

    if (!inRow) {
      focusRow(event.key === "ArrowUp" || event.key === "End" ? ids[ids.length - 1] : ids[0]);
      return;
    }

    const currentId = inRow.dataset.generalId ?? focusedId;
    const current = currentId ? ids.indexOf(currentId) : -1;
    focusRow(ids[stepPersonItem(ids.length, current, event.key)]);
  };

  const addDraft = () => {
    applyTeamResult(addTeamMember(draft, selfEmails), setDraft, setStatus);
  };

  return (
    <div
      ref={paneRef}
      className={drafting ? "settings-general is-editing" : "settings-general"}
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocusedId(null);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>Team members</h2>
          <p>Who sits on your side of a thread.</p>
        </div>
      </header>
      <div className="settings-body settings-general-body">
        <GeneralSection
          kicker="Team members"
          note="In a thread with people outside the team, teammates sit on the right with you. If the thread is only your team, only you stay on the right."
        >
          {people.length === 0 ? (
            <EmptyState
              title="No teammates yet"
              detail="Add an email below. Work-domain people can be added in bulk."
              art={<EmptyIllustration name="teammates" />}
            />
          ) : (
            <ul className="general-list general-people">
              {people.map((person) => (
                <TeamRow
                  key={person.email}
                  id={person.email}
                  selected={focusedId === person.email}
                  rowRefs={rowRefs}
                  onFocus={() => setFocusedId(person.email)}
                  onAction={() => removeTeamMember(person.email)}
                >
                  <Avatar person={person} size={28} />
                  <div className="general-person-meta">
                    <strong>{person.name}</strong>
                    <span>{person.email}</span>
                  </div>
                </TeamRow>
              ))}
            </ul>
          )}
          <div className="pref-add-row general-add-row" data-general-add={LIST}>
            <input
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  addDraft();
                }
              }}
              placeholder="name@company.com"
              aria-label="Add team member"
              spellCheck={false}
            />
            <button className="ghost-chip pref-add-action" type="button" disabled={!isValidEmail(draft)} onClick={addDraft}>
              Add
            </button>
          </div>
          {domains.length > 0 ? (
            <button
              className="ghost-chip pref-action"
              type="button"
              disabled={pending.length === 0}
              onClick={() => {
                let added = 0;
                for (const email of pending) {
                  if (addTeamMember(email, selfEmails) === "added") added += 1;
                }
                const list = domains.join(", ");
                setStatus(
                  added === 0
                    ? `Everyone on ${list} is already on the team.`
                    : added === 1
                      ? `Added 1 person from ${list}.`
                      : `Added ${added} people from ${list}.`,
                );
              }}
            >
              {pending.length === 0
                ? `Add everyone from ${domains.join(", ")}`
                : pending.length === 1
                  ? `Add 1 person from ${domains.join(", ")}`
                  : `Add ${pending.length} people from ${domains.join(", ")}`}
            </button>
          ) : (
            <p className="general-settings-status">
              Sign in with a work email to auto-add people on your domain. Gmail and other public inboxes are skipped.
            </p>
          )}
          {status ? <p className="general-settings-status">{status}</p> : null}
        </GeneralSection>
      </div>
    </div>
  );
}

function TeamRow({
  id,
  selected,
  rowRefs,
  onFocus,
  onAction,
  children,
}: {
  id: string;
  selected: boolean;
  rowRefs: MutableRefObject<Map<string, HTMLLIElement>>;
  onFocus: () => void;
  onAction: () => void;
  children: ReactNode;
}) {
  const key = rowKey(id);
  return (
    <li
      className={selected ? "general-list-row is-selected" : "general-list-row"}
      data-general-list={LIST}
      data-general-id={id}
      ref={(el) => {
        if (el) rowRefs.current.set(key, el);
        else rowRefs.current.delete(key);
      }}
    >
      {children}
      <button className="ghost-chip general-row-action" type="button" data-general-control="action" onFocus={onFocus} onClick={onAction}>
        Remove
      </button>
    </li>
  );
}

function applyTeamResult(
  result: "added" | "self" | "invalid" | "exists",
  setDraft: (value: string) => void,
  setStatus: (value: string) => void,
) {
  if (result === "added" || result === "exists") {
    setDraft("");
    setStatus("");
    return;
  }
  if (result === "self") setStatus("That's one of your own accounts.");
  else setStatus("Enter a full email address.");
}

function pendingDomainTeamEmails(state: AppState, teamEmails: string[], domains: string[]): string[] {
  if (domains.length === 0) return [];
  const domainSet = new Set(domains);
  const selves = new Set(state.account ? [normalizeEmail(state.account.email)] : []);
  const team = new Set(teamEmails.map(normalizeEmail));
  return Object.keys(state.people)
    .map(normalizeEmail)
    .filter((email) => {
      const domain = domainOf(email);
      if (!domain || !domainSet.has(domain) || selves.has(email) || team.has(email)) return false;
      return true;
    })
    .sort();
}

function personFor(state: AppState, email: string): Person {
  const key = normalizeEmail(email);
  const found = state.people[key] ?? state.people[email];
  if (found) return found;
  return {
    name: email,
    email,
    initials: initialsFrom(email),
    color: "gray",
  };
}
