import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Globe, MoreHorizontal, Pencil, Search } from "lucide-react";
import {
  applyContactOverride,
  getContactOverrides,
  setContactOverride,
  useContactOverrides,
} from "../contactOverrides";
import { draftFromPerson, overrideFromDraft, type ContactEditDraft } from "../contactEditDraft";
import { getContactNote, setContactNote, useContactNotes } from "../contactNotes";
import {
  contactHistoryFromState,
  contactLinks,
  monthYearLabel,
  relativeDayLabel,
  typicalReplyLabel,
} from "../contactPageData";
import {
  desktopAPI,
  type ContactHistory,
  type CrmEmail,
  type GoHighLevelContact,
  type HubSpotRecord,
} from "../desktopApi";
import { useHubSpot } from "../hubspotStore";
import { refreshGoHighLevelStatus, useGoHighLevel } from "../gohighlevelStore";
import { addMutedSender, isSenderMuted, removeMutedSender, useAppPrefs } from "../appPrefs";
import { selfEmailSet } from "../person";
import { actions, detectedPerson, getState, useAppPick } from "../store";
import { normalizeEmail } from "../teamAlignment";
import type { Person } from "../types";
import { AttachmentView } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { ContactEditForm } from "./PersonProfilePopover";
import { RawHtmlViewer } from "./lazyViews";

const HISTORY_PAGE = 8;
const FILES_PAGE = 6;

/**
 * Full contact page in place of the thread pane: history, files, links, and
 * private local notes for one person. Everything derives from the local mail
 * cache (main-process fold over SQLite, renderer fold as fallback).
 */
export function ContactPage({ email }: { email: string }) {
  const state = useAppPick(["people", "conversations", "messages", "account", "google"]);
  const overrides = useContactOverrides();
  const notes = useContactNotes();
  const prefs = useAppPrefs();
  const hubspot = useHubSpot();
  const gohighlevel = useGoHighLevel();
  const [history, setHistory] = useState<ContactHistory | null>(null);
  const [query, setQuery] = useState("");
  const [showAllThreads, setShowAllThreads] = useState(false);
  const [showAllFiles, setShowAllFiles] = useState(false);
  const [draft, setDraft] = useState<ContactEditDraft | null>(null);
  const [hubspotRecords, setHubspotRecords] = useState<HubSpotRecord[]>([]);
  const [gohighlevelContacts, setGoHighLevelContacts] = useState<GoHighLevelContact[]>([]);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLElement>(null);

  const base: Person =
    detectedPerson(email) ??
    state.people[email] ?? { name: email, email, initials: "?", color: "gray" as const };
  const person = applyContactOverride(base, overrides[email]);
  const role = [person.title, person.company].filter(Boolean).join(" · ");
  const contactLine = [
    person.displayEmail ?? person.email,
    person.phone,
    person.address,
  ]
    .filter(Boolean)
    .join(" · ");
  const exactMuted = prefs.mutedSenders.includes(normalizeEmail(email));
  const senderMuted = isSenderMuted(email);
  const links = useMemo(() => contactLinks(person), [person]);
  const note = notes[email];

  useEffect(() => {
    let cancelled = false;
    setHistory(null);
    setQuery("");
    setShowAllThreads(false);
    setShowAllFiles(false);
    setDraft(null);
    const fallback = () => {
      const current = getState();
      return contactHistoryFromState({
        email,
        selfEmails: [...selfEmailSet(current.account, current.google?.email)],
        conversations: current.conversations,
        messages: current.messages,
      });
    };
    const api = desktopAPI();
    if (api?.contactHistory) {
      api
        .contactHistory(email)
        .then((result) => {
          if (!cancelled) setHistory(result);
        })
        .catch(() => {
          if (!cancelled) setHistory(fallback());
        });
    } else {
      setHistory(fallback());
    }
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      cancelled = true;
    };
  }, [email]);

  useEffect(() => {
    if (!hubspot.apiConfigured) {
      setHubspotRecords([]);
      return;
    }
    let cancelled = false;
    desktopAPI()
      ?.hubspotSuggest?.([email])
      .then((records) => {
        if (!cancelled) setHubspotRecords(records ?? []);
      })
      .catch(() => {
        if (!cancelled) setHubspotRecords([]);
      });
    return () => {
      cancelled = true;
    };
  }, [email, hubspot.apiConfigured]);

  useEffect(() => {
    void refreshGoHighLevelStatus();
  }, []);

  useEffect(() => {
    if (!gohighlevel.configured) {
      setGoHighLevelContacts([]);
      return;
    }
    let cancelled = false;
    desktopAPI()
      ?.gohighlevelLookup?.([email])
      .then((contacts) => {
        if (!cancelled) setGoHighLevelContacts(contacts ?? []);
      })
      .catch(() => {
        if (!cancelled) setGoHighLevelContacts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [email, gohighlevel.configured]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      // Typing in search/notes/edit: first Esc leaves the field, second closes the page.
      if (target && rootRef.current?.contains(target) && /^(INPUT|TEXTAREA)$/.test(target.tagName)) {
        target.blur();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      actions().closeContactPage();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const threads = useMemo(() => {
    const all = history?.threads ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return all;
    return all.filter(
      (thread) =>
        thread.subject.toLowerCase().includes(needle) || thread.preview.toLowerCase().includes(needle),
    );
  }, [history, query]);
  const shownThreads = showAllThreads ? threads : threads.slice(0, HISTORY_PAGE);
  const files = history?.files ?? [];
  const shownFiles = showAllFiles ? files : files.slice(0, FILES_PAGE);
  const stats = history?.stats;

  const toggleMute = () => {
    if (exactMuted) removeMutedSender(normalizeEmail(email));
    else addMutedSender(email);
  };

  const startEdit = () => {
    setDraft(draftFromPerson(person));
    window.requestAnimationFrame(() => firstFieldRef.current?.focus({ preventScroll: true }));
  };

  const saveEdit = () => {
    if (!draft) return;
    const detected = detectedPerson(email) ?? base;
    const previous = getContactOverrides()[email];
    setContactOverride(email, overrideFromDraft(draft, draftFromPerson(detected), previous, email));
    setDraft(null);
  };

  return (
    <section
      ref={rootRef}
      className="thread-pane contact-page"
      aria-label={`Contact page for ${person.name}`}
      tabIndex={-1}
    >
      <div className="contact-page-scroll">
        <button type="button" className="contact-page-back" onClick={() => actions().closeContactPage()}>
          <ArrowLeft size={13} strokeWidth={2} aria-hidden />
          Back
        </button>

        <header className="contact-page-head">
          <Avatar person={person} size={56} />
          <div className="contact-page-meta">
            <h1>{person.name}</h1>
            {role ? <p className="contact-page-role">{role}</p> : null}
            <p className="contact-page-line">{contactLine}</p>
          </div>
          <div className="contact-page-actions">
            <button
              type="button"
              className="contact-page-new"
              onClick={() =>
                actions().beginCompose({
                  to: person.displayEmail ?? person.email,
                  toEmails: [person.displayEmail ?? person.email],
                })
              }
            >
              New email
            </button>
            <button type="button" className="contact-page-action" onClick={startEdit}>
              <Pencil size={13} strokeWidth={1.9} aria-hidden />
              Edit
            </button>
            <button
              type="button"
              className={["contact-page-action", exactMuted ? "is-on" : ""].filter(Boolean).join(" ")}
              disabled={senderMuted && !exactMuted}
              title={senderMuted && !exactMuted ? "Muted by a domain rule in Settings" : undefined}
              onClick={toggleMute}
            >
              {exactMuted ? "Unmute" : "Mute"}
            </button>
            <button
              type="button"
              className="contact-page-action is-icon"
              aria-label="More actions"
              title="More actions"
              onClick={() => actions().closeContactPage()}
            >
              <MoreHorizontal size={15} strokeWidth={1.9} aria-hidden />
            </button>
          </div>
        </header>

        {draft ? (
          <div className="contact-page-edit">
            <ContactEditForm
              draft={draft}
              onChange={setDraft}
              onSave={saveEdit}
              onCancel={() => setDraft(null)}
              firstFieldRef={firstFieldRef}
            />
          </div>
        ) : null}

        <div className="contact-page-stats" aria-label="Contact stats">
          <Stat value={stats ? String(stats.threadCount) : "…"} label="threads" />
          <Stat value={stats ? String(stats.fileCount) : "…"} label="files shared" />
          <Stat value={stats ? monthYearLabel(stats.firstContactAt) : "…"} label="first contact" />
          <Stat value={stats ? relativeDayLabel(stats.lastAt) : "…"} label="last emailed" />
          <Stat value={stats ? typicalReplyLabel(stats.typicalReplyHours) : "…"} label="typical reply" />
        </div>

        <div className="contact-page-columns">
          <section className="contact-page-history" aria-label="Thread history">
            <div className="contact-page-section-head">
              <span className="person-popover-kicker">History</span>
              <label className="contact-page-search">
                <Search size={12} strokeWidth={2} aria-hidden />
                <input
                  type="search"
                  value={query}
                  placeholder="Search threads…"
                  aria-label="Search threads with this contact"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
            </div>
            {history === null ? (
              <p className="contact-page-empty">Loading history…</p>
            ) : shownThreads.length === 0 ? (
              <p className="contact-page-empty">
                {query.trim() ? "No threads match that search." : "No mail with this contact yet."}
              </p>
            ) : (
              <ul className="contact-page-threads">
                {shownThreads.map((thread) => (
                  <li key={thread.conversationID}>
                    <button
                      type="button"
                      className="contact-page-thread"
                      onClick={() => actions().openConversation(thread.conversationID)}
                    >
                      <span className="contact-page-thread-main">
                        <span className="contact-page-thread-subject">{thread.subject}</span>
                        {thread.preview ? (
                          <span className="contact-page-thread-preview">“{thread.preview}”</span>
                        ) : null}
                      </span>
                      <span className="contact-page-thread-meta">
                        {relativeDayLabel(thread.lastAt)} · {thread.messageCount}{" "}
                        {thread.messageCount === 1 ? "msg" : "msgs"}
                        {thread.unread ? <span className="contact-page-unread" aria-label="Unread" /> : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {threads.length > HISTORY_PAGE ? (
              <button
                type="button"
                className="contact-page-more"
                onClick={() => setShowAllThreads((value) => !value)}
              >
                {showAllThreads ? "Show fewer" : `Show all ${threads.length} threads →`}
              </button>
            ) : null}
          </section>

          <div className="contact-page-side">
            {files.length > 0 ? (
              <section aria-label="Files shared">
                <span className="person-popover-kicker">Files</span>
                <div className="contact-page-files">
                  {shownFiles.map(({ attachment, message, copies }) => (
                    <AttachmentView
                      key={attachment.id}
                      attachment={attachment}
                      message={message}
                      copies={copies}
                      layout="rail"
                    />
                  ))}
                </div>
                {files.length > FILES_PAGE ? (
                  <button
                    type="button"
                    className="contact-page-more"
                    onClick={() => setShowAllFiles((value) => !value)}
                  >
                    {showAllFiles ? "Show fewer" : `Show all ${files.length} files →`}
                  </button>
                ) : null}
              </section>
            ) : null}

            {links.length > 0 || hubspotRecords.length > 0 || gohighlevelContacts.length > 0 ? (
              <section aria-label="Links">
                <span className="person-popover-kicker">Links</span>
                <div className="contact-page-links">
                  {links.map((link) => (
                    <a key={link.href} className="contact-page-link" href={link.href}>
                      <span className="contact-page-link-badge" aria-hidden>
                        {link.kind === "linkedin" ? "in" : link.kind === "x" ? "𝕏" : <Globe size={11} />}
                      </span>
                      <span>{link.label}</span>
                    </a>
                  ))}
                  {gohighlevelContacts.map((contact) => (
                    <span key={contact.id} className="contact-page-link is-static">
                      <span className="contact-page-link-badge is-gohighlevel" aria-hidden>
                        GoHighLevel
                      </span>
                      <span>
                        Contact · {contact.name}
                        {contact.tags.length ? ` · ${contact.tags.join(", ")}` : ""}
                      </span>
                    </span>
                  ))}
                  {hubspotRecords.map((record) => (
                    <span key={`${record.kind}:${record.id}`} className="contact-page-link is-static">
                      <span className="contact-page-link-badge is-hubspot" aria-hidden>
                        HubSpot
                      </span>
                      <span>
                        {record.kind === "contact" ? "Contact" : record.kind === "company" ? "Company" : "Deal"} ·{" "}
                        {record.name}
                      </span>
                    </span>
                  ))}
                </div>
              </section>
            ) : null}

            <NotesCard email={email} note={note} />
          </div>
        </div>

        {(hubspot.historyEnabled && hubspot.apiConfigured) ||
        (gohighlevel.historyEnabled && gohighlevel.configured) ? (
          <CrmHistoryCard
            email={email}
            hubspotOn={hubspot.historyEnabled && hubspot.apiConfigured}
            gohighlevelOn={gohighlevel.historyEnabled && gohighlevel.configured}
          />
        ) : null}
      </div>
    </section>
  );
}

type CrmHistoryState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; emails: CrmEmail[]; errors: string[] };

/**
 * Read-only CRM email history (HubSpot / GoHighLevel), fetched only when the
 * user asks. Nothing here is cached, indexed, or replyable — it is a viewer
 * onto the CRM, badged by source.
 */
function CrmHistoryCard({
  email,
  hubspotOn,
  gohighlevelOn,
}: {
  email: string;
  hubspotOn: boolean;
  gohighlevelOn: boolean;
}) {
  const [state, setState] = useState<CrmHistoryState>({ status: "idle" });
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    setState({ status: "idle" });
    setOpenId(null);
  }, [email]);

  const load = async () => {
    setState({ status: "loading" });
    const api = desktopAPI();
    const jobs: Promise<{ emails: CrmEmail[]; error?: string }>[] = [];
    if (hubspotOn && api?.hubspotEmailHistory) {
      jobs.push(
        api
          .hubspotEmailHistory(email)
          .then((emails) => ({ emails }))
          .catch((err: unknown) => ({
            emails: [],
            error: `HubSpot: ${err instanceof Error ? err.message : "could not load history"}`,
          })),
      );
    }
    if (gohighlevelOn && api?.gohighlevelEmailHistory) {
      jobs.push(
        api
          .gohighlevelEmailHistory(email)
          .then((emails) => ({ emails }))
          .catch((err: unknown) => ({
            emails: [],
            error: `GoHighLevel: ${err instanceof Error ? err.message : "could not load history"}`,
          })),
      );
    }
    const results = await Promise.all(jobs);
    const emails = results
      .flatMap((result) => result.emails)
      .sort((a, b) => b.timestamp - a.timestamp);
    const errors = results.map((result) => result.error).filter(Boolean) as string[];
    setState({ status: "done", emails, errors });
  };

  return (
    <section className="contact-page-crm" aria-label="CRM email history">
      <div className="contact-page-section-head">
        <span className="person-popover-kicker">CRM email history</span>
        <span className="contact-page-notes-scope">read-only · fetched on demand, never stored</span>
      </div>
      {state.status === "idle" ? (
        <button type="button" className="contact-page-action" onClick={() => void load()}>
          Load {[hubspotOn ? "HubSpot" : null, gohighlevelOn ? "GoHighLevel" : null]
            .filter(Boolean)
            .join(" + ")}{" "}
          history
        </button>
      ) : state.status === "loading" ? (
        <p className="contact-page-empty">Loading CRM history…</p>
      ) : (
        <>
          {state.errors.map((error) => (
            <p key={error} className="contact-page-empty">
              {error}
            </p>
          ))}
          {state.emails.length === 0 && state.errors.length === 0 ? (
            <p className="contact-page-empty">No CRM email with this contact.</p>
          ) : (
            <ul className="contact-page-threads">
              {state.emails.map((item) => {
                const key = `${item.source}:${item.id}`;
                const open = openId === key;
                return (
                  <li key={key} className="contact-page-crm-item">
                    <button
                      type="button"
                      className="contact-page-thread"
                      aria-expanded={open}
                      onClick={() => setOpenId(open ? null : key)}
                    >
                      <span className="contact-page-thread-main">
                        <span className="contact-page-thread-subject">
                          {item.subject || "(no subject)"}
                        </span>
                        <span className="contact-page-thread-preview">
                          {item.direction === "inbound"
                            ? `From ${item.from || email}`
                            : item.direction === "outbound"
                              ? `To ${item.to.join(", ") || email}`
                              : item.from || item.to.join(", ")}
                          {item.attachmentCount
                            ? ` · ${item.attachmentCount} attachment${item.attachmentCount === 1 ? "" : "s"}`
                            : ""}
                        </span>
                      </span>
                      <span className="contact-page-thread-meta">
                        <span
                          className={`contact-page-link-badge is-${item.source}`}
                          aria-label={item.source === "hubspot" ? "HubSpot" : "GoHighLevel"}
                        >
                          {item.source === "hubspot" ? "HubSpot" : "GoHighLevel"}
                        </span>
                        {item.timestamp ? relativeDayLabel(new Date(item.timestamp).toISOString()) : ""}
                      </span>
                    </button>
                    {open ? (
                      <div className="contact-page-crm-body">
                        {item.redacted ? (
                          <p className="contact-page-empty">
                            {item.source === "hubspot"
                              ? "HubSpot withheld this body. Add the sales-email-read scope to the private app to read it here."
                              : "GoHighLevel returned this email without a readable body."}
                          </p>
                        ) : item.html ? (
                          <RawHtmlViewer html={item.html} variant="inline" />
                        ) : (
                          <pre className="contact-page-crm-text">{item.text}</pre>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          <button type="button" className="contact-page-more" onClick={() => void load()}>
            Refresh
          </button>
        </>
      )}
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="contact-page-stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function NotesCard({ email, note }: { email: string; note: { text: string; updatedAt: number } | undefined }) {
  const [text, setText] = useState(note?.text ?? "");
  const [savedAt, setSavedAt] = useState<number | null>(note?.updatedAt || null);
  const timer = useRef<number | undefined>(undefined);
  const emailRef = useRef(email);
  emailRef.current = email;

  useEffect(() => {
    setText(getContactNote(email)?.text ?? "");
    setSavedAt(getContactNote(email)?.updatedAt || null);
  }, [email]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const onChange = (value: string) => {
    setText(value);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const saved = setContactNote(emailRef.current, value);
      setSavedAt(saved?.updatedAt ?? Date.now());
    }, 600);
  };

  return (
    <section className="contact-page-notes" aria-label="Private notes">
      <div className="contact-page-section-head">
        <span className="person-popover-kicker">Notes</span>
        <span className="contact-page-notes-scope">only on this Mac</span>
      </div>
      <textarea
        value={text}
        placeholder="Private notes about this contact…"
        aria-label="Private notes about this contact"
        rows={4}
        onChange={(event) => onChange(event.target.value)}
        onBlur={() => {
          window.clearTimeout(timer.current);
          const saved = setContactNote(email, text);
          setSavedAt(saved?.updatedAt ?? Date.now());
        }}
      />
      {savedAt ? (
        <span className="contact-page-notes-saved">
          <Check size={11} strokeWidth={2.2} aria-hidden /> Saved
        </span>
      ) : null}
    </section>
  );
}
