import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { focusComposerOrigin } from "../composerCommands";
import { focusComposerField } from "../composerFields";
import { editorHasContent } from "../editorSettings";
import { actions, useAppPick } from "../store";
import { cancelComposerFlushes, flushComposers } from "../composerFlush";
import { isUiPreviewEnv, recipientPreview } from "../uiPreview";
import { useComposeFileDrop } from "../attachmentDrop";
import { AttachDropOverlay } from "./AttachDropOverlay";
import { Composer, scheduleHelpFor } from "./Composer";
import { RecipientHeader, uniquedEmails, type AddressBook } from "./RecipientEditor";
import { FromPicker, useSendAsIdentities } from "./FromPicker";

/** Menus and prompts that already consume Escape. Compose stays open until they close. */
const NESTED_OVERLAY =
  ".recipient-typeahead, .composer-color-popover, .composer-size-popover, .composer-hubspot-popover, .composer-link-popover, .slash-menu, .send-later-menu, .reply-mode-popover, .composer-prompt, .person-popover";

export function composeNestedOverlayOpen(): boolean {
  return Boolean(document.querySelector(NESTED_OVERLAY));
}

function focusAfterComposeClose() {
  const restore = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement &&
      active.isConnected &&
      !active.closest(".compose-new")
    ) {
      return;
    }
    focusComposerOrigin();
  };
  requestAnimationFrame(() => {
    restore();
    requestAnimationFrame(restore);
  });
}

export function minimizeComposeKeepingFocus() {
  // The parked draft is read from the store: land coalesced keystrokes first.
  flushComposers();
  actions().minimizeCompose();
  focusAfterComposeClose();
}

export function discardComposeKeepingFocus() {
  cancelComposerFlushes();
  actions().cancelCompose();
  focusAfterComposeClose();
}

function onCloseKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (event.nativeEvent.isComposing || event.key === "Process") return;
  if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  minimizeComposeKeepingFocus();
}

/** Put the caret in To, or in the body when a recipient is already there. */
function focusComposeEntry(hasRecipient: boolean) {
  const root = document.querySelector(".compose-new");
  if (!root) return;
  const toField = root.querySelector<HTMLElement>("[data-recipient-key='to']");
  const editor = root.querySelector<HTMLElement>(".composer-editor");
  const target = hasRecipient ? (editor ?? toField) : (toField ?? editor);
  if (!target || document.activeElement === target) return;
  target.focus({ preventScroll: true });
}

const EMPTY_LABELS: never[] = [];
const EMPTY_ATTACHMENTS: never[] = [];

const COMPOSE_NEW_KEYS = [
  "compose",
  "people",
  "account",
  "google",
  "scheduleConfigured",
  "gmailLabels",
  "schedulingIDs",
  "queueingSendKeys",
] as const;

export function ComposeNew() {
  // Was the whole store: every sync delta re-rendered the compose surface.
  const state = useAppPick(COMPOSE_NEW_KEYS);
  const [expanded, setExpanded] = useState(true);
  const [pendingTo, setPendingTo] = useState("");
  const sendAs = useSendAsIdentities();
  const [beforeSolo, setBeforeSolo] = useState<AddressBook | null>(null);
  const people = useMemo(() => Object.values(state.people), [state.people]);
  const to = useMemo(
    () => uniquedEmails(state.compose.toEmails?.length ? state.compose.toEmails : [state.compose.to]),
    [state.compose.toEmails, state.compose.to],
  );
  const cc = useMemo(() => uniquedEmails(state.compose.cc ?? []), [state.compose.cc]);
  const bcc = useMemo(() => uniquedEmails(state.compose.bcc ?? []), [state.compose.bcc]);
  const addressing = useMemo(() => ({ to, cc, bcc }), [to, cc, bcc]);
  const canDiscard = Boolean(
    to.length ||
      cc.length ||
      bcc.length ||
      state.compose.subject.trim() ||
      editorHasContent(state.compose.body) ||
      state.compose.attachments?.length ||
      state.compose.pendingLabels?.length,
  );
  const hasRecipientRef = useRef(to.length > 0);
  hasRecipientRef.current = to.length > 0;
  const [attachLanded, setAttachLanded] = useState(false);
  const landedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(landedTimer.current), []);
  const attachDrop = useComposeFileDrop(() => {
    setAttachLanded(true);
    window.clearTimeout(landedTimer.current);
    landedTimer.current = window.setTimeout(() => setAttachLanded(false), 320);
  });

  useLayoutEffect(() => {
    if (isUiPreviewEnv() && recipientPreview().mode !== "off") return;
    const place = () => focusComposeEntry(hasRecipientRef.current);
    place();
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, []);

  const patchAddressing = useCallback((next: AddressBook) => {
    actions().patchCompose({
      to: next.to[0] ?? "",
      toEmails: next.to,
      cc: next.cc,
      bcc: next.bcc,
    });
  }, []);
  // Stable props so the memoized Composer skips subject/recipient renders.
  const onBodyChange = useCallback((body: string) => actions().patchCompose({ body }), []);
  const onSendNew = useCallback(
    (followUp?: Parameters<ReturnType<typeof actions>["sendNew"]>[0]) => actions().sendNew(followUp),
    [],
  );
  const onSendReviewedNew = useCallback(() => actions().sendReviewedNew(), []);
  const onScheduleNew = useCallback((sendAt: string) => actions().scheduleNew(sendAt), []);
  const onPendingLabelsChange = useCallback(
    (pendingLabels: typeof state.compose.pendingLabels) => actions().patchCompose({ pendingLabels }),
    [],
  );
  const onPendingAttachmentsChange = useCallback(
    (attachments: typeof state.compose.attachments) => actions().patchCompose({ attachments }),
    [],
  );
  const mergeContext = useMemo(
    () => ({
      recipient: state.people[to[0] ?? ""] ?? null,
      sender: state.account
        ? (state.people[state.account.email] ?? {
            name: state.account.displayName,
            email: state.account.email,
            initials: state.account.displayName.slice(0, 1).toUpperCase(),
            color: state.account.color,
          })
        : null,
      subject: state.compose.subject,
    }),
    [state.people, state.account, state.compose.subject, to],
  );

  return (
    <section
      className={["thread-pane compose-new", attachDrop.file && !attachDrop.invalid ? "is-os-file-drag" : "", attachLanded ? "is-attach-landed" : ""].filter(Boolean).join(" ")}
      onDragEnter={attachDrop.onDragEnter}
      onDragOver={attachDrop.onDragOver}
      onDragLeave={attachDrop.onDragLeave}
      onDrop={attachDrop.onDrop}
    >
      <header className="thread-header compose-new-header">
        <div className="thread-heading">
          <span className="thread-kicker">Compose</span>
          <h2>New message</h2>
          <div className="thread-people">
            <span>Local preview · stays on this device</span>
          </div>
        </div>
        <button
          className="ghost-chip compose-cancel"
          type="button"
          onClick={() => minimizeComposeKeepingFocus()}
          onKeyDown={onCloseKeyDown}
        >
          Close
        </button>
      </header>
      <div className="compose-sheet">
        <div className="compose-body">
          <div className="compose-fields">
            <RecipientHeader
              to={to}
              cc={cc}
              bcc={bcc}
              people={people}
              expanded={expanded}
              onExpandedChange={setExpanded}
              onChange={patchAddressing}
              demandExtraLanes
              onPendingTo={setPendingTo}
            />
            {sendAs.length >= 2 ? (
              <div className="compose-from">
                <FromPicker />
              </div>
            ) : null}
            <label className="compose-subject">
              <span>Subject</span>
              <input
                data-composer-field="subject"
                value={state.compose.subject}
                onChange={(e) => actions().patchCompose({ subject: e.target.value })}
                onKeyDown={(event) => {
                  if (event.key !== "Tab" || event.altKey || event.metaKey || event.ctrlKey) return;
                  if (focusComposerField(event.currentTarget, event.shiftKey ? -1 : 1)) event.preventDefault();
                }}
                placeholder="Optional. Leave blank for a DM-style thread."
              />
            </label>
          </div>
          <Composer
            placeholder="Write the first message…"
            value={state.compose.body}
            onChange={onBodyChange}
            onSend={onSendNew}
            reviewKey="compose"
            accountId={state.account?.email}
            onSendReviewed={onSendReviewedNew}
            scheduleHelp={scheduleHelpFor(state)}
            onScheduleLater={onScheduleNew}
            hubspotDraftId="new"
            addressing={addressing}
            people={people}
            labels={state.gmailLabels}
            mergeContext={mergeContext}
            pendingLabels={state.compose.pendingLabels ?? EMPTY_LABELS}
            onPendingLabelsChange={onPendingLabelsChange}
            pendingAttachments={state.compose.attachments ?? EMPTY_ATTACHMENTS}
            onPendingAttachmentsChange={onPendingAttachmentsChange}
            onSolo={(person) => {
              if (!beforeSolo) setBeforeSolo({ to, cc, bcc });
              patchAddressing({ to: [person.email], cc: [], bcc: [] });
              setExpanded(true);
            }}
            onReplyAll={() => {
              if (beforeSolo) {
                patchAddressing(beforeSolo);
                setBeforeSolo(null);
              }
              setExpanded(true);
            }}
            dock="new"
            canDiscard={canDiscard}
            onDiscard={discardComposeKeepingFocus}
            onMinimize={minimizeComposeKeepingFocus}
            noticeKey="compose"
            pendingTo={pendingTo}
            scheduling={state.schedulingIDs.includes("new")}
            queueing={state.queueingSendKeys.includes("new") || state.queueingSendKeys.includes("schedule:new")}
            draftSaveKey="compose:open"
          />
        </div>
      </div>
      {attachDrop.file ? (
        <AttachDropOverlay
          title="Drop to attach to this message"
          toName={people.find((person) => person.email.toLowerCase() === (to[0] ?? "").toLowerCase())?.name}
          preview={attachDrop.preview}
          invalid={attachDrop.invalid}
          settling={attachDrop.settling}
          leaving={attachDrop.leaving}
        />
      ) : null}
    </section>
  );
}
