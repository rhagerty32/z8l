import fs from "node:fs";
import { PUBSUB_SCOPE } from "./config.js";
import { GmailAPIClient, GmailAPIError } from "./gmailApi.js";
import { GmailPush, type PushLike, type WatchState } from "./gmailPush.js";
import { Priority, realClock } from "./gmailQuota.js";
import { prefsStore } from "./mailStore.js";
import { requestPubsubScope, validAccessToken } from "./oauth.js";
import { gmailPushPath } from "./paths.js";
import { PubSubPullClient } from "./pubsubPull.js";
import { relayConfig } from "./config.js";
import { RelayPush } from "./relayPush.js";
import type { SocketLike } from "./relayRealtime.js";
import { activePushSettings, type PushSettings, type PushSetupDeps } from "./pushSetup.js";
import { tokenStore } from "./tokenStore.js";

type SavedWatch = WatchState & { email: string };

function loadSaved(): SavedWatch | null {
  try {
    const raw = JSON.parse(fs.readFileSync(gmailPushPath(), "utf8")) as Partial<SavedWatch>;
    if (
      typeof raw.topic === "string" &&
      typeof raw.email === "string" &&
      typeof raw.watchedAt === "number" &&
      typeof raw.expiration === "number"
    ) {
      return raw as SavedWatch;
    }
  } catch {
    /* none yet */
  }
  return null;
}

const watchStore = {
  load: (): WatchState | null => {
    const saved = loadSaved();
    const email = tokenStore.load()?.email;
    return saved && email && saved.email === email ? saved : null;
  },
  save: (state: WatchState): void => {
    const email = tokenStore.load()?.email ?? "";
    fs.writeFileSync(gmailPushPath(), JSON.stringify({ ...state, email }), { mode: 0o600 });
  },
  clear: (): void => {
    try {
      fs.unlinkSync(gmailPushPath());
    } catch {
      /* nothing saved */
    }
  },
};

async function withGmail<T>(fn: (client: GmailAPIClient) => Promise<T>): Promise<T> {
  try {
    return await fn(new GmailAPIClient(await validAccessToken(), { priority: Priority.interactive }));
  } catch (error) {
    if (error instanceof GmailAPIError && error.isUnauthorized) {
      return fn(new GmailAPIClient(await validAccessToken(true), { priority: Priority.interactive }));
    }
    throw error;
  }
}

export function enabledPushSettings(): { topic: string; subscription: string } | null {
  return activePushSettings(prefsStore.load().gmailPush);
}

/**
 * Which push runs:
 *   1. The user's own topic, if they turned on "Gmail push (advanced)" (pull subscription, extra consent).
 *   2. Otherwise the default relay (Supabase), when this build has its public URL and anon key. No setup and
 *      no extra Google permission: users.watch needs only the gmail.modify scope sign-in already asks for.
 *   3. Otherwise null: the app runs on the slow fallback poll alone and shows no push error anywhere.
 * `onCatchUp` is one normal history check, run after the relay connection (re)joins.
 */
export function createGmailPush(onNotify: (historyId: string) => void, onCatchUp: () => void = () => {}): PushLike | null {
  const settings = enabledPushSettings();
  if (!settings) return createRelayPush(onNotify, onCatchUp);
  const { topic, subscription } = settings;
  return new GmailPush({
    topic,
    hasPubsubScope: () => tokenStore.load()?.scopes.includes(PUBSUB_SCOPE) ?? false,
    accountEmail: () => tokenStore.load()?.email,
    watch: async () => {
      try {
        return await new GmailAPIClient(await validAccessToken(), { priority: Priority.background }).watch(topic);
      } catch (error) {
        if (error instanceof GmailAPIError && error.isUnauthorized) {
          return new GmailAPIClient(await validAccessToken(true), { priority: Priority.background }).watch(topic);
        }
        throw error;
      }
    },
    pull: new PubSubPullClient(subscription, { getToken: (force) => validAccessToken(force) }),
    store: { load: watchStore.load, save: watchStore.save },
    onNotify,
    clock: realClock,
    log: (message) => console.log(message),
  });
}

export function pushSettingsFromPrefs(): PushSettings | null {
  return prefsStore.load().gmailPush ?? null;
}

/** Real dependencies for the Enable / Disable flow. `start` and `stop` are the sync worker's. */
export function createPushSetupDeps(control: { start(): void; stop(): void }): PushSetupDeps {
  return {
    signedIn: () => Boolean(tokenStore.load()),
    hasScope: () => tokenStore.load()?.scopes.includes(PUBSUB_SCOPE) ?? false,
    requestConsent: async () => {
      await requestPubsubScope();
    },
    testPull: async (subscription) => {
      const client = new PubSubPullClient(subscription, {
        getToken: (force) => validAccessToken(force),
        // An empty subscription holds the request open. A few seconds with no error is a pass.
        pullTimeoutMs: 6000,
      });
      await client.pull(undefined, 1);
    },
    watch: (topic) => withGmail((client) => client.watch(topic)),
    stopWatch: () => withGmail((client) => client.stopWatch()),
    saveWatch: watchStore.save,
    clearWatch: watchStore.clear,
    load: pushSettingsFromPrefs,
    save: (settings) => prefsStore.save({ gmailPush: settings }),
    start: () => control.start(),
    stop: () => control.stop(),
    now: () => Date.now(),
  };
}

function createRelayPush(onNotify: (historyId: string) => void, onCatchUp: () => void): RelayPush | null {
  const config = relayConfig.get();
  if (!config) return null;
  const WS = (globalThis as { WebSocket?: new (url: string) => SocketLike }).WebSocket;
  if (!WS) return null;
  return new RelayPush({
    config,
    accessToken: (force) => validAccessToken(force),
    fetch: (url, init) => fetch(url, init),
    createSocket: (url) => new WS(url),
    watch: async (topic) => {
      try {
        return await new GmailAPIClient(await validAccessToken(), { priority: Priority.background }).watch(topic);
      } catch (error) {
        if (error instanceof GmailAPIError && error.isUnauthorized) {
          return new GmailAPIClient(await validAccessToken(true), { priority: Priority.background }).watch(topic);
        }
        throw error;
      }
    },
    store: { load: watchStore.load, save: watchStore.save },
    onNotify,
    onCatchUp,
    clock: realClock,
    log: (message) => console.log(message),
  });
}
