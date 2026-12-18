import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import linearIcon from "../assets/linear.svg";
import { desktopAPI, type LinearIssueHit, type LinearTeamHit } from "../desktopApi";
import { friendlyLinearError, linearDraftTitle, nextLinearIndex } from "../linearKeys";
import { linearThreadFile } from "../linearThreadFile";
import {
  LINEAR_PREVIEW_ISSUES,
  LINEAR_PREVIEW_TEAMS,
  cancelLinearConnect,
  connectLinear,
  disconnectLinear,
  refreshLinearStatus,
  useLinear,
} from "../linearStore";
import { isUiPreviewEnv } from "../uiPreview";
import type { AppState } from "../store";
import type { Conversation, Message } from "../types";

const PAD = 12;

function placePopover(trigger: DOMRect, width: number, height: number) {
  const maxLeft = Math.max(PAD, window.innerWidth - PAD - width);
  const maxTop = Math.max(PAD, window.innerHeight - PAD - height);
  let left = trigger.right - width;
  if (left < PAD) left = trigger.left;
  left = Math.min(Math.max(left, PAD), maxLeft);
  let top = trigger.bottom + 8;
  if (top + height > window.innerHeight - PAD) top = trigger.top - 8 - height;
  top = Math.min(Math.max(top, PAD), maxTop);
  return { left, top };
}

function plainText(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function LinearHeaderButton({
  conversation,
  messages,
}: {
  conversation: Conversation;
  messages: Message[];
  state: Pick<AppState, "people">;
}) {
  const linear = useLinear();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void refreshLinearStatus();
  }, []);

  if (!linear.configured && !isUiPreviewEnv()) return null;

  return (
    <>
      <button
        ref={triggerRef}
        className="icon-btn slack-header-btn"
        type="button"
        title="Linear"
        aria-label="Linear"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <img src={linearIcon} alt="" width={18} height={18} />
      </button>
      {open ? (
        <LinearPopover
          conversation={conversation}
          messages={messages}
          triggerRef={triggerRef}
          onClose={() => {
            setOpen(false);
            triggerRef.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

function LinearPopover({
  conversation,
  messages,
  triggerRef,
  onClose,
}: {
  conversation: Conversation;
  messages: Message[];
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const preview = isUiPreviewEnv();
  const [query, setQuery] = useState("");
  const [issues, setIssues] = useState<LinearIssueHit[]>(preview ? LINEAR_PREVIEW_ISSUES : []);
  const [teams, setTeams] = useState<LinearTeamHit[]>(preview ? LINEAR_PREVIEW_TEAMS : []);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"idle" | "loading" | "saving" | "done">("loading");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [placed, setPlaced] = useState<{ left: number; top: number } | null>(null);
  const [frameHeight, setFrameHeight] = useState<number | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const subject = conversation.subject.trim() || "Email thread";

  useEffect(() => {
    const popover = popoverRef.current;
    const trigger = triggerRef.current;
    if (!popover || !trigger) return;
    const next = placePopover(trigger.getBoundingClientRect(), popover.offsetWidth, popover.offsetHeight);
    setPlaced(next);
  }, [triggerRef, phase, issues.length, teams.length, done, frameHeight]);

  useLayoutEffect(() => {
    if (!placed) return;
    inputRef.current?.focus();
  }, [placed]);

  useEffect(() => {
    if (preview) {
      const q = query.trim().toLowerCase();
      const rows = LINEAR_PREVIEW_ISSUES.filter(
        (issue) => !q || issue.title.toLowerCase().includes(q) || issue.identifier.toLowerCase().includes(q),
      );
      setIssues(rows);
      setIndex(0);
      setPhase("idle");
      return;
    }
    const api = desktopAPI()?.linearBrowse;
    if (!api) {
      setPhase("idle");
      return;
    }
    let cancel = false;
    setPhase("loading");
    const timer = window.setTimeout(() => {
      void api(query)
        .then((result) => {
          if (cancel) return;
          setIssues(result.issues);
          setTeams(result.teams);
          setIndex(0);
          setError(null);
          setPhase("idle");
        })
        .catch((err: unknown) => {
          if (cancel) return;
          setError(friendlyLinearError(err));
          setPhase("idle");
        });
    }, query.trim() ? 160 : 0);
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [preview, query]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const threadFile = () =>
    linearThreadFile({
      subject,
      participants: conversation.participantEmails,
      messages: [...messages]
        .filter((item) => !item.isDraft && !item.reaction?.emoji)
        .map((item) => ({
          from: item.from,
          sentAt: item.sentAt,
          text: plainText(item.htmlBody || item.body || ""),
        })),
    });

  const finish = (identifier: string, already: boolean) => {
    setDone(already ? `Already on ${identifier}` : `Attached to ${identifier}`);
    setPhase("done");
    window.setTimeout(onClose, 1400);
  };

  const attach = async (issue: LinearIssueHit) => {
    if (phase === "saving" || phase === "done") return;
    if (preview) {
      finish(issue.identifier, false);
      return;
    }
    setPhase("saving");
    setError(null);
    try {
      const file = threadFile();
      const result = await desktopAPI()?.linearAttach?.({ issueId: issue.id, ...file });
      if (!result) throw new Error("Linear needs the Electron app.");
      finish(result.identifier, result.already);
    } catch (err) {
      setPhase("idle");
      setError(friendlyLinearError(err));
    }
  };

  const create = async () => {
    if (phase === "saving" || phase === "done") return;
    const title = linearDraftTitle(query, subject);
    const teamId = issues[index]?.teamId || teams[0]?.id || "";
    if (!preview && !teamId) {
      setError("Linear did not return a team.");
      return;
    }
    if (preview) {
      finish("LIN-201", false);
      return;
    }
    setPhase("saving");
    setError(null);
    const file = threadFile();
    try {
      const result = await desktopAPI()?.linearCreate?.({
        teamId,
        title,
        ...file,
      });
      if (!result) throw new Error("Linear needs the Electron app.");
      finish(result.identifier, false);
    } catch (err) {
      setPhase("idle");
      setError(friendlyLinearError(err));
    }
  };

  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((current) => nextLinearIndex(current, event.key === "ArrowDown" ? 1 : -1, issues.length));
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void create();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const issue = issues[index] ?? issues[0];
      if (issue) void attach(issue);
    }
  };

  useLayoutEffect(() => {
    const row = popoverRef.current?.querySelector<HTMLElement>("[data-linear-issue].is-selected");
    row?.scrollIntoView({ block: "nearest" });
  }, [index, issues]);

  const busy = phase === "saving";

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const popover = popoverRef.current;
    if (!stage || !popover) return;
    const style = getComputedStyle(popover);
    const extra =
      parseFloat(style.paddingTop) +
      parseFloat(style.paddingBottom) +
      parseFloat(style.borderTopWidth) +
      parseFloat(style.borderBottomWidth);
    setFrameHeight(Math.ceil(stage.offsetHeight + extra));
  }, [phase, issues.length, error, done, query]);

  return createPortal(
    <div className="slack-send-root">
      <button className="slack-send-backdrop" type="button" tabIndex={-1} aria-label="Close" onClick={onClose} />
      <div
        ref={popoverRef}
        className={placed ? "slack-send-popover linear-popover is-placed" : "slack-send-popover linear-popover"}
        role="dialog"
        aria-label="Linear"
        style={placed ? { left: placed.left, top: placed.top, height: frameHeight ?? undefined } : undefined}
      >
        <div ref={stageRef} className="linear-stage" data-phase={phase}>
        <header className="slack-send-head">
          <img src={linearIcon} alt="" width={22} height={22} />
          <div className="slack-send-head-copy">
            <span className="slack-send-kicker">Plugin</span>
            <h2>Linear</h2>
            <p>{subject}</p>
          </div>
        </header>

        {phase === "done" ? (
          <div className="linear-success" role="status">
            <svg className="linear-check" viewBox="0 0 52 52" aria-hidden>
              <circle cx="26" cy="26" r="23" />
              <path d="M15 27.5 22.5 35 37 18" />
            </svg>
            <strong>{done}</strong>
          </div>
        ) : (
          <>
            <label className="slack-send-search linear-send-search">
              <input
                ref={inputRef}
                value={query}
                placeholder="Search by title or number"
                aria-label="Search issues"
                spellCheck={false}
                autoFocus
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onSearchKey}
              />
            </label>
            <div className={phase === "saving" ? "linear-list-wrap is-saving" : "linear-list-wrap"}>
            <div className={phase === "loading" ? "slack-send-list linear-send-list" : "slack-send-list linear-send-list is-ready"} role="listbox" aria-label="Issues" aria-busy={phase === "loading" || phase === "saving"}>
              {phase !== "loading" && issues.length === 0 ? (
                <p className="linear-send-note">{query.trim() ? "No matching issues." : "No recent issues."}</p>
              ) : null}
              {issues.map((issue, row) => (
                <button
                  key={issue.id}
                  type="button"
                  role="option"
                  aria-selected={row === index}
                  data-linear-issue=""
                  style={{ animationDelay: `${Math.min(row, 8) * 28}ms` }}
                  className={row === index ? "slack-send-row is-selected" : "slack-send-row"}
                  disabled={busy}
                  onMouseEnter={() => setIndex(row)}
                  onClick={() => void attach(issue)}
                >
                  <span className="linear-send-id">{issue.identifier}</span>
                  <span className="linear-send-title">{issue.title || "Untitled"}</span>
                  <span className="linear-send-state">{issue.state}</span>
                </button>
              ))}
            </div>
            {phase === "saving" ? (
              <div className="linear-saving" role="status">
                <span className="linear-spinner" />
                Attaching the thread…
              </div>
            ) : null}
            </div>
            {error ? <p className="linear-send-error">{error}</p> : null}
            <footer className="linear-send-foot slack-send-actions">
              <button className="ghost-chip" type="button" disabled={busy} onClick={() => void create()}>
                {phase === "saving" ? "Attaching…" : "New issue"}
                <kbd className="shortcut-keycap">⌘↵</kbd>
              </button>
              <button
                className="primary-chip"
                type="button"
                disabled={busy || issues.length === 0}
                onClick={() => {
                  const issue = issues[index] ?? issues[0];
                  if (issue) void attach(issue);
                }}
              >
                Attach
                <kbd className="shortcut-keycap">↵</kbd>
              </button>
            </footer>
          </>
        )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function LinearCard() {
  const linear = useLinear();
  const preview = isUiPreviewEnv();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refreshLinearStatus();
  }, []);

  const connect = async () => {
    setError(null);
    try {
      await connectLinear();
    } catch (err) {
      setError(friendlyLinearError(err));
    }
  };

  return (
    <div className="plugin-settings-well">
      <section className="plugin-settings-section">
        {!linear.oauthConfigured && !preview ? (
          <p className="plugin-note">
            {import.meta.env.DEV
              ? "Add LINEAR_CLIENT_ID to desktop/.env. The redirect URL is http://127.0.0.1:53821/linear/oauth."
              : "This build cannot connect Linear."}
          </p>
        ) : null}
        {linear.connecting ? (
          <div className="plugin-identity">
            <div>
              <strong>Finish connecting in your browser</strong>
              <span>z8l is waiting for Linear.</span>
            </div>
            <button className="ghost-chip" type="button" onClick={() => cancelLinearConnect()}>
              Cancel
            </button>
          </div>
        ) : linear.configured ? (
          <div className="plugin-identity">
            <div>
              <strong>{linear.userName || "Signed in"}</strong>
              <span>{linear.organizationName || "Linear"}</span>
            </div>
            <button className="ghost-chip" type="button" onClick={() => void disconnectLinear()}>
              Disconnect
            </button>
          </div>
        ) : (
          <div className="plugin-identity">
            <div>
              <strong>Not connected</strong>
              <span>Connect Linear to file a thread from the header.</span>
            </div>
            <button className="primary-chip" type="button" onClick={() => void connect()}>
              Connect
            </button>
          </div>
        )}
        {error ? <p className="plugin-note is-plain">{error}</p> : null}
        <p className="plugin-settings-note">
          Search an issue and attach the thread, or create a new issue. Return attaches. Command-Return creates.
        </p>
      </section>
    </div>
  );
}
