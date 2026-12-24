import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import ticktickIcon from "../assets/ticktick.svg";
import { desktopAPI } from "../desktopApi";
import { threadLink } from "../mailLinks";
import { openPluginModal, pluginModalSnapshot, subscribePluginModal } from "../pluginModal";
import { getState } from "../store";
import { refreshTickTickStatus, TICKTICK_PREVIEW_PROJECTS, TICKTICK_PREVIEW_TAGS, useTickTick } from "../ticktickStore";
import { ticktickAllDayDueDate, ticktickLocalTimeZone } from "../ticktickDue";
import { ticktickRespondTitle, ticktickSenderName, ticktickTaskContent, ticktickThreadContents } from "../ticktickTitle";
import { DayWhenField, type DayWhenFieldHandle } from "./ScheduleCalendar";
import type { Conversation, Message } from "../types";
import { isUiPreviewEnv } from "../uiPreview";
import { capturePluginUsed } from "../lib/posthog";

type TickTickTag = { name: string; label: string; color: string };

export function TickTickHeaderButton({ conversation }: { conversation: Conversation }) {
  const ticktick = useTickTick();
  const modal = useSyncExternalStore(subscribePluginModal, pluginModalSnapshot);
  const open = modal?.kind === "ticktick" && modal.conversationId === conversation.id;
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void refreshTickTickStatus();
  }, []);

  if (!ticktick.configured && !isUiPreviewEnv()) return null;

  return (
    <button
      ref={triggerRef}
      className="icon-btn slack-header-btn ticktick-header-btn"
      type="button"
      data-ticktick-opener=""
      title="Add to TickTick"
      aria-label="Add to TickTick"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={() => openPluginModal({ kind: "ticktick", conversationId: conversation.id, restore: triggerRef.current })}
    >
      <img src={ticktickIcon} alt="" width={18} height={18} draggable={false} />
    </button>
  );
}

export function TickTickPopover({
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
  const defaultTitle = ticktickRespondTitle(ticktickSenderName(conversation, messages, state.people, state.account));
  const [title, setTitle] = useState(defaultTitle);
  const [notes, setNotes] = useState("");
  const [projects, setProjects] = useState(preview ? TICKTICK_PREVIEW_PROJECTS : []);
  const [projectId, setProjectId] = useState(preview ? TICKTICK_PREVIEW_PROJECTS[0].id : "");
  const [tags, setTags] = useState<TickTickTag[]>(preview ? TICKTICK_PREVIEW_TAGS : []);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [dueDay, setDueDay] = useState("");
  const [includeThread, setIncludeThread] = useState(false);
  const [phase, setPhase] = useState<"loading" | "idle" | "saving" | "done">(preview ? "idle" : "loading");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [frameHeight, setFrameHeight] = useState<number | null>(null);
  const [tagsArrived, setTagsArrived] = useState(false);
  const [resizingNotes, setResizingNotes] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dueRef = useRef<DayWhenFieldHandle>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const edited = useRef(false);
  const closeTimer = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (phase === "done" || edited.current) return;
    if (popoverRef.current?.contains(document.activeElement) && document.activeElement !== inputRef.current) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [phase]);

  useEffect(() => {
    return () => {
      if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (preview) return;
    let cancelled = false;
    const api = desktopAPI();
    void Promise.allSettled([api?.ticktickProjects?.() ?? Promise.reject(new Error("TickTick needs the Electron app.")), api?.ticktickTags?.() ?? Promise.resolve([])]).then(
      ([projectResult, tagResult]) => {
        if (cancelled) return;
        if (projectResult.status === "fulfilled") {
          setProjects(projectResult.value);
          setProjectId(projectResult.value[0]?.id ?? "");
        } else {
          setError(projectResult.reason instanceof Error ? projectResult.reason.message : "Could not load TickTick lists.");
        }
        if (tagResult.status === "fulfilled") {
          setTags(tagResult.value);
          if (tagResult.value.length > 0) setTagsArrived(true);
        }
        setPhase("idle");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [preview]);

  // Same measured-height pattern as the Linear modal: pin the popover to the
  // stage height so late-arriving sections (tags, error, done) transition the
  // modal height instead of snapping it taller.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const popover = popoverRef.current;
    if (!stage || !popover) return;
    const measure = () => {
      const style = getComputedStyle(popover);
      const extra =
        parseFloat(style.paddingTop) +
        parseFloat(style.paddingBottom) +
        parseFloat(style.borderTopWidth) +
        parseFloat(style.borderBottomWidth);
      setFrameHeight(Math.ceil(stage.offsetHeight + extra));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [phase, tags.length, projects.length, error, done]);

  useEffect(() => {
    if (!resizingNotes) return;
    const stop = () => setResizingNotes(false);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, [resizingNotes]);

  const finish = (nextTitle: string) => {
    setDone(nextTitle);
    setPhase("done");
    if (closeTimer.current != null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(onClose, 1000);
  };

  const toggleTag = (name: string) => {
    setSelectedTags((current) => (current.includes(name) ? current.filter((item) => item !== name) : [...current, name]));
  };

  const create = async () => {
    if (phase === "saving" || phase === "done") return;
    const nextTitle = title.trim() || defaultTitle;
    if (!projectId) {
      setError("Pick a TickTick list.");
      return;
    }
    if (preview) {
      finish(nextTitle);
      return;
    }
    setPhase("saving");
    setError(null);
    const content = ticktickTaskContent({
      subject,
      link: threadLink(conversation.gmailThreadID),
      notes,
      thread: includeThread ? ticktickThreadContents(messages, state.people) : "",
    });
    const dueDate = dueDay ? ticktickAllDayDueDate(dueDay) : "";
    try {
      const result = await desktopAPI()?.ticktickCreate?.({
        title: nextTitle,
        projectId,
        content,
        dueDate: dueDate || undefined,
        timeZone: dueDate ? ticktickLocalTimeZone() : undefined,
        tags: selectedTags,
      });
      if (!result) throw new Error("TickTick needs the Electron app.");
      capturePluginUsed("ticktick");
      finish(result.title);
    } catch (err) {
      setPhase("idle");
      setError(err instanceof Error ? err.message : "Could not create the TickTick task.");
    }
  };

  const onKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (dueRef.current?.close()) return;
      onClose();
      return;
    }
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "checkbox") return;
    if (event.key === "Enter" && event.target instanceof HTMLButtonElement) return;
    if (event.key === "Enter" && event.target instanceof HTMLTextAreaElement && !event.metaKey && !event.ctrlKey) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void create();
    }
  };

  return createPortal(
    <div className="slack-send-root ticktick-root">
      <button className="slack-send-backdrop" type="button" tabIndex={-1} aria-label="Close" onClick={onClose} />
      <div
        ref={popoverRef}
        className={`slack-send-popover linear-popover ticktick-popover is-placed is-center${resizingNotes ? " is-resizing" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="TickTick"
        style={frameHeight ? { height: frameHeight } : undefined}
        onKeyDown={onKey}
      >
        <div ref={stageRef} className="linear-stage">
        <header className="slack-send-head">
          <img src={ticktickIcon} alt="" width={22} height={22} />
          <div className="slack-send-head-copy">
            <span className="slack-send-kicker">Plugin</span>
            <h2>TickTick</h2>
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
              <span>Task</span>
              <input
                ref={inputRef}
                className="settings-text-input"
                value={title}
                aria-label="TickTick task title"
                spellCheck={false}
                onChange={(event) => {
                  edited.current = true;
                  setTitle(event.target.value);
                }}
              />
            </label>
            <label className="plugin-field">
              <span>Notes</span>
              <textarea
                className="settings-text-input ticktick-notes"
                value={notes}
                rows={3}
                placeholder="Add details to the task…"
                aria-label="TickTick task notes"
                aria-keyshortcuts="Meta+Enter"
                disabled={phase === "saving"}
                onChange={(event) => setNotes(event.target.value)}
                onPointerDown={() => setResizingNotes(true)}
              />
            </label>
            <label className="plugin-field">
              <span>List</span>
              <select
                className={`settings-text-input ticktick-list-select${phase === "loading" ? " is-loading" : ""}`}
                value={projectId}
                aria-label="TickTick list"
                disabled={phase === "loading" || phase === "saving"}
                onChange={(event) => setProjectId(event.target.value)}
              >
                {projects.length === 0 ? <option value="">{phase === "loading" ? "Loading lists…" : "No lists"}</option> : null}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="plugin-field">
              <span>Due date</span>
              <DayWhenField ref={dueRef} value={dueDay} disabled={phase === "saving"} label="TickTick due date" onChange={setDueDay} />
            </div>
            {tags.length > 0 ? (
              <div className={`plugin-field${tagsArrived ? " ticktick-field-in" : ""}`}>
                <span>Tags</span>
                <div className="ticktick-tags" role="group" aria-label="TickTick tags">
                  {tags.map((tag) => {
                    const on = selectedTags.includes(tag.name);
                    return (
                      <button
                        key={tag.name}
                        className={`ticktick-tag${on ? " is-on" : ""}`}
                        type="button"
                        aria-pressed={on}
                        disabled={phase === "saving"}
                        onClick={() => toggleTag(tag.name)}
                      >
                        {tag.color ? <i style={{ background: tag.color }} aria-hidden /> : null}
                        {tag.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <label className="ticktick-include">
              <input
                type="checkbox"
                checked={includeThread}
                disabled={phase === "saving"}
                onChange={(event) => setIncludeThread(event.target.checked)}
              />
              <span>Add the thread contents to the task</span>
            </label>
            {error ? <p className="linear-send-error ticktick-field-in">{error}</p> : null}
            <footer className="linear-send-foot slack-send-actions">
              <button className="ghost-chip" type="button" onClick={onClose}>
                Cancel
              </button>
              <button className="primary-chip" type="button" disabled={phase === "loading" || phase === "saving"} onClick={() => void create()}>
                {phase === "saving" ? "Adding…" : "Add task"}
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
