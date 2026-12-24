import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import linearIcon from "../assets/linear.svg";
import { desktopAPI, type LinearIssueHit, type LinearTeamHit } from "../desktopApi";
import { capturePluginUsed } from "../lib/posthog";
import { friendlyLinearError, linearDraftTitle, nextLinearIndex } from "../linearKeys";
import {
  applyLinearIssueTeamUpdate,
  linearIssueFromLink,
  linearTeamLabel,
  resolveDefaultTeam,
  type LinearIssueRef,
} from "../linearTeam";
import { linearThreadFile } from "../linearThreadFile";
import {
  LINEAR_PREVIEW_ISSUES,
  LINEAR_PREVIEW_TEAMS,
  cancelLinearConnect,
  connectLinear,
  disconnectLinear,
  getLinear,
  refreshLinearStatus,
  setLinearDefaultTeamId,
  useLinear,
} from "../linearStore";
import { openPluginModal, pluginModalSnapshot, subscribePluginModal } from "../pluginModal";
import { eventMatchesShortcut } from "../shortcuts";
import { isUiPreviewEnv } from "../uiPreview";
import type { AppState } from "../store";
import type { Conversation, Message } from "../types";

function plainText(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function LinearHeaderButton({
  conversation,
}: {
  conversation: Conversation;
  messages: Message[];
  state: Pick<AppState, "people">;
}) {
  const linear = useLinear();
  const modal = useSyncExternalStore(subscribePluginModal, pluginModalSnapshot);
  const open = modal?.kind === "linear" && modal.conversationId === conversation.id;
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
        data-linear-opener=""
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => openPluginModal({ kind: "linear", conversationId: conversation.id, restore: triggerRef.current })}
      >
        <img src={linearIcon} alt="" width={18} height={18} draggable={false} />
      </button>
    </>
  );
}

export function LinearPopover({
  conversation,
  messages,
  onClose,
}: {
  conversation: Conversation;
  messages: Message[];
  triggerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const preview = isUiPreviewEnv();
  const linear = useLinear();
  const [query, setQuery] = useState("");
  const [issues, setIssues] = useState<LinearIssueHit[]>(preview ? LINEAR_PREVIEW_ISSUES : []);
  const [teams, setTeams] = useState<LinearTeamHit[]>(preview ? LINEAR_PREVIEW_TEAMS : []);
  const [selectedTeamId, setSelectedTeamId] = useState(
    () => resolveDefaultTeam(preview ? LINEAR_PREVIEW_TEAMS : [], linear.defaultTeamId)?.id ?? "",
  );
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"idle" | "loading" | "saving" | "done">("loading");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [busyLabel, setBusyLabel] = useState("Attaching the thread…");
  const [created, setCreated] = useState<LinearIssueRef | null>(null);
  const [movingTeamId, setMovingTeamId] = useState<string | null>(null);
  const [placed] = useState<{ left: number; top: number } | null>({ left: 0, top: 0 });
  const [frameHeight, setFrameHeight] = useState<number | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<number | null>(null);
  const subject = conversation.subject.trim() || "Email thread";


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
          setSelectedTeamId((current) => resolveDefaultTeam(result.teams, current || getLinear().defaultTeamId)?.id ?? "");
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

  useEffect(() => {
    return () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    };
  }, []);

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

  const finishAttach = (identifier: string, already: boolean) => {
    setCreated(null);
    setDone(already ? `Already on ${identifier}` : `Attached to ${identifier}`);
    setPhase("done");
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(onClose, 1400);
  };

  const finishCreate = (issue: LinearIssueRef) => {
    setCreated(issue);
    setDone(`Created ${issue.identifier}`);
    setPhase("done");
  };

  const attach = async (issue: LinearIssueHit) => {
    if (phase === "saving" || phase === "done") return;
    if (preview) {
      finishAttach(issue.identifier, false);
      return;
    }
    setBusyLabel("Attaching the thread…");
    setPhase("saving");
    setError(null);
    try {
      const file = threadFile();
      const result = await desktopAPI()?.linearAttach?.({ issueId: issue.id, ...file });
      if (!result) throw new Error("Linear needs the Electron app.");
      capturePluginUsed("linear");
      finishAttach(result.identifier, result.already);
    } catch (err) {
      setPhase("idle");
      setError(friendlyLinearError(err));
    }
  };

  const create = async () => {
    if (phase === "saving" || phase === "done") return;
    const title = linearDraftTitle(query, subject);
    const team = resolveDefaultTeam(teams, selectedTeamId || linear.defaultTeamId);
    const teamId = team?.id || "";
    if (!preview && !teamId) {
      setError("Linear did not return a team.");
      return;
    }
    if (preview) {
      const previewTeam = team ?? LINEAR_PREVIEW_TEAMS[0];
      finishCreate({
        id: "preview-new",
        identifier: `${previewTeam.key}-201`,
        url: "",
        teamId: previewTeam.id,
        teamName: previewTeam.name,
        teamKey: previewTeam.key,
      });
      return;
    }
    setBusyLabel("Creating the issue…");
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
      capturePluginUsed("linear");
      const issue = linearIssueFromLink(result) ?? {
        id: result.id ?? "",
        identifier: result.identifier,
        url: result.url,
        teamId,
        teamName: team?.name ?? "",
        teamKey: team?.key ?? "",
      };
      finishCreate(issue);
    } catch (err) {
      setPhase("idle");
      setError(friendlyLinearError(err));
    }
  };

  const changeCreatedTeam = async (teamId: string) => {
    if (!created || movingTeamId || teamId === created.teamId) return;
    const team = teams.find((item) => item.id === teamId);
    if (preview) {
      if (!team) return;
      setCreated(
        applyLinearIssueTeamUpdate(created, {
          identifier: `${team.key}-34`,
          team,
        }),
      );
      setDone(`Created ${team.key}-34`);
      return;
    }
    setMovingTeamId(teamId);
    setError(null);
    try {
      const result = await desktopAPI()?.linearUpdateTeam?.({ issueId: created.id, teamId });
      if (!result) throw new Error("Linear needs the Electron app.");
      const next = applyLinearIssueTeamUpdate(created, result);
      setCreated(next);
      setDone(`Created ${next.identifier}`);
    } catch (err) {
      setError(friendlyLinearError(err));
    } finally {
      setMovingTeamId(null);
    }
  };

  const onSearchKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((current) => nextLinearIndex(current, event.key === "ArrowDown" ? 1 : -1, issues.length));
      return;
    }
    if (eventMatchesShortcut(event, "send")) {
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
  }, [phase, issues.length, error, done, query, created, selectedTeamId, movingTeamId, teams.length]);

  return createPortal(
    <div className="slack-send-root">
      <button className="slack-send-backdrop" type="button" tabIndex={-1} aria-label="Close" onClick={onClose} />
      <div
        ref={popoverRef}
        className={placed ? "slack-send-popover linear-popover is-placed is-center" : "slack-send-popover linear-popover"}
        role="dialog"
        aria-modal="true"
        aria-label="Linear"
        style={frameHeight ? { height: frameHeight } : undefined}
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
          <div className={created ? "linear-success is-created" : "linear-success"} role="status">
            <svg className="linear-check" viewBox="0 0 52 52" aria-hidden>
              <circle cx="26" cy="26" r="23" />
              <path d="M15 27.5 22.5 35 37 18" />
            </svg>
            {created?.url ? (
              <a className="linear-success-id" href={created.url} target="_blank" rel="noreferrer">
                {done}
              </a>
            ) : (
              <strong className="linear-success-id">{done}</strong>
            )}
            {created ? (
              <label className="linear-team-switch">
                <span>Team</span>
                <select
                  className="settings-text-input linear-team-select"
                  value={movingTeamId ?? created.teamId}
                  aria-label="Move to another team"
                  disabled={Boolean(movingTeamId) || (teams.length === 0 && !created.teamId)}
                  onChange={(event) => void changeCreatedTeam(event.target.value)}
                >
                  {created.teamId && !teams.some((team) => team.id === created.teamId) ? (
                    <option value={created.teamId}>{linearTeamLabel({ name: created.teamName, key: created.teamKey })}</option>
                  ) : null}
                  {teams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {linearTeamLabel(team)}
                    </option>
                  ))}
                </select>
                {movingTeamId ? <span className="linear-spinner" /> : null}
              </label>
            ) : null}
            {created && error ? <p className="linear-send-error">{error}</p> : null}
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
                {busyLabel}
              </div>
            ) : null}
            </div>
            {error ? <p className="linear-send-error">{error}</p> : null}
            <footer className="linear-send-foot slack-send-actions">
              {teams.length > 0 ? (
                <label className="linear-team-pick">
                  <span className="sr-only">Team</span>
                  <select
                    className="settings-text-input linear-team-select"
                    value={selectedTeamId}
                    aria-label="Team for new issue"
                    disabled={busy || phase === "loading"}
                    onChange={(event) => setSelectedTeamId(event.target.value)}
                  >
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>
                        {linearTeamLabel(team)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <button className="ghost-chip" type="button" disabled={busy} onClick={() => void create()}>
                {phase === "saving" ? "Attaching…" : "New issue"}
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
  const [teams, setTeams] = useState<LinearTeamHit[]>(preview ? LINEAR_PREVIEW_TEAMS : []);
  const [teamsLoading, setTeamsLoading] = useState(false);

  useEffect(() => {
    void refreshLinearStatus();
  }, []);

  useEffect(() => {
    if (preview) {
      const resolved = resolveDefaultTeam(LINEAR_PREVIEW_TEAMS, getLinear().defaultTeamId);
      if (resolved && resolved.id !== getLinear().defaultTeamId) setLinearDefaultTeamId(resolved.id);
      setTeams(LINEAR_PREVIEW_TEAMS);
      return;
    }
    if (!linear.configured) {
      setTeams([]);
      setTeamsLoading(false);
      return;
    }
    const api = desktopAPI()?.linearBrowse;
    if (!api) {
      setTeamsLoading(false);
      return;
    }
    let cancel = false;
    setTeamsLoading(true);
    void api("")
      .then((result) => {
        if (cancel) return;
        setTeams(result.teams);
        const resolved = resolveDefaultTeam(result.teams, getLinear().defaultTeamId);
        if (resolved && resolved.id !== getLinear().defaultTeamId) setLinearDefaultTeamId(resolved.id);
        setTeamsLoading(false);
      })
      .catch((err: unknown) => {
        if (cancel) return;
        setError(friendlyLinearError(err));
        setTeamsLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [preview, linear.configured]);

  const connect = async () => {
    setError(null);
    try {
      await connectLinear();
    } catch (err) {
      setError(friendlyLinearError(err));
    }
  };

  const defaultTeamId = resolveDefaultTeam(teams, linear.defaultTeamId)?.id ?? "";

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
        {linear.configured ? (
          <div className="plugin-fields">
            <label className="plugin-field" data-plugin-field="linear-default-team">
              <span>Default team</span>
              <select
                className={`settings-text-input linear-settings-team${teamsLoading ? " is-loading" : ""}`}
                value={defaultTeamId}
                aria-label="Default Linear team"
                disabled={teamsLoading || teams.length === 0}
                onChange={(event) => setLinearDefaultTeamId(event.target.value)}
              >
                {teams.length === 0 ? (
                  <option value="">{teamsLoading ? "Loading teams…" : "No teams"}</option>
                ) : null}
                {teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {linearTeamLabel(team)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
        {error ? <p className="plugin-note is-plain">{error}</p> : null}
        <p className="plugin-settings-note">
          Search an issue and attach the thread, or create a new issue. Return attaches. Command-Return creates.
        </p>
      </section>
    </div>
  );
}
