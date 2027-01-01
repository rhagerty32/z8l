import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { Check, ChevronDown, ChevronLeft, Copy } from "lucide-react";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import grokBotIcon from "../assets/grokbot.png";
import hubspotIcon from "../assets/hubspot.webp";
import slackIcon from "../assets/slack.png";
import linearIcon from "../assets/linear.svg";
import museIcon from "../assets/muse.svg";
import ticktickIcon from "../assets/ticktick.svg";
import { desktopAPI } from "../desktopApi";
import { notePluginCredentialsChanged } from "../settingsSyncApply";
import { InfoTip } from "./InfoTip";
import { handleSwitchRowClick, ToggleRow } from "./SettingsGeneral";
import { settingsFindId } from "../settingsKeyboard";
import { useSettingsSubpage } from "../settingsSubpage";
import {
  normalizeHubSpotPortalId,
  normalizeHubSpotUiDomainInput,
} from "../../electron/hubspotLinks";
import {
  hubspotAddressConfigured,
  setHubSpotApiConfigured,
  setHubSpotBccAddress,
  setHubSpotHistoryEnabled,
  setHubSpotPortalId,
  setHubSpotTracking,
  setHubSpotUiDomain,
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
  setGoHighLevelHistoryEnabled,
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
  const bodyRef = useRef<HTMLDivElement>(null);
  const hubScroll = useRef(0);
  const [page, setPage] = useSettingsSubpage<PluginPageId>("integrations");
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

  const openPage = (next: PluginPageId) => {
    hubScroll.current = bodyRef.current?.scrollTop ?? hubScroll.current;
    setPage(next);
  };

  useLayoutEffect(() => {
    if (page) backRef.current?.focus({ preventScroll: true });
    // Back from a plugin page lands where the hub was, not at the top.
    else if (bodyRef.current) bodyRef.current.scrollTop = hubScroll.current;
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
            </div>
          </header>
          <div ref={bodyRef} className="settings-body settings-integrations-body">
            <div className="plugin-rows">
              <PluginRow
                icon={grokBotIcon}
                name="Grok Bot"
                detail="Send a thread and prompt to your Grok Bot"
                status={grokStatus}
                onOpen={() => openPage("grok")}
              />
              <PluginRow
                icon={museIcon}
                name="Muse"
                detail="Send a thread and prompt to Muse"
                status={museStatus}
                onOpen={() => openPage("muse")}
              />
              <PluginRow
                icon={hubspotIcon}
                name="HubSpot"
                detail="Track sent mail and attach CRM records"
                status={hubspotStatus}
                onOpen={() => openPage("hubspot")}
              />
              <PluginRow
                icon={slackIcon}
                name="Slack"
                detail="Send a thread to a channel or DM"
                status={slackStatus}
                onOpen={() => openPage("slack")}
              />
              <PluginRow
                icon={linearIcon}
                name="Linear"
                detail="Create or attach a Linear issue"
                status={linearStatus}
                onOpen={() => openPage("linear")}
              />
              <PluginRow
                icon={ticktickIcon}
                name="TickTick"
                detail="Make a task from a thread"
                status={ticktickStatus}
                onOpen={() => openPage("ticktick")}
              />
              <PluginRow
                icon={gohighlevelIcon}
                name="GoHighLevel"
                detail="Log mail and actions to contacts"
                status={gohighlevelStatus}
                onOpen={() => openPage("gohighlevel")}
              />
            </div>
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
  detail,
  status,
  onOpen,
}: {
  icon: string;
  name: string;
  detail: string;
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
      <span className="plugin-row-name">
        {name}
        <span
          className="general-settings-note"
          style={{ display: "block", fontWeight: 400, letterSpacing: 0 }}
        >
          {detail}
        </span>
      </span>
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
      ? "Send a thread and prompt to your Grok Bot"
      : page === "muse"
        ? "Send a thread and prompt to Muse"
        : page === "hubspot"
          ? "Track sent mail and attach CRM records"
          : page === "linear"
            ? "Create or attach a Linear issue"
            : page === "ticktick"
              ? "Make a task from a thread"
              : page === "gohighlevel"
                ? "Log mail and actions to contacts"
                : "Send a thread to a channel or DM";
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
      <header
        className={page === "grok" || page === "muse" ? "settings-header settings-switch-row" : "settings-header"}
        onClick={
          page === "grok"
            ? (event) => handleSwitchRowClick(event, grokEnabled, () => onToggleGrok())
            : page === "muse"
              ? (event) => handleSwitchRowClick(event, museEnabled, () => onToggleMuse())
              : undefined
        }
      >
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
          <span className="general-settings-note" style={{ fontWeight: 400 }}>
            From your Grok Bot routine
          </span>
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
          <span>
            Key
            <InfoTip text="z8l sends your key as Authorization: Bearer for you. Paste only the key." />
          </span>
          <span className="general-settings-note" style={{ fontWeight: 400 }}>
            Paste only the key — z8l adds the Bearer header
          </span>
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
            ) : null}
          </p>
        </div>
      </div>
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
            <p>Creating again replaces the old key</p>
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
            ) : null}
          </div>
        </li>
      </ol>

      {ready ? (
        <div className="plugin-fields">
          <label className="plugin-field">
            <span>
              Watch URL
              <InfoTip text="The watch URL shows only a waiting-job count. Muse reads the thread id and prompt with the key." />
            </span>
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
              ) : null}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function StatusChip({ tone, label }: { tone: "connected" | "partial" | "off"; label: string }) {
  return <span className={`plugin-status-chip is-${tone}`} title={label} aria-label={label} role="img" />;
}


function SettingsReveal({
  open,
  children,
  className = "",
}: {
  open: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`settings-reveal${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
      aria-hidden={!open}
      inert={!open}
    >
      <div className="settings-reveal-inner">{children}</div>
    </div>
  );
}

function CrmSettingsSection({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description: string;
  badge?: string;
  children: ReactNode;
}) {
  return (
    <section className="crm-settings-section">
      <div className="crm-settings-section-head">
        <div>
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
        {badge ? <span className="crm-settings-badge">{badge}</span> : null}
      </div>
      <div className="crm-settings-section-body">{children}</div>
    </section>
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
  const [portalDraft, setPortalDraft] = useState(prefs.portalId);
  const [domainDraft, setDomainDraft] = useState(prefs.uiDomain);
  const [token, setToken] = useState("");
  const [tokenSaved, setTokenSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [portalError, setPortalError] = useState<string | null>(null);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [linkSaved, setLinkSaved] = useState<"portal" | "domain" | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [showScopes, setShowScopes] = useState(false);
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
  const portalUnchanged = portalDraft === prefs.portalId;
  const domainUnchanged = domainDraft === prefs.uiDomain;
  const editing =
    !unchanged ||
    !portalUnchanged ||
    !domainUnchanged ||
    token.trim().length > 0 ||
    Boolean(error) ||
    Boolean(tokenError) ||
    Boolean(portalError) ||
    Boolean(domainError);

  useEffect(() => {
    onEditingChange(editing);
  }, [editing, onEditingChange]);

  useEffect(() => {
    revertRef.current = () => {
      setDraft(prefs.bccAddress);
      setPortalDraft(prefs.portalId);
      setDomainDraft(prefs.uiDomain);
      setToken("");
      setError(null);
      setTokenError(null);
      setPortalError(null);
      setDomainError(null);
      setJustSaved(false);
      setLinkSaved(null);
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

  const flashLinkSaved = (which: "portal" | "domain") => {
    setLinkSaved(which);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setLinkSaved(null), 1600);
  };

  const savePortal = () => {
    if (portalUnchanged) return;
    const typedPortal = portalDraft.trim();
    if (typedPortal && normalizeHubSpotPortalId(typedPortal) === null) {
      setPortalError("Portal ID is the number in your HubSpot URL — digits only, or blank for auto.");
      return;
    }
    setHubSpotPortalId(typedPortal);
    setPortalDraft(normalizeHubSpotPortalId(typedPortal)?.toString() ?? "");
    setPortalError(null);
    flashLinkSaved("portal");
  };

  const saveDomain = () => {
    if (domainUnchanged) return;
    const typedDomain = domainDraft.trim();
    const normalized = normalizeHubSpotUiDomainInput(typedDomain);
    if (typedDomain && !normalized) {
      setDomainError("Enter a HubSpot domain like app.hubspot.com or app-eu1.hubspot.com, or blank for auto.");
      return;
    }
    setHubSpotUiDomain(normalized);
    setDomainDraft(normalized);
    setDomainError(null);
    flashLinkSaved("domain");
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
      notePluginCredentialsChanged();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : "Could not save the token.");
    } finally {
      setTokenBusy(false);
    }
  };

  return (
    <div className="settings-field plugin-fields crm-settings">
      <CrmSettingsSection
        title="Connection"
        description="Connect HubSpot with a private app token. It is stored encrypted on this Mac."
        badge={tokenSaved ? "Connected" : "Not connected"}
      >
        <div className="crm-settings-field">
          <div className="settings-field-label">
            <strong>
              Private app token
              <InfoTip text="Paste a token to connect or replace the saved token. Removing it disconnects record search, CRM history, attachments, and API logging." />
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
              {tokenBusy ? "Saving…" : token.trim() ? "Save" : tokenSaved ? "Remove" : "Save"}
            </button>
          </form>
          <SettingsReveal open={Boolean(tokenError)}>
            {tokenError ? <p className="settings-error crm-settings-message">{tokenError}</p> : null}
          </SettingsReveal>
        </div>

        <div className="crm-settings-disclosure">
          <button
            type="button"
            className="crm-settings-disclosure-button"
            aria-expanded={showScopes}
            onClick={() => setShowScopes((shown) => !shown)}
          >
            <span>Required private app scopes</span>
            <ChevronDown size={15} strokeWidth={2} aria-hidden />
          </button>
          <SettingsReveal open={showScopes}>
            <dl className="crm-scope-list">
              <div>
                <dt>Search records</dt>
                <dd>
                  <code>crm.objects.contacts.read</code>
                  <code>crm.objects.companies.read</code>
                  <code>crm.objects.deals.read</code>
                </dd>
              </div>
              <div>
                <dt>Read logged email</dt>
                <dd>
                  <code>sales-email-read</code>
                  <span>Without it, message bodies come back redacted.</span>
                </dd>
              </div>
              <div>
                <dt>View attachments</dt>
                <dd>
                  <code>files.read</code>
                  <code>files.ui_hidden.read</code>
                </dd>
              </div>
              <div>
                <dt>Log sent mail</dt>
                <dd>
                  <span>Email write access for the private app.</span>
                </dd>
              </div>
            </dl>
          </SettingsReveal>
        </div>
      </CrmSettingsSection>

      <CrmSettingsSection
        title="Sent mail"
        description="Optionally BCC HubSpot when you choose Track with HubSpot while composing."
      >
        <ToggleRow
          label="BCC tracking on sent mail"
          info="Independent of CRM search and history: either feature can be on without the other."
          on={prefs.trackingEnabled}
          onChange={(on) => {
            setHubSpotTracking(on);
            if (!on) {
              setDraft(prefs.bccAddress);
              setError(null);
              setJustSaved(false);
            }
          }}
        />
        <SettingsReveal open={prefs.trackingEnabled}>
          <div className="crm-settings-field crm-settings-conditional">
            <div className="settings-field-label">
              <strong>BCC address</strong>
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
              <span
                className={`settings-save-note crm-settings-saved${justSaved ? " is-visible" : ""}`}
                aria-live="polite"
              >
                {justSaved ? "Saved" : ""}
              </span>
            </form>
            <SettingsReveal open={Boolean(error)}>
              {error ? <p className="settings-error crm-settings-message">{error}</p> : null}
            </SettingsReveal>
          </div>
        </SettingsReveal>
      </CrmSettingsSection>

      <CrmSettingsSection
        title="CRM history"
        description="Search contacts, companies, deals, and logged email from the HubSpot page."
      >
        <ToggleRow
          label="CRM email search & history"
          info="Adds HubSpot to the sidebar and read-only email history to contact pages. Email is fetched on demand and is not added to your inbox."
          on={prefs.historyEnabled}
          onChange={setHubSpotHistoryEnabled}
        />
        <SettingsReveal open={prefs.historyEnabled}>
          <p className="crm-settings-callout">
            <strong>Workspace-wide visibility.</strong> A private app token can read logged email
            across the portal, including teammates’ mail — broader than an individual HubSpot login
            may allow. Leave this on only if that visibility is intended.
          </p>
        </SettingsReveal>
      </CrmSettingsSection>

      <CrmSettingsSection
        title="Open in HubSpot links"
        description="Leave these blank and z8l will resolve your portal automatically."
        badge="Optional"
      >
        <div className="crm-settings-link-fields">
          <div className="crm-settings-field">
            <div className="settings-field-label">
              <strong>Portal ID</strong>
            </div>
            <form
              className="settings-field-row"
              data-plugin-field="hubspot-portal"
              onSubmit={(e) => {
                e.preventDefault();
                savePortal();
              }}
            >
              <input
                className="settings-text-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                value={portalDraft}
                aria-label="HubSpot portal ID"
                onChange={(e) => {
                  setPortalDraft(e.target.value);
                  setPortalError(null);
                  setLinkSaved(null);
                }}
                placeholder="Blank = auto"
                aria-invalid={Boolean(portalError)}
              />
              <button
                className={portalUnchanged ? "settings-save" : "primary-chip"}
                type="submit"
                disabled={portalUnchanged}
              >
                Save
              </button>
              <span
                className={`settings-save-note crm-settings-saved${linkSaved === "portal" ? " is-visible" : ""}`}
                aria-live="polite"
              >
                {linkSaved === "portal" ? "Saved" : ""}
              </span>
            </form>
            <SettingsReveal open={Boolean(portalError)}>
              {portalError ? <p className="settings-error crm-settings-message">{portalError}</p> : null}
            </SettingsReveal>
          </div>

          <div className="crm-settings-field">
            <div className="settings-field-label">
              <strong>UI domain</strong>
            </div>
            <form
              className="settings-field-row"
              data-plugin-field="hubspot-ui-domain"
              onSubmit={(e) => {
                e.preventDefault();
                saveDomain();
              }}
            >
              <input
                className="settings-text-input"
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={domainDraft}
                aria-label="HubSpot UI domain"
                onChange={(e) => {
                  setDomainDraft(e.target.value);
                  setDomainError(null);
                  setLinkSaved(null);
                }}
                placeholder="app.hubspot.com"
                aria-invalid={Boolean(domainError)}
              />
              <button
                className={domainUnchanged ? "settings-save" : "primary-chip"}
                type="submit"
                disabled={domainUnchanged}
              >
                Save
              </button>
              <span
                className={`settings-save-note crm-settings-saved${linkSaved === "domain" ? " is-visible" : ""}`}
                aria-live="polite"
              >
                {linkSaved === "domain" ? "Saved" : ""}
              </span>
            </form>
            <SettingsReveal open={Boolean(domainError)}>
              {domainError ? <p className="settings-error crm-settings-message">{domainError}</p> : null}
            </SettingsReveal>
          </div>
        </div>
        <p className="crm-settings-help">
          Only set these if automatic lookup fails. In a HubSpot URL such as{" "}
          <code>app-eu1.hubspot.com/contacts/1234567/…</code>, the domain is{" "}
          <code>app-eu1.hubspot.com</code> and the portal ID is <code>1234567</code>.
        </p>
      </CrmSettingsSection>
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
  const [showSetup, setShowSetup] = useState(!gohighlevel.configured);

  useEffect(() => {
    void refreshGoHighLevelStatus();
  }, []);

  useEffect(() => {
    if (gohighlevel.locationId && !locationId) setLocationId(gohighlevel.locationId);
    // Seed the field once status loads; don't fight typing after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gohighlevel.locationId]);

  // Setup help is open until connected, then it folds away on its own.
  useEffect(() => {
    setShowSetup(!gohighlevel.configured);
  }, [gohighlevel.configured]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveGoHighLevelCredentials(token, locationId);
      setToken("");
      setSaved(true);
      notePluginCredentialsChanged();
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
      notePluginCredentialsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect GoHighLevel.");
    } finally {
      setBusy(false);
    }
  };

  const canConnect = Boolean(token.trim() && locationId.trim());

  return (
    <div className="settings-field plugin-fields crm-settings">
      <CrmSettingsSection
        title="Connection"
        description="Connect a GoHighLevel sub-account. The token is stored encrypted on this Mac and verified before saving."
        badge={gohighlevel.configured ? "Connected" : "Not connected"}
      >
        <div className="crm-settings-field">
          <div className="settings-field-label">
            <strong>
              Private Integration Token
              <InfoTip text="Created inside the sub-account: Settings → Private Integrations. Agency-level tokens won't work." />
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
        </div>

        <div className="crm-settings-field">
          <div className="settings-field-label">
            <strong>
              Location ID
              <InfoTip text="In the sub-account: Settings → Business Profile, first field under General Information." />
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
              className={canConnect ? "primary-chip" : "settings-save"}
              type="submit"
              disabled={busy || !canConnect}
            >
              {busy ? "Connecting…" : gohighlevel.configured ? "Reconnect" : "Connect"}
            </button>
            {gohighlevel.configured ? (
              <button className="settings-save" type="button" disabled={busy} onClick={() => void disconnect()}>
                Disconnect
              </button>
            ) : null}
            <span
              className={`settings-save-note crm-settings-saved crm-settings-saved-wide${saved ? " is-visible" : ""}`}
              aria-live="polite"
            >
              {saved ? "Connected" : ""}
            </span>
          </form>
          <SettingsReveal open={Boolean(error)}>
            {error ? <p className="settings-error crm-settings-message">{error}</p> : null}
          </SettingsReveal>
        </div>

        <div className="crm-settings-disclosure">
          <button
            type="button"
            className="crm-settings-disclosure-button"
            aria-expanded={showSetup}
            onClick={() => setShowSetup((shown) => !shown)}
          >
            <span>Setup steps &amp; required scopes</span>
            <ChevronDown size={15} strokeWidth={2} aria-hidden />
          </button>
          <SettingsReveal open={showSetup}>
            <ol className="crm-setup-steps">
              <li>
                <strong>Switch into your sub-account.</strong> Open the sub-account whose contacts
                you want — agency-level tokens won’t work.
              </li>
              <li>
                <strong>Create a Private Integration Token.</strong> Settings → Private
                Integrations → Create New Integration. Name it “z8l”, pick the scopes below, and
                copy the token — it’s shown once.
              </li>
              <li>
                <strong>Find your Location ID.</strong> Settings → Business Profile, first field
                under General Information. Paste both above and connect.
              </li>
            </ol>
            <dl className="crm-scope-list">
              <div>
                <dt>Log sent mail</dt>
                <dd>
                  <code>contacts.readonly</code>
                  <code>contacts.write</code>
                  <code>workflows.readonly</code>
                </dd>
              </div>
              <div>
                <dt>Read conversation email</dt>
                <dd>
                  <code>conversations.readonly</code>
                  <code>conversations/message.readonly</code>
                  <span>Only needed for CRM email history.</span>
                </dd>
              </div>
            </dl>
            <p className="crm-settings-help">
              Private Integrations are available on Starter, Unlimited, and Founder plans. If
              token creation is blocked, check the Private Integrations permission with your agency
              admin before upgrading. One token per sub-account.
            </p>
          </SettingsReveal>
        </div>
      </CrmSettingsSection>

      <CrmSettingsSection
        title="Sent mail"
        description="Optionally log sent mail as a note on matching GoHighLevel contacts."
      >
        <ToggleRow
          label="Log sent mail to contacts"
          info="Shows a “Log to GoHighLevel” toggle in the composer. Sent mail is noted on matching contacts only; unmatched recipients are skipped, and notes never trigger workflow automations."
          on={gohighlevel.logOnSend}
          onChange={setGoHighLevelLogOnSend}
        />
      </CrmSettingsSection>

      <CrmSettingsSection
        title="CRM history"
        description="Read conversation email from the GoHighLevel page under External and on contact pages."
      >
        <ToggleRow
          label="CRM email search & history"
          info="Adds GoHighLevel to External and read-only conversation email history to contact pages. Email is fetched on demand and is not added to your inbox."
          on={gohighlevel.historyEnabled}
          onChange={setGoHighLevelHistoryEnabled}
        />
        <SettingsReveal open={gohighlevel.historyEnabled}>
          <p className="crm-settings-callout">
            <strong>Sub-account-wide visibility.</strong> A Private Integration token can read
            conversation email across the sub-account, including teammates’ mail — broader than an
            individual GoHighLevel login may allow. Leave this on only if that visibility is
            intended.
          </p>
        </SettingsReveal>
      </CrmSettingsSection>
    </div>
  );
}
