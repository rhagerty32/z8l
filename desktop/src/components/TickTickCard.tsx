import { useEffect, useState } from "react";
import { desktopAPI } from "../desktopApi";
import { disconnectTickTick, refreshTickTickStatus, saveTickTickToken, useTickTick } from "../ticktickStore";
import { isUiPreviewEnv } from "../uiPreview";

const TICKTICK_HOME = "https://ticktick.com";
const TICKTICK_DOCS = "https://developer.ticktick.com/";

async function openTickTick(url: string) {
  const api = desktopAPI();
  if (api?.openTickTickLink) {
    await api.openTickTickLink(url);
    return;
  }
  window.open(url, "_blank", "noreferrer");
}

function TickTickLink({ href, children }: { href: string; children: string }) {
  return (
    <button className="ticktick-link" type="button" onClick={() => void openTickTick(href)}>
      {children}
    </button>
  );
}

export function TickTickCard() {
  const ticktick = useTickTick();
  const preview = isUiPreviewEnv();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refreshTickTickStatus();
  }, []);

  const save = async () => {
    if (!token.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveTickTickToken(token);
      setToken("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the token.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grok-setup">
      <ol className="grok-steps">
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            1
          </span>
          <div className="grok-step-body">
            <strong>Open TickTick on the web</strong>
            <p>
              Go to <TickTickLink href={TICKTICK_HOME}>ticktick.com</TickTickLink> and sign in. Use the web app. The
              desktop app does not show the token page.
            </p>
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            2
          </span>
          <div className="grok-step-body">
            <strong>Open the API Token page</strong>
            <p>Click your avatar in the top-left corner. Then open Settings → Account → API Token.</p>
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            3
          </span>
          <div className="grok-step-body">
            <strong>Paste the token below</strong>
            <p>Create the token, copy it, and paste it in the field under these steps.</p>
          </div>
        </li>
      </ol>

      <p className="plugin-settings-note">
        Keep the token private. If it leaks, revoke it on the same page and create a new one. The Open API notes are on{" "}
        <TickTickLink href={TICKTICK_DOCS}>developer.ticktick.com</TickTickLink>.
      </p>

      {ticktick.configured ? (
        <div className="plugin-identity">
          <div>
            <strong>Token saved</strong>
            <span>The TickTick icon is in the thread header.</span>
          </div>
          <button className="ghost-chip" type="button" onClick={() => void disconnectTickTick()}>
            Disconnect
          </button>
        </div>
      ) : null}

      <div className="plugin-fields">
        <label className="plugin-field" data-plugin-field="ticktick-token">
          <span>API token</span>
          <form
            className="plugin-key-row"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <input
              className="settings-text-input"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              aria-label="TickTick API token"
              placeholder={ticktick.configured ? "Token saved — paste to replace" : "Paste the API token"}
              aria-invalid={Boolean(error)}
              onChange={(event) => {
                setToken(event.target.value);
                setError(null);
              }}
            />
            <button className={token.trim() ? "primary-chip" : "settings-save"} type="submit" disabled={!token.trim() || busy || preview}>
              {busy ? "Saving…" : "Save"}
            </button>
          </form>
        </label>
      </div>
      {error ? <p className="plugin-note is-plain">{error}</p> : null}
      <p className="plugin-settings-note">The header button makes a TickTick task from the thread. The task notes hold a link back to the thread.</p>
    </div>
  );
}
