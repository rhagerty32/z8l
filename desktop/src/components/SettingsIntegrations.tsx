import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { Check, ChevronLeft, CircleHelp, Copy } from "lucide-react";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import grokBotIcon from "../assets/grokbot.png";
import hubspotIcon from "../assets/hubspot.webp";
import slackIcon from "../assets/slack.png";
import linearIcon from "../assets/linear.svg";
import museIcon from "../assets/muse.svg";
import ticktickIcon from "../assets/ticktick.svg";
import { desktopAPI } from "../desktopApi";
import { SettingsPluginKeySync } from "./SettingsPluginKeySync";
import { settingsFindId } from "../settingsKeyboard";
import {
  hubspotAddressConfigured,
  setHubSpotApiConfigured,
  setHubSpotBccAddress,
  useHubSpot,
} from "../hubspotStore";
import { copyText } from "../grokBotCopy";
import { grokBotTestBlocker, runGrokBotTest, type GrokBotTestState } from "../grokBotTest";
import { runMuseTest, type MuseTestState } from "../museTest";
import {
  GROK_BOT_SETUP_MESSAGE,
  grokBotConfigured,
  museConfigured,
  museSetupMessage,
  patchGrokBot,
  patchMuse,
  previewGrokBot,
  useIntegrations,
  type GrokBotConfig,
  type MuseConfig,
} from "../integrations";
import { refreshSlackStatus, useSlack } from "../slackStore";
import { refreshLinearStatus, useLinear } from "../linearStore";
import { refreshTickTickStatus, useTickTick } from "../ticktickStore";
import {
  disconnectGoHighLevel,
  refreshGoHighLevelStatus,
  saveGoHighLevelCredentials,
  setGoHighLevelLogOnSend,
  useGoHighLevel,
} from "../gohighlevelStore";
import { grokTestPreview, isUiPreviewEnv } from "../uiPreview";
import { SlackCard } from "./SlackSend";
import { LinearCard } from "./LinearSend";
import { TickTickCard } from "./TickTickCard";

type PluginPageId = "grok" | "muse" | "hubspot" | "slack" | "linear" | "ticktick" | "gohighlevel";
type PluginTone = "connected" | "partial" | "off";

export function SettingsIntegrations() {
  const { grokBot: storedGrok, muse } = useIntegrations();
  const grokBot = previewGrokBot(storedGrok);
  const hubspot = useHubSpot();
  const slack = useSlack();
  const linear = useLinear();
  const ticktick = useTickTick();
  const gohighlevel = useGoHighLevel();
  const paneRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const [page, setPage] = useState<PluginPageId | null>(null);
  const grokBase = useRef<GrokBotConfig>(grokBot);
  const revertHubSpot = useRef<(() => void) | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [grokDirty, setGrokDirty] = useState(false);
  const [hubspotEditing, setHubspotEditing] = useState(false);
  const ready = grokBotConfigured(grokBot);
  const editing = grokDirty || hubspotEditing;
  const grokStatus: { tone: PluginTone; label: string } =
    grokBot.enabled && ready
      ? { tone: "connected", label: "On" }
      : grokBot.enabled
        ? { tone: "partial", label: "Setup" }
        : { tone: "off", label: "Off" };
  const museReady = museConfigured(muse);
  const museStatus: { tone: PluginTone; label: string } =
    muse.enabled && museReady
      ? { tone: "connected", label: "On" }
      : muse.enabled
        ? { tone: "partial", label: "Setup" }
        : { tone: "off", label: "Off" };
  const hubspotStatus: { tone: PluginTone; label: string } = hubspot.apiConfigured
    ? { tone: "connected", label: "On" }
    : hubspotAddressConfigured(hubspot.bccAddress)
      ? { tone: "partial", label: "BCC only" }
      : { tone: "off", label: "Off" };
  const slackStatus: { tone: PluginTone; label: string } = slack.configured
    ? { tone: "connected", label: "On" }
    : slack.connecting
      ? { tone: "partial", label: "Connecting" }
      : { tone: "off", label: "Off" };
  const linearStatus: { tone: PluginTone; label: string } = linear.configured
    ? { tone: "connected", label: "On" }
    : linear.connecting
      ? { tone: "partial", label: "Connecting" }
      : { tone: "off", label: "Off" };
  const ticktickStatus: { tone: PluginTone; label: string } = ticktick.configured
    ? { tone: "connected", label: "On" }
    : { tone: "off", label: "Off" };
  const gohighlevelStatus: { tone: PluginTone; label: string } = gohighlevel.configured
    ? { tone: "connected", label: "On" }
    : { tone: "off", label: "Off" };

  useEffect(() => {
    void refreshSlackStatus();
    void refreshLinearStatus();
    void refreshTickTickStatus();
    void refreshGoHighLevelStatus();
    void desktopAPI()
      ?.hubspotStatus?.()
      .then((status) => setHubSpotApiConfigured(Boolean(status?.configured)))
      .catch(() => setHubSpotApiConfigured(false));
  }, []);

  useEffect(() => {
    const input = paneRef.current?.closest(".settings-modal")?.querySelector<HTMLInputElement>(".settings-modal-filter input");
    if (!input) return;
    const onInput = () => {
      if (input.value.trim()) setPage(null);
    };
    input.addEventListener("input", onInput);
    return () => input.removeEventListener("input", onInput);
  }, []);

  useLayoutEffect(() => {
    if (page) backRef.current?.focus({ preventScroll: true });
  }, [page]);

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

  useEffect(() => {
    if (!page || editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !paneRef.current?.contains(target)) return;
      if (target.closest("input, textarea")) return;
      event.preventDefault();
      event.stopPropagation();
      setPage(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [page, editing]);

  return (
    <div
      ref={paneRef}
      className={editing ? "settings-plugins is-editing" : "settings-plugins"}
    >
      {page === null ? (
        <>
          <header className="settings-header">
            <div>
              <h2>Plugins</h2>
              <p>Grok Bot, Muse, HubSpot, Slack, Linear, TickTick, and GoHighLevel.</p>
            </div>
          </header>
          <div className="settings-body settings-integrations-body">
            <div className="plugin-rows">
              <PluginRow
                icon={grokBotIcon}
                name="Grok Bot"
                status={grokStatus}
                onOpen={() => setPage("grok")}
              />
              <PluginRow
                icon={museIcon}
                name="Muse"
                status={museStatus}
                onOpen={() => setPage("muse")}
              />
              <PluginRow
                icon={hubspotIcon}
                name="HubSpot"
                status={hubspotStatus}
                onOpen={() => setPage("hubspot")}
              />
              <PluginRow
                icon={slackIcon}
                name="Slack"
                status={slackStatus}
                onOpen={() => setPage("slack")}
              />
              <PluginRow
                icon={linearIcon}
                name="Linear"
                status={linearStatus}
                onOpen={() => setPage("linear")}
              />
              <PluginRow
                icon={ticktickIcon}
                name="TickTick"
                status={ticktickStatus}
                onOpen={() => setPage("ticktick")}
              />
              <PluginRow
                icon={gohighlevelIcon}
                name="GoHighLevel"
                status={gohighlevelStatus}
                onOpen={() => setPage("gohighlevel")}
              />
            </div>
            <SettingsPluginKeySync />
          </div>
        </>
      ) : (
        <PluginDetail
          page={page}
          backRef={backRef}
          onBack={() => setPage(null)}
          grokStatus={grokStatus}
          museStatus={museStatus}
          hubspotStatus={hubspotStatus}
          slackStatus={slackStatus}
          linearStatus={linearStatus}
          ticktickStatus={ticktickStatus}
          gohighlevelStatus={gohighlevelStatus}
          grokEnabled={grokBot.enabled}
          museEnabled={muse.enabled}
          onToggleGrok={() => patchGrokBot({ enabled: !grokBot.enabled })}
          onToggleMuse={() => patchMuse({ enabled: !muse.enabled })}
        >
          {page === "grok" ? (
            <GrokBotSetup
              grokBot={grokBot}
              showKey={showKey}
              onToggleKey={() => setShowKey((on) => !on)}
              onFocusField={rememberGrok}
              onChange={updateGrok}
            />
          ) : null}
          {page === "muse" ? <MuseSetup muse={muse} showKey={showKey} onToggleKey={() => setShowKey((on) => !on)} /> : null}
          {page === "hubspot" ? (
            <HubSpotCard onEditingChange={setHubspotEditing} revertRef={revertHubSpot} />
          ) : null}
          {page === "slack" ? <SlackCard /> : null}
          {page === "linear" ? <LinearCard /> : null}
          {page === "ticktick" ? <TickTickCard /> : null}
          {page === "gohighlevel" ? <GoHighLevelCard /> : null}
        </PluginDetail>
      )}
    </div>
  );
}

function PluginRow({
  icon,
  name,
  status,
  onOpen,
}: {
  icon: string;
  name: string;
  status: { tone: PluginTone; label: string };
  onOpen: () => void;
}) {
  return (
    <button
      className="plugin-row"
      type="button"
      data-settings-find={settingsFindId(name)}
      onClick={onOpen}
    >
      <img className={name === "Muse" || name === "TickTick" ? "plugin-mark plugin-mark-mark" : "plugin-mark"} src={icon} alt="" width={28} height={28} />
      <span className="plugin-row-name">{name}</span>
      <StatusChip tone={status.tone} label={status.label} />
    </button>
  );
}

function PluginDetail({
  page,
  backRef,
  onBack,
  grokStatus,
  museStatus,
  hubspotStatus,
  slackStatus,
  linearStatus,
  ticktickStatus,
  gohighlevelStatus,
  grokEnabled,
  museEnabled,
  onToggleGrok,
  onToggleMuse,
  children,
}: {
  page: PluginPageId;
  backRef: MutableRefObject<HTMLButtonElement | null>;
  onBack: () => void;
  grokStatus: { tone: PluginTone; label: string };
  museStatus: { tone: PluginTone; label: string };
  hubspotStatus: { tone: PluginTone; label: string };
  slackStatus: { tone: PluginTone; label: string };
  linearStatus: { tone: PluginTone; label: string };
  ticktickStatus: { tone: PluginTone; label: string };
  gohighlevelStatus: { tone: PluginTone; label: string };
  grokEnabled: boolean;
  museEnabled: boolean;
  onToggleGrok: () => void;
  onToggleMuse: () => void;
  children: ReactNode;
}) {
  const title =
    page === "grok"
      ? "Grok Bot"
      : page === "muse"
        ? "Muse"
        : page === "hubspot"
          ? "HubSpot"
          : page === "linear"
            ? "Linear"
            : page === "ticktick"
              ? "TickTick"
              : page === "gohighlevel"
                ? "GoHighLevel"
                : "Slack";
  const note =
    page === "grok"
      ? grokStatus.tone === "connected"
        ? "On. The Grok Bot icon is in the thread header."
        : "Send a thread and a prompt to your own Grok Bot routine."
      : page === "muse"
        ? museStatus.tone === "connected"
          ? "On. The Muse icon is in the thread header."
          : "Drop a thread in an inbox. Muse picks it up and replies in Muse chat."
        : page === "hubspot"
          ? "Track sent mail, and attach contacts, companies, and deals."
          : page === "linear"
            ? "Create an issue, or attach this thread to one you already have."
            : page === "ticktick"
              ? ticktickStatus.tone === "connected"
                ? "On. The TickTick icon is in the thread header."
                : "Make a TickTick task from a thread. The steps below get the API token."
              : page === "gohighlevel"
                ? gohighlevelStatus.tone === "connected"
                  ? "On. The GoHighLevel icon is in the thread header."
                  : "Match thread participants to GoHighLevel contacts, then log notes, tag, task, or enroll them in a workflow."
                : "Send a thread into a channel or DM from the header.";
  const status =
    page === "grok"
      ? grokStatus
      : page === "muse"
        ? museStatus
        : page === "hubspot"
          ? hubspotStatus
          : page === "linear"
            ? linearStatus
            : page === "ticktick"
              ? ticktickStatus
              : page === "gohighlevel"
                ? gohighlevelStatus
                : slackStatus;
  return (
    <>
      <header className="settings-header">
        <div>
          <button ref={backRef} type="button" className="settings-page-back" onClick={onBack}>
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
            Plugins
          </button>
          <h2>{title}</h2>
          <p>{note}</p>
        </div>
        {page === "grok" || page === "muse" ? (
          <button
            className={(page === "grok" ? grokEnabled : museEnabled) ? "pref-switch is-on" : "pref-switch"}
            type="button"
            role="switch"
            aria-checked={page === "grok" ? grokEnabled : museEnabled}
            aria-label={page === "grok" ? "Grok Bot" : "Muse"}
            onClick={page === "grok" ? onToggleGrok : onToggleMuse}
          />
        ) : (
          <StatusChip tone={status.tone} label={status.label} />
        )}
      </header>
      <div className="settings-body settings-integrations-body" data-settings-find={settingsFindId(title)}>
        {children}
      </div>
    </>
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
            {sending ? <span className="grok-bot-spinner" aria-hidden /> : null}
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

function MuseSetup({
  muse,
  showKey,
  onToggleKey,
}: {
  muse: MuseConfig;
  showKey: boolean;
  onToggleKey: () => void;
}) {
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const [copiedKey, setCopiedKey] = useState<"idle" | "copied" | "failed">("idle");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [test, setTest] = useState<MuseTestState>({ phase: "idle" });
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyKeyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const testing = useRef(false);
  const ready = museConfigured(muse);
  const setup = ready ? museSetupMessage(muse) : "";

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
      if (copyKeyTimer.current) clearTimeout(copyKeyTimer.current);
    },
    [],
  );

  const copy = async () => {
    const ok = await copyText(setup);
    setCopied(ok ? "copied" : "failed");
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied("idle"), ok ? 2200 : 4000);
  };

  const copyKey = async () => {
    const ok = await copyText(muse.key);
    setCopiedKey(ok ? "copied" : "failed");
    if (copyKeyTimer.current) clearTimeout(copyKeyTimer.current);
    copyKeyTimer.current = setTimeout(() => setCopiedKey("idle"), ok ? 2200 : 4000);
  };

  const createInbox = async () => {
    if (creating) return;
    setCreating(true);
    setCreateError(null);
    setTest({ phase: "idle" });
    try {
      if (isUiPreviewEnv()) {
        patchMuse({
          enabled: true,
          watchUrl: "https://preview.z8l.app/muse/watch/preview",
          jobsUrl: "https://preview.z8l.app/muse/jobs",
          ackUrl: "https://preview.z8l.app/muse/ack",
          key: "muse_preview_key",
        });
        return;
      }
      const api = desktopAPI();
      if (!api?.museOpen) {
        setCreateError("Create the inbox in the z8l desktop app.");
        return;
      }
      const result = await api.museOpen();
      if (!result.ok || !result.watchUrl || !result.jobsUrl || !result.ackUrl || !result.key) {
        setCreateError(result.error ?? "Could not create the Muse inbox.");
        return;
      }
      patchMuse({
        enabled: true,
        watchUrl: result.watchUrl,
        jobsUrl: result.jobsUrl,
        ackUrl: result.ackUrl,
        key: result.key,
      });
    } finally {
      setCreating(false);
    }
  };

  const sendTest = async () => {
    if (testing.current) return;
    testing.current = true;
    setTest({ phase: "sending" });
    try {
      if (isUiPreviewEnv()) {
        await new Promise((resolve) => window.setTimeout(resolve, 600));
        setTest({ phase: "ok", status: 200, message: "Delivered (200)", detail: "Look for the reply in your Muse chat." });
        return;
      }
      setTest(await runMuseTest(desktopAPI(), muse));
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
            <strong>Create the inbox</strong>
            <p>z8l makes a watch URL that Muse can check. Creating again replaces the old key.</p>
            <button className="settings-save grok-test-btn" type="button" disabled={creating} onClick={() => void createInbox()}>
              {creating ? "Creating…" : ready ? "Create inbox again" : "Create inbox"}
            </button>
            {createError ? (
              <p className="grok-test-status is-error" role="alert">
                {createError}
              </p>
            ) : null}
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            2
          </span>
          <div className="grok-step-body">
            <strong>Send Muse this message</strong>
            {ready ? (
              <div className="grok-message" data-muse-setup="">
                <textarea
                  className="grok-message-text"
                  readOnly
                  rows={8}
                  value={setup}
                  aria-label="Message to send to Muse"
                  spellCheck={false}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <div className="grok-message-bar">
                  <span className="grok-message-note" role="status" aria-live="polite">
                    {copied === "copied" ? "Copied. Paste it into your Muse chat." : copied === "failed" ? "Could not copy. Select the text and press ⌘C." : ""}
                  </span>
                  <button className={copied === "copied" ? "grok-copy-btn is-copied" : "grok-copy-btn"} type="button" onClick={() => void copy()}>
                    {copied === "copied" ? <Check size={15} strokeWidth={2.4} aria-hidden /> : <Copy size={15} strokeWidth={2} aria-hidden />}
                    {copied === "copied" ? "Copied" : "Copy message"}
                  </button>
                </div>
              </div>
            ) : (
              <p>Create the inbox first. Then copy the setup message into Muse.</p>
            )}
          </div>
        </li>
      </ol>

      {ready ? (
        <div className="plugin-fields">
          <label className="plugin-field">
            <span>Watch URL</span>
            <input className="settings-text-input" value={muse.watchUrl} readOnly spellCheck={false} aria-label="Muse watch URL" />
          </label>
          <label className="plugin-field">
            <span>Key</span>
            <div className="plugin-key-row">
              <input
                className="settings-text-input"
                type={showKey ? "text" : "password"}
                value={muse.key}
                readOnly
                spellCheck={false}
                autoComplete="off"
                aria-label="Muse inbox key"
              />
              <button className="ghost-chip" type="button" aria-pressed={showKey} onClick={onToggleKey}>
                {showKey ? "Hide" : "Show"}
              </button>
              <button
                className="ghost-chip"
                type="button"
                aria-label={copiedKey === "copied" ? "Key copied" : "Copy key"}
                onClick={() => void copyKey()}
              >
                {copiedKey === "copied" ? <Check size={14} strokeWidth={2.4} aria-hidden /> : <Copy size={14} strokeWidth={2} aria-hidden />}
                {copiedKey === "copied" ? "Copied" : copiedKey === "failed" ? "Copy failed" : "Copy"}
              </button>
            </div>
          </label>
          <div className="grok-test-row">
            <button className="settings-save grok-test-btn" type="button" aria-busy={sending} onClick={() => void sendTest()}>
              {sending ? <span className="grok-bot-spinner" aria-hidden /> : null}
              {sending ? "Sending…" : "Send test"}
            </button>
            <p className={`grok-test-status is-${test.phase}`} role={test.phase === "error" ? "alert" : "status"} aria-live="polite">
              {test.phase === "sending" ? (
                "Sending a test job…"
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
                "Drops a test job in the inbox. Muse should reply that it worked."
              )}
            </p>
          </div>
        </div>
      ) : null}
      <p className="plugin-note">The watch URL shows only a waiting-job count. Muse reads the thread id and prompt with the key.</p>
    </div>
  );
}

function StatusChip({ tone, label }: { tone: "connected" | "partial" | "off"; label: string }) {
  return <span className={`plugin-status-chip is-${tone}`} title={label} aria-label={label} role="img" />;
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

  return (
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
  );
}

function GoHighLevelCard() {
  const gohighlevel = useGoHighLevel();
  const [token, setToken] = useState("");
  const [locationId, setLocationId] = useState(gohighlevel.locationId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void refreshGoHighLevelStatus();
  }, []);

  useEffect(() => {
    if (gohighlevel.locationId && !locationId) setLocationId(gohighlevel.locationId);
    // Seed the field once status loads; don't fight typing after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gohighlevel.locationId]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveGoHighLevelCredentials(token, locationId);
      setToken("");
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect GoHighLevel.");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await disconnectGoHighLevel();
      setToken("");
      setLocationId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect GoHighLevel.");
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
            <strong>Switch into your sub-account</strong>
            <p>
              In GoHighLevel, open the sub-account (location) whose contacts you want in z8l. The token must be
              created inside that sub-account — an agency-level token won’t work for contacts.
            </p>
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            2
          </span>
          <div className="grok-step-body">
            <strong>Create a Private Integration Token</strong>
            <p>
              Go to <strong>Settings → Private Integrations → Create New Integration</strong>. Name it “z8l” and
              select these scopes: <code>contacts.readonly</code>, <code>contacts.write</code>, and{" "}
              <code>workflows.readonly</code>. Copy the token when it’s shown — GoHighLevel only displays it once.
              You can edit scopes later without regenerating the token, and rotating it about every 90 days is
              recommended.
            </p>
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            3
          </span>
          <div className="grok-step-body">
            <strong>Find your Location ID</strong>
            <p>
              Still in the sub-account, open <strong>Settings → Business Profile</strong> — the Location ID is the
              first field under General Information. (It’s also the value after <code>/location/</code> in the
              browser URL.)
            </p>
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num" aria-hidden>
            4
          </span>
          <div className="grok-step-body">
            <strong>Paste both below and connect</strong>
            <p>
              The token is stored encrypted on this Mac, like the other plugin tokens. z8l verifies it against
              GoHighLevel before saving.
            </p>
          </div>
        </li>
      </ol>

      <div className="settings-field plugin-fields">
        <div className="settings-field-label">
          <strong>
            Private Integration Token
            <FieldHelp text="Created inside the sub-account under Settings → Private Integrations, with contacts.readonly, contacts.write, and workflows.readonly scopes." />
          </strong>
        </div>
        <div className="settings-field-row" data-plugin-field="gohighlevel-token">
          <input
            className="settings-text-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            aria-label="Private Integration Token"
            placeholder={gohighlevel.configured ? "Token saved — paste to replace" : "pit-…"}
            aria-invalid={Boolean(error)}
            onChange={(event) => {
              setToken(event.target.value);
              setError(null);
              setSaved(false);
            }}
          />
        </div>
        <div className="settings-field-label settings-field-label-sub">
          <strong>
            Location ID
            <FieldHelp text="Settings → Business Profile in the sub-account, first field under General Information." />
          </strong>
        </div>
        <form
          className="settings-field-row"
          data-plugin-field="gohighlevel-location"
          onSubmit={(event) => {
            event.preventDefault();
            void connect();
          }}
        >
          <input
            className="settings-text-input"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={locationId}
            aria-label="Location ID"
            placeholder="e.g. ve9EPM428h8vShlRW1KT"
            aria-invalid={Boolean(error)}
            onChange={(event) => {
              setLocationId(event.target.value);
              setError(null);
              setSaved(false);
            }}
          />
          <button
            className={token.trim() && locationId.trim() ? "primary-chip" : "settings-save"}
            type="submit"
            disabled={busy || !token.trim() || !locationId.trim()}
          >
            {busy ? "Connecting…" : gohighlevel.configured ? "Reconnect" : "Connect"}
          </button>
          {gohighlevel.configured ? (
            <button className="settings-save" type="button" disabled={busy} onClick={() => void disconnect()}>
              Disconnect
            </button>
          ) : null}
          {saved ? <span className="settings-save-note">Connected</span> : null}
        </form>
        {error ? <p className="settings-error">{error}</p> : null}

        <div className="settings-field-label settings-field-label-sub">
          <strong>
            Log sent mail
            <FieldHelp text="When on, the composer shows a GoHighLevel toggle. Sent mail is added as a note on each recipient who matches a GoHighLevel contact. Unmatched recipients are skipped — no contact is created." />
          </strong>
        </div>
        <label className="ticktick-include">
          <input
            type="checkbox"
            checked={gohighlevel.logOnSend}
            onChange={(event) => setGoHighLevelLogOnSend(event.target.checked)}
          />
          <span>Show the “Log to GoHighLevel” toggle in the composer</span>
        </label>
      </div>

      <p className="plugin-note">
        <strong>Plans:</strong> HighLevel currently lists Private Integration Tokens and its standard API endpoints
        as available on the Starter, Unlimited, and Founder plans, so no plan upgrade should be required to use this
        plugin’s contact, note, tag, task, and workflow-enrollment features. Access still depends on creating the
        token inside the correct sub-account with the scopes above, and on your user having Private Integrations
        permission, which your agency admin may restrict (this applies on white-label sub-accounts too). HighLevel
        controls plan and endpoint availability and can change it at any time, so if token creation or a feature is
        blocked in your account, check with your agency admin or HighLevel support before upgrading your plan.
      </p>
      <p className="plugin-note is-plain">
        One token connects one sub-account. Notes are used for logging instead of the conversations inbox, so
        logging an email never triggers your customer-facing workflow automations.
      </p>
    </div>
  );
}
