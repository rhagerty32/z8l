import { editorPlainText } from "../editorSettings";
import { actions, type AppState } from "../store";
import { Composer } from "./Composer";

export function ComposeNew({ state }: { state: AppState }) {
  const canSend = Boolean(state.compose.to.trim() && editorPlainText(state.compose.body));
  return (
    <section className="thread-pane compose-new">
      <header className="thread-header">
        <div className="thread-heading">
          <h2>New message</h2>
          <div className="thread-people">
            <span>Sends locally in this demo — no Gmail yet.</span>
          </div>
        </div>
        <button className="ghost-chip" type="button" onClick={() => actions().cancelCompose()}>
          Cancel
        </button>
      </header>
      <div className="compose-fields">
        <label>
          <span>To</span>
          <input
            value={state.compose.to}
            onChange={(e) => actions().patchCompose({ to: e.target.value })}
            placeholder="maya@northline.co"
            autoFocus
          />
        </label>
        <label>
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
        />
      </div>
    </section>
  );
}
