import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Clock3, Ellipsis, Pencil, Plus, Search, X } from "lucide-react";
import { Avatar } from "./Avatar";
import { handleSwitchRowClick } from "./SettingsGeneral";
import { settingsFindId } from "../settingsKeyboard";
import { initialsFrom } from "../person";
import type { Person, PersonColor } from "../types";
import {
  DEFAULT_GROUP_NAME,
  SUGGEST_REVIEW_FLAG,
  defaultDelayChoices,
  deleteReviewGroup,
  groupsFor,
  patchReviewSettings,
  renameReviewGroup,
  saveReviewGroup,
  setDefaultReviewGroup,
  settingsFor,
  uniqueEmails,
  useReviewWindow,
  zoneLabel,
  type QuietHours,
  type ReviewGroup,
} from "../reviewWindow";
import { parseMemberInput, quietHoursSummary } from "../reviewSettingsText";

const DAYS = [
  { short: "Sun", long: "Sunday" },
  { short: "Mon", long: "Monday" },
  { short: "Tue", long: "Tuesday" },
  { short: "Wed", long: "Wednesday" },
  { short: "Thu", long: "Thursday" },
  { short: "Fri", long: "Friday" },
  { short: "Sat", long: "Saturday" },
];

type Nested = (key: string, on: boolean) => void;

export function SettingsReview({ accountId, people }: { accountId: string; people: Person[] }) {
  const data = useReviewWindow();
  const settings = data.settings.find((item) => item.accountId === accountId) ?? settingsFor(accountId);
  const groups = data.groups.filter((group) => group.accountId === accountId);
  // Any open editor, menu, or picker owns Escape, so the Settings modal leaves it alone.
  const [nested, setNested] = useState<Record<string, true>>({});
  const markNested = useCallback<Nested>((key, on) => {
    setNested((prev) => {
      if (on === Boolean(prev[key])) return prev;
      const next = { ...prev };
      if (on) next[key] = true;
      else delete next[key];
      return next;
    });
  }, []);
  const editing = Object.keys(nested).length > 0;
  const [focusGroup, setFocusGroup] = useState<string | null>(null);

  const addGroup = () => {
    const id = crypto.randomUUID();
    const taken = new Set(groups.map((group) => group.name.toLowerCase()));
    let name = DEFAULT_GROUP_NAME;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${DEFAULT_GROUP_NAME} ${n}`;
    saveReviewGroup({ id, accountId, name, memberEmails: [], isDefault: groups.length === 0 });
    setFocusGroup(id);
  };

  return (
    <div className={editing ? "settings-general settings-review is-editing" : "settings-general settings-review"}>
      <header className="settings-header">
        <div>
          <h2>Review Window</h2>
        </div>
      </header>
      <div className="settings-body settings-general-body">
        <section className="general-settings-well" data-settings-find={settingsFindId("Reviewer groups")}>
          <div className="general-settings-section-head is-split">
            <div>
              <h3 className="general-settings-kicker">Reviewer groups</h3>
              <p className="general-settings-note">The default group is preselected in the composer</p>
            </div>
            {groups.length > 0 ? (
              <button type="button" className="ghost-chip rw-btn is-secondary" onClick={addGroup}>
                <Plus size={14} aria-hidden />
                Add group
              </button>
            ) : null}
          </div>
          {groups.length === 0 ? (
            <div className="rw-empty">
              <p className="rw-empty-title">No reviewer groups yet</p>
              <p className="general-settings-note">People who check your mail before it sends</p>
              <button type="button" className="primary-chip rw-btn is-primary" onClick={addGroup}>
                <Plus size={14} aria-hidden />
                Create a group
              </button>
            </div>
          ) : (
            <ul className="rw-groups" aria-label="Reviewer groups">
              {groups.map((group) => (
                <GroupCard
                  key={group.id}
                  group={group}
                  people={people}
                  onlyGroup={groups.length === 1}
                  autoRename={focusGroup === group.id}
                  onAutoRenameDone={() => setFocusGroup(null)}
                  nested={markNested}
                />
              ))}
            </ul>
          )}
        </section>

        <section className="general-settings-well" data-settings-find={settingsFindId("Default delay")}>
          <div className="general-settings-section-head is-split rw-row">
            <div>
              <h3 className="general-settings-kicker" id="rw-delay-label">
                Default delay
              </h3>
              <p className="general-settings-note">Used when Review Window is on</p>
            </div>
            <div className="pref-segment rw-segment" role="radiogroup" aria-labelledby="rw-delay-label">
              {defaultDelayChoices().map((choice) => {
                const on = settings.defaultDelay === choice.id;
                return (
                  <button
                    key={String(choice.id)}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    tabIndex={on ? 0 : -1}
                    className={on ? "is-active" : undefined}
                    onClick={() => patchReviewSettings(accountId, { defaultDelay: choice.id })}
                  >
                    {choice.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="general-settings-well" data-settings-find={settingsFindId("Notify me on Send early votes")}>
          <div
            className="general-settings-section-head is-split rw-row settings-switch-row"
            onClick={(event) => handleSwitchRowClick(event, settings.notifyOnVotes, (on) => patchReviewSettings(accountId, { notifyOnVotes: on }))}
          >
            <div>
              <h3 className="general-settings-kicker">Notify me on Send early votes</h3>
              <p className="general-settings-note">The vote that sends always notifies</p>
            </div>
            <button
              type="button"
              className={settings.notifyOnVotes ? "pref-switch is-on" : "pref-switch"}
              role="switch"
              aria-checked={settings.notifyOnVotes}
              aria-label="Notify me on Send early votes"
              onClick={() => patchReviewSettings(accountId, { notifyOnVotes: !settings.notifyOnVotes })}
            />
          </div>
        </section>

        <QuietHoursBlock
          quiet={settings.quietHours}
          timeZone={settings.timeZone}
          onQuiet={(quietHours) => patchReviewSettings(accountId, { quietHours })}
          onZone={(timeZone) => patchReviewSettings(accountId, { timeZone })}
          nested={markNested}
        />

        {SUGGEST_REVIEW_FLAG ? (
          <section className="general-settings-well">
            <div
              className="general-settings-section-head is-split rw-row settings-switch-row"
              onClick={(event) => handleSwitchRowClick(event, settings.suggestReview, (on) => patchReviewSettings(accountId, { suggestReview: on }))}
            >
              <div>
                <h3 className="general-settings-kicker">Suggest review</h3>
                <p className="general-settings-note">Suggest Review Window for large external sends</p>
              </div>
              <button
                type="button"
                className={settings.suggestReview ? "pref-switch is-on" : "pref-switch"}
                role="switch"
                aria-checked={settings.suggestReview}
                aria-label="Suggest review"
                onClick={() => patchReviewSettings(accountId, { suggestReview: !settings.suggestReview })}
              />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/* --------------------------------- groups -------------------------------- */

function GroupCard({
  group,
  people,
  onlyGroup,
  autoRename,
  onAutoRenameDone,
  nested,
}: {
  group: ReviewGroup;
  people: Person[];
  onlyGroup: boolean;
  autoRename: boolean;
  onAutoRenameDone: () => void;
  nested: Nested;
}) {
  const [renaming, setRenaming] = useState(autoRename);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (autoRename) onAutoRenameDone();
  }, [autoRename, onAutoRenameDone]);
  useEffect(() => {
    nested(`delete-${group.id}`, confirmDelete);
    return () => nested(`delete-${group.id}`, false);
  }, [confirmDelete, group.id, nested]);
  const byEmail = useMemo(() => new Map(people.map((person) => [person.email.toLowerCase(), person])), [people]);
  const count = group.memberEmails.length;

  return (
    <li className={group.isDefault ? "rw-group is-default" : "rw-group"} data-review-group={group.id}>
      <div className="rw-group-head">
        <GroupName
          group={group}
          editing={renaming}
          onEditing={(on) => setRenaming(on)}
          nested={nested}
        />
        {group.isDefault ? (
          <span className="rw-badge" title="Preselected in the composer">
            <Check size={12} aria-hidden />
            Default
          </span>
        ) : null}
        <span className="rw-group-count">
          {count === 0 ? "No members" : count === 1 ? "1 member" : `${count} members`}
        </span>
        <span className="rw-spacer" />
        {!group.isDefault ? (
          <button type="button" className="ghost-chip rw-btn is-quiet" onClick={() => setDefaultReviewGroup(group.id)}>
            Make default
          </button>
        ) : null}
        <GroupMenu
          triggerRef={menuButton}
          group={group}
          onlyGroup={onlyGroup}
          nested={nested}
          onRename={() => setRenaming(true)}
          onDelete={() => setConfirmDelete(true)}
        />
      </div>
      {confirmDelete ? (
        <div
          className="rw-confirm"
          role="alertdialog"
          aria-label={`Delete ${group.name}`}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setConfirmDelete(false);
              menuButton.current?.focus();
            }
          }}
        >
          <p>
            Delete <strong>{group.name}</strong>? Sends already in review keep their reviewers.
          </p>
          <div className="rw-confirm-actions">
            <button
              type="button"
              className="ghost-chip rw-btn is-secondary"
              autoFocus
              onClick={() => {
                setConfirmDelete(false);
                menuButton.current?.focus();
              }}
            >
              Keep
            </button>
            <button
              type="button"
              className="primary-chip rw-btn is-danger"
              onClick={() => {
                setConfirmDelete(false);
                deleteReviewGroup(group.id);
              }}
            >
              Delete group
            </button>
          </div>
        </div>
      ) : null}
      <ul className="rw-chips" aria-label={`Members of ${group.name}`}>
        {group.memberEmails.map((email) => {
          const person = byEmail.get(email) ?? personFor(email);
          const named = person.name && person.name.toLowerCase() !== email;
          return (
            <li key={email} className="rw-chip" title={email}>
              <Avatar person={person} size={18} title={named ? `${person.name} <${email}>` : email} />
              <span className="rw-chip-label">{named ? person.name : email}</span>
              <button
                type="button"
                className="rw-chip-x"
                aria-label={`Remove ${email}`}
                onClick={() => saveReviewGroup({ ...group, memberEmails: group.memberEmails.filter((item) => item !== email) })}
              >
                <X size={12} aria-hidden />
              </button>
            </li>
          );
        })}
        <li className="rw-add">
          <MemberInput group={group} people={people} nested={nested} />
        </li>
      </ul>
    </li>
  );
}

function GroupName({
  group,
  editing,
  onEditing,
  nested,
}: {
  group: ReviewGroup;
  editing: boolean;
  onEditing: (on: boolean) => void;
  nested: Nested;
}) {
  // The draft lives here until Enter or blur. Writing every keystroke to the store ran the name
  // through the save cleanup (trim, empty -> "Reviewers"), so spaces vanished and clearing it
  // snapped back. That is why the old field could not be renamed.
  const [draft, setDraft] = useState(group.name);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    nested(`rename-${group.id}`, editing);
    if (editing) {
      setDraft(group.name);
      window.requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.select();
      });
    } else if (refocus.current) {
      refocus.current = false;
      button.current?.focus();
    }
    return () => nested(`rename-${group.id}`, false);
  }, [editing]);

  const finish = (save: boolean, keepFocus: boolean) => {
    if (save) renameReviewGroup(group.id, draft);
    refocus.current = keepFocus;
    onEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={input}
        className="rw-name-input"
        aria-label="Group name"
        value={draft}
        maxLength={60}
        spellCheck={false}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => finish(true, false)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            finish(true, true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            finish(false, true);
          }
        }}
      />
    );
  }
  return (
    <button
      ref={button}
      type="button"
      className="rw-name"
      aria-label={`Rename ${group.name}`}
      title="Rename"
      onClick={() => onEditing(true)}
    >
      <span className="rw-name-text">{group.name}</span>
      <Pencil size={12} aria-hidden className="rw-name-pencil" />
    </button>
  );
}

function GroupMenu({
  triggerRef,
  group,
  onlyGroup,
  nested,
  onRename,
  onDelete,
}: {
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  group: ReviewGroup;
  onlyGroup: boolean;
  nested: Nested;
  onRename: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    nested(`menu-${group.id}`, open);
    if (!open) return;
    window.requestAnimationFrame(() => menuItems(menu.current)[0]?.focus());
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menu.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      nested(`menu-${group.id}`, false);
    };
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const items: { key: string; label: string; disabled?: boolean; hint?: string; danger?: boolean; run: () => void }[] = [
    { key: "rename", label: "Rename", run: onRename },
    ...(group.isDefault ? [] : [{ key: "default", label: "Make default", run: () => setDefaultReviewGroup(group.id) }]),
    {
      key: "delete",
      label: "Delete group…",
      danger: true,
      disabled: onlyGroup,
      hint: onlyGroup ? "Keep at least one group" : undefined,
      run: onDelete,
    },
  ];

  return (
    <span className="rw-menu-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="icon-btn rw-menu-btn"
        aria-label={`More for ${group.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Ellipsis size={15} aria-hidden />
      </button>
      {open ? (
        <div
          ref={menu}
          id={id}
          className="rw-menu"
          role="menu"
          aria-label={`${group.name} actions`}
          onKeyDown={(event) => {
            const list = menuItems(menu.current);
            const at = list.indexOf(document.activeElement as HTMLElement);
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              event.stopPropagation();
              const step = event.key === "ArrowDown" ? 1 : -1;
              list[(at + step + list.length) % list.length]?.focus();
            } else if (event.key === "Home" || event.key === "End") {
              event.preventDefault();
              event.stopPropagation();
              (event.key === "Home" ? list[0] : list[list.length - 1])?.focus();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close(true);
            } else if (event.key === "Tab") {
              close(false);
            } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.stopPropagation();
            }
          }}
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className={item.danger ? "rw-menu-item is-danger" : "rw-menu-item"}
              aria-disabled={item.disabled || undefined}
              tabIndex={-1}
              onClick={() => {
                if (item.disabled) return;
                setOpen(false);
                item.run();
              }}
            >
              <span>{item.label}</span>
              {item.hint ? <em>{item.hint}</em> : null}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

function menuItems(root: HTMLElement | null): HTMLElement[] {
  return root ? [...root.querySelectorAll<HTMLElement>("[role='menuitem']")] : [];
}

const COLORS: PersonColor[] = ["purple", "green", "yellow", "cyan", "pink", "blue", "orange", "red"];

function personFor(email: string): Person {
  const local = email.split("@")[0] ?? email;
  const words = local.replace(/[._+-]+/g, " ").trim();
  let hash = 0;
  for (const ch of email) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return { name: email, email, initials: initialsFrom(words || email), color: COLORS[hash % COLORS.length]! };
}

function MemberInput({ group, people, nested }: { group: ReviewGroup; people: Person[]; nested: Nested }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  const listId = useId();
  const errorId = useId();
  const query = value.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!query || /[\s,;]/.test(query)) return [];
    const taken = new Set(group.memberEmails);
    return people
      .filter((person) => person.email.includes("@") && !taken.has(person.email.toLowerCase()))
      .filter((person) => person.email.toLowerCase().includes(query) || person.name.toLowerCase().includes(query))
      .slice(0, 5);
  }, [query, people, group.memberEmails]);
  const open = focused && matches.length > 0;
  useEffect(() => {
    nested(`add-${group.id}`, open || Boolean(value));
    return () => nested(`add-${group.id}`, false);
  }, [open, Boolean(value)]);
  useEffect(() => setActive(matches.length ? 0 : -1), [matches.length, query]);

  const add = (emails: string[]) => {
    if (!emails.length) return;
    saveReviewGroup({ ...group, memberEmails: uniqueEmails([...group.memberEmails, ...emails]) });
  };
  const commit = (raw: string) => {
    const parsed = parseMemberInput(raw);
    add(parsed.emails);
    if (parsed.invalid.length) {
      setValue(parsed.invalid.join(", "));
      setError(
        parsed.invalid.length === 1
          ? `“${parsed.invalid[0]}” isn't an email address.`
          : `${parsed.invalid.length} entries aren't email addresses.`,
      );
    } else {
      setValue("");
      setError(null);
    }
  };
  const pick = (person: Person) => {
    add([person.email]);
    setValue("");
    setError(null);
  };

  return (
    <div className="rw-add-field">
      <input
        className={error ? "rw-add-input is-invalid" : "rw-add-input"}
        type="text"
        inputMode="email"
        autoComplete="off"
        spellCheck={false}
        placeholder={group.memberEmails.length ? "Add another…" : "Add people by email"}
        aria-label={`Add member to ${group.name}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          const parsed = parseMemberInput(value);
          if (parsed.emails.length && !parsed.invalid.length) commit(value);
        }}
        onChange={(event) => {
          const next = event.target.value;
          if (error) setError(null);
          // A typed comma or semicolon ends an address, like in the composer's To field.
          if (/[,;]$/.test(next) && next.slice(0, -1).trim()) {
            commit(next.slice(0, -1));
            return;
          }
          setValue(next);
        }}
        onPaste={(event: ReactClipboardEvent<HTMLInputElement>) => {
          const text = event.clipboardData.getData("text");
          if (!/[\s,;<]/.test(text.trim())) return;
          event.preventDefault();
          commit(`${value} ${text}`);
        }}
        onKeyDown={(event: ReactKeyboardEvent<HTMLInputElement>) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!open) return;
            event.preventDefault();
            event.stopPropagation();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((index) => (index + step + matches.length) % matches.length);
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            const typedEmail = parseMemberInput(value).emails.length > 0;
            if (open && active >= 0 && !typedEmail) pick(matches[active]!);
            else commit(value);
            return;
          }
          if (event.key === "Escape" && (value || open)) {
            event.preventDefault();
            event.stopPropagation();
            setValue("");
            setError(null);
          }
        }}
      />
      {open ? (
        <ul className="rw-suggest" role="listbox" id={listId} aria-label="Suggested people">
          {matches.map((person, index) => (
            <li
              key={person.email}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? "is-active" : undefined}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(person);
              }}
              onMouseEnter={() => setActive(index)}
            >
              <Avatar person={person} size={18} />
              <span className="rw-suggest-name">{person.name}</span>
              <span className="rw-suggest-email">{person.email}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="rw-add-error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------- quiet hours ------------------------------ */

function systemZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function QuietHoursBlock({
  quiet,
  timeZone,
  onQuiet,
  onZone,
  nested,
}: {
  quiet: QuietHours;
  timeZone: string;
  onQuiet: (quiet: QuietHours) => void;
  onZone: (zone: string) => void;
  nested: Nested;
}) {
  const zone = timeZone || systemZone();
  const summary = quietHoursSummary(quiet, zone);
  const warn = quiet.enabled && quiet.days.length === 0;
  return (
    <section className="general-settings-well" data-settings-find={settingsFindId("Quiet hours")}>
      <div
        className="general-settings-section-head is-split rw-row settings-switch-row"
        onClick={(event) => handleSwitchRowClick(event, quiet.enabled, (on) => onQuiet({ ...quiet, enabled: on }))}
      >
        <div>
          <h3 className="general-settings-kicker" id="rw-quiet-label">
            Quiet hours
          </h3>
          <p className="general-settings-note">Automatic sends wait outside these hours. Manual sends are never blocked.</p>
        </div>
        <button
          type="button"
          className={quiet.enabled ? "pref-switch is-on" : "pref-switch"}
          role="switch"
          aria-checked={quiet.enabled}
          aria-labelledby="rw-quiet-label"
          aria-controls="rw-quiet-panel"
          onClick={() => onQuiet({ ...quiet, enabled: !quiet.enabled })}
        />
      </div>
      {quiet.enabled ? (
        <div className="rw-quiet" id="rw-quiet-panel">
          <QuietRow label="Days" id="rw-days-label">
            <div className="rw-days" role="group" aria-labelledby="rw-days-label">
              {DAYS.map((day, index) => {
                const on = quiet.days.includes(index);
                return (
                  <button
                    key={day.short}
                    type="button"
                    className={on ? "rw-day is-on" : "rw-day"}
                    aria-pressed={on}
                    aria-label={day.long}
                    onClick={() =>
                      onQuiet({
                        ...quiet,
                        days: on ? quiet.days.filter((item) => item !== index) : [...quiet.days, index].sort((a, b) => a - b),
                      })
                    }
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
          </QuietRow>
          <QuietRow label="Hours" id="rw-hours-label">
            <div className="rw-hours" role="group" aria-labelledby="rw-hours-label">
              <input
                type="time"
                className="rw-time"
                aria-label="Allowed from"
                value={quiet.start}
                step={900}
                onChange={(event) => {
                  if (/^\d{2}:\d{2}$/.test(event.target.value)) onQuiet({ ...quiet, start: event.target.value });
                }}
              />
              <span className="rw-hours-to" aria-hidden>
                to
              </span>
              <input
                type="time"
                className="rw-time"
                aria-label="Allowed until"
                value={quiet.end}
                step={900}
                onChange={(event) => {
                  if (/^\d{2}:\d{2}$/.test(event.target.value)) onQuiet({ ...quiet, end: event.target.value });
                }}
              />
            </div>
          </QuietRow>
          <QuietRow label="Time zone" id="rw-zone-label">
            <ZonePicker value={zone} onChange={onZone} nested={nested} labelledBy="rw-zone-label" />
          </QuietRow>
        </div>
      ) : null}
      <p className={warn ? "rw-summary is-warn" : quiet.enabled ? "rw-summary is-on" : "rw-summary"} aria-live="polite">
        <Clock3 size={13} aria-hidden />
        <span>{summary}</span>
      </p>
    </section>
  );
}

function QuietRow({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="rw-quiet-row">
      <span className="rw-quiet-label" id={id}>
        {label}
      </span>
      <div className="rw-quiet-control">{children}</div>
    </div>
  );
}

let zoneCache: string[] | null = null;
function allZones(): string[] {
  if (zoneCache) return zoneCache;
  try {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
    zoneCache = intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    zoneCache = [];
  }
  if (!zoneCache.includes("UTC")) zoneCache = ["UTC", ...zoneCache];
  return zoneCache;
}

function ZonePicker({
  value,
  onChange,
  nested,
  labelledBy,
}: {
  value: string;
  onChange: (zone: string) => void;
  nested: Nested;
  labelledBy: string;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();
  const system = systemZone();
  const now = useMemo(() => new Date(), [open]);
  const options = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/\s+/g, "_");
    const zones = allZones();
    const hits = q
      ? zones.filter((zone) => zone.toLowerCase().includes(q) || zoneLabel(now, zone).toLowerCase() === q.replace(/_/g, ""))
      : [system, ...zones.filter((zone) => zone !== system)];
    return hits.slice(0, 60);
  }, [query, system, now]);
  useEffect(() => {
    nested("zone", open);
    if (!open) return;
    setQuery("");
    // Open upward when the scrolling pane has no room below the button.
    const rect = trigger.current?.getBoundingClientRect();
    const pane = trigger.current?.closest(".settings-pane, .settings-body")?.getBoundingClientRect();
    const bottom = pane ? pane.bottom : window.innerHeight;
    setUp(Boolean(rect && bottom - rect.bottom < 300 && rect.top - (pane?.top ?? 0) > 300));
    const current = Math.max(0, [system, ...allZones().filter((zone) => zone !== system)].indexOf(value));
    setActive(current < 60 ? current : 0);
    window.requestAnimationFrame(() => search.current?.focus());
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (pop.current?.contains(target) || trigger.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      nested("zone", false);
    };
  }, [open]);
  useEffect(() => {
    if (open) setActive(0);
  }, [query]);
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector(`#${CSS.escape(`${listId}-${active}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (zone: string) => {
    onChange(zone);
    setOpen(false);
    trigger.current?.focus();
  };
  const pretty = (zone: string) => zone.replace(/_/g, " ");

  return (
    <span className="rw-zone">
      <button
        ref={trigger}
        type="button"
        className="rw-zone-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${labelledBy} ${listId}-value`}
        onClick={() => setOpen((on) => !on)}
      >
        <span id={`${listId}-value`}>{pretty(value)}</span>
        <span className="rw-zone-abbr">{zoneLabel(new Date(), value)}</span>
        {value === system ? <span className="rw-zone-tag">System</span> : null}
        <ChevronDown size={14} aria-hidden />
      </button>
      {open ? (
        <div ref={pop} className={up ? "rw-zone-pop is-up" : "rw-zone-pop"}>
          <label className="rw-zone-search">
            <Search size={13} aria-hidden />
            <input
              ref={search}
              type="text"
              placeholder="Search time zones"
              aria-label="Search time zones"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
              value={query}
              spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!options.length) return;
                  const step = event.key === "ArrowDown" ? 1 : -1;
                  setActive((index) => (index + step + options.length) % options.length);
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  if (options[active]) choose(options[active]!);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setOpen(false);
                  trigger.current?.focus();
                } else if (event.key === "Tab") {
                  setOpen(false);
                }
              }}
            />
          </label>
          <ul className="rw-zone-list" role="listbox" id={listId} aria-label="Time zones">
            {options.length === 0 ? <li className="rw-zone-none">No matching time zone</li> : null}
            {options.map((zone, index) => (
              <li
                key={zone}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={zone === value}
                className={[index === active ? "is-active" : "", zone === value ? "is-current" : ""].filter(Boolean).join(" ") || undefined}
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(zone);
                }}
                onMouseEnter={() => setActive(index)}
              >
                <span className="rw-zone-name">{pretty(zone)}</span>
                {zone === system ? <span className="rw-zone-tag">System</span> : null}
                <span className="rw-zone-abbr">{zoneLabel(now, zone)}</span>
                {zone === value ? <Check size={13} aria-hidden /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </span>
  );
}

export function reviewGroupsEmpty(accountId: string): boolean {
  return groupsFor(accountId).length === 0;
}
