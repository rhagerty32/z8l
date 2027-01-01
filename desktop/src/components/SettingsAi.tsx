import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, Copy, Sparkles } from "lucide-react";
import { desktopAPI, type AiCliId, type AiConnectionStatus, type AiDetection, type AiKeyKind, type AiSetupEvent } from "../desktopApi";
import {
  aiSetupPreviewStep,
  previewDetection,
  previewSetupEvent,
  previewStatus,
} from "../aiSetupPreview";
import { isUiPreviewEnv } from "../uiPreview";
import { settingsFindId } from "../settingsKeyboard";
import { copyText } from "../grokBotCopy";

type Pane = "home" | "key" | "cli";

const KEY_COPY: Record<AiKeyKind, { title: string; blurb: string; url: string; link: string }> = {
  openai: {
    title: "OpenAI API key",
    blurb: "Paste a key from your OpenAI account. It’s stored only on this Mac.",
    url: "https://platform.openai.com/api-keys",
    link: "Get a key",
  },
  anthropic: {
    title: "Anthropic API key",
    blurb: "Paste a key from your Anthropic console. It’s stored only on this Mac.",
    url: "https://console.anthropic.com/settings/keys",
    link: "Get a key",
  },
  gemini: {
    title: "Gemini API key",
    blurb: "Paste a key from Google AI Studio. It’s stored only on this Mac.",
    url: "https://aistudio.google.com/apikey",
    link: "Get a key",
  },
  "openai-compat": {
    title: "OpenAI-compatible API",
    blurb: "Use any server that speaks the OpenAI chat API.",
    url: "",
    link: "",
  },
};

const CLI_COPY: Record<AiCliId, { title: string; blurb: string }> = {
  codex: {
    title: "ChatGPT plan",
    blurb: "Codex is OpenAI’s CLI. Sign in once and z8l uses your ChatGPT plan.",
  },
  claude: {
    title: "Claude plan",
    blurb: "Claude Code is Anthropic’s CLI. Sign in once and z8l uses your Claude plan.",
  },
  cursor: {
    title: "Cursor plan",
    blurb: "Cursor’s Agent CLI uses your Cursor subscription. Install Cursor if you don’t have it.",
  },
};

function StatusDot({ ready }: { ready: boolean }) {
  return <span className={ready ? "plugin-status-chip is-connected" : "plugin-status-chip is-off"} aria-hidden />;
}

export function SettingsAi() {
  const preview = aiSetupPreviewStep();
  const previewing = isUiPreviewEnv() && preview !== "off";
  const [detection, setDetection] = useState<AiDetection | null>(previewing ? previewDetection(preview) : null);
  const [status, setStatus] = useState<AiConnectionStatus | null>(previewing ? previewStatus(preview) : null);
  const [pane, setPane] = useState<Pane>(() => {
    if (preview === "key" || preview === "key-error") return "key";
    if (preview === "cli-install" || preview === "cli-signin") return "cli";
    return "home";
  });
  const [keyKind, setKeyKind] = useState<AiKeyKind>("openai");
  const [cliId, setCliId] = useState<AiCliId>("codex");
  const [key, setKey] = useState(preview === "key" || preview === "key-error" ? "sk-live-preview-key-1234" : "");
  const [baseUrl, setBaseUrl] = useState("");
  const [hint, setHint] = useState(preview === "key" ? "Looks like a key. Testing the connection…" : "");
  const [error, setError] = useState(
    preview === "key-error"
      ? { message: "That API key isn’t valid.", fix: "Double-check the key, or create a new one from the provider’s key page." }
      : null as { message: string; fix: string } | null,
  );
  const [busy, setBusy] = useState(preview === "cli-install" || preview === "cli-signin" || preview === "key");
  const [setup, setSetup] = useState<AiSetupEvent | null>(previewing ? previewSetupEvent(preview) : null);
  const [copied, setCopied] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [model, setModel] = useState("");
  const [autocomplete, setAutocomplete] = useState("");
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const api = desktopAPI();
    if (previewing || !api?.aiStatus) return;
    let live = true;
    void Promise.all([api.aiDetect?.(), api.aiStatus?.()])
      .then(([nextDetect, nextStatus]) => {
        if (!live) return;
        if (nextDetect) setDetection(nextDetect);
        if (nextStatus) {
          setStatus(nextStatus);
          setModel(nextStatus.model);
          setAutocomplete(nextStatus.autocompleteModel);
        }
      })
      .catch(() => undefined);
    const cancel = api.onAiSetup?.((event) => {
      if (live) setSetup(event);
    });
    return () => {
      live = false;
      cancel?.();
    };
  }, [previewing]);

  const connected = Boolean(status && (status.ready || status.needsSignIn));
  const cli = detection?.clis.find((row) => row.id === cliId);
  const offered = useMemo(() => {
    const clis = detection?.clis.filter((row) => row.installed && row.signedIn) ?? [];
    const keys = detection?.envKeys.filter((row) => row.found) ?? [];
    return { clis, keys };
  }, [detection]);

  async function refresh() {
    const api = desktopAPI();
    const [nextDetect, nextStatus] = await Promise.all([api?.aiDetect?.(), api?.aiStatus?.()]);
    if (nextDetect) setDetection(nextDetect);
    if (nextStatus) {
      setStatus(nextStatus);
      setModel(nextStatus.model);
      setAutocomplete(nextStatus.autocompleteModel);
    }
  }

  async function useCli(id: AiCliId) {
    if (previewing) {
      setCliId(id);
      setPane("cli");
      setBusy(true);
      return;
    }
    setCliId(id);
    setPane("cli");
    setBusy(true);
    setError(null);
    const result = await desktopAPI()?.aiUseCli?.(id);
    if (result && "ok" in result && result.ok) {
      setBusy(false);
      setPane("home");
      await refresh();
      return;
    }
    setBusy(false);
    if (result && "needsInstall" in result && result.needsInstall) return;
    setError({ message: result?.message ?? "Couldn’t connect.", fix: result?.fix ?? "Try again." });
  }

  async function useEnv(kind: AiKeyKind) {
    if (previewing) return;
    setBusy(true);
    setError(null);
    const result = await desktopAPI()?.aiUseEnvKey?.(kind);
    setBusy(false);
    if (result && result.ok) {
      await refresh();
      return;
    }
    setError({ message: result && "message" in result ? result.message : "Couldn’t use that key.", fix: result && "fix" in result ? result.fix ?? "" : "" });
  }

  function onPaste(value: string) {
    setKey(value);
    setError(null);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void (async () => {
        const api = desktopAPI();
        if (!api?.aiValidateKey) return;
        const next = await api.aiValidateKey({ kind: keyKind, key: value });
        setHint(next.message);
        if (!next.ok || !value.trim()) return;
        setBusy(true);
        const tested = await api.aiTestKey?.({ kind: keyKind, key: value, baseUrl });
        setBusy(false);
        if (tested && tested.ok) {
          setHint("Connected. Saving…");
          const saved = await api.aiSetKey?.({ kind: keyKind, key: value, baseUrl });
          if (saved && saved.ok) {
            setHint("");
            setKey("");
            setPane("home");
            await refresh();
          } else if (saved && !saved.ok) {
            setError({ message: saved.message, fix: saved.fix ?? "" });
          }
        } else if (tested && !tested.ok) {
          setError({ message: tested.message, fix: tested.fix ?? "" });
        }
      })();
    }, 350);
  }

  async function copyCommand(command: string) {
    await desktopAPI()?.aiCopyCommand?.(command);
    await copyText(command);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  async function signOut() {
    if (previewing) return;
    await desktopAPI()?.aiLogout?.();
    setPane("home");
    await refresh();
  }

  async function saveModels() {
    if (previewing) return;
    await desktopAPI()?.aiSetModels?.({ model, autocompleteModel: autocomplete });
    await refresh();
  }

  const bodyFind = settingsFindId("AI");

  return (
    <div className="settings-general settings-ai">
      <header className="settings-header">
        <div>
          <h2>AI</h2>
          <p>Drafts, suggestions, and summaries using your own plan or key.</p>
        </div>
        {status ? (
          <span className={status.ready ? "labs-status is-on" : "labs-status"}>{status.label}</span>
        ) : null}
      </header>
      <div className="settings-body settings-general-body" data-settings-find={bodyFind}>
        {connected && pane === "home" ? (
          <ConnectedCard
            status={status!}
            advanced={advanced}
            model={model}
            autocomplete={autocomplete}
            onModel={setModel}
            onAutocomplete={setAutocomplete}
            onToggleAdvanced={() => setAdvanced((on) => !on)}
            onSaveModels={() => void saveModels()}
            onSwitch={() => {
              setPane("home");
              setStatus((prev) =>
                prev ? { ...prev, ready: false, needsSetup: true, needsSignIn: false } : prev,
              );
            }}
            onSignOut={() => void signOut()}
            onSignIn={() => void useCli(status!.kind === "claude" ? "claude" : status!.kind === "cursor" ? "cursor" : "codex")}
          />
        ) : null}

        {(!connected || pane !== "home") && pane === "home" ? (
          <div className="ai-setup" data-ai-step="detect">
            <p className="ai-setup-lead">Pick how z8l should talk to a model. We’ll walk you through the rest.</p>
            {error ? <AiError message={error.message} fix={error.fix} /> : null}
            {offered.clis.length > 0 || offered.keys.length > 0 ? (
              <section className="ai-offer-block">
                <h3 className="plugin-settings-kicker is-sub">On this Mac</h3>
                <div className="ai-choice-list">
                  {offered.clis.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className="ai-choice"
                      data-ai-step="detect"
                      onClick={() => void useCli(row.id)}
                      disabled={busy}
                    >
                      <Sparkles size={16} strokeWidth={1.75} aria-hidden />
                      <span>
                        <strong>{row.oneClickLabel}</strong>
                        <em>{row.account || CLI_COPY[row.id].blurb}</em>
                      </span>
                    </button>
                  ))}
                  {offered.keys.map((row) => (
                    <button
                      key={row.kind}
                      type="button"
                      className="ai-choice"
                      onClick={() => void useEnv(row.kind)}
                      disabled={busy}
                    >
                      <Sparkles size={16} strokeWidth={1.75} aria-hidden />
                      <span>
                        <strong>{row.oneClickLabel}</strong>
                        <em>We’ll only use it after this click. Stored on this Mac.</em>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
            <section className="ai-offer-block">
              <h3 className="plugin-settings-kicker is-sub">Plans</h3>
              <div className="ai-choice-list">
                {(detection?.clis ?? previewDetection(preview).clis).map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    className="ai-choice"
                    onClick={() => void useCli(row.id)}
                    disabled={busy}
                  >
                    <StatusDot ready={row.signedIn} />
                    <span>
                      <strong>{row.name}</strong>
                      <em>{CLI_COPY[row.id].blurb}</em>
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <section className="ai-offer-block">
              <h3 className="plugin-settings-kicker is-sub">API keys</h3>
              <div className="ai-choice-list">
                {(Object.keys(KEY_COPY) as AiKeyKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className="ai-choice"
                    onClick={() => {
                      setKeyKind(kind);
                      setPane("key");
                      setHint("");
                      setError(null);
                      setKey("");
                    }}
                  >
                    <StatusDot ready={false} />
                    <span>
                      <strong>{KEY_COPY[kind].title}</strong>
                      <em>{KEY_COPY[kind].blurb}</em>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : null}

        {pane === "cli" ? (
          <CliWalkthrough
            id={cliId}
            cli={cli}
            setup={setup}
            busy={busy}
            error={error}
            copied={copied}
            onBack={() => {
              setPane("home");
              setBusy(false);
              setError(null);
            }}
            onCopy={() => void copyCommand(cli?.installCommand ?? "")}
            onInstall={() => {
              if (previewing || cliId === "cursor") return;
              setBusy(true);
              void desktopAPI()
                ?.aiInstallCli?.(cliId)
                .then((result) => {
                  setBusy(false);
                  if (result.ok) void desktopAPI()?.aiLogin?.(cliId);
                  else setError({ message: result.message, fix: result.fix ?? "" });
                });
            }}
            onLogin={() => {
              if (previewing) return;
              setBusy(true);
              void desktopAPI()
                ?.aiLogin?.(cliId)
                .then(async (result) => {
                  setBusy(false);
                  if (result.ok) {
                    setPane("home");
                    await refresh();
                  } else setError({ message: result.message, fix: result.fix ?? "" });
                });
            }}
          />
        ) : null}

        {pane === "key" ? (
          <KeyWalkthrough
            kind={keyKind}
            keyValue={key}
            baseUrl={baseUrl}
            hint={hint}
            error={error}
            busy={busy}
            onBack={() => {
              setPane("home");
              setError(null);
              setHint("");
            }}
            onKey={onPaste}
            onBaseUrl={setBaseUrl}
            onOpen={() => {
              const url = KEY_COPY[keyKind].url;
              if (url) void desktopAPI()?.aiOpenUrl?.(url);
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function AiError({ message, fix }: { message: string; fix: string }) {
  return (
    <p className="pks-banner is-danger" role="alert">
      {message} {fix}
    </p>
  );
}

function ConnectedCard({
  status,
  advanced,
  model,
  autocomplete,
  onModel,
  onAutocomplete,
  onToggleAdvanced,
  onSaveModels,
  onSwitch,
  onSignOut,
  onSignIn,
}: {
  status: AiConnectionStatus;
  advanced: boolean;
  model: string;
  autocomplete: string;
  onModel: (value: string) => void;
  onAutocomplete: (value: string) => void;
  onToggleAdvanced: () => void;
  onSaveModels: () => void;
  onSwitch: () => void;
  onSignOut: () => void;
  onSignIn: () => void;
}) {
  return (
    <div className="ai-connected" data-ai-step={status.needsSignIn ? "resignin" : "connected"}>
      <div className="plugin-identity">
        <StatusDot ready={!status.needsSignIn && status.ready} />
        <div>
          <strong>{status.label}</strong>
          <span>
            {status.needsSignIn
              ? "Your session expired. Sign in again to keep drafting."
              : "Drafts, suggestions, and summaries use this connection."}
          </span>
        </div>
      </div>
      <div className="plugin-actions">
        {status.needsSignIn ? (
          <button className="primary-chip" type="button" onClick={onSignIn}>
            Sign in again
          </button>
        ) : null}
        <button className="ghost-chip" type="button" onClick={onSwitch}>
          Switch
        </button>
        <button className="ghost-chip" type="button" onClick={onSignOut}>
          Sign out
        </button>
      </div>
      <button className="settings-cross-link" type="button" onClick={onToggleAdvanced}>
        {advanced ? "Hide models" : "Change models"}
      </button>
      {advanced ? (
        <div className="plugin-fields">
          <label className="plugin-field">
            <span>Default model</span>
            <input className="settings-text-input" value={model} onChange={(event) => onModel(event.target.value)} />
          </label>
          <label className="plugin-field">
            <span>Fast model for autocomplete</span>
            <input
              className="settings-text-input"
              value={autocomplete}
              onChange={(event) => onAutocomplete(event.target.value)}
            />
          </label>
          <button className="primary-chip" type="button" onClick={onSaveModels}>
            Save models
          </button>
        </div>
      ) : null}
    </div>
  );
}

function CliWalkthrough({
  id,
  cli,
  setup,
  busy,
  error,
  copied,
  onBack,
  onCopy,
  onInstall,
  onLogin,
}: {
  id: AiCliId;
  cli?: AiDetection["clis"][number];
  setup: AiSetupEvent | null;
  busy: boolean;
  error: { message: string; fix: string } | null;
  copied: boolean;
  onBack: () => void;
  onCopy: () => void;
  onInstall: () => void;
  onLogin: () => void;
}) {
  const copy = CLI_COPY[id];
  const missing = cli && !cli.installed;
  return (
    <div className="ai-setup" data-ai-step={missing ? "cli-install" : "cli-signin"}>
      <button className="settings-page-back" type="button" onClick={onBack}>
        <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
        Back
      </button>
      <ol className="grok-steps">
        <li className="grok-step">
          <span className="grok-step-num">1</span>
          <div className="grok-step-body">
            <strong>{copy.title}</strong>
            <p>{copy.blurb}</p>
          </div>
        </li>
        {missing ? (
          <li className="grok-step">
            <span className="grok-step-num">2</span>
            <div className="grok-step-body">
              <strong>Install the CLI</strong>
              <p>We’ll run this on your Mac after you confirm. You can copy it instead.</p>
              {cli?.installCommand ? (
                <div className="ai-command-row">
                  <code>{cli.installCommand}</code>
                  <button
                    className={copied ? "grok-copy-btn is-copied" : "grok-copy-btn"}
                    type="button"
                    onClick={onCopy}
                  >
                    {copied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.75} />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              ) : null}
              {id !== "cursor" ? (
                <button className="primary-chip" type="button" disabled={busy} onClick={onInstall}>
                  {busy && setup?.phase === "install" ? "Installing…" : "Install"}
                </button>
              ) : (
                <p>Open Cursor and turn on the Agent CLI, then come back.</p>
              )}
            </div>
          </li>
        ) : (
          <li className="grok-step">
            <span className="grok-step-num">2</span>
            <div className="grok-step-body">
              <strong>Sign in</strong>
              <p>We’ll open the official sign-in page. Stay here — we’ll continue when it finishes.</p>
              {setup?.message ? <p>{setup.message}</p> : null}
              <button className="primary-chip" type="button" disabled={busy} onClick={onLogin}>
                {busy ? "Waiting for sign-in…" : "Sign in"}
              </button>
            </div>
          </li>
        )}
      </ol>
      {error ? <AiError message={error.message} fix={error.fix} /> : null}
    </div>
  );
}

function KeyWalkthrough({
  kind,
  keyValue,
  baseUrl,
  hint,
  error,
  busy,
  onBack,
  onKey,
  onBaseUrl,
  onOpen,
}: {
  kind: AiKeyKind;
  keyValue: string;
  baseUrl: string;
  hint: string;
  error: { message: string; fix: string } | null;
  busy: boolean;
  onBack: () => void;
  onKey: (value: string) => void;
  onBaseUrl: (value: string) => void;
  onOpen: () => void;
}) {
  const copy = KEY_COPY[kind];
  return (
    <div className="ai-setup" data-ai-step={error ? "key-error" : "key"}>
      <button className="settings-page-back" type="button" onClick={onBack}>
        <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
        Back
      </button>
      <ol className="grok-steps">
        <li className="grok-step">
          <span className="grok-step-num">1</span>
          <div className="grok-step-body">
            <strong>{copy.title}</strong>
            <p>{copy.blurb}</p>
            {copy.url ? (
              <button className="settings-cross-link" type="button" onClick={onOpen}>
                {copy.link}
              </button>
            ) : null}
          </div>
        </li>
        {kind === "openai-compat" ? (
          <li className="grok-step">
            <span className="grok-step-num">2</span>
            <div className="grok-step-body">
              <strong>Base URL</strong>
              <input
                className="settings-text-input"
                placeholder="https://api.openai.com/v1"
                value={baseUrl}
                onChange={(event) => onBaseUrl(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </li>
        ) : null}
        <li className="grok-step">
          <span className="grok-step-num">{kind === "openai-compat" ? "3" : "2"}</span>
          <div className="grok-step-body">
            <strong>Paste the key</strong>
            <p>We’ll test it as soon as it looks right.</p>
            <input
              className="settings-text-input"
              type="password"
              placeholder="Paste key"
              value={keyValue}
              onChange={(event) => onKey(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
            />
            {busy ? <p>Testing the connection…</p> : null}
            {hint && !error ? <p>{hint}</p> : null}
          </div>
        </li>
      </ol>
      {error ? <AiError message={error.message} fix={error.fix} /> : null}
    </div>
  );
}
