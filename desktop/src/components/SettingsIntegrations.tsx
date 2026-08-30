import { useState } from "react";
import { Blocks, Waypoints } from "lucide-react";
import grokBotIcon from "../assets/grokbot.png";
import { grokBotConfigured, patchGrokBot, useIntegrations } from "../integrations";
import { useTailscale } from "../tailscaleStore";
import type { TailscalePeer } from "../desktopApi";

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
          <p>Grok Bot, Tailscale teammates, and HubSpot when it lands.</p>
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

        <div className="integration-card is-soon">
          <div className="integration-card-head">
            <div className="integration-mark is-placeholder" aria-hidden>
              <Blocks size={20} strokeWidth={1.7} />
            </div>
            <div className="integration-card-copy">
              <strong>HubSpot</strong>
              <span>Coming soon.</span>
            </div>
            <span className="integration-soon">Soon</span>
          </div>
        </div>
      </div>
    </>
  );
}
