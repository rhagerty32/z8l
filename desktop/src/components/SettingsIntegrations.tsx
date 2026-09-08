import { useEffect, useRef, useState } from "react";
import { CircleHelp } from "lucide-react";
import grokBotIcon from "../assets/grokbot.png";
import hubspotIcon from "../assets/hubspot.webp";
import tailscaleIcon from "../assets/tailscale.png";
import { desktopAPI } from "../desktopApi";
import {
  hubspotAddressConfigured,
  setHubSpotApiConfigured,
  setHubSpotBccAddress,
  useHubSpot,
} from "../hubspotStore";
import { grokBotConfigured, patchGrokBot, useIntegrations } from "../integrations";
import { formatLastSeen, useTailscale } from "../tailscaleStore";
import { SlackCard } from "./SlackSend";

export function SettingsIntegrations() {
  const { grokBot } = useIntegrations();
  const tailscale = useTailscale();
  const [now, setNow] = useState(Date.now());
  const [showKey, setShowKey] = useState(false);
  const ready = grokBotConfigured(grokBot);
  const users = tailscale.activeUsers ?? [];
  const status = tailscale.connected && tailscale.listening ? "connected" : tailscale.cliFound ? "partial" : "off";

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>Plugins</h2>
          <p>Grok Bot, Tailscale teammates, HubSpot, and Slack.</p>
        </div>
      </header>
      <div className="settings-body settings-integrations-body">
        <div className="integration-card">
          <div className="integration-card-head">
            <img className="integration-mark" src={tailscaleIcon} alt="" width={36} height={36} />
            <div className="integration-card-copy">
              <strong>Tailscale</strong>
              <span>{tailscale.help}</span>
            </div>
            <span className={`integration-status is-${status}`}>
              {status === "connected" ? "Connected" : status === "partial" ? "Not connected" : "Off"}
            </span>
          </div>
          <dl className="integration-facts">
            <div>
              <dt>Tailscale</dt>
              <dd>{tailscale.cliFound ? tailscale.backendState : "Not found"}</dd>
            </div>
            <div>
              <dt>z8l presence</dt>
              <dd>{tailscale.listening ? "Listening on tailnet" : "Not listening"}</dd>
            </div>
            {tailscale.tailnet ? (
              <div>
                <dt>Tailnet</dt>
                <dd>{tailscale.tailnet}</dd>
              </div>
            ) : null}
            {tailscale.self ? (
              <div>
                <dt>This device</dt>
                <dd>
                  {tailscale.self.hostname}
                  {tailscale.self.ip ? ` · ${tailscale.self.ip}` : ""}
                </dd>
              </div>
            ) : null}
          </dl>
          <div className="integration-people">
            <strong>Active users</strong>
            {users.length === 0 ? (
              <p className="pref-empty">Nobody else with z8l open yet. They need Tailscale and z8l running.</p>
            ) : (
              <ul className="pref-people">
                {users.map((user) => (
                  <li key={user.email.toLowerCase()}>
                    <span
                      className={user.active ? "presence-dot is-on" : "presence-dot"}
                      title={user.active ? "Active" : "Away"}
                      aria-hidden
                    />
                    <div>
                      <strong>{user.name}</strong>
                      <span>
                        {formatLastSeen(user.seenAt, now)}
                        {user.email ? ` · ${user.email}` : ""}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="integration-card">
          <div className="integration-card-head">
            <img className="integration-mark" src={grokBotIcon} alt="" width={36} height={36} />
            <div className="integration-card-copy">
              <strong>Grok Bot</strong>
              <span>
                {grokBot.enabled && ready
                  ? "On — the Grok Bot icon appears in the thread header."
                  : "POST a Gmail thread id and prompt. Grok Bot fetches the mail and replies in chat."}
              </span>
            </div>
            <button
              className={grokBot.enabled ? "pref-switch is-on" : "pref-switch"}
              type="button"
              role="switch"
              aria-checked={grokBot.enabled}
              aria-label="Grok Bot"
              onClick={() => patchGrokBot({ enabled: !grokBot.enabled })}
            />
          </div>

          <div className="integration-fields">
            <label className="integration-field">
              <span>POST to</span>
              <input
                className="settings-text-input"
                value={grokBot.postUrl}
                onChange={(e) => patchGrokBot({ postUrl: e.target.value })}
                placeholder="https://…"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="integration-field">
              <span>Header</span>
              <input
                className="settings-text-input"
                value={grokBot.header}
                onChange={(e) => patchGrokBot({ header: e.target.value })}
                placeholder="Authorization"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="integration-field">
              <span>Key</span>
              <div className="integration-key-row">
                <input
                  className="settings-text-input"
                  type={showKey ? "text" : "password"}
                  value={grokBot.key}
                  onChange={(e) => patchGrokBot({ key: e.target.value })}
                  placeholder="Webhook secret (crsr_…)"
                  spellCheck={false}
                  autoComplete="off"
                />
                <button className="ghost-chip" type="button" onClick={() => setShowKey((on) => !on)}>
                  {showKey ? "Hide" : "Show"}
                </button>
              </div>
            </label>
          </div>
          <p className="pref-note">
            POSTs JSON <code>{`{ "threadId", "prompt" }`}</code>. Cursor / Agent Hub: paste the <code>crsr_…</code>{" "}
            secret in Key; Header can stay blank. Empty prompts fall back to summarize and draft a reply.
          </p>
        </div>

        <HubSpotCard />
        <SlackCard />
      </div>
    </>
  );
}

function FieldHelp({ text }: { text: string }) {
  return (
    <span className="settings-help" tabIndex={0} aria-label={text}>
      <CircleHelp size={13} strokeWidth={1.75} aria-hidden />
      <span className="settings-help-tip" role="tooltip">
        {text}
      </span>
    </span>
  );
}

function HubSpotCard() {
  const prefs = useHubSpot();
  const [draft, setDraft] = useState(prefs.bccAddress);
  const [token, setToken] = useState("");
  const [tokenSaved, setTokenSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [tokenBusy, setTokenBusy] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void desktopAPI()
      ?.hubspotStatus?.()
      .then((status) => {
        setTokenSaved(Boolean(status?.configured));
        setHubSpotApiConfigured(Boolean(status?.configured));
      })
      .catch(() => setTokenSaved(false));
    return () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    };
  }, []);

  const unchanged = draft === prefs.bccAddress;
  const typed = draft.trim();

  const flashSaved = () => {
    setJustSaved(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setJustSaved(false), 1600);
  };

  const save = () => {
    if (unchanged) return;
    if (typed && !hubspotAddressConfigured(draft)) {
      setError("Enter an address that looks like an email.");
      setJustSaved(false);
      return;
    }
    setHubSpotBccAddress(typed);
    setDraft(typed);
    setError(null);
    flashSaved();
  };

  const saveToken = async () => {
    const api = desktopAPI();
    if (!api?.hubspotSetToken) {
      setTokenError("HubSpot needs the Electron app.");
      return;
    }
    setTokenBusy(true);
    setTokenError(null);
    try {
      const status = await api.hubspotSetToken(token);
      setTokenSaved(status.configured);
      setHubSpotApiConfigured(status.configured);
      setToken("");
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : "Could not save the token.");
    } finally {
      setTokenBusy(false);
    }
  };

  return (
    <div className="integration-card">
      <div className="integration-card-head">
        <img className="integration-mark" src={hubspotIcon} alt="" width={36} height={36} />
        <div className="integration-card-copy">
          <strong>HubSpot</strong>
          <span>Track sent mail, and attach contacts, companies, and deals.</span>
        </div>
        <span className={`integration-status is-${tokenSaved || hubspotAddressConfigured(prefs.bccAddress) ? "connected" : "off"}`}>
          {tokenSaved ? "Connected" : hubspotAddressConfigured(prefs.bccAddress) ? "BCC only" : "Off"}
        </span>
      </div>
      <div className="settings-field integration-hubspot-fields">
        <div className="settings-field-label">
          <strong>
            BCC address
            <FieldHelp text="Sent mail is BCC’d when Track with HubSpot is on. Optional if you only attach records." />
          </strong>
        </div>
        <form
          className="settings-field-row"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <input
            className="settings-text-input"
            type="email"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
              setJustSaved(false);
            }}
            placeholder="xxxxxxxx@bcc.hubspot.com"
            aria-invalid={Boolean(error)}
          />
          <button className={unchanged ? "settings-save" : "primary-chip"} type="submit" disabled={unchanged}>
            Save
          </button>
          {justSaved ? <span className="settings-save-note">Saved</span> : null}
        </form>
        {error ? <p className="settings-error">Enter an address that looks like an email.</p> : null}

        <div className="settings-field-label settings-field-label-sub">
          <strong>
            Private app token
            <FieldHelp text="Create a private app with contacts, companies, and deals (read) plus emails (write). Stored encrypted on this Mac." />
          </strong>
        </div>
        <form
          className="settings-field-row"
          onSubmit={(e) => {
            e.preventDefault();
            void saveToken();
          }}
        >
          <input
            className="settings-text-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setTokenError(null);
            }}
            placeholder={tokenSaved ? "Token saved — paste to replace" : "pat-na1-…"}
            aria-invalid={Boolean(tokenError)}
          />
          <button
            className={token.trim() ? "primary-chip" : "settings-save"}
            type="submit"
            disabled={tokenBusy || (!token.trim() && !tokenSaved)}
          >
            {token.trim() ? "Save" : tokenSaved ? "Remove" : "Save"}
          </button>
        </form>
        {tokenError ? <p className="settings-error">{tokenError}</p> : null}
      </div>
    </div>
  );
}
