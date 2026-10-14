import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { editorPlainText } from "../editorSettings";
import { getBinding } from "../shortcuts";
import { actions, type AppState } from "../store";
import { isUiPreviewEnv, recipientPreview } from "../uiPreview";
import { Composer, scheduleHelpFor } from "./Composer";
import { RecipientHeader, uniquedEmails, type AddressBook } from "./RecipientEditor";
import { ShortcutKeys } from "./ShortcutHint";

/** Menus and prompts that already consume Escape. Compose stays open until they close. */
const NESTED_OVERLAY =
  ".recipient-typeahead, .composer-color-popover, .composer-size-popover, .composer-hubspot-popover, .slash-menu, .send-later-menu, .reply-mode-popover, .composer-prompt, .person-popover";

export function composeNestedOverlayOpen(): boolean {
  return Boolean(document.querySelector(NESTED_OVERLAY));
}

function focusAfterComposeCancel() {
  const restore = () => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      active !== document.documentElement &&
      active.isConnected
    ) {
      return;
    }
    const next =
      document.querySelector<HTMLElement>(".empty-thread .empty-connect") ??
      document.querySelector<HTMLElement>(".list-header-actions [aria-label='New message']") ??
      document.querySelector<HTMLElement>(".conv-row");
    next?.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  };
  requestAnimationFrame(() => {
    restore();
    requestAnimationFrame(restore);
  });
}

export function cancelComposeKeepingFocus() {
  actions().cancelCompose();
  focusAfterComposeCancel();
}

function onCancelKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
  if (event.nativeEvent.isComposing || event.key === "Process") return;
  if (event.key !== "Enter" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  cancelComposeKeepingFocus();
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

export function ComposeNew({ state }: { state: AppState }) {
  const [expanded, setExpanded] = useState(true);
  const [beforeSolo, setBeforeSolo] = useState<AddressBook | null>(null);
  const people = Object.values(state.people);
  const to = uniquedEmails(
    state.compose.toEmails?.length ? state.compose.toEmails : [state.compose.to],
  );
  const cc = uniquedEmails(state.compose.cc ?? []);
  const bcc = uniquedEmails(state.compose.bcc ?? []);
  const canSend = Boolean(to.length && editorPlainText(state.compose.body));
  const hasRecipientRef = useRef(to.length > 0);
  hasRecipientRef.current = to.length > 0;

  useLayoutEffect(() => {
    if (isUiPreviewEnv() && recipientPreview().mode !== "off") return;
    const place = () => focusComposeEntry(hasRecipientRef.current);
    place();
    const frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, []);

  const patchAddressing = (next: AddressBook) => {
    actions().patchCompose({
      to: next.to[0] ?? "",
      toEmails: next.to,
      cc: next.cc,
      bcc: next.bcc,
    });
  };

  return (
    <section className="thread-pane compose-new">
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
          onClick={() => cancelComposeKeepingFocus()}
          onKeyDown={onCancelKeyDown}
        >
          Cancel
          <ShortcutKeys binding={getBinding("cancel")} />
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
            />
            <label className="compose-subject">
              <span>Subject</span>
              <input
                value={state.compose.subject}
                onChange={(e) => actions().patchCompose({ subject: e.target.value })}
                placeholder="Optional. Leave blank for a DM-style thread."
              />
            </label>
          </div>
          <Composer
            placeholder="Write the first message…"
            value={state.compose.body}
            onChange={(body) => actions().patchCompose({ body })}
            onSend={() => {
              if (canSend) actions().sendNew();
            }}
            reviewKey="compose"
            accountId={state.account?.email}
            onSendReviewed={() => {
              if (canSend) actions().sendReviewedNew();
            }}
            scheduleHelp={scheduleHelpFor(state)}
            onScheduleLater={(sendAt) => {
              if (canSend) actions().scheduleNew(sendAt);
            }}
            hubspotDraftId="new"
            addressing={{ to, cc, bcc }}
            people={people}
            labels={state.gmailLabels}
            mergeContext={{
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
            }}
            pendingLabels={state.compose.pendingLabels ?? []}
            onPendingLabelsChange={(pendingLabels) => actions().patchCompose({ pendingLabels })}
            pendingAttachments={state.compose.attachments ?? []}
            onPendingAttachmentsChange={(attachments) => actions().patchCompose({ attachments })}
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
          />
        </div>
      </div>
    </section>
  );
}
