import { GmailAPIError, type GmailWatchResponse } from "./gmailApi.js";
import { shouldRenewWatch, type PushStatus, type WatchState } from "./gmailPush.js";
import type { Clock } from "./gmailQuota.js";
import { RealtimeChannel, type CloseInfo, type SocketLike } from "./relayRealtime.js";
import type { RelayConfig } from "./relayConfig.js";

/**
 * Default Gmail push, with nothing for the user to set up:
 *
 *   Gmail --users.watch--> Pub/Sub topic --push--> Supabase Edge Function --broadcast--> private Realtime
 *   channel "gmail:<opaque id>" <-- this app (joined with a one-hour JWT the register function issued)
 *
 * The broadcast is only "changed, newest historyId is N". The app answers with the same history.list through
 * the same Gmail limiter as always. Everything is best effort: the slow history.list poll in the sync worker
 * stays on, a stale historyId (404) still triggers the full resync, and after any reconnect we ask the sync
 * worker for one catch-up check so nothing sent while we were offline is missed.
 */

export const RENEW_CHECK_MS = 30 * 60 * 1000;
/** Re-register this long before the JWT expires, then swap the new one in without rejoining. */
export const TOKEN_REFRESH_LEAD_MS = 10 * 60 * 1000;
const TOKEN_RETRY_MS = 60 * 1000;
const BACKOFF_MIN_MS = 2000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;
/** Setup problems (relay not configured, Gmail refuses the topic) are retried slowly. */
const SETUP_RETRY_MS = 15 * 60 * 1000;
/** A connection that stayed up this long counts as healthy, so the backoff starts over. */
const STABLE_MS = 60 * 1000;
/** Failed attempts in a row before the Settings status says "Error" instead of "Starting". */
const ERROR_AFTER_FAILURES = 3;
export const BURST_COALESCE_MS = 250;

export type RegisterResult = {
  channel: string;
  topic: string;
  jwt: string;
  /** Epoch seconds. */
  expiresAt: number;
  watchTopic: string;
};

export class RelayError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RelayError";
  }

  /** Not worth hammering: a rejected token or a relay that is not set up. */
  get isSetup(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 401 && this.status !== 429;
  }
}

export type RelayDeps = {
  config: RelayConfig;
  /** The user's current Google access token. `force` refreshes it first. */
  accessToken(force?: boolean): Promise<string>;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  createSocket(url: string): SocketLike;
  watch(topic: string): Promise<GmailWatchResponse>;
  store: { load(): WatchState | null; save(state: WatchState): void };
  /** Newest historyId from a ping. */
  onNotify(historyId: string): void;
  /** A `notification-dismiss` broadcast from another device. */
  onDismiss?(payload: unknown): void;
  /** Connected (or reconnected): do one normal history check in case pings were missed. */
  onCatchUp(): void;
  clock: Clock;
  log?: (message: string) => void;
  random?: () => number;
  /** The live mailbox socket, so typing rooms can share it. Null when that socket is gone. */
  onRealtime?(channel: RealtimeChannel | null): void;
};

export async function registerWithRelay(deps: Pick<RelayDeps, "config" | "accessToken" | "fetch">): Promise<RegisterResult> {
  const call = async (force: boolean): Promise<Response> => {
    const token = await deps.accessToken(force);
    return deps.fetch(`${deps.config.functionsUrl}/gmail-register`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, apikey: deps.config.anonKey },
    });
  };
  let response = await call(false);
  // 401 may just be an expired access token: refresh it once and try again.
  if (response.status === 401) response = await call(true);
  if (!response.ok) throw new RelayError(response.status, `register failed (${response.status})`);
  const body = (await response.json()) as Partial<RegisterResult>;
  if (
    typeof body.channel !== "string" ||
    typeof body.topic !== "string" ||
    typeof body.jwt !== "string" ||
    typeof body.expiresAt !== "number" ||
    typeof body.watchTopic !== "string" ||
    !/^projects\/[^/]+\/topics\/[^/]+$/.test(body.watchTopic)
  ) {
    throw new RelayError(502, "the relay answered with something unexpected");
  }
  return body as RegisterResult;
}

export class RelayPush {
  private running = false;
  private runId = 0;
  private statusValue: PushStatus = { state: "off" };
  private joined = false;
  private watchOk = false;
  private failures = 0;
  private lastError: string | undefined;
  private watchExpiresAt: number | undefined;
  private lastNotificationAt: number | undefined;
  private channel: RealtimeChannel | null = null;
  private watchProblem: string | undefined;
  private cooling = false;
  private stashed: string | null = null;
  private backoffWake: (() => void) | null = null;

  constructor(private readonly deps: RelayDeps) {}

  get status(): PushStatus {
    return this.statusValue;
  }

  healthSocket(): { joined: boolean; lastHeartbeatAt: number | null } {
    return {
      joined: this.joined && Boolean(this.channel?.isJoined),
      lastHeartbeatAt: this.channel?.lastHeartbeatAt ?? null,
    };
  }

  get active(): boolean {
    return this.statusValue.state === "active";
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const run = ++this.runId;
    this.failures = 0;
    this.lastError = undefined;
    this.joined = false;
    this.watchOk = false;
    this.watchProblem = undefined;
    this.update();
    void this.loop(run);
  }

  stop(): void {
    this.running = false;
    this.runId += 1;
    this.channel?.close();
    this.channel = null;
    this.joined = false;
    this.watchOk = false;
    this.wakeBackoff();
    this.update();
  }

  /**
   * After sleep, unlock, or a network return: catch up if the socket is still
   * joined, otherwise drop the backoff and reconnect immediately.
   */
  reconnectIfNeeded(): void {
    if (!this.running) {
      this.start();
      return;
    }
    if (this.joined && this.channel?.isJoined) {
      // A half-open socket still claims joined after sleep. If no heartbeat
      // has landed recently, it is not live: drop it and reconnect now
      // instead of trusting it until the heartbeat loop notices.
      const lastHeartbeat = this.channel.lastHeartbeatAt;
      if (lastHeartbeat !== null && this.deps.clock.now() - lastHeartbeat > 90_000) {
        this.failures = 0;
        this.channel.close();
        this.wakeBackoff();
        return;
      }
      this.deps.onCatchUp();
      return;
    }
    this.failures = 0;
    this.channel?.close();
    this.wakeBackoff();
  }

  private alive(run: number): boolean {
    return this.running && run === this.runId;
  }

  private update(): void {
    let state: PushStatus["state"];
    let detail: string | undefined;
    if (!this.running) state = "off";
    else if (this.watchProblem) {
      state = "error";
      detail = this.watchProblem;
    } else if (this.failures >= ERROR_AFTER_FAILURES && this.lastError) {
      state = "error";
      detail = this.lastError;
    } else if (this.joined && this.watchOk) state = "active";
    else state = "starting";
    this.statusValue = { state, detail, watchExpiresAt: this.watchExpiresAt, lastNotificationAt: this.lastNotificationAt };
  }

  private log(message: string): void {
    this.deps.log?.(`[z8l] push relay: ${message}`);
  }

  /** One connection after another, with backoff, until stopped. */
  private async loop(run: number): Promise<void> {
    const { clock } = this.deps;
    while (this.alive(run)) {
      const startedAt = clock.now();
      let wait: number;
      try {
        const register = await registerWithRelay(this.deps);
        if (!this.alive(run)) return;
        await this.ensureWatch(register.watchTopic);
        if (!this.alive(run)) return;
        const closed = await this.session(run, register);
        if (!this.alive(run)) return;
        const healthy = clock.now() - startedAt >= STABLE_MS;
        if (healthy) this.failures = 0;
        this.failures += 1;
        this.lastError = `Lost the live connection (${closed.message}).`;
        this.log(`connection ended: ${closed.message}`);
        wait = this.backoff(closed.kind === "auth" && !healthy ? 1 : this.failures);
      } catch (error) {
        if (!this.alive(run)) return;
        this.failures += 1;
        this.lastError = describeFailure(error);
        this.log(`attempt failed: ${error instanceof Error ? error.message : String(error)}`);
        const setup = (error instanceof RelayError && error.isSetup) || (error instanceof GmailAPIError && error.status >= 400 && error.status < 500 && error.status !== 429 && !error.isUnauthorized);
        wait = setup ? SETUP_RETRY_MS : this.backoff(this.failures);
      }
      this.joined = false;
      this.channel = null;
      this.update();
      await this.waitBackoff(wait);
    }
  }

  private waitBackoff(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.backoffWake = resolve;
      void this.deps.clock.sleep(ms).then(() => {
        if (this.backoffWake === resolve) this.backoffWake = null;
        resolve();
      });
    });
  }

  private wakeBackoff(): void {
    const wake = this.backoffWake;
    this.backoffWake = null;
    wake?.();
  }

  private backoff(attempt: number): number {
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, attempt - 1));
    return base + Math.floor((this.deps.random ?? Math.random)() * 1000);
  }

  /** users.watch on the relay's topic, renewed daily. Same freshness rule as the own-topic push. */
  private async ensureWatch(topic: string): Promise<void> {
    const { clock, store } = this.deps;
    const now = clock.now();
    const saved = store.load();
    if (!shouldRenewWatch(saved, topic, now)) {
      this.watchOk = true;
      this.watchProblem = undefined;
      this.watchExpiresAt = saved!.expiration;
      this.update();
      return;
    }
    const response = await this.deps.watch(topic);
    const expiration = Number(response.expiration);
    const expiresAt = Number.isFinite(expiration) && expiration > now ? expiration : now + 7 * 24 * 60 * 60 * 1000;
    store.save({ topic, watchedAt: now, expiration: expiresAt, historyId: response.historyId ?? "" });
    this.watchOk = true;
    this.watchProblem = undefined;
    this.watchExpiresAt = expiresAt;
    this.log(`watch renewed, expires ${new Date(expiresAt).toISOString()}`);
    this.update();
  }

  /** Join the channel and stay until it ends. Returns why it ended. */
  private session(run: number, first: RegisterResult): Promise<CloseInfo> {
    return new Promise<CloseInfo>((resolve) => {
      let token = first;
      const channel = new RealtimeChannel({
        url: this.deps.config.realtimeUrl,
        anonKey: this.deps.config.anonKey,
        topic: first.topic,
        jwt: first.jwt,
        clock: this.deps.clock,
        createSocket: this.deps.createSocket,
        onJoined: () => {
          if (!this.alive(run)) return;
          this.joined = true;
          this.lastError = undefined;
          this.update();
          this.log("joined");
          // Anything sent while we were offline is not replayed. One normal check covers it.
          this.deps.onCatchUp();
        },
        onChanged: (historyId) => {
          if (this.alive(run)) this.ping(historyId);
        },
        onBroadcast: (event, payload) => {
          if (this.alive(run) && event === "notification-dismiss") this.deps.onDismiss?.(payload);
        },
        onClosed: (info) => {
          if (this.channel === channel) {
            this.channel = null;
            this.deps.onRealtime?.(null);
          }
          resolve(info);
        },
      });
      this.channel = channel;
      this.deps.onRealtime?.(channel);
      channel.connect();
      void this.maintain(run, channel, () => token, (next) => (token = next), first.watchTopic);
    });
  }

  /** While connected: refresh the JWT before it expires and renew the Gmail watch daily. */
  private async maintain(
    run: number,
    channel: RealtimeChannel,
    current: () => RegisterResult,
    set: (next: RegisterResult) => void,
    topic: string,
  ): Promise<void> {
    const { clock } = this.deps;
    let watchCheckAt = clock.now() + RENEW_CHECK_MS;
    let tokenRetryAt = 0;
    while (this.alive(run) && this.channel === channel) {
      const refreshAt = Math.max(tokenRetryAt, current().expiresAt * 1000 - TOKEN_REFRESH_LEAD_MS);
      const next = Math.min(refreshAt, watchCheckAt);
      await clock.sleep(Math.max(1000, next - clock.now()));
      if (!this.alive(run) || this.channel !== channel) return;
      const now = clock.now();
      if (now >= refreshAt) {
        try {
          const fresh = await registerWithRelay(this.deps);
          if (!this.alive(run) || this.channel !== channel) return;
          set(fresh);
          channel.updateToken(fresh.jwt);
          tokenRetryAt = 0;
          this.log("channel token refreshed");
        } catch (error) {
          tokenRetryAt = clock.now() + TOKEN_RETRY_MS;
          this.log(`token refresh failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (clock.now() >= watchCheckAt) {
        watchCheckAt = clock.now() + RENEW_CHECK_MS;
        try {
          await this.ensureWatch(topic);
        } catch (error) {
          this.watchOk = false;
          this.watchProblem = describeFailure(error);
          this.update();
          this.log(`watch renewal failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }

  /**
   * The first ping goes out at once. Pings inside the next 250 ms are folded into one trailing nudge with the
   * newest historyId, so a burst of Gmail notifications costs one history check.
   */
  private ping(historyId: string): void {
    this.lastNotificationAt = this.deps.clock.now();
    this.update();
    if (this.cooling) {
      if (this.stashed === null || BigInt(historyId) > BigInt(this.stashed)) this.stashed = historyId;
      return;
    }
    this.cooling = true;
    this.deps.onNotify(historyId);
    void this.deps.clock.sleep(BURST_COALESCE_MS).then(() => {
      this.cooling = false;
      const newest = this.stashed;
      this.stashed = null;
      if (newest !== null && this.running) this.ping(newest);
    });
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof RelayError) {
    if (error.status === 401) return "Google would not vouch for this sign-in. Sign out and back in.";
    if (error.status >= 500) return "The push relay is having trouble. Mail keeps updating by checking.";
    return "The push relay refused this account. Mail keeps updating by checking.";
  }
  if (error instanceof GmailAPIError) {
    return `Gmail could not watch the relay topic (${error.status}).`;
  }
  const text = error instanceof Error ? error.message : String(error);
  if (/fetch failed|network|ENOTFOUND|ECONN|ETIMEDOUT|offline/i.test(text)) return "Could not reach the push relay. Check your connection.";
  return `Push relay problem: ${text.slice(0, 120)}`;
}
