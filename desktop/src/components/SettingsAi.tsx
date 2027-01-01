import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, Copy, Sparkles } from "lucide-react";
import {
  CHATGPT_USAGE_URL,
  desktopAPI,
  type AiCliId,
  type AiConnectionStatus,
  type AiDetection,
  type AiKeyKind,
  type AiSetupEvent,
} from "../desktopApi";
import {
  aiSetupPreviewStep,
  previewCliId,
  previewDetection,
  previewSetupEvent,
  previewStatus,
} from "../aiSetupPreview";
import { isUiPreviewEnv } from "../uiPreview";
import { settingsFindId } from "../settingsKeyboard";
import { copyText } from "../grokBotCopy";

type Pane = "home" | "key" | "cli" | "chatgpt";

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
    title: "Codex CLI",
    blurb: "OpenAI’s CLI. A fallback if you’d rather not use Sign in with ChatGPT.",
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

function ChatGptMark() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" className="ai-chatgpt-mark">
      <path
        fill="currentColor"
        d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.739-7.073ZM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494ZM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646ZM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071.006L3.9 13.687A4.504 4.504 0 0 1 2.34 7.896Zm15.011 3.013-5.815-3.365 2.02-1.163a.071.071 0 0 1 .071 0l4.818 2.767a4.494 4.494 0 0 1-.694 8.106v-5.678a.79.79 0 0 0-.4-.667Zm2.088-3.023-.142-.085-4.773-2.782a.776.776 0 0 0-.785 0L7.932 7.39V5.057a.066.066 0 0 1 .028-.061L12.7 2.18a4.5 4.5 0 0 1 6.739 4.706ZM8.309 12.863l-2.02-1.163a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681Zm1.098-2.365 2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5Z"
      />
    </svg>
  );
}

function previewPane(step: ReturnType<typeof aiSetupPreviewStep>): Pane {
  if (step === "key" || step === "key-error" || step === "key-validating") return "key";
  if (
    step === "cli-install" ||
    step === "cli-signin" ||
    step === "codex-missing" ||
    step === "claude" ||
    step === "claude-signin" ||
    step === "cursor" ||
    step === "cursor-signin"
  ) {
    return "cli";
  }
  if (
    step === "chatgpt" ||
    step === "chatgpt-signin" ||
    step === "chatgpt-declined" ||
    step === "chatgpt-ineligible" ||
    step === "chatgpt-limit"
  ) {
    return "chatgpt";
  }
  return "home";
}

export function SettingsAi() {
  const preview = aiSetupPreviewStep();
  const previewing = isUiPreviewEnv() && preview !== "off";
  const [detection, setDetection] = useState<AiDetection | null>(previewing ? previewDetection(preview) : null);
  const [status, setStatus] = useState<AiConnectionStatus | null>(previewing ? previewStatus(preview) : null);
  const [pane, setPane] = useState<Pane>(() => previewPane(preview));
  const [keyKind, setKeyKind] = useState<AiKeyKind>("openai");
  const [cliId, setCliId] = useState<AiCliId>(() => previewCliId(preview));
  const [key, setKey] = useState(preview === "key" || preview === "key-validating" || preview === "key-error" ? "sk-live-preview-key-1234" : "");
  const [baseUrl, setBaseUrl] = useState("");
  const [hint, setHint] = useState(
    preview === "key-validating" ? "Looks like a key. Testing the connection…" : preview === "key" ? "" : "",
  );
  const [error, setError] = useState(
    preview === "key-error"
      ? { message: "That API key isn’t valid.", fix: "Double-check the key, or create a new one from the provider’s key page." }
      : preview === "chatgpt-declined"
        ? { message: "ChatGPT plan use isn’t enabled.", fix: "Sign in again and allow “Use your ChatGPT plan”, or use Codex or an API key." }
        : preview === "chatgpt-ineligible"
          ? { message: "This ChatGPT account can’t use the plan in z8l.", fix: "Use Codex or paste an API key instead." }
          : preview === "chatgpt-limit"
            ? { message: "Usage limit reached.", fix: "Review this app’s limit in ChatGPT settings, or use Codex or an API key." }
            : (null as { message: string; fix: string } | null),
  );
  const [busy, setBusy] = useState(
    preview === "cli-install" ||
      preview === "cli-signin" ||
      preview === "chatgpt-signin" ||
      preview === "key-validating" ||
      preview === "claude-signin" ||
      preview === "cursor-signin",
  );
  const [setup, setSetup] = useState<AiSetupEvent | null>(previewing ? previewSetupEvent(preview) : null);
  const [copied, setCopied] = useState(false);
  const [advanced, setAdvanced] = useState(preview === "models");
  const [model, setModel] = useState(preview === "models" ? "gpt-5.2" : "");
  const [autocomplete, setAutocomplete] = useState(preview === "models" ? "gpt-5.2-mini" : "");
  const [welcome, setWelcome] = useState(preview === "chatgpt-welcome");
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
          if (nextStatus.showWelcome) setWelcome(true);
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
      if (nextStatus.showWelcome) setWelcome(true);
    }
  }

  async function continueWithChatGpt(forceConsent = false) {
    if (previewing) {
      setPane("chatgpt");
      setBusy(true);
      return;
    }
    setPane("chatgpt");
    setBusy(true);
    setError(null);
    const result = await desktopAPI()?.aiSignInChatGpt?.({ forceConsent });
    setBusy(false);
    if (result && result.ok) {
      setPane("home");
      await refresh();
      return;
    }
    setError({
      message: result && "message" in result ? result.message : "Couldn’t sign in.",
      fix: result && "fix" in result ? result.fix ?? "" : "Try again, or use Codex or an API key.",
    });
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
    setWelcome(false);
    await refresh();
  }

  async function saveModels() {
    if (previewing) return;
    await desktopAPI()?.aiSetModels?.({ model, autocompleteModel: autocomplete });
    await refresh();
  }

  const bodyFind = settingsFindId("AI");
  const chatgptStep =
    preview === "chatgpt-signin"
      ? "chatgpt-signin"
      : preview === "chatgpt-declined"
        ? "chatgpt-declined"
        : preview === "chatgpt-ineligible"
          ? "chatgpt-ineligible"
          : preview === "chatgpt-limit"
            ? "chatgpt-limit"
            : "chatgpt";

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
            welcome={welcome}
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
            onSignIn={() => {
              if (status?.kind === "chatgpt") void continueWithChatGpt();
              else void useCli(status!.kind === "claude" ? "claude" : status!.kind === "cursor" ? "cursor" : "codex");
            }}
            onWelcome={() => {
              setWelcome(false);
              void desktopAPI()?.aiChatGptWelcome?.();
            }}
            onManageUsage={() => void desktopAPI()?.aiOpenUrl?.(CHATGPT_USAGE_URL)}
          />
        ) : null}

        {(!connected || pane !== "home") && pane === "home" ? (
          <div className="ai-setup" data-ai-step="detect">
            <p className="ai-setup-lead">Use your ChatGPT plan in z8l. Eligible Plus and Pro plans work without an API key.</p>
            {error ? <AiError message={error.message} fix={error.fix} /> : null}
            <button
              type="button"
              className="ai-chatgpt-btn"
              data-oai-siwc-button=""
              data-ai-step="chatgpt"
              onClick={() => void continueWithChatGpt()}
              disabled={busy}
            >
              <ChatGptMark />
              Continue with ChatGPT
            </button>
            <p className="ai-setup-note">We’ll open ChatGPT in your browser and come back here.</p>
            {offered.clis.length > 0 || offered.keys.length > 0 ? (
              <section className="ai-offer-block">
                <h3 className="plugin-settings-kicker is-sub">On this Mac</h3>
                <div className="ai-choice-list">
                  {offered.clis.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className="ai-choice"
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
              <h3 className="plugin-settings-kicker is-sub">Other plans</h3>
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

        {pane === "chatgpt" ? (
          <ChatGptWalkthrough
            step={chatgptStep}
            busy={busy}
            error={error}
            onBack={() => {
              setPane("home");
              setBusy(false);
              setError(null);
              void desktopAPI()?.aiCancelLogin?.();
            }}
            onRetry={() => void continueWithChatGpt(true)}
            onCodex={() => void useCli("codex")}
            onKey={() => {
              setKeyKind("openai");
              setPane("key");
              setError(null);
            }}
            onManageUsage={() => void desktopAPI()?.aiOpenUrl?.(CHATGPT_USAGE_URL)}
          />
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

function FallbackActions({
  onCodex,
  onKey,
}: {
  onCodex: () => void;
  onKey: () => void;
}) {
  return (
    <div className="plugin-actions">
      <button className="ghost-chip" type="button" onClick={onCodex}>
        Use Codex CLI
      </button>
      <button className="ghost-chip" type="button" onClick={onKey}>
        Paste an API key
      </button>
    </div>
  );
}

function ChatGptWalkthrough({
  step,
  busy,
  error,
  onBack,
  onRetry,
  onCodex,
  onKey,
  onManageUsage,
}: {
  step: string;
  busy: boolean;
  error: { message: string; fix: string } | null;
  onBack: () => void;
  onRetry: () => void;
  onCodex: () => void;
  onKey: () => void;
  onManageUsage: () => void;
}) {
  const waiting = step === "chatgpt-signin" || busy;
  const declined = step === "chatgpt-declined";
  const ineligible = step === "chatgpt-ineligible";
  const limit = step === "chatgpt-limit";
  return (
    <div className="ai-setup" data-ai-step={step}>
      <button className="settings-page-back" type="button" onClick={onBack}>
        <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
        Back
      </button>
      <ol className="grok-steps">
        <li className="grok-step">
          <span className="grok-step-num">1</span>
          <div className="grok-step-body">
            <strong>ChatGPT plan</strong>
            <p>Eligible Plus and Pro plans can power drafts in z8l. You choose whether to allow plan use.</p>
          </div>
        </li>
        <li className="grok-step">
          <span className="grok-step-num">2</span>
          <div className="grok-step-body">
            <strong>{limit ? "Usage limit" : ineligible ? "Not eligible" : declined ? "Plan use isn’t enabled" : "Sign in"}</strong>
            <p>
              {waiting
                ? "Finish in the browser. We’ll continue when you’re signed in."
                : limit
                  ? "This ChatGPT plan hit a usage limit. Limits can be for ChatGPT or just this app."
                  : ineligible
                    ? "This ChatGPT account can’t use the plan in z8l."
                    : declined
                      ? "Sign in again and allow “Use your ChatGPT plan”, or pick another way."
                      : "We’ll open ChatGPT in your browser."}
            </p>
            {waiting ? (
              <button className="ai-chatgpt-btn" type="button" disabled data-oai-siwc-button="">
                <ChatGptMark />
                Waiting for ChatGPT…
              </button>
            ) : limit ? (
              <button className="primary-chip" type="button" onClick={onManageUsage}>
                Manage usage
              </button>
            ) : (
              <button className="ai-chatgpt-btn" type="button" data-oai-siwc-button="" onClick={onRetry} disabled={busy}>
                <ChatGptMark />
                Continue with ChatGPT
              </button>
            )}
          </div>
        </li>
      </ol>
      {error ? <AiError message={error.message} fix={error.fix} /> : null}
      {declined || ineligible || limit ? <FallbackActions onCodex={onCodex} onKey={onKey} /> : null}
    </div>
  );
}

function ConnectedCard({
  status,
  advanced,
  model,
  autocomplete,
  welcome,
  onModel,
  onAutocomplete,
  onToggleAdvanced,
  onSaveModels,
  onSwitch,
  onSignOut,
  onSignIn,
  onWelcome,
  onManageUsage,
}: {
  status: AiConnectionStatus;
  advanced: boolean;
  model: string;
  autocomplete: string;
  welcome: boolean;
  onModel: (value: string) => void;
  onAutocomplete: (value: string) => void;
  onToggleAdvanced: () => void;
  onSaveModels: () => void;
  onSwitch: () => void;
  onSignOut: () => void;
  onSignIn: () => void;
  onWelcome: () => void;
  onManageUsage: () => void;
}) {
  return (
    <div
      className="ai-connected"
      data-ai-step={
        status.needsSignIn
          ? "resignin"
          : welcome
            ? "chatgpt-welcome"
            : advanced
              ? "models"
              : status.kind === "chatgpt"
                ? "chatgpt-connected"
                : status.kind === "codex"
                  ? "codex-connected"
                  : status.kind === "claude"
                    ? "claude-connected"
                    : status.kind === "cursor"
                      ? "cursor-connected"
                      : status.kind === "openai" || status.kind === "anthropic" || status.kind === "gemini" || status.kind === "openai-compat"
                        ? "key-connected"
                        : "connected"
      }
    >
      {welcome ? (
        <div className="ai-welcome" data-ai-step="chatgpt-welcome">
          <ChatGptMark />
          <strong>You’re using your ChatGPT plan</strong>
          <p>Eligible AI in z8l uses your ChatGPT plan. You can manage usage in ChatGPT settings.</p>
          <button className="primary-chip" type="button" onClick={onWelcome}>
            Got it
          </button>
        </div>
      ) : null}
      <div className="plugin-identity">
        <StatusDot ready={!status.needsSignIn && status.ready} />
        <div>
          <strong>{status.label}</strong>
          <span>
            {status.needsSignIn
              ? "Your session expired. Sign in again to keep drafting."
              : status.usingChatGptPlan
                ? "Using ChatGPT plan"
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
        {status.usingChatGptPlan && !status.needsSignIn ? (
          <button className="ghost-chip" type="button" onClick={onManageUsage}>
            Manage usage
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
        <div className="plugin-fields" data-ai-step="models">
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
  const step = missing ? (id === "codex" ? "codex-missing" : id === "claude" ? "claude" : "cursor") : id === "claude" ? "claude-signin" : id === "cursor" ? "cursor-signin" : "cli-signin";
  return (
    <div className="ai-setup" data-ai-step={step === "codex-missing" && busy ? "cli-install" : step}>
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
    <div className="ai-setup" data-ai-step={error ? "key-error" : busy ? "key-validating" : "key"}>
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
