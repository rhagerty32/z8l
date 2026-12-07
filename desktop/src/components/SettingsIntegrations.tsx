import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { Check, CircleHelp, Copy, LoaderCircle } from "lucide-react";
import grokBotIcon from "../assets/grokbot.png";
import hubspotIcon from "../assets/hubspot.webp";
import tailscaleIcon from "../assets/tailscale.png";
import { desktopAPI } from "../desktopApi";
import { settingsFindId } from "../settingsKeyboard";
import {
  hubspotAddressConfigured,
  setHubSpotApiConfigured,
  setHubSpotBccAddress,
  useHubSpot,
} from "../hubspotStore";
import { copyText } from "../grokBotCopy";
import { grokBotTestBlocker, runGrokBotTest, type GrokBotTestState } from "../grokBotTest";
import {
  GROK_BOT_SETUP_MESSAGE,
  grokBotConfigured,
  patchGrokBot,
  previewGrokBot,
  useIntegrations,
  type GrokBotConfig,
} from "../integrations";
import { grokTestPreview, isUiPreviewEnv } from "../uiPreview";
import { stepPersonItem } from "../personPopoverNav";
import { formatLastSeen, tailscaleReceived, tailscaleWasConnected, useTailscale } from "../tailscaleStore";
import { tailscaleCard, type StatusRow } from "../tailscaleStatus";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState } from "./EmptyState";
import { SlackCard } from "./SlackSend";

function userKey(email: string) {
  return email.trim().toLowerCase();
}

export function SettingsIntegrations() {
  const { grokBot: storedGrok } = useIntegrations();
  const grokBot = previewGrokBot(storedGrok);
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
  const card = tailscaleCard(tailscale, tailscaleWasConnected(), !tailscaleReceived() && Boolean(desktopAPI()?.tailscale));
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
    setGrokDirty(next.postUrl !== base.postUrl || next.key !== base.key);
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
          <p>Grok Bot, Tailscale teammates, HubSpot, and Slack.</p>
        </div>
      </header>
      <div className="settings-body settings-integrations-body">
        <PluginSection
          icon={tailscaleIcon}
          kicker="Tailscale"
          note="See which teammates have z8l open."
          trailing={
            <div className="ts-status" role="status" aria-live="polite">
              <TsChip row={card.network} />
              <TsChip row={card.teammates} />
            </div>
          }
        >
          <dl className="ts-rows">
            <TsRow label="Tailscale" row={card.network} />
            <TsRow label="Teammates" row={card.teammates} />
          </dl>
          {tailscale.connected && tailscale.listening ? (
          <div className="plugin-people" data-plugin-people="">
            <h4 className="plugin-settings-kicker is-sub">Active users</h4>
            {users.length === 0 ? (
              <EmptyState title={card.empty.title} detail={card.empty.detail} art={<EmptyIllustration name="teammates" />} />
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
          ) : null}
        </PluginSection>

        <PluginSection
          icon={grokBotIcon}
          kicker="Grok Bot"
          note={
            grokBot.enabled && ready
              ? "On. The Grok Bot icon is in the thread header."
              : "Send a thread and a prompt to your own Grok Bot routine."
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
          <GrokBotSetup
            grokBot={grokBot}
            showKey={showKey}
            onToggleKey={() => setShowKey((on) => !on)}
            onFocusField={rememberGrok}
            onChange={updateGrok}
          />
        </PluginSection>

        <HubSpotCard onEditingChange={setHubspotEditing} revertRef={revertHubSpot} />
        <SlackCard />
      </div>
    </div>
  );
}

type GrokSetupProps = {
  grokBot: GrokBotConfig;
  showKey: boolean;
  onToggleKey: () => void;
  onFocusField: () => void;
  onChange: (patch: Partial<GrokBotConfig>) => void;
};

function GrokBotSetup({ grokBot, showKey, onToggleKey, onFocusField, onChange }: GrokSetupProps) {
  const previewSeed = useRef(isUiPreviewEnv() ? grokTestPreview() : "off").current;
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [test, setTest] = useState<GrokBotTestState>(() =>
    previewSeed === "sending"
      ? { phase: "sending" }
      : previewSeed === "ok"
        ? { phase: "ok", status: 200, message: "Delivered (200)", detail: "Look for the reply in your Grok Bot chat." }
        : previewSeed === "error"
          ? {
              phase: "error",
              message: "401: the key was rejected. Copy the key again from the routine in Grok Bot.",
              status: 401,
              failure: "auth",
              field: "key",
            }
          : { phase: "idle" },
  );
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const testing = useRef(false);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  const copy = async () => {
    const ok = await copyText(GROK_BOT_SETUP_MESSAGE);
    setCopied(ok ? "copied" : "failed");
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied("idle"), ok ? 2200 : 4000);
  };

  const change = (patch: Partial<GrokBotConfig>) => {
    // A result describes the URL and key it was run with. Editing either one clears it.
    setTest((prev) => (prev.phase === "sending" ? prev : { phase: "idle" }));
    onChange(patch);
  };

  const sendTest = async () => {
    if (testing.current) return;
    const blocker = grokBotTestBlocker(grokBot);
    if (blocker) {
      setTest({
        phase: "error",
        message: blocker === "url" ? "Paste the webhook URL first." : "Paste the key first.",
        field: blocker,
      });
      (blocker === "url" ? urlRef : keyRef).current?.focus();
      return;
    }
    testing.current = true;
    setTest({ phase: "sending" });
    try {
      if (isUiPreviewEnv()) {
        await new Promise((resolve) => window.setTimeout(resolve, 600));
        setTest(
          previewSeed === "error"
            ? { phase: "error", message: "401: the key was rejected. Copy the key again from the routine in Grok Bot.", status: 401, failure: "auth", field: "key" }
            : { phase: "ok", status: 200, message: "Delivered (200)", detail: "Look for the reply in your Grok Bot chat." },
        );
        return;
      }
      const result = await runGrokBotTest(desktopAPI(), grokBot);
      setTest(result);
      if (result.phase === "error" && result.field) (result.field === "url" ? urlRef : keyRef).current?.focus();
    } finally {
      testing.current = false;
    }
  };

  const sending = test.phase === "sending";

  return (
    <div className="grok-setup">
      <ol className="grok-steps">
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            1
          </span>
          <div className="grok-step-body">
            <strong>Pick a Grok Bot</strong>
            <p>Open the Grok Bot you want handling your mail.</p>
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            2
          </span>
          <div className="grok-step-body">
            <strong>Send it this message</strong>
            <div className="grok-message" data-grok-setup="">
              <textarea
                className="grok-message-text"
                readOnly
                rows={5}
                value={GROK_BOT_SETUP_MESSAGE}
                aria-label="Message to send to your Grok Bot"
                spellCheck={false}
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="grok-message-bar">
                <span className="grok-message-note" role="status" aria-live="polite">
                  {copied === "copied" ? "Copied. Paste it into your Grok Bot chat." : copied === "failed" ? "Could not copy. Select the text and press ⌘C." : ""}
                </span>
                <button
                  className={copied === "copied" ? "grok-copy-btn is-copied" : "grok-copy-btn"}
                  type="button"
                  data-grok-copy=""
                  onClick={() => void copy()}
                >
                  {copied === "copied" ? <Check size={15} strokeWidth={2.4} aria-hidden /> : <Copy size={15} strokeWidth={2} aria-hidden />}
                  {copied === "copied" ? "Copied" : "Copy message"}
                </button>
              </div>
            </div>
          </div>
        </li>
      </ol>

      <div className="plugin-fields">
        <label className="plugin-field" data-plugin-field="grok-url">
          <span>Webhook URL</span>
          <input
            ref={urlRef}
            className="settings-text-input"
            value={grokBot.postUrl}
            onFocus={onFocusField}
            onChange={(e) => change({ postUrl: e.target.value })}
            placeholder="https://api2.cursor.sh/automations/webhook/…"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={test.phase === "error" && test.field === "url"}
          />
        </label>
        <label className="plugin-field" data-plugin-field="grok-key">
          <span>Key</span>
          <div className="plugin-key-row">
            <input
              ref={keyRef}
              className="settings-text-input"
              type={showKey ? "text" : "password"}
              value={grokBot.key}
              onFocus={onFocusField}
              onChange={(e) => change({ key: e.target.value })}
              placeholder="crsr_…"
              spellCheck={false}
              autoComplete="off"
              aria-label="Grok Bot key"
              aria-invalid={test.phase === "error" && test.field === "key"}
            />
            <button className="ghost-chip" type="button" aria-pressed={showKey} onClick={onToggleKey}>
              {showKey ? "Hide" : "Show"}
            </button>
          </div>
        </label>
        <div className="grok-test-row" data-plugin-field="grok-test">
          <button
            className="settings-save grok-test-btn"
            type="button"
            data-grok-test=""
            aria-busy={sending}
            onClick={() => void sendTest()}
          >
            {sending ? <LoaderCircle size={14} strokeWidth={2} className="grok-spin" aria-hidden /> : null}
            {sending ? "Sending…" : "Send test"}
          </button>
          <p
            className={`grok-test-status is-${test.phase}`}
            role={test.phase === "error" ? "alert" : "status"}
            aria-live="polite"
          >
            {test.phase === "sending" ? (
              "Sending a test message…"
            ) : test.phase === "ok" ? (
              <>
                <Check size={14} strokeWidth={2.4} aria-hidden />
                <span>
                  <strong>{test.message}.</strong> {test.detail}
                </span>
              </>
            ) : test.phase === "error" ? (
              test.message
            ) : (
              "Sends a short test message and asks your Grok Bot to reply that it worked."
            )}
          </p>
        </div>
      </div>
      <p className="plugin-note">
        z8l sends your key as <code>Authorization: Bearer</code> for you. Paste only the key.
      </p>
    </div>
  );
}

function TsChip({ row }: { row: StatusRow }) {
  return (
    <span className={`ts-chip is-${row.tone}`}>
      <i aria-hidden />
      {row.chip}
    </span>
  );
}

function TsRow({ label, row }: { label: string; row: StatusRow }) {
  const action = row.action;
  return (
    <div className={`ts-row is-${row.tone}`}>
      <dt>{label}</dt>
      <dd>
        <strong>{row.value}</strong>
        {row.detail ? <span>{row.detail}</span> : null}
      </dd>
      {action ? (
        action.href ? (
          <a className={action.primary ? "primary-chip ts-action" : "settings-save ts-action"} href={action.href} target="_blank" rel="noreferrer">
            {action.label}
          </a>
        ) : (
          <button
            className={action.primary ? "primary-chip ts-action" : "settings-save ts-action"}
            type="button"
            onClick={() => {
              const api = desktopAPI();
              if (action.ipc === "openTailscale") void api?.openTailscale?.();
              if (action.ipc === "retryPresence") void api?.retryTailscale?.();
            }}
          >
            {action.label}
          </button>
        )
      ) : null}
    </div>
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
    <section className="plugin-settings-well" data-settings-find={settingsFindId(kicker)}>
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
