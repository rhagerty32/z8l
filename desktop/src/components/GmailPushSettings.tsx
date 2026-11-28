import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { checkPushNames } from "../../electron/pushNames.ts";
import { describePushState } from "../../electron/pushStatusCopy.ts";
import { desktopAPI, type PushEnableResult, type PushSettingsView } from "../desktopApi";
import { pushFormView, setupCommands } from "../pushForm";
import { pushPreview, type PushPreviewMode } from "../uiPreview";

const PREVIEW_NAMES = {
  topic: "projects/my-z8l-project/topics/z8l-gmail",
  subscription: "projects/my-z8l-project/subscriptions/z8l-gmail-desktop",
};

function previewView(mode: PushPreviewMode): PushSettingsView {
  const base: PushSettingsView = {
    topic: "",
    subscription: "",
    enabled: false,
    prefilledFromEnv: false,
    signedIn: true,
    hasPubsubPermission: false,
    status: { state: "off" },
    lastFailure: null,
  };
  switch (mode) {
    case "on":
      return { ...base, ...PREVIEW_NAMES, enabled: true, hasPubsubPermission: true, status: { state: "active" } };
    case "starting":
      return { ...base, ...PREVIEW_NAMES, enabled: true, hasPubsubPermission: true, status: { state: "starting" } };
    case "needs-consent":
      return { ...base, ...PREVIEW_NAMES, enabled: true, status: { state: "needs-consent" } };
    case "error":
      return {
        ...base,
        ...PREVIEW_NAMES,
        enabled: false,
        hasPubsubPermission: true,
        lastFailure:
          "Your Google account is not allowed to pull from that subscription. It needs the Pub/Sub Subscriber role on it.",
      };
    default:
      return base;
  }
}

/** The preview has no Google behind it: Enable validates, waits a beat, then shows On. */
function previewApi(initial: PushSettingsView) {
  let view = initial;
  return {
    read: async () => view,
    enable: async (payload: { topic: string; subscription: string }): Promise<PushEnableResult> => {
      const check = checkPushNames(payload.topic, payload.subscription);
      if (!check.ok) return { ok: false, reason: "invalid", message: check.message, field: check.field };
      await new Promise((resolve) => setTimeout(resolve, 400));
      view = { ...view, topic: check.topic, subscription: check.subscription, enabled: true, hasPubsubPermission: true, lastFailure: null, status: { state: "active" } };
      return { ok: true };
    },
    disable: async () => {
      view = { ...view, enabled: false, lastFailure: null, status: { state: "off" } };
    },
  };
}

/**
 * Settings, Accounts, "Gmail push (advanced)". Opt-in: nothing here runs until the user clicks Enable,
 * and the Pub/Sub permission is asked for only then. Problems show in this section only.
 */
export function GmailPushSettings({ preview }: { preview: boolean }) {
  const api = useMemo(() => {
    if (preview) return previewApi(previewView(pushPreview() ?? "off"));
    const real = desktopAPI();
    if (!real?.pushSettings || !real.enablePush || !real.disablePush) return null;
    return { read: real.pushSettings, enable: real.enablePush, disable: real.disablePush };
  }, [preview]);

  const [view, setView] = useState<PushSettingsView | null>(null);
  const [topic, setTopic] = useState("");
  const [subscription, setSubscription] = useState("");
  const [touched, setTouched] = useState<{ topic?: boolean; subscription?: boolean }>({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; field?: "topic" | "subscription" | "both" } | null>(null);
  const [copied, setCopied] = useState(false);
  const filled = useRef(false);

  const refresh = useCallback(async () => {
    if (!api) return;
    try {
      const next = await api.read();
      setView(next);
      if (!filled.current) {
        filled.current = true;
        setTopic(next.topic);
        setSubscription(next.subscription);
      }
    } catch {
      /* keep what is on screen */
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    if (!api) return;
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [api, refresh]);

  if (!api || !view) return null;

  const form = pushFormView(view, { topic, subscription }, { submitted, touched, busy });
  const stateName = busy ? "starting" : view.status.state;
  const copy = describePushState(stateName, view.status.detail);
  // A failed Enable is reported once, in words. The generic state stays "Off".
  const failure = problem?.message ?? (!view.enabled ? view.lastFailure : null);
  const tone = failure && !view.enabled ? "error" : copy.tone;
  const chipLabel = failure && !view.enabled ? "Error" : copy.label;
  const chipText = failure && !view.enabled ? null : copy.text;
  const commands = setupCommands(topic, subscription);

  const enable = async () => {
    setSubmitted(true);
    setProblem(null);
    const check = checkPushNames(topic, subscription);
    if (!check.ok) {
      setProblem({ message: check.message, field: check.field });
      return;
    }
    setBusy(true);
    try {
      const result = await api.enable({ topic: check.topic, subscription: check.subscription });
      if (!result.ok) setProblem({ message: result.message, field: result.field });
      else {
        setTopic(check.topic);
        setSubscription(check.subscription);
        setSubmitted(false);
      }
    } catch {
      setProblem({ message: "Push could not be turned on. Try again." });
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const disable = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.disable();
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const copyCommands = () => {
    void navigator.clipboard?.writeText(commands.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  const stopArrowSteal = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.stopPropagation();
    }
  };

  const fieldProblem = (field: "topic" | "subscription"): string | undefined =>
    form.errors[field] ?? (problem?.field === field || problem?.field === "both" ? problem.message : undefined);

  return (
    <section className="account-settings-well push-settings" aria-labelledby="push-settings-title" onKeyDown={stopArrowSteal}>
      <div className="account-settings-section-head is-split">
        <div>
          <h3 className="account-settings-kicker" id="push-settings-title">
            Gmail push (advanced)
          </h3>
          <p className="account-settings-note">
            Optional. z8l already checks Gmail every minute. Push makes new mail show up in a second or two, using a
            Google Cloud Pub/Sub topic in your own project.
          </p>
        </div>
        <span className={`account-status-chip is-${tone}`} role="status" aria-live="polite">
          {chipLabel}
        </span>
      </div>

      <div className="push-fields">
        <label className="push-field">
          <span className="push-field-label">Topic</span>
          <input
            className="settings-text-input push-input"
            type="text"
            value={topic}
            placeholder="projects/my-project/topics/z8l-gmail"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            aria-invalid={fieldProblem("topic") ? true : undefined}
            aria-describedby={fieldProblem("topic") ? "push-topic-problem" : undefined}
            onChange={(event) => setTopic(event.target.value)}
            onBlur={() => setTouched((prev) => ({ ...prev, topic: true }))}
          />
          {fieldProblem("topic") ? (
            <span className="push-field-problem" id="push-topic-problem">
              {fieldProblem("topic")}
            </span>
          ) : null}
        </label>
        <label className="push-field">
          <span className="push-field-label">Subscription</span>
          <input
            className="settings-text-input push-input"
            type="text"
            value={subscription}
            placeholder="projects/my-project/subscriptions/z8l-gmail-desktop"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            aria-invalid={fieldProblem("subscription") ? true : undefined}
            aria-describedby={fieldProblem("subscription") ? "push-subscription-problem" : undefined}
            onChange={(event) => setSubscription(event.target.value)}
            onBlur={() => setTouched((prev) => ({ ...prev, subscription: true }))}
          />
          {fieldProblem("subscription") ? (
            <span className="push-field-problem" id="push-subscription-problem">
              {fieldProblem("subscription")}
            </span>
          ) : null}
        </label>
        {form.errors.both ? <span className="push-field-problem">{form.errors.both}</span> : null}
        {view.prefilledFromEnv && !view.enabled ? (
          <span className="account-settings-note">Filled in from desktop/.env. Nothing is on until you click Enable push.</span>
        ) : null}
      </div>

      <div className="account-action-row push-actions">
        {form.showEnable ? (
          <button
            className="primary-chip"
            type="button"
            disabled={!form.canEnable}
            aria-disabled={!form.canEnable}
            onClick={() => void enable()}
          >
            {form.enableLabel}
          </button>
        ) : null}
        {form.showDisable ? (
          <button className="ghost-chip" type="button" disabled={busy} onClick={() => void disable()}>
            Disable push
          </button>
        ) : null}
        {chipText ? <span className="account-settings-status">{chipText}</span> : null}
      </div>

      {failure ? (
        <p className="status-callout is-danger" role="alert">
          {failure} <span className="push-fallback-note">Mail keeps updating every minute.</span>
        </p>
      ) : null}
      {busy ? (
        <p className="account-settings-note">
          Google may open a browser tab to ask for permission. After that z8l tests the subscription and starts the watch.
        </p>
      ) : null}

      <details className="push-howto">
        <summary>How to set this up</summary>
        <ol>
          <li>
            Use the same Google Cloud project that owns this app’s OAuth client
            {commands.project === "YOUR_PROJECT" ? "" : ` (${commands.project})`}, and your own Google account on the
            subscription.
          </li>
          <li>Run these once (needs the gcloud CLI). Gmail publishes to your topic, z8l pulls from your subscription.</li>
        </ol>
        <pre className="push-commands" tabIndex={0}>
          <code>{commands.text}</code>
        </pre>
        <div className="account-action-row">
          <button className="ghost-chip" type="button" onClick={copyCommands}>
            {copied ? "Copied" : "Copy commands"}
          </button>
        </div>
        <ol start={3}>
          <li>
            If you are not the project owner, give your account <code>roles/pubsub.subscriber</code> on the subscription.
          </li>
          <li>
            Paste the two names above (they look like <code>projects/…/topics/…</code>) and click Enable push. Google asks
            once for Pub/Sub access. Nothing else changes about signing in.
          </li>
        </ol>
        <p className="account-settings-note">
          Disable push stops the Gmail watch and goes back to checking every minute. Topic and subscription names are
          stored in this app’s settings on this Mac and are kept out of logs.
        </p>
      </details>
    </section>
  );
}
