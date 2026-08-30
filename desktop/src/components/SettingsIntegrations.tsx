import { useEffect, useRef, useState } from "react";
import { CircleHelp, Waypoints } from "lucide-react";
import grokBotIcon from "../assets/grokbot.png";
import { desktopAPI, type TailscalePeer } from "../desktopApi";
import {
  hubspotAddressConfigured,
  setHubSpotApiConfigured,
  setHubSpotBccAddress,
  useHubSpot,
} from "../hubspotStore";
import { HubSpotIcon } from "../icons";
import { grokBotConfigured, patchGrokBot, useIntegrations } from "../integrations";
import { useTailscale } from "../tailscaleStore";

const HIDDEN_HOSTS = new Set([
  "spotsentry",
  "raspberrypi",
  "spotbot",
  "devcpu",
  "spot-parking-demo-computer",
]);

function hostLabel(raw: string): string {
  return raw.trim().toLowerCase().split(".")[0] ?? "";
}

function isHiddenTailscalePeer(peer: TailscalePeer): boolean {
  if (peer.tagged) return true;
  const login = peer.loginName.trim().toLowerCase();
  const display = peer.displayName.trim().toLowerCase();
  if (login === "tagged-devices" || display === "tagged devices") return true;
  const labels = [peer.hostname, peer.displayName]
    .filter((value): value is string => Boolean(value))
    .map(hostLabel)
    .filter(Boolean);
  return labels.some(
    (label) =>
      HIDDEN_HOSTS.has(label) ||
      label.startsWith("pi-") ||
      label.startsWith("ip-") ||
      label.startsWith("spotsentry-"),
  );
}

export function SettingsIntegrations() {
  const { grokBot } = useIntegrations();
  const tailscale = useTailscale();
  const [showKey, setShowKey] = useState(false);
  const ready = grokBotConfigured(grokBot);
  const visiblePeers = tailscale.peers.filter((peer) => !isHiddenTailscalePeer(peer));
  const z8lPeers = visiblePeers.filter((peer) => peer.z8l);
  const otherPeers = visiblePeers.filter((peer) => !peer.z8l);
  const status = tailscale.connected && tailscale.listening ? "connected" : tailscale.cliFound ? "partial" : "off";

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>Integrations</h2>
          <p>Grok Bot, Tailscale teammates, and HubSpot.</p>
        </div>
      </header>
      <div className="settings-body">
        <div className="integration-card">
          <div className="integration-card-head">
            <div className="integration-mark is-placeholder" aria-hidden>
              <Waypoints size={20} strokeWidth={1.7} />
            </div>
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
            <strong>z8l on this tailnet</strong>
            {z8lPeers.length === 0 ? (
              <p className="pref-empty">Nobody else with z8l open yet. They need Tailscale and z8l running.</p>
            ) : (
              <ul className="pref-people">
                {z8lPeers.map((peer) => (
                  <li key={peer.ip}>
                    <div>
                      <strong>{peer.z8lName || peer.displayName || peer.hostname}</strong>
                      <span>
                        {peer.z8lEmail || peer.loginName || peer.ip}
                        {peer.online ? "" : " · offline"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {otherPeers.length > 0 ? (
            <div className="integration-people">
              <strong>Other devices</strong>
              <ul className="pref-people is-muted">
                {otherPeers.map((peer) => (
                  <li key={peer.ip}>
                    <div>
                      <strong>{peer.displayName || peer.hostname}</strong>
                      <span>
                        {peer.online ? "Online" : "Offline"}
                        {peer.loginName ? ` · ${peer.loginName}` : ""}
                        {peer.hostname && peer.hostname !== peer.displayName ? ` · ${peer.hostname}` : ""}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="integration-card">
          <div className="integration-card-head">
            <img className="integration-mark" src={grokBotIcon} alt="" width={40} height={40} />
            <div className="integration-card-copy">
              <strong>Grok Bot</strong>
              <span>
                {grokBot.enabled && ready
                  ? "On — the Grok Bot icon appears in the thread header."
                  : "POST a Gmail thread id and prompt. Grok Bot fetches the mail and replies in chat."}
              </span>
            </div>
            <div className="theme-picker">
              <button
                className={grokBot.enabled ? "theme-option is-active" : "theme-option"}
                type="button"
                onClick={() => patchGrokBot({ enabled: true })}
              >
                On
              </button>
              <button
                className={!grokBot.enabled ? "theme-option is-active" : "theme-option"}
                type="button"
                onClick={() => patchGrokBot({ enabled: false })}
              >
                Off
              </button>
            </div>
          </div>

          <div className="sig-fields integration-fields">
            <label>
              POST to
              <input
                value={grokBot.postUrl}
                onChange={(e) => patchGrokBot({ postUrl: e.target.value })}
                placeholder="https://…"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label>
              Header
              <input
                value={grokBot.header}
                onChange={(e) => patchGrokBot({ header: e.target.value })}
                placeholder="X-Api-Key"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label>
              Key
              <div className="integration-key-row">
                <input
                  type={showKey ? "text" : "password"}
                  value={grokBot.key}
                  onChange={(e) => patchGrokBot({ key: e.target.value })}
                  placeholder="Sender key from the Grok Bot panel"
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
            z8l POSTs JSON <code>{`{ "threadId", "prompt" }`}</code> and attaches the key on the header you paste. Empty
            prompts fall back to “summarize this and draft a reply”.
          </p>
        </div>

        <HubSpotCard />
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
        <div className="integration-mark is-placeholder" aria-hidden>
          <HubSpotIcon size={20} />
        </div>
        <div className="integration-card-copy">
          <strong>HubSpot</strong>
          <span>Track sent mail, and attach contacts, companies, and deals.</span>
        </div>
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
          <button className="settings-save" type="submit" disabled={unchanged}>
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
          <button className="settings-save" type="submit" disabled={tokenBusy || (!token.trim() && !tokenSaved)}>
            {token.trim() ? "Save" : tokenSaved ? "Remove" : "Save"}
          </button>
        </form>
        {tokenError ? <p className="settings-error">{tokenError}</p> : null}
      </div>
    </div>
  );
}
