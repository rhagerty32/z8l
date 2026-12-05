import { GmailAPIError, type GmailWatchResponse } from "./gmailApi.js";
import type { Clock } from "./gmailQuota.js";
import { redactPushNames } from "./pushNames.js";
import {
  compareHistoryIds,
  decodeGmailNotification,
  PubSubError,
  type PubSubReceived,
} from "./pubsubPull.js";

/**
 * Gmail push for a desktop app.
 *
 *   Gmail --(users.watch)--> Pub/Sub topic --> pull subscription --> this app
 *
 * A notification only says "something changed, newest historyId is N". The app
 * answers with one history.list (2 quota units) from its own saved historyId.
 * Notifications can be late, dropped, or duplicated, so the caller keeps a slow
 * history.list poll running as the fallback.
 */

export const RENEW_EVERY_MS = 24 * 60 * 60 * 1000;
/** Gmail watches last 7 days. Renew early if fewer than 2 days are left (after a long sleep). */
export const MIN_REMAINING_MS = 2 * 24 * 60 * 60 * 1000;
const RENEW_CHECK_MS = 30 * 60 * 1000;
/** An empty pull that returns sooner than this means the server did not hold the request. Wait out the rest. */
const MIN_EMPTY_PULL_MS = 20_000;
const BURST_COALESCE_MS = 1000;
const ERROR_BACKOFF_MIN_MS = 5000;
const ERROR_BACKOFF_MAX_MS = 5 * 60 * 1000;
/** Setup problems (missing topic, no permission) are retried slowly. */
const SETUP_RETRY_MS = 15 * 60 * 1000;

export type WatchState = {
  topic: string;
  watchedAt: number;
  /** Epoch ms from the watch response. */
  expiration: number;
  historyId: string;
};

export type PushState = "off" | "needs-consent" | "starting" | "active" | "error";

export type PushStatus = {
  state: PushState;
  detail?: string;
  watchExpiresAt?: number;
  lastNotificationAt?: number;
};

/** What the sync worker needs from either push path (own topic with pull, or the default relay). */
export type PushLike = {
  readonly status: PushStatus;
  readonly active: boolean;
  start(): void;
  stop(): void;
};

export function shouldRenewWatch(state: WatchState | null, topic: string, now: number): boolean {
  if (!state || state.topic !== topic) return true;
  if (now < state.watchedAt) return true;
  if (now - state.watchedAt >= RENEW_EVERY_MS) return true;
  if (state.expiration - now < MIN_REMAINING_MS) return true;
  return false;
}

export type PushDeps = {
  topic: string;
  hasPubsubScope(): boolean;
  accountEmail(): string | undefined;
  watch(): Promise<GmailWatchResponse>;
  pull: {
    pull(signal?: AbortSignal, maxMessages?: number): Promise<PubSubReceived[]>;
    ack(ackIds: string[]): Promise<void>;
  };
  store: { load(): WatchState | null; save(state: WatchState): void };
  /** Newest historyId from a notification for this account. Called once per pull. */
  onNotify(historyId: string): void;
  clock: Clock;
  log?: (message: string) => void;
  random?: () => number;
};

export class GmailPush {
  private running = false;
  private abort: AbortController | null = null;
  private statusValue: PushStatus = { state: "off" };
  private runId = 0;
  private watchOk = false;
  private watchError: string | undefined;
  private pullError: string | undefined;
  private watchExpiresAt: number | undefined;
  private lastNotificationAt: number | undefined;
  private consent = true;

  constructor(private readonly deps: PushDeps) {}

  get status(): PushStatus {
    return this.statusValue;
  }

  get active(): boolean {
    return this.statusValue.state === "active";
  }

  start(): void {
    if (this.running) return;
    this.consent = this.deps.hasPubsubScope();
    if (!this.consent) {
      this.update();
      return;
    }
    this.running = true;
    this.abort = new AbortController();
    const run = ++this.runId;
    this.watchOk = false;
    this.watchError = undefined;
    this.pullError = undefined;
    this.update();
    void this.renewLoop(run);
    void this.pullLoop(run);
  }

  stop(): void {
    this.running = false;
    this.runId += 1;
    this.abort?.abort();
    this.abort = null;
    this.watchOk = false;
    this.update();
  }

  private alive(run: number): boolean {
    return this.running && run === this.runId;
  }

  private update(): void {
    let state: PushState;
    let detail: string | undefined;
    if (!this.consent) {
      state = "needs-consent";
      detail = "Gmail push needs the Pub/Sub permission. Click Enable push to give it.";
    } else if (!this.running) {
      state = "off";
    } else if (this.watchError) {
      state = "error";
      detail = this.watchError;
    } else if (!this.watchOk) {
      state = "starting";
    } else if (this.pullError) {
      state = "error";
      detail = this.pullError;
    } else {
      state = "active";
    }
    this.statusValue = {
      state,
      detail,
      watchExpiresAt: this.watchExpiresAt,
      lastNotificationAt: this.lastNotificationAt,
    };
  }

  private log(message: string): void {
    this.deps.log?.(`[z8l] push: ${redactPushNames(message)}`);
  }

  /** Make sure a watch exists, renewing daily. Returns true when a watch is in place. */
  async ensureWatch(): Promise<boolean> {
    const { clock, topic, store } = this.deps;
    const now = clock.now();
    const state = store.load();
    if (!shouldRenewWatch(state, topic, now)) {
      this.markWatched(state!.expiration);
      return true;
    }
    const response = await this.deps.watch();
    const expiration = Number(response.expiration);
    store.save({
      topic,
      watchedAt: now,
      expiration: Number.isFinite(expiration) ? expiration : now + 7 * 24 * 60 * 60 * 1000,
      historyId: response.historyId ?? "",
    });
    const saved = store.load();
    const expiresAt = saved?.expiration ?? now + 7 * 24 * 60 * 60 * 1000;
    this.log(`watch renewed, expires ${new Date(expiresAt).toISOString()}`);
    this.markWatched(expiresAt);
    return true;
  }

  private markWatched(expiresAt: number): void {
    this.watchOk = true;
    this.watchError = undefined;
    this.watchExpiresAt = expiresAt;
    this.update();
  }

  private async renewLoop(run: number): Promise<void> {
    let failures = 0;
    while (this.alive(run)) {
      let wait = RENEW_CHECK_MS;
      try {
        await this.ensureWatch();
        failures = 0;
      } catch (error) {
        failures += 1;
        const setup =
          error instanceof GmailAPIError && error.status >= 400 && error.status < 500 && error.status !== 429;
        this.watchError = describeWatchFailure(error);
        this.update();
        this.log(`watch failed: ${describe(error)}`);
        wait = setup ? SETUP_RETRY_MS : Math.min(ERROR_BACKOFF_MAX_MS, ERROR_BACKOFF_MIN_MS * 2 ** failures);
      }
      await this.deps.clock.sleep(wait);
    }
  }

  private async pullLoop(run: number): Promise<void> {
    const { clock } = this.deps;
    let failures = 0;
    while (this.alive(run)) {
      // Pulling before a watch exists is harmless but pointless. Wait for the first success.
      if (!this.watchOk) {
        await clock.sleep(2000);
        continue;
      }
      const startedAt = clock.now();
      try {
        const received = await this.deps.pull.pull(this.abort?.signal);
        failures = 0;
        if (!this.alive(run)) return;
        if (this.pullError) {
          this.pullError = undefined;
          this.update();
        }
        if (received.length === 0) {
          const elapsed = clock.now() - startedAt;
          if (elapsed < MIN_EMPTY_PULL_MS) await clock.sleep(MIN_EMPTY_PULL_MS - elapsed);
          continue;
        }
        const newest = this.newestFor(received);
        // Ack first. A lost nudge is covered by the fallback poll, a poison message is not retried forever.
        await this.deps.pull.ack(received.map((item) => item.ackId));
        if (newest) {
          this.lastNotificationAt = clock.now();
          this.update();
          this.deps.onNotify(newest);
        }
        await clock.sleep(BURST_COALESCE_MS);
      } catch (error) {
        if (!this.alive(run)) return;
        failures += 1;
        const fatal = error instanceof PubSubError && (error.isNotFound || error.isPermission);
        this.pullError = describePullFailure(error);
        this.update();
        this.log(`pull failed: ${describe(error)}`);
        const wait = fatal
          ? SETUP_RETRY_MS
          : Math.min(ERROR_BACKOFF_MAX_MS, ERROR_BACKOFF_MIN_MS * 2 ** (failures - 1)) +
            Math.floor((this.deps.random ?? Math.random)() * 1000);
        await clock.sleep(wait);
      }
    }
  }

  private newestFor(received: PubSubReceived[]): string | null {
    const mine = this.deps.accountEmail()?.toLowerCase();
    let newest: string | null = null;
    for (const item of received) {
      const note = decodeGmailNotification(item.message?.data);
      if (!note) continue;
      if (mine && note.emailAddress.toLowerCase() !== mine) continue;
      if (newest === null || compareHistoryIds(note.historyId, newest) > 0) newest = note.historyId;
    }
    return newest;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeWatchFailure(error: unknown): string {
  const text = describe(error);
  if (/topic|publish|permission|403|400/i.test(text)) {
    return `Gmail could not watch the topic. Check that gmail-api-push@system.gserviceaccount.com has the Pub/Sub Publisher role on it. (${text.slice(0, 160)})`;
  }
  return `Gmail watch failed: ${text.slice(0, 160)}`;
}

function describePullFailure(error: unknown): string {
  if (error instanceof PubSubError) {
    if (error.isNotFound) return "Pub/Sub subscription not found. Check the subscription name in Settings.";
    if (error.isPermission) return "Pub/Sub denied access. Enable the Pub/Sub API and make sure your account can pull from the subscription.";
  }
  return `Pub/Sub pull failed: ${describe(error).slice(0, 160)}`;
}

/** Newest history id a notification may carry that we have not already synced past. */
export function isNewerThanSynced(notificationHistoryId: string, syncedHistoryId: string): boolean {
  if (!syncedHistoryId) return true;
  return compareHistoryIds(notificationHistoryId, syncedHistoryId) > 0;
}
