import { GmailAPIError, type GmailWatchResponse } from "./gmailApi.js";
import { checkPushNames, redactPushNames } from "./pushNames.js";
import { PubSubError } from "./pubsubPull.js";
import type { WatchState } from "./gmailPush.js";

/**
 * The Settings, Accounts "Gmail push (advanced)" flow, with its side effects injected so it can be
 * tested without Google. Push is opt-in per user:
 *
 *   Enable  = check the names, ask Google for the Pub/Sub scope (incremental consent, this user only),
 *             prove the token can pull from the subscription, call users.watch, save, start.
 *   Disable = stop pulling, users.stop, forget the watch, back to the 60 s check.
 *
 * Until a user clicks Enable nothing here runs: sign-in asks for the normal scopes only, the app polls
 * every 60 s, and no push error is ever shown.
 */

export type PushSettings = { topic: string; subscription: string; enabled: boolean };

export type PushFailReason =
  | "invalid"
  | "not-signed-in"
  | "consent-canceled"
  | "consent-failed"
  | "subscription-missing"
  | "subscription-denied"
  | "api-disabled"
  | "topic-denied"
  | "network"
  | "unknown";

export type PushEnableResult = { ok: true } | { ok: false; reason: PushFailReason; message: string; field?: "topic" | "subscription" | "both" };

export type PushSetupDeps = {
  signedIn(): boolean;
  hasScope(): boolean;
  /** Incremental consent. Throws with a plain message when the user cancels or picks another account. */
  requestConsent(): Promise<void>;
  /** One short pull with the user's token. Throws PubSubError on 403/404. Returning means access works. */
  testPull(subscription: string): Promise<void>;
  watch(topic: string): Promise<GmailWatchResponse>;
  stopWatch(): Promise<void>;
  saveWatch(state: WatchState): void;
  clearWatch(): void;
  load(): PushSettings | null;
  save(settings: PushSettings): void;
  /** (Re)start pulling with the saved settings. */
  start(): void;
  stop(): void;
  now(): number;
};

/** The names to pull with at startup. Null (so: no push, no consent, no errors) unless the user enabled push with valid names. */
export function activePushSettings(saved: PushSettings | null | undefined): { topic: string; subscription: string } | null {
  if (!saved?.enabled) return null;
  const names = checkPushNames(saved.topic, saved.subscription);
  return names.ok ? { topic: names.topic, subscription: names.subscription } : null;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export async function enablePush(topicRaw: string, subscriptionRaw: string, deps: PushSetupDeps): Promise<PushEnableResult> {
  const names = checkPushNames(topicRaw, subscriptionRaw);
  if (!names.ok) return { ok: false, reason: "invalid", message: names.message, field: names.field };
  if (!deps.signedIn()) return { ok: false, reason: "not-signed-in", message: "Connect Google first, then turn on push." };
  const { topic, subscription } = names;
  // Keep what was typed so a failed attempt does not make the user retype it. Not enabled yet.
  deps.save({ topic, subscription, enabled: false });
  deps.stop();

  if (!deps.hasScope()) {
    try {
      await deps.requestConsent();
    } catch (error) {
      return consentFailure(error);
    }
  }
  try {
    await deps.testPull(subscription);
  } catch (error) {
    return describePullFailure(error, subscription);
  }
  let watch: GmailWatchResponse;
  try {
    watch = await deps.watch(topic);
  } catch (error) {
    return describeWatchFailure(error);
  }
  const now = deps.now();
  const expiration = Number(watch.expiration);
  deps.saveWatch({
    topic,
    watchedAt: now,
    expiration: Number.isFinite(expiration) && expiration > now ? expiration : now + WEEK_MS,
    historyId: watch.historyId ?? "",
  });
  deps.save({ topic, subscription, enabled: true });
  deps.start();
  return { ok: true };
}

/** Turn push off. Always ends with push off and the 60 s check; a failed users.stop only means the watch lapses by itself. */
export async function disablePush(deps: PushSetupDeps): Promise<void> {
  deps.stop();
  try {
    await deps.stopWatch();
  } catch {
    /* the watch expires on its own within 7 days; nothing keeps being billed */
  }
  deps.clearWatch();
  const saved = deps.load();
  if (saved) deps.save({ ...saved, enabled: false });
}

function consentFailure(error: unknown): PushEnableResult {
  const text = error instanceof Error ? error.message : String(error);
  if (/cancel|access_denied/i.test(text) && !/not grant/i.test(text)) {
    return { ok: false, reason: "consent-canceled", message: "Google permission was not given, so push stays off." };
  }
  return { ok: false, reason: "consent-failed", message: redactPushNames(text).slice(0, 220) };
}

function describePullFailure(error: unknown, subscription: string): PushEnableResult {
  const project = /^projects\/([^/]+)\//.exec(subscription)?.[1] ?? "YOUR_PROJECT";
  if (error instanceof PubSubError) {
    if (error.isNotFound) {
      return {
        ok: false,
        reason: "subscription-missing",
        message: "Pub/Sub could not find that subscription. Create it first (see How to set this up) and check the name.",
        field: "subscription",
      };
    }
    if (error.isPermission) {
      if (/not been used|disabled|SERVICE_DISABLED|enable/i.test(error.message)) {
        return {
          ok: false,
          reason: "api-disabled",
          message: `The Pub/Sub API is off in project ${project}. Run: gcloud services enable pubsub.googleapis.com --project ${project}`,
        };
      }
      return {
        ok: false,
        reason: "subscription-denied",
        message: "Your Google account is not allowed to pull from that subscription. It needs the Pub/Sub Subscriber role on it.",
        field: "subscription",
      };
    }
    if (error.status === 400) {
      return { ok: false, reason: "subscription-missing", message: "Pub/Sub rejected that subscription name.", field: "subscription" };
    }
    if (error.isAuth) {
      return { ok: false, reason: "consent-failed", message: "Google rejected the sign-in token. Try Enable push again." };
    }
  }
  return networkOrUnknown(error);
}

function describeWatchFailure(error: unknown): PushEnableResult {
  if (error instanceof GmailAPIError && error.status >= 400 && error.status < 500 && error.status !== 429) {
    return {
      ok: false,
      reason: "topic-denied",
      message:
        "Gmail could not use that topic. Give gmail-api-push@system.gserviceaccount.com the Pub/Sub Publisher role on it, and make sure it is in the same Google Cloud project as this app's OAuth client.",
      field: "topic",
    };
  }
  return networkOrUnknown(error);
}

function networkOrUnknown(error: unknown): PushEnableResult {
  const text = error instanceof Error ? error.message : String(error);
  if (/fetch failed|network|ENOTFOUND|ECONN|ETIMEDOUT|offline/i.test(text)) {
    return { ok: false, reason: "network", message: "Could not reach Google. Check your connection and try again." };
  }
  return { ok: false, reason: "unknown", message: `Push could not be turned on: ${redactPushNames(text).slice(0, 160)}` };
}
