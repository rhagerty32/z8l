import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import {
  isThreadMuted,
  setThreadMuted,
  useAppPrefs,
} from "../appPrefs";
import { labelSwatch } from "../labelStorage";
import { initialsFrom } from "../person";
import { stepPersonItem } from "../personPopoverNav";
import { actions, conversationWaitingStatus, type AppState } from "../store";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { normalizeEmail } from "../teamAlignment";
import type { Attachment, Conversation, Message, Person } from "../types";
import { personPreview, personPreviewOpener } from "../uiPreview";
import { AttachmentView, filesInMessages } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { EmptyState } from "./EmptyState";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { PersonProfilePopover, profileAnchorRect } from "./PersonProfilePopover";
import { restoreContextMenuFocus } from "./ContextMenu";

function inspectorItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-inspector-item]")).filter((el) => {
    if ("disabled" in el && (el as HTMLButtonElement).disabled) return false;
    if (el.closest(".name-rename")) return false;
    return el.offsetParent !== null;
  });
}

function itemKeyOf(el: HTMLElement | null): string | null {
  return el?.dataset.inspectorKey ?? null;
}

function isInspectorTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest(".name-rename"));
}

function restoreReadingFocus(restore: HTMLElement | null) {
  const fallback =
    document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive)") ??
    document.querySelector<HTMLElement>(".thread-workspace") ??
    document.querySelector<HTMLElement>(".composer-editor");
  const target = restore && document.contains(restore) ? restore : fallback;
  if (!target) return;
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) {
    target.tabIndex = -1;
  }
  target.focus({ preventScroll: true });
}

export function ThreadInspector({
  state,
  conversation,
  open,
}: {
  state: AppState;
  conversation: Conversation | null;
  open: boolean;
}) {
  const paneRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const vacant = !conversation || state.composing;
  useAppPrefs();

  useEffect(() => {
    setSelectedKey(null);
  }, [conversation?.id, vacant, open]);

  const personSeed = useRef(personPreview()).current;
  useLayoutEffect(() => {
    if (!open || vacant || personSeed.mode === "off" || personSeed.surface !== "inspector") return;
    const root = paneRef.current;
    if (!root) return;
    const opener = personPreviewOpener(root, personSeed);
    if (!opener) return;
    opener.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (personSeed.mode === "return") {
      restoreContextMenuFocus(opener);
      return;
    }
    opener.click();
  }, [open, vacant, conversation?.id, personSeed]);

  useEffect(() => {
    const pane = paneRef.current;
    if (!pane || !open) return;
    const onFocusIn = (event: FocusEvent) => {
      const prev = event.relatedTarget;
      if (prev instanceof HTMLElement && !pane.contains(prev)) {
        restoreRef.current = prev;
      }
      const item = event.target instanceof HTMLElement
        ? event.target.closest<HTMLElement>("[data-inspector-item]")
        : null;
      if (item) setSelectedKey(itemKeyOf(item));
    };
    pane.addEventListener("focusin", onFocusIn);
    return () => pane.removeEventListener("focusin", onFocusIn);
  }, [open, conversation?.id, vacant]);

  const activate = (item: HTMLElement | null) => {
    if (!item) return;
    item.focus({ preventScroll: true });
    setSelectedKey(itemKeyOf(item));
  };

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!open || event.nativeEvent.isComposing || event.key === "Process") return;
    if (isInspectorTyping(event.target)) return;

    const pane = paneRef.current;
    if (!pane?.contains(event.target as Node)) return;

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      restoreReadingFocus(restoreRef.current);
      return;
    }

    const items = inspectorItems(pane);
    if (!items.length) return;

    const target = event.target instanceof HTMLElement ? event.target : null;
    const current = target?.closest<HTMLElement>("[data-inspector-item]") ?? null;
    const active = current ? items.indexOf(current) : -1;

    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      activate(items[stepPersonItem(items.length, active, "Tab", event.shiftKey)] ?? null);
      return;
    }

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowLeft" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      event.preventDefault();
      event.stopPropagation();
      activate(items[stepPersonItem(items.length, active, event.key)] ?? null);
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && current && items.includes(current)) {
      event.preventDefault();
      event.stopPropagation();
      current.click();
    }
  };

  const paneClass = vacant ? "inspector-pane inspector-vacant" : "inspector-pane";
  const paneProps = {
    ref: paneRef,
    className: paneClass,
    "aria-hidden": !open,
    inert: !open || undefined,
    tabIndex: -1 as const,
    role: "complementary" as const,
    "aria-label": "Inspector",
    onKeyDown: onPaneKeyDown,
  };

  if (!conversation || state.composing) {
    return (
      <aside {...paneProps}>
        <PanelResizeHandle panel="inspector" edge="start" />
        <div className="inspector-scroll">
          <EmptyState
            well
            align="start"
            icon="inspector"
            kicker="Inspector"
            title="Nothing to inspect"
            detail="Open a thread to see people, labels, and files."
          />
        </div>
      </aside>
    );
  }

  const people = conversation.participantEmails.map((email) => personFor(state, email));
  const threadMessages = state.messages[conversation.id] ?? [];
  const files = filesInMessages(threadMessages);
  const labels = state.gmailLabels;
  const applied = new Set(conversation.userLabelIDs ?? []);
  const muted = isThreadMuted(conversation.id);
  const waiting = conversationWaitingStatus(conversation, state);

  return (
    <aside {...paneProps}>
      <PanelResizeHandle panel="inspector" edge="start" />
      <div className="inspector-scroll">
        <section className="inspector-section">
          <div className="inspector-kicker">People</div>
          <div className="inspector-rows" role="list">
            {people.map((person) => (
              <InspectorPersonRow
                key={person.email}
                person={person}
                isSelf={normalizeEmail(person.email) === normalizeEmail(state.account?.email ?? "")}
                files={files.filter(({ message }) => normalizeEmail(message.from) === normalizeEmail(person.email))}
                selected={selectedKey === `person:${normalizeEmail(person.email)}`}
                onSelect={() => setSelectedKey(`person:${normalizeEmail(person.email)}`)}
              />
            ))}
          </div>
          <div className="inspector-actions">
            <button
              className={inspectorChipClass("mute", selectedKey, muted)}
              type="button"
              data-inspector-item=""
              data-inspector-key="mute"
              onClick={() => setThreadMuted(conversation.id, !muted)}
              onFocus={() => setSelectedKey("mute")}
              onPointerEnter={() => setSelectedKey("mute")}
            >
              {muted ? "Unmute thread" : "Mute thread"}
            </button>
            {waiting ? (
              <button
                className={inspectorChipClass("waiting", selectedKey, waiting === "waiting")}
                type="button"
                data-inspector-item=""
                data-inspector-key="waiting"
                onClick={() => actions().toggleWaitingDismiss(conversation.id)}
                onFocus={() => setSelectedKey("waiting")}
                onPointerEnter={() => setSelectedKey("waiting")}
              >
                {waitingDismissLabel(waiting)}
              </button>
            ) : null}
          </div>
        </section>
        {labels.length > 0 ? (
          <section className="inspector-section">
            <div className="inspector-kicker">Labels</div>
            <div className="inspector-rows inspector-label-list" role="list">
              {labels.map((label) => {
                const key = `label:${label.id}`;
                const on = applied.has(label.id);
                return (
                  <label
                    key={label.id}
                    className={inspectorRowClass("inspector-label-row", selectedKey === key)}
                    role="listitem"
                    data-inspector-item=""
                    data-inspector-key={key}
                    tabIndex={0}
                    onFocus={() => setSelectedKey(key)}
                    onPointerEnter={() => setSelectedKey(key)}
                  >
                    <input
                      type="checkbox"
                      tabIndex={-1}
                      checked={on}
                      onChange={() => actions().toggleUserLabel(label.id, conversation.id)}
                    />
                    <span className="inspector-label-swatch" style={{ background: labelSwatch(label) }} />
                    <span>{label.name}</span>
                  </label>
                );
              })}
            </div>
          </section>
        ) : null}
        <section className="inspector-section">
          <div className="inspector-kicker">Files</div>
          {files.length === 0 ? (
            <EmptyState
              compact
              align="start"
              icon="paperclip"
              title="No files"
              detail="Attachments in this thread appear here."
            />
          ) : (
            <div className="inspector-rows inspector-file-list">
              {files.map(({ file, message }) => {
                const key = `file:${file.id}`;
                return (
                  <InspectorFileRow
                    key={file.id}
                    file={file}
                    message={message}
                    senderName={personFor(state, message.from).name}
                    selected={selectedKey === key}
                    onSelect={() => setSelectedKey(key)}
                  />
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}

function inspectorRowClass(base: string, selected: boolean): string {
  return [base, selected ? "is-selected" : ""].filter(Boolean).join(" ");
}

function inspectorChipClass(key: string, selectedKey: string | null, on = false): string {
  return [
    "ghost-chip",
    "inspector-chip",
    on ? "is-on" : "",
    selectedKey === key ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function InspectorPersonRow({
  person,
  isSelf,
  files,
  selected,
  onSelect,
}: {
  person: Person;
  isSelf: boolean;
  files: { file: Attachment; message: Message }[];
  selected: boolean;
  onSelect: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(person.name);
  const [showingProfile, setShowingProfile] = useState(false);
  const [profileAnchor, setProfileAnchor] = useState<DOMRect | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | null>(null);
  const itemKey = `person:${normalizeEmail(person.email)}`;

  useEffect(() => {
    return () => {
      if (openTimer.current) window.clearTimeout(openTimer.current);
    };
  }, []);

  const openProfile = () => {
    const rect = profileAnchorRect(avatarRef.current);
    if (!rect) return;
    setProfileAnchor(rect);
    setShowingProfile(true);
  };

  const clearOpenTimer = () => {
    if (openTimer.current) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  };

  const onRowClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (renaming) return;
    setReturnFocus(event.currentTarget);
    if (event.detail === 0) {
      openProfile();
      return;
    }
    if (event.detail > 1) return;
    clearOpenTimer();
    openTimer.current = window.setTimeout(() => {
      openProfile();
      openTimer.current = null;
    }, 220);
  };

  return (
    <div
      className={inspectorRowClass("inspector-person", selected)}
      role="listitem"
    >
      <div
        className="inspector-person-hit"
        role="button"
        tabIndex={0}
        data-inspector-item=""
        data-inspector-key={itemKey}
        data-person-opener=""
        data-person-surface="inspector"
        data-person-email={person.email}
        data-person-self={isSelf ? "1" : "0"}
        data-person-files={String(files.length)}
        aria-label={isSelf ? "You" : `Profile · ${person.name}`}
        onClick={onRowClick}
        onFocus={onSelect}
        onPointerEnter={onSelect}
      >
        <div ref={avatarRef}>
          <Avatar person={person} size={26} title={isSelf ? "You" : `Profile · ${person.name}`} />
        </div>
        <div className="inspector-person-copy">
          {renaming && !isSelf ? (
            <input
              className="name-rename"
              value={nameDraft}
              autoFocus
              onClick={(event) => event.stopPropagation()}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={() => {
                actions().renamePerson(person.email, nameDraft);
                setRenaming(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  actions().renamePerson(person.email, nameDraft);
                  setRenaming(false);
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setRenaming(false);
                }
              }}
            />
          ) : (
            <strong
              className="inspector-person-name"
              title={isSelf ? "You" : "Click for profile · Double-click to edit name"}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                clearOpenTimer();
                if (isSelf) return;
                setShowingProfile(false);
                setNameDraft(person.name);
                setRenaming(true);
              }}
            >
              {isSelf ? "You" : person.name}
            </strong>
          )}
          <span className="inspector-email">{person.email}</span>
          {person.title || person.company ? (
            <span className="inspector-meta">{[person.title, person.company].filter(Boolean).join(" · ")}</span>
          ) : null}
        </div>
      </div>
      {showingProfile && profileAnchor ? (
        <PersonProfilePopover
          person={person}
          isSelf={isSelf}
          align="end"
          anchor={profileAnchor}
          files={files}
          returnFocus={returnFocus}
          onClose={() => setShowingProfile(false)}
        />
      ) : null}
    </div>
  );
}

function InspectorFileRow({
  file,
  message,
  senderName,
  selected,
  onSelect,
}: {
  file: Attachment;
  message: Message;
  senderName: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <AttachmentView
      attachment={file}
      message={message}
      layout="rail"
      senderName={senderName}
      itemKey={`file:${file.id}`}
      inspectable
      className={selected ? "is-selected" : undefined}
      onItemFocus={onSelect}
      onItemPointerEnter={onSelect}
    />
  );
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
