import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import { desktopAPI, type GoHighLevelContact, type GoHighLevelWorkflow } from "../desktopApi";
import {
  GOHIGHLEVEL_PREVIEW_CONTACTS,
  GOHIGHLEVEL_PREVIEW_WORKFLOWS,
  refreshGoHighLevelStatus,
  useGoHighLevel,
} from "../gohighlevelStore";
import { threadLink } from "../mailLinks";
import { openPluginModal, pluginModalSnapshot, subscribePluginModal } from "../pluginModal";
import { getState } from "../store";
import type { Conversation, Message } from "../types";
import { isUiPreviewEnv } from "../uiPreview";
import { capturePluginUsed } from "../lib/posthog";

export function GoHighLevelHeaderButton({ conversation }: { conversation: Conversation }) {
  const gohighlevel = useGoHighLevel();
  const modal = useSyncExternalStore(subscribePluginModal, pluginModalSnapshot);
  const open = modal?.kind === "gohighlevel" && modal.conversationId === conversation.id;
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void refreshGoHighLevelStatus();
  }, []);

  if (!gohighlevel.configured && !isUiPreviewEnv()) return null;

  return (
    <button
      ref={triggerRef}
      className="icon-btn slack-header-btn gohighlevel-header-btn"
      type="button"
      data-gohighlevel-opener=""
      title="GoHighLevel"
      aria-label="GoHighLevel"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => openPluginModal({ kind: "gohighlevel", conversationId: conversation.id, restore: triggerRef.current })}
    >
      <img src={gohighlevelIcon} alt="" width={18} height={18} draggable={false} />
    </button>
  );
}

type Action = "note" | "tag" | "task" | "workflow";

export function GoHighLevelPopover({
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
  const subject = conversation.subject.trim() || "Email thread";
  const state = getState();
  const self = state.account?.email?.toLowerCase();
  const participants = [...new Set(conversation.participantEmails.map((email) => email.toLowerCase()))].filter(
    (email) => email && email !== self,
  );
  const [contacts, setContacts] = useState<GoHighLevelContact[]>(preview ? GOHIGHLEVEL_PREVIEW_CONTACTS : []);
  const [workflows, setWorkflows] = useState<GoHighLevelWorkflow[]>(preview ? GOHIGHLEVEL_PREVIEW_WORKFLOWS : []);
  const [contactId, setContactId] = useState(preview ? GOHIGHLEVEL_PREVIEW_CONTACTS[0].id : "");
  const [action, setAction] = useState<Action>("note");
  const [tag, setTag] = useState("");
  const [taskTitle, setTaskTitle] = useState(`Follow up: ${subject}`);
  const [workflowId, setWorkflowId] = useState(preview ? GOHIGHLEVEL_PREVIEW_WORKFLOWS[0].id : "");
  const [phase, setPhase] = useState<"loading" | "idle" | "saving" | "done">(preview ? "idle" : "loading");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const closeTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (preview) return;
    let cancelled = false;
    const api = desktopAPI();
    void Promise.allSettled([
      api?.gohighlevelLookup?.(participants) ?? Promise.reject(new Error("GoHighLevel needs the Electron app.")),
      api?.gohighlevelWorkflows?.() ?? Promise.resolve([]),
    ]).then(([contactResult, workflowResult]) => {
      if (cancelled) return;
      if (contactResult.status === "fulfilled") {
        setContacts(contactResult.value);
        setContactId(contactResult.value[0]?.id ?? "");
      } else {
        setError(contactResult.reason instanceof Error ? contactResult.reason.message : "Could not load GoHighLevel contacts.");
      }
      if (workflowResult.status === "fulfilled") {
        setWorkflows(workflowResult.value);
        setWorkflowId(workflowResult.value[0]?.id ?? "");
      }
      setPhase("idle");
    });
    return () => {
      cancelled = true;
    };
    // participants is derived from the conversation; load once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, conversation.id]);

  const finish = (message: string) => {
    setDone(message);
    setPhase("done");
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(onClose, 1200);
  };

  const selected = contacts.find((contact) => contact.id === contactId);

  const upsertParticipant = async (email: string) => {
    if (preview) {
      finish(`Saved ${email} to GoHighLevel`);
      return;
    }
    setPhase("saving");
    setError(null);
    try {
      const person = state.people[email];
      const contact = await desktopAPI()?.gohighlevelUpsert?.({
        email,
        name: person?.name || undefined,
      });
      if (!contact) throw new Error("GoHighLevel needs the Electron app.");
      setContacts((current) => [...current.filter((item) => item.id !== contact.id), contact]);
      setContactId(contact.id);
      setPhase("idle");
    } catch (err) {
      setPhase("idle");
      setError(err instanceof Error ? err.message : "Could not save the contact.");
    }
  };

  const run = async () => {
    if (phase === "saving" || phase === "done" || !selected) return;
    if (preview) {
      finish("Done");
      return;
    }
    setPhase("saving");
    setError(null);
    const api = desktopAPI();
    try {
      if (action === "note") {
        const link = threadLink(conversation.gmailThreadID);
        const latest = messages[messages.length - 1];
        const body = [
          `Email thread logged from z8l`,
          `Subject: ${subject}`,
          link ?? "",
          latest?.body ? `\n${latest.body.slice(0, 4000)}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        await api?.gohighlevelNote?.(selected.id, body);
        capturePluginUsed("gohighlevel");
        finish(`Note added to ${selected.name}`);
      } else if (action === "tag") {
        const clean = tag.trim();
        if (!clean) throw new Error("Type a tag first.");
        await api?.gohighlevelTags?.(selected.id, [clean]);
        capturePluginUsed("gohighlevel");
        finish(`Tagged ${selected.name} “${clean}”`);
      } else if (action === "task") {
        const title = taskTitle.trim() || `Follow up: ${subject}`;
        await api?.gohighlevelTask?.({ contactId: selected.id, title, body: threadLink(conversation.gmailThreadID) ?? subject });
        capturePluginUsed("gohighlevel");
        finish(`Task created for ${selected.name}`);
      } else {
        if (!workflowId) throw new Error("Pick a workflow first.");
        await api?.gohighlevelEnroll?.(selected.id, workflowId);
        capturePluginUsed("gohighlevel");
        finish(`Enrolled ${selected.name} in the workflow`);
      }
    } catch (err) {
      setPhase("idle");
      setError(err instanceof Error ? err.message : "GoHighLevel action failed.");
    }
  };

  const onKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const unmatched = participants.filter(
    (email) => !contacts.some((contact) => contact.email.toLowerCase() === email),
  );

  return createPortal(
    <div className="slack-send-root gohighlevel-root">
      <button className="slack-send-backdrop" type="button" tabIndex={-1} aria-label="Close" onClick={onClose} />
      <div
        className="slack-send-popover linear-popover is-placed is-center"
        role="dialog"
        aria-modal="true"
        aria-label="GoHighLevel"
        onKeyDown={onKey}
      >
        <header className="slack-send-head">
          <img src={gohighlevelIcon} alt="" width={22} height={22} />
          <div className="slack-send-head-copy">
            <span className="slack-send-kicker">Plugin</span>
            <h2>GoHighLevel</h2>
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
            <label className="plugin-field">
              <span>Contact</span>
              <select
                className="settings-text-input"
                value={contactId}
                aria-label="GoHighLevel contact"
                disabled={phase === "loading" || phase === "saving" || contacts.length === 0}
                onChange={(event) => setContactId(event.target.value)}
              >
                {contacts.length === 0 ? (
                  <option value="">{phase === "loading" ? "Matching contacts…" : "No matched contacts"}</option>
                ) : null}
                {contacts.map((contact) => (
                  <option key={contact.id} value={contact.id}>
                    {contact.name}
                    {contact.email ? ` · ${contact.email}` : ""}
                  </option>
                ))}
              </select>
            </label>
            {selected ? (
              <p className="plugin-note is-plain">
                {[selected.companyName, selected.tags.length ? `Tags: ${selected.tags.join(", ")}` : ""]
                  .filter(Boolean)
                  .join(" · ") || "Matched in GoHighLevel."}
              </p>
            ) : null}
            {unmatched.length > 0 && phase !== "loading" ? (
              <div className="plugin-field">
                <span>Not in GoHighLevel yet</span>
                {unmatched.map((email) => (
                  <button
                    key={email}
                    className="ghost-chip"
                    type="button"
                    disabled={phase === "saving"}
                    onClick={() => void upsertParticipant(email)}
                  >
                    Add {email}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="plugin-field">
              <span>Action</span>
              <div className="ticktick-tags" role="group" aria-label="GoHighLevel action">
                {(
                  [
                    ["note", "Log note"],
                    ["tag", "Add tag"],
                    ["task", "Create task"],
                    ["workflow", "Enroll in workflow"],
                  ] as [Action, string][]
                ).map(([value, label]) => (
                  <button
                    key={value}
                    className={`ticktick-tag${action === value ? " is-on" : ""}`}
                    type="button"
                    aria-pressed={action === value}
                    disabled={phase === "saving"}
                    onClick={() => setAction(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {action === "tag" ? (
              <label className="plugin-field">
                <span>Tag</span>
                <input
                  className="settings-text-input"
                  value={tag}
                  aria-label="Tag"
                  spellCheck={false}
                  placeholder="e.g. hot-lead"
                  onChange={(event) => setTag(event.target.value)}
                />
              </label>
            ) : null}
            {action === "task" ? (
              <label className="plugin-field">
                <span>Task</span>
                <input
                  className="settings-text-input"
                  value={taskTitle}
                  aria-label="Task title"
                  spellCheck={false}
                  onChange={(event) => setTaskTitle(event.target.value)}
                />
              </label>
            ) : null}
            {action === "workflow" ? (
              <label className="plugin-field">
                <span>Workflow</span>
                <select
                  className="settings-text-input"
                  value={workflowId}
                  aria-label="Workflow"
                  disabled={phase === "saving" || workflows.length === 0}
                  onChange={(event) => setWorkflowId(event.target.value)}
                >
                  {workflows.length === 0 ? <option value="">No workflows found</option> : null}
                  {workflows.map((workflow) => (
                    <option key={workflow.id} value={workflow.id}>
                      {workflow.name}
                      {workflow.status ? ` (${workflow.status})` : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {error ? <p className="linear-send-error">{error}</p> : null}
            <footer className="linear-send-foot slack-send-actions">
              <button className="ghost-chip" type="button" onClick={onClose}>
                Cancel
              </button>
              <button
                className="primary-chip"
                type="button"
                disabled={phase === "loading" || phase === "saving" || !selected}
                onClick={() => void run()}
              >
                {phase === "saving" ? "Working…" : "Run"}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
