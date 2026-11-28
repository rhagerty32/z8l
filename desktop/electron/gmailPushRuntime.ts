import fs from "node:fs";
import { PUBSUB_SCOPE, pushConfig } from "./config.js";
import { GmailAPIClient, GmailAPIError } from "./gmailApi.js";
import { GmailPush, type WatchState } from "./gmailPush.js";
import { Priority, realClock } from "./gmailQuota.js";
import { validAccessToken } from "./oauth.js";
import { gmailPushPath } from "./paths.js";
import { PubSubPullClient } from "./pubsubPull.js";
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

/** Null when push is not configured: the app then runs on the slow fallback poll alone. */
export function createGmailPush(onNotify: (historyId: string) => void): GmailPush | null {
  const topic = pushConfig.topic();
  const subscription = pushConfig.subscription();
  if (!pushConfig.isConfigured() || !topic || !subscription) return null;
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
    store: {
      load: () => {
        const saved = loadSaved();
        const email = tokenStore.load()?.email;
        return saved && email && saved.email === email ? saved : null;
      },
      save: (state) => {
        const email = tokenStore.load()?.email ?? "";
        fs.writeFileSync(gmailPushPath(), JSON.stringify({ ...state, email }), { mode: 0o600 });
      },
    },
    onNotify,
    clock: realClock,
    log: (message) => console.log(message),
  });
}
