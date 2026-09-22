import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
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
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import type { JevStatus } from "../desktopApi";
import { grokBotConfigured, patchGrokBot, useIntegrations, type GrokBotConfig } from "../integrations";
import { stepPersonItem } from "../personPopoverNav";
import { formatLastSeen, useTailscale } from "../tailscaleStore";
import { EmptyState } from "./EmptyState";
import { SlackCard } from "./SlackSend";
import { isUiPreviewEnv, jevPreviewMode } from "../uiPreview";

function userKey(email: string) {
  return email.trim().toLowerCase();
}

export function SettingsIntegrations() {
  const { grokBot } = useIntegrations();
  const tailscale = useTailscale();
  const paneRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const grokBase = useRef<GrokBotConfig>(grokBot);
  const revertHubSpot = useRef<(() => void) | null>(null);
  const [now, setNow] = useState(Date.now());
  const [showKey, setShowKey] = useState(false);
  const [grokDirty, setGrokDirty] = useState(false);
  const [hubspotEditing, setHubspotEditing] = useState(false);
  const [focusedUser, setFocusedUser] = useState<string | null>(null);
  const ready = grokBotConfigured(grokBot);
  const users = tailscale.activeUsers ?? [];
  const userIds = users.map((user) => userKey(user.email));
  const status = tailscale.connected && tailscale.listening ? "connected" : tailscale.cliFound ? "partial" : "off";
  const editing = grokDirty || hubspotEditing;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const focusUser = (id: string | undefined) => {
    if (!id) return;
    setFocusedUser(id);
    const row = rowRefs.current.get(id);
    const target = row?.querySelector<HTMLElement>("[data-plugin-control='user']");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  const rememberGrok = () => {
    grokBase.current = { ...grokBot };
    setGrokDirty(false);
  };

  const updateGrok = (patch: Partial<GrokBotConfig>) => {
    const next = { ...grokBot, ...patch };
    patchGrokBot(patch);
    const base = grokBase.current;
    setGrokDirty(next.postUrl !== base.postUrl || next.header !== base.header || next.key !== base.key);
  };

  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !paneRef.current?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (grokDirty) {
        patchGrokBot(grokBase.current);
        setGrokDirty(false);
      }
      if (hubspotEditing) revertHubSpot.current?.();
      const field = target.closest("input, button");
      if (field instanceof HTMLElement) queueMicrotask(() => field.focus({ preventScroll: true }));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing, grokDirty, hubspotEditing]);

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") {
      return;
    }

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const inRow = target.closest<HTMLElement>("[data-plugin-user]");
    if (!inRow || !userIds.length) return;

    event.preventDefault();
    event.stopPropagation();
    const currentId = inRow.dataset.pluginUser ?? focusedUser;
    const current = currentId ? userIds.indexOf(currentId) : -1;
    focusUser(userIds[stepPersonItem(userIds.length, current, event.key)]);
  };

  return (
    <div
      ref={paneRef}
      className={editing ? "settings-plugins is-editing" : "settings-plugins"}
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocusedUser(null);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>Plugins</h2>
          <p>Jev, Grok Bot, Tailscale teammates, HubSpot, and Slack.</p>
        </div>
      </header>
      <div className="settings-body settings-integrations-body">
        <JevCard />
        <PluginSection
          icon={tailscaleIcon}
          kicker="Tailscale"
          note={tailscale.help}
          trailing={
            <StatusChip
              tone={status}
              label={status === "connected" ? "Connected" : status === "partial" ? "Not connected" : "Off"}
            />
          }
        >
          <dl className="plugin-facts">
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
          <div className="plugin-people" data-plugin-people="">
            <h4 className="plugin-settings-kicker is-sub">Active users</h4>
            {users.length === 0 ? (
              <EmptyState
                quiet
                align="start"
                title="No teammates online"
                detail="Nobody else with z8l open yet. They need Tailscale and z8l running."
              />
            ) : (
              <ul className="plugin-people-list" aria-label="Active users">
                {users.map((user) => {
                  const id = userKey(user.email);
                  const selected = focusedUser === id;
                  return (
                    <li
                      key={id}
                      className={selected ? "plugin-people-row is-selected" : "plugin-people-row"}
                      data-plugin-user={id}
                      ref={(el) => {
                        if (el) rowRefs.current.set(id, el);
                        else rowRefs.current.delete(id);
                      }}
                    >
                      <button
                        type="button"
                        data-plugin-control="user"
                        aria-label={`${user.name}${user.active ? ", active" : ", away"}`}
                        onFocus={() => setFocusedUser(id)}
                      >
                        <span
                          className={user.active ? "presence-dot is-on" : "presence-dot"}
                          title={user.active ? "Active" : "Away"}
                          aria-hidden
                        />
                        <span className="plugin-person-meta">
                          <strong>{user.name}</strong>
                          <span>
                            {formatLastSeen(user.seenAt, now)}
                            {user.email ? ` · ${user.email}` : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </PluginSection>

        <PluginSection
          icon={grokBotIcon}
          kicker="Grok Bot"
          note={
            grokBot.enabled && ready
              ? "On — the Grok Bot icon appears in the thread header."
              : "POST a Gmail thread id and prompt. Grok Bot fetches the mail and replies in chat."
          }
          trailing={
            <button
              className={grokBot.enabled ? "pref-switch is-on" : "pref-switch"}
              type="button"
              role="switch"
              aria-checked={grokBot.enabled}
              aria-label="Grok Bot"
              onClick={() => patchGrokBot({ enabled: !grokBot.enabled })}
            />
          }
        >
          <div className="plugin-fields">
            <label className="plugin-field" data-plugin-field="grok-url">
              <span>POST to</span>
              <input
                className="settings-text-input"
                value={grokBot.postUrl}
                onFocus={rememberGrok}
                onChange={(e) => updateGrok({ postUrl: e.target.value })}
                placeholder="https://…"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="plugin-field" data-plugin-field="grok-header">
              <span>Header</span>
              <input
                className="settings-text-input"
                value={grokBot.header}
                onFocus={rememberGrok}
                onChange={(e) => updateGrok({ header: e.target.value })}
                placeholder="Authorization"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="plugin-field" data-plugin-field="grok-key">
              <span>Key</span>
              <div className="plugin-key-row">
                <input
                  className="settings-text-input"
                  type={showKey ? "text" : "password"}
                  value={grokBot.key}
                  onFocus={rememberGrok}
                  onChange={(e) => updateGrok({ key: e.target.value })}
                  placeholder="Webhook secret (crsr_…)"
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="Grok Bot key"
                />
                <button
                  className="ghost-chip"
                  type="button"
                  aria-pressed={showKey}
                  onClick={() => setShowKey((on) => !on)}
                >
                  {showKey ? "Hide" : "Show"}
                </button>
              </div>
            </label>
          </div>
          <p className="plugin-note">
            POSTs JSON <code>{`{ "threadId", "prompt" }`}</code>. Cursor / Agent Hub: paste the <code>crsr_…</code>{" "}
            secret in Key; Header can stay blank. Empty prompts fall back to summarize and draft a reply.
          </p>
        </PluginSection>

        <HubSpotCard onEditingChange={setHubspotEditing} revertRef={revertHubSpot} />
        <SlackCard />
      </div>
    </div>
  );
}

const jevMark = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><rect width="28" height="28" rx="7" fill="#2a2420"/><path d="M9 8.5h7.2a3.4 3.4 0 0 1 0 6.8H13.2L18 20h-2.5l-4.4-4.4H11V20H9V8.5Z" fill="#e6d7c8"/></svg>`,
)}`;

function JevCard() {
  const prefs = useAppPrefs();
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [status, setStatus] = useState<JevStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const api = desktopAPI();
    if (!api?.jevStatus) {
      if (isUiPreviewEnv()) {
        const mode = jevPreviewMode();
        setStatus(
          mode === "off"
            ? { configured: false, source: null }
            : { configured: true, source: "settings" },
        );
      } else {
        setStatus({ configured: false, source: null });
      }
      return;
    }
    let cancelled = false;
    void api
      .jevStatus()
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => {
        if (!cancelled) setStatus({ configured: false, source: null });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const saveKey = async () => {
    const api = desktopAPI();
    if (!api?.jevSetKey) {
      setError(
        isUiPreviewEnv()
          ? "UI preview cannot save a Jev key. Use the Electron app, or open with ?jev=off to see the empty state."
          : "Jev needs the Electron app. The window never sees the key.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await api.jevSetKey(key);
      setStatus(next);
      setKey("");
      setSaved(true);
    } catch (err) {
      setSaved(false);
      setError(err instanceof Error ? err.message : "Could not save the key.");
    } finally {
      setBusy(false);
    }
  };

  const source =
    isUiPreviewEnv() && status?.configured
      ? "UI preview seeds sample tones for unread mail. Open with ?jev=off for the empty key state."
      : status?.source === "settings"
        ? "Using the key saved in the encrypted secret store. That wins over TYPESAFE_API_KEY and JEV_API_KEY."
        : status?.source === "typesafe"
          ? "Using process.env.TYPESAFE_API_KEY. A key saved here replaces it."
          : status?.source === "jev"
            ? "Using process.env.JEV_API_KEY. A saved key and TYPESAFE_API_KEY both win over it."
            : "No key yet. Lookup order: saved secret, then TYPESAFE_API_KEY, then JEV_API_KEY. Unread mail stays chronological.";
  const statusLabel =
    isUiPreviewEnv() && status?.configured
      ? "Preview"
      : status?.source === "settings"
        ? "Saved"
        : status?.source === "typesafe"
          ? "TYPESAFE_API_KEY"
          : status?.source === "jev"
            ? "JEV_API_KEY"
            : "No key";

  return (
    <PluginSection
      icon={jevMark}
      kicker="Jev"
      note="Tone and priority for unread messages in a thread. One System One call per message."
      trailing={
        <span className="jev-settings-trailing">
          <StatusChip tone={status?.configured ? "connected" : "off"} label={statusLabel} />
          <button
            className={prefs.jevEnabled ? "pref-switch is-on" : "pref-switch"}
            type="button"
            role="switch"
            aria-checked={prefs.jevEnabled}
            aria-label="Jev"
            onClick={() => patchAppPrefs({ jevEnabled: !prefs.jevEnabled })}
          />
        </span>
      }
    >
      <div className="plugin-fields">
        <label className="plugin-field" data-plugin-field="jev-key">
          <span>API key</span>
          <form
            className="plugin-key-row"
            onSubmit={(event) => {
              event.preventDefault();
              void saveKey();
            }}
          >
            <input
              className="settings-text-input"
              type={showKey ? "text" : "password"}
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
                setSaved(false);
                setError(null);
              }}
              placeholder={status?.configured ? "Key saved — paste to replace" : "Typesafe API key"}
              spellCheck={false}
              autoComplete="off"
              aria-label="Jev API key"
            />
            <button className="ghost-chip" type="button" aria-pressed={showKey} onClick={() => setShowKey((on) => !on)}>
              {showKey ? "Hide" : "Show"}
            </button>
            <button className={key.trim() ? "primary-chip" : "settings-save"} type="submit" disabled={busy || !key.trim()}>
              Save
            </button>
            {status?.source === "settings" ? (
              <button
                className="ghost-chip"
                type="button"
                disabled={busy}
                onClick={() => {
                  setKey("");
                  setSaved(false);
                  void (async () => {
                    const api = desktopAPI();
                    if (!api?.jevSetKey) return;
                    setBusy(true);
                    try {
                      setStatus(await api.jevSetKey(""));
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not clear the key.");
                    } finally {
                      setBusy(false);
                    }
                  })();
                }}
              >
                Clear
              </button>
            ) : null}
          </form>
        </label>
        <label className="plugin-field" data-plugin-field="jev-tone">
          <span>Tone</span>
          <div
            className="pref-segment jev-tone-style"
            role="radiogroup"
            aria-label="Jev tone"
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === "Home" || event.key === "ArrowLeft" ? "chip" : "gradient";
              patchAppPrefs({ jevToneStyle: next });
              const btn = (event.currentTarget as HTMLElement).querySelector<HTMLButtonElement>(
                `button[data-jev-tone="${next}"]`,
              );
              btn?.focus();
            }}
          >
            <button
              type="button"
              role="radio"
              data-jev-tone="chip"
              aria-checked={prefs.jevToneStyle === "chip"}
              tabIndex={prefs.jevToneStyle === "chip" ? 0 : -1}
              className={prefs.jevToneStyle === "chip" ? "is-active" : undefined}
              onClick={() => patchAppPrefs({ jevToneStyle: "chip" })}
            >
              Chip
            </button>
            <button
              type="button"
              role="radio"
              data-jev-tone="gradient"
              aria-checked={prefs.jevToneStyle === "gradient"}
              tabIndex={prefs.jevToneStyle === "gradient" ? 0 : -1}
              className={prefs.jevToneStyle === "gradient" ? "is-active" : undefined}
              onClick={() => patchAppPrefs({ jevToneStyle: "gradient" })}
            >
              Gradient
            </button>
          </div>
        </label>
      </div>
      {status && !status.configured ? (
        <EmptyState
          compact
          quiet
          align="start"
          well
          title="No API key yet"
          detail={source}
        />
      ) : (
        <p className="plugin-note">
          {source}
          {saved ? " Saved." : ""} Model <code>jev-1.13.0</code>. Clear removes the saved key and falls back to the environment.
        </p>
      )}
      {error ? (
        <EmptyState compact align="start" tone="error" well title={error} />
      ) : null}
    </PluginSection>
  );
}

function StatusChip({ tone, label }: { tone: "connected" | "partial" | "off"; label: string }) {
  return <span className={`plugin-status-chip is-${tone}`}>{label}</span>;
}

function PluginSection({
  icon,
  kicker,
  note,
  trailing,
  children,
}: {
  icon: string;
  kicker: string;
  note: string;
  trailing?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="plugin-settings-well">
      <div className="plugin-settings-section-head is-split">
        <img className="plugin-mark" src={icon} alt="" width={28} height={28} />
        <div>
          <h3 className="plugin-settings-kicker">{kicker}</h3>
          <p className="plugin-settings-note">{note}</p>
        </div>
        {trailing}
      </div>
      {children}
    </section>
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

function HubSpotCard({
  onEditingChange,
  revertRef,
}: {
  onEditingChange: (editing: boolean) => void;
  revertRef: MutableRefObject<(() => void) | null>;
}) {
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
  const editing = !unchanged || token.trim().length > 0 || Boolean(error) || Boolean(tokenError);

  useEffect(() => {
    onEditingChange(editing);
  }, [editing, onEditingChange]);

  useEffect(() => {
    revertRef.current = () => {
      setDraft(prefs.bccAddress);
      setToken("");
      setError(null);
      setTokenError(null);
      setJustSaved(false);
    };
  });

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

  const configured = tokenSaved || hubspotAddressConfigured(prefs.bccAddress);
  const statusLabel = tokenSaved ? "Connected" : hubspotAddressConfigured(prefs.bccAddress) ? "BCC only" : "Off";

  return (
    <PluginSection
      icon={hubspotIcon}
      kicker="HubSpot"
      note="Track sent mail, and attach contacts, companies, and deals."
      trailing={<StatusChip tone={configured ? "connected" : "off"} label={statusLabel} />}
    >
      <div className="settings-field plugin-fields">
        <div className="settings-field-label">
          <strong>
            BCC address
            <FieldHelp text="Sent mail is BCC’d when Track with HubSpot is on. Optional if you only attach records." />
          </strong>
        </div>
        <form
          className="settings-field-row"
          data-plugin-field="hubspot-bcc"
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
            aria-label="BCC address"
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
          data-plugin-field="hubspot-token"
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
            aria-label="Private app token"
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
    </PluginSection>
  );
}
