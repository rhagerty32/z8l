import { memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import {
  isThreadMuted,
  useAppPrefs,
} from "../appPrefs";
import { labelSwatch } from "../labelStorage";
import { inspectorKeyAction, type InspectorCommand } from "../inspectorNav";
import { initialsFrom } from "../person";
import { shownThreadMessages } from "../reactionRules";
import { actions, conversationWaitingStatus, useDeferredAppPick, type AppState } from "../store";
import { alignLabel, alignMute, bulkWaiting, idsTouching } from "../threadBulk";
import { sidebarUserLabels } from "../todo";
import { labelDisplayPath } from "../labelTree";
import { waitingDismissLabel } from "./WaitingDismissControl";
import { normalizeEmail } from "../teamAlignment";
import { withAccountPhoto } from "../format";
import { selfEmailSet } from "../person";
import type { Attachment, Message, Person } from "../types";
import { personPreview, personPreviewOpener } from "../uiPreview";
import { useAttachmentHashes } from "../attachmentHashStore";
import { AttachmentView, uniqueFilesNow } from "./AttachmentViews";
import { Avatar } from "./Avatar";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState, SurfaceHint } from "./EmptyState";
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

const INSPECTOR_KEYS = [
  "people",
  "composing",
  "nav",
  "messages",
  "draftAttachmentsByThread",
  "gmailLabels",
  "account",
  "google",
  "conversations",
  "selectedID",
] as const;

export const ThreadInspector = memo(function ThreadInspector({ open }: { open: boolean }) {
  const state = useDeferredAppPick(INSPECTOR_KEYS);
  const conversation = state.conversations.find((c) => c.id === state.selectedID) ?? null;
  const paneRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const vacant = !conversation || state.composing;
  useAppPrefs();
  /** Re-render when a repeat is confirmed, so the file list collapses without a reopen. */
  useAttachmentHashes();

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
      if (
        prev instanceof HTMLElement &&
        !pane.contains(prev) &&
        !prev.closest(".person-popover, .attach-preview, .attach-preview-card, [data-z8l-menu], .menu")
      ) {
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
    const pane = paneRef.current;
    pane?.querySelectorAll(".is-kb-focus").forEach((node) => node.classList.remove("is-kb-focus"));
    if (!item) return;
    item.classList.add("is-kb-focus");
    item.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    item.scrollIntoView({ block: "nearest", inline: "nearest" });
    setSelectedKey(itemKeyOf(item));
  };

  const runItem = (item: HTMLElement | null) => {
    if (!item) return;
    const box = item.matches("label") ? item.querySelector<HTMLInputElement>("input[type='checkbox']") : null;
    if (box) {
      box.click();
      return;
    }
    item.click();
  };

  const applyCommand = (items: HTMLElement[], command: InspectorCommand) => {
    if (command.type === "back") {
      paneRef.current?.querySelectorAll(".is-kb-focus").forEach((node) => node.classList.remove("is-kb-focus"));
      restoreReadingFocus(restoreRef.current);
      return;
    }
    if (command.type === "move") {
      activate(items[command.index] ?? null);
      return;
    }
    if (command.type === "open") {
      const item = items[command.index] ?? null;
      activate(item);
      runItem(item);
    }
  };

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!open || event.nativeEvent.isComposing || event.key === "Process") return;
    if (isInspectorTyping(event.target)) return;

    const pane = paneRef.current;
    if (!pane?.contains(event.target as Node)) return;
    if (document.querySelector("[data-z8l-menu], [data-z8l-snooze]")) return;

    const items = inspectorItems(pane);
    const target = event.target instanceof HTMLElement ? event.target : null;
    const current = target?.closest<HTMLElement>("[data-inspector-item]") ?? null;
    const active = current ? items.indexOf(current) : -1;
    const result = inspectorKeyAction(items.length, active, {
      key: event.key,
      shift: event.shiftKey,
      meta: event.metaKey,
      alt: event.altKey,
      ctrl: event.ctrlKey,
    });
    if (!result.handled) return;
    event.preventDefault();
    event.stopPropagation();
    applyCommand(items, result.command);
  };

  useEffect(() => {
    const onCommand = (event: Event) => {
      const key = (event as CustomEvent<string>).detail;
      const pane = paneRef.current;
      if (!key || !pane || pane.hasAttribute("inert") || pane.getAttribute("aria-hidden") === "true") return;
      const items = inspectorItems(pane);
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      let current = active?.closest<HTMLElement>("[data-inspector-item]") ?? null;
      if (!current || !pane.contains(current)) current = null;
      const index = current ? items.indexOf(current) : -1;
      const result = inspectorKeyAction(items.length, index, { key });
      if (result.command.type === "noop") return;
      applyCommand(items, result.command);
    };
    window.addEventListener("z8l-inspector-command", onCommand as EventListener);
    return () => window.removeEventListener("z8l-inspector-command", onCommand as EventListener);
  });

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
            title="Nothing open"
            art={<EmptyIllustration name="nothing-selected" />}
            hint={
              <SurfaceHint
                label="Compose"
                onClick={() => actions().beginCompose()}
              />
            }
          />
        </div>
        </aside>
    );
  }

  const people = conversation.participantEmails.map((email) => personFor(state, email));
  const threadMessages = shownThreadMessages(state.messages[conversation.id] ?? []);
  const draftFiles = state.draftAttachmentsByThread[conversation.id] ?? [];
  const files = uniqueFilesNow(
    draftFiles.length && state.account
      ? [
          ...threadMessages,
          {
            id: `composer-files:${conversation.id}`,
            conversationID: conversation.id,
            from: state.account.email,
            sentAt: "",
            body: "",
            recipientEmails: [],
            attachments: draftFiles,
            isDraft: true,
          },
        ]
      : threadMessages,
  );
  const labels = sidebarUserLabels(state.gmailLabels);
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
              onClick={() => alignMute(idsTouching(conversation.id), conversation.id)}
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
                onClick={() => bulkWaiting(idsTouching(conversation.id), state.nav.kind === "waiting")}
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
                  >
                    <span className="label-check">
                      <input
                        type="checkbox"
                        tabIndex={-1}
                        checked={on}
                        onChange={() => alignLabel(idsTouching(conversation.id), label.id, !on)}
                      />
                      <svg viewBox="0 0 12 12" aria-hidden>
                        <path d="M2.4 6.1 5.05 8.7 9.7 3.4" />
                      </svg>
                    </span>
                    <span className="inspector-label-swatch" style={{ background: labelSwatch(label) }} />
                    <span title={labelDisplayPath(label.name)}>{labelDisplayPath(label.name)}</span>
                  </label>
                );
              })}
            </div>
          </section>
        ) : null}
        <section className="inspector-section">
          <div className="inspector-kicker">Files</div>
          {files.length === 0 ? (
            <EmptyState title="No files" />
          ) : (
            <div className="inspector-rows inspector-file-list">
              {files.map(({ file, message, copies }) => {
                const key = `file:${file.id}`;
                return (
                  <InspectorFileRow
                    key={file.id}
                    file={file}
                    copies={copies}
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
});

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
  const itemKey = `person:${normalizeEmail(person.email)}`;

  const openProfile = () => {
    const rect = profileAnchorRect(avatarRef.current);
    if (!rect) return;
    setProfileAnchor(rect);
    setShowingProfile(true);
  };

  const onRowClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (renaming) return;
    setReturnFocus(event.currentTarget);
    if (event.detail > 1) return;
    openProfile();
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
  copies,
  file,
  message,
  senderName,
  selected,
  onSelect,
}: {
  copies?: number;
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
      copies={copies}
      senderName={senderName}
      itemKey={`file:${file.id}`}
      inspectable
      className={selected ? "is-selected" : undefined}
      onItemFocus={onSelect}
      onItemPointerEnter={onSelect}
    />
  );
}

function personFor(state: Pick<AppState, "people" | "account" | "google">, email: string): Person {
  const key = normalizeEmail(email);
  const found = state.people[key] ?? state.people[email];
  if (found) {
    return selfEmailSet(state.account, state.google?.email).has(key)
      ? withAccountPhoto(found, state.account, state.google, state.people)
      : found;
  }
  return {
    name: email,
    email,
    initials: initialsFrom(email),
    color: "gray",
  };
}
