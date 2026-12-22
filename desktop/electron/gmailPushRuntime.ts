import fs from "node:fs";
import { timedFetch } from "./fetchTimeout.js";
import { GmailAPIClient, GmailAPIError } from "./gmailApi.js";
import { type PushLike, type WatchState } from "./gmailPush.js";
import { Priority, realClock } from "./gmailQuota.js";
import { validAccessToken } from "./oauth.js";
import { gmailPushPath } from "./paths.js";
import { relayConfig } from "./config.js";
import { RelayPush } from "./relayPush.js";
import { bindTypingChannel } from "./typingBridge.js";
import type { SocketLike } from "./relayRealtime.js";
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
};

/**
 * Gmail push is the built-in relay (Supabase) when this build has its public URL and anon key.
 * No extra Google permission: users.watch needs only the gmail.modify scope sign-in already asks for.
 * Without the relay, this returns null and the app runs on the slow fallback poll alone.
 * `onCatchUp` is one normal history check, run after the relay connection (re)joins.
 */
export function createGmailPush(
  onNotify: (historyId: string) => void,
  onCatchUp: () => void = () => {},
  onDismiss: (payload: unknown) => void = () => {},
): PushLike | null {
  const config = relayConfig.get();
  if (!config) return null;
  const WS = (globalThis as { WebSocket?: new (url: string) => SocketLike }).WebSocket;
  if (!WS) return null;
  return new RelayPush({
    config,
    accessToken: (force) => validAccessToken(force),
    fetch: (url, init) => timedFetch(url, init),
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
    onDismiss,
    onRealtime: (channel) => bindTypingChannel(channel),
    clock: realClock,
    log: (message) => console.log(message),
  });
}
