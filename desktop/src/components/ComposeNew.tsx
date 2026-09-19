import { useState } from "react";
import { editorPlainText } from "../editorSettings";
import { getBinding } from "../shortcuts";
import { actions, type AppState } from "../store";
import { Composer, scheduleHelpFor } from "./Composer";
import { RecipientHeader, uniquedEmails, type AddressBook } from "./RecipientEditor";
import { ShortcutKeys } from "./ShortcutHint";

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
        <button className="ghost-chip compose-cancel" type="button" onClick={() => actions().cancelCompose()}>
          Cancel
          <ShortcutKeys binding={getBinding("cancel")} />
        </button>
      </header>
      <div className="compose-sheet">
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
              placeholder="Optional — leave blank for a DM-style thread"
            />
          </label>
        </div>
        <div className="compose-body">
          <Composer
            placeholder="Write the first message…"
            value={state.compose.body}
            onChange={(body) => actions().patchCompose({ body })}
            onSend={() => {
              if (canSend) actions().sendNew();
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
