import { initialsFrom } from "../person";
import { personForEmail } from "../format";
import { isHubSpotLoggingBccEmail } from "../hubspotBccEmail";
import { actions, useAppSelector } from "../store";
import {
  threadStartCopy,
  threadStartHistory,
  threadStartOtherEmails,
} from "../threadStart";
import type { Conversation, Person } from "../types";
import { Avatar } from "./Avatar";

function fallbackPerson(email: string): Person {
  const local = email.split("@")[0] || email;
  return {
    name: local,
    email,
    initials: initialsFrom(local),
    color: "gray",
  };
}

export function ThreadStartHeader({
  conversation,
  selfEmails,
  onOpenProfile,
}: {
  conversation: Conversation;
  selfEmails: ReadonlySet<string>;
  onOpenProfile: (person: Person, opener: HTMLElement) => void;
}) {
  const peopleMap = useAppSelector((state) => state.people);
  const conversations = useAppSelector((state) => state.conversations);
  const emails = threadStartOtherEmails(conversation.participantEmails, selfEmails, isHubSpotLoggingBccEmail);
  const people = emails.map((email) => personForEmail(peopleMap, email) ?? fallbackPerson(email));
  const copy = threadStartCopy(people, threadStartHistory(conversation, conversations, selfEmails));
  if (!copy) return null;

  const open = (person: Person, opener: HTMLElement) => onOpenProfile(person, opener);

  return (
    <>
      <header className="thread-start">
        <div className="thread-start-identity">
          {copy.kind === "solo" ? (
            <span data-person-email={people[0]!.email}>
              <Avatar
                person={people[0]!}
                size={56}
                title={`Profile · ${people[0]!.name}`}
                onClick={(event) => open(people[0]!, event.currentTarget)}
              />
            </span>
          ) : (
            <span className="thread-start-stack">
              {people.slice(0, 3).map((person) => (
                <span key={person.email} data-person-email={person.email}>
                  <Avatar
                    person={person}
                    size={48}
                    title={`Profile · ${person.name}`}
                    onClick={(event) => open(person, event.currentTarget)}
                  />
                </span>
              ))}
            </span>
          )}
          <div className="thread-start-copy">
            <div className="thread-start-name">{copy.title}</div>
            {copy.meta ? <div className="thread-start-meta">{copy.meta}</div> : null}
            <div className="thread-start-history">
              {copy.historyLink ? (
                <button
                  type="button"
                  className="thread-start-earlier"
                  onClick={() => actions().searchGmail(`from:${people[0]!.email}`)}
                >
                  {copy.historyLead}
                </button>
              ) : (
                <span>{copy.historyLead}</span>
              )}
              {copy.lastOn ? <span>{` · last on ${copy.lastOn}`}</span> : null}
            </div>
          </div>
        </div>
        <div className="thread-start-rule" />
      </header>
      <div className="thread-start-fill" aria-hidden="true" />
    </>
  );
}
