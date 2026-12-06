import { useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ReviewFieldMenu } from "./ReviewBar";
import { settingsFindId } from "../settingsKeyboard";
import type { Person } from "../types";
import {
  SUGGEST_REVIEW_FLAG,
  defaultDelayChoices,
  deleteReviewGroup,
  groupsFor,
  patchReviewSettings,
  saveReviewGroup,
  settingsFor,
  uniqueEmails,
  useReviewWindow,
  type QuietHours,
  type ReviewGroup,
} from "../reviewWindow";

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function SettingsReview({ accountId, people }: { accountId: string; people: Person[] }) {
  const data = useReviewWindow();
  const settings = data.settings.find((item) => item.accountId === accountId) ?? settingsFor(accountId);
  const groups = data.groups.filter((group) => group.accountId === accountId);
  const [memberDraft, setMemberDraft] = useState<Record<string, string>>({});

  const onKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target || target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA") return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-review-row]")];
    const index = rows.indexOf(target.closest<HTMLElement>("[data-review-row]") ?? target);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? Math.min(rows.length - 1, index + 1) : Math.max(0, index - 1);
    rows[next]?.focus();
  };

  return (
    <div className="settings-general settings-review" onKeyDown={onKey}>
      <header className="settings-header">
        <div>
          <h2>Review Window</h2>
          <p>Reviewer groups, the default delay, and when mail is allowed to send.</p>
        </div>
      </header>
      <div className="settings-body settings-general-body">
        <section className="general-settings-well" data-settings-find={settingsFindId("Reviewer groups")}>
          <div className="general-settings-section-head">
            <div>
              <h3 className="general-settings-kicker">Reviewer groups</h3>
              <p className="general-settings-note">One group is the default. Members are email addresses.</p>
            </div>
          </div>
          {groups.length === 0 ? (
            <p className="general-settings-note">No groups yet.</p>
          ) : (
            groups.map((group) => (
              <GroupRow
                key={group.id}
                group={group}
                people={people}
                draft={memberDraft[group.id] ?? ""}
                onDraft={(value) => setMemberDraft((prev) => ({ ...prev, [group.id]: value }))}
                onCommit={() => {
                  const email = (memberDraft[group.id] ?? "").trim();
                  if (!email.includes("@")) return;
                  saveReviewGroup({ ...group, memberEmails: uniqueEmails([...group.memberEmails, email]) });
                  setMemberDraft((prev) => ({ ...prev, [group.id]: "" }));
                }}
              />
            ))
          )}
          <button
            type="button"
            className="ghost-chip pref-action"
            data-review-row=""
            onClick={() =>
              saveReviewGroup({
                id: crypto.randomUUID(),
                accountId,
                name: "Reviewers",
                memberEmails: [],
                isDefault: groups.length === 0,
              })
            }
          >
            Add group
          </button>
        </section>

        <section className="general-settings-well" data-settings-find={settingsFindId("Default delay")}>
          <div className="general-settings-section-head">
            <div>
              <h3 className="general-settings-kicker">Default delay</h3>
              <p className="general-settings-note">Used when you turn Review Window on. Tomorrow 9am stays a one-off in the composer.</p>
            </div>
          </div>
          <ReviewFieldMenu
            className="is-settings"
            label="Default review delay"
            showLabel={false}
            navRow
            value={String(settings.defaultDelay)}
            options={defaultDelayChoices().map((choice) => ({ id: String(choice.id), label: choice.label }))}
            onChange={(id) => {
              const parsed = id === "until_approved" ? id : Number(id);
              if (parsed === 15 || parsed === 60 || parsed === 180 || parsed === "until_approved") {
                patchReviewSettings(accountId, { defaultDelay: parsed });
              }
            }}
          />
        </section>

        <section className="general-settings-well" data-settings-find={settingsFindId("Notify me on Send early votes")}>
          <div className="general-settings-section-head is-split">
            <div>
              <h3 className="general-settings-kicker">Notify me on Send early votes</h3>
              <p className="general-settings-note">Off by default. The vote that sends the email always notifies.</p>
            </div>
            <button
              type="button"
              className={settings.notifyOnVotes ? "pref-switch is-on" : "pref-switch"}
              role="switch"
              aria-checked={settings.notifyOnVotes}
              aria-label="Notify me on Send early votes"
              data-review-row=""
              onClick={() => patchReviewSettings(accountId, { notifyOnVotes: !settings.notifyOnVotes })}
            />
          </div>
        </section>

        <QuietHoursBlock
          quiet={settings.quietHours}
          timeZone={settings.timeZone}
          onQuiet={(quietHours) => patchReviewSettings(accountId, { quietHours })}
          onZone={(timeZone) => patchReviewSettings(accountId, { timeZone })}
        />

        {SUGGEST_REVIEW_FLAG ? (
          <section className="general-settings-well">
            <div className="general-settings-section-head is-split">
              <div>
                <h3 className="general-settings-kicker">Suggest review</h3>
                <p className="general-settings-note">Suggest Review Window for large external sends. Off until you turn it on.</p>
              </div>
              <button
                type="button"
                className={settings.suggestReview ? "pref-switch is-on" : "pref-switch"}
                role="switch"
                aria-checked={settings.suggestReview}
                data-review-row=""
                onClick={() => patchReviewSettings(accountId, { suggestReview: !settings.suggestReview })}
              />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function GroupRow({
  group,
  people,
  draft,
  onDraft,
  onCommit,
}: {
  group: ReviewGroup;
  people: Person[];
  draft: string;
  onDraft: (value: string) => void;
  onCommit: () => void;
}) {
  const matches = people
    .filter((person) => !group.memberEmails.includes(person.email.toLowerCase()))
    .filter((person) => {
      const q = draft.trim().toLowerCase();
      return q && (person.email.includes(q) || person.name.toLowerCase().includes(q));
    })
    .slice(0, 4);

  return (
    <div className="review-group" data-review-row="" tabIndex={0}>
      <div className="review-group-head">
        <input
          aria-label={`Rename ${group.name}`}
          value={group.name}
          onChange={(event) => saveReviewGroup({ ...group, name: event.target.value })}
        />
        <button type="button" onClick={() => saveReviewGroup({ ...group, isDefault: true })} disabled={group.isDefault}>
          {group.isDefault ? "Default" : "Make default"}
        </button>
        <button type="button" onClick={() => deleteReviewGroup(group.id)}>
          Delete
        </button>
      </div>
      <ul className="review-member-list">
        {group.memberEmails.map((email) => (
          <li key={email}>
            <span>{email}</span>
            <button
              type="button"
              onClick={() =>
                saveReviewGroup({ ...group, memberEmails: group.memberEmails.filter((item) => item !== email) })
              }
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <input
        aria-label={`Add member to ${group.name}`}
        placeholder="Add member by email"
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (matches[0] && draft.includes("@") === false) {
              saveReviewGroup({ ...group, memberEmails: uniqueEmails([...group.memberEmails, matches[0].email]) });
              onDraft("");
              return;
            }
            onCommit();
          }
        }}
      />
      {matches.length > 0 ? (
        <div className="review-suggest">
          {matches.map((person) => (
            <button
              key={person.email}
              type="button"
              onClick={() => {
                saveReviewGroup({ ...group, memberEmails: uniqueEmails([...group.memberEmails, person.email]) });
                onDraft("");
              }}
            >
              {person.name} · {person.email}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function QuietHoursBlock({
  quiet,
  timeZone,
  onQuiet,
  onZone,
}: {
  quiet: QuietHours;
  timeZone: string;
  onQuiet: (quiet: QuietHours) => void;
  onZone: (zone: string) => void;
}) {
  return (
    <section className="general-settings-well" data-settings-find={settingsFindId("Quiet hours")}>
      <div className="general-settings-section-head is-split">
        <div>
          <h3 className="general-settings-kicker">Quiet hours</h3>
          <p className="general-settings-note">
            When this is on, automatic sends wait for the allowed window. Suggested: weekdays 8:00 to 18:00.
          </p>
        </div>
        <button
          type="button"
          className={quiet.enabled ? "pref-switch is-on" : "pref-switch"}
          role="switch"
          aria-checked={quiet.enabled}
          aria-label="Quiet hours"
          data-review-row=""
          onClick={() => onQuiet({ ...quiet, enabled: !quiet.enabled })}
        />
      </div>
      <div className="review-days">
        {DAY_LABELS.map((label, day) => {
          const on = quiet.days.includes(day);
          return (
            <button
              key={label}
              type="button"
              className={on ? "review-day is-on" : "review-day"}
              aria-pressed={on}
              data-review-row=""
              onClick={() =>
                onQuiet({
                  ...quiet,
                  days: on ? quiet.days.filter((item) => item !== day) : [...quiet.days, day].sort(),
                })
              }
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="review-bar-row">
        <label className="review-field">
          <span>Start</span>
          <input
            aria-label="Quiet hours start"
            value={quiet.start}
            onChange={(event) => onQuiet({ ...quiet, start: event.target.value })}
          />
        </label>
        <label className="review-field">
          <span>End</span>
          <input
            aria-label="Quiet hours end"
            value={quiet.end}
            onChange={(event) => onQuiet({ ...quiet, end: event.target.value })}
          />
        </label>
        <label className="review-field review-field-grow">
          <span>Time zone</span>
          <input aria-label="Time zone" value={timeZone} onChange={(event) => onZone(event.target.value)} />
        </label>
      </div>
    </section>
  );
}

export function reviewGroupsEmpty(accountId: string): boolean {
  return groupsFor(accountId).length === 0;
}
