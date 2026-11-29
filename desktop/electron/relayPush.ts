import { GmailAPIError, type GmailWatchResponse } from "./gmailApi.js";
import { shouldRenewWatch, type PushStatus, type WatchState } from "./gmailPush.js";
import type { Clock } from "./gmailQuota.js";
import type { RelayConfig } from "./relayConfig.js";

/**
 * Default Gmail push, with nothing for the user to set up:
 *
 *   Gmail --users.watch--> Pub/Sub topic --push (OIDC)--> Vercel /api/gmail-push --> Upstash Redis (one SET)
 *   this app --every ~30 s, one cheap GET--> Vercel /api/gmail-listen --> Redis (one GET) --> newest historyId
 *
 * A ping is only "the newest historyId is N". The app answers with the same history.list through the same
 * Gmail limiter as always. There is deliberately no long-held connection: Vercel Hobby bills a fixed 2 GB of
 * provisioned memory for as long as a request is open, and 360 GB-hours a month would be gone in a week.
 * Short polls cost about 60 ms each. The relay tells the app how often to ask (`pollSec`), so the free-tier
 * budget is tuned on the server without an app update.
 *
 * Everything is best effort. The slow history.list poll in the sync worker stays on (and runs at its normal
 * 60 s whenever this is not active), a stale historyId (404) still triggers the full resync, and after any
 * gap (start, error, reconnect) the sync worker is asked for one catch-up check so nothing is missed.
 * If the relay errors or its free limit is hit, the status says Error and the app simply carries on polling.
 */

export const RENEW_CHECK_MS = 30 * 60 * 1000;
/** Register again this long before the listen token expires. No error, no catch-up: it is routine. */
export const TOKEN_REFRESH_LEAD_MS = 10 * 60 * 1000;
export const MIN_POLL_SEC = 10;
export const MAX_POLL_SEC = 300;
export const DEFAULT_POLL_SEC = 30;
const BACKOFF_MIN_MS = 2000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;
/** Setup problems (relay refuses this account, Gmail refuses the topic) are retried slowly. */
const SETUP_RETRY_MS = 15 * 60 * 1000;
/** Failed attempts in a row before the Settings status says "Error" instead of "Starting". */
const ERROR_AFTER_FAILURES = 3;

export type RegisterResult = {
  channel: string;
  token: string;
  /** Epoch seconds. */
  expiresAt: number;
  watchTopic: string;
  pollSec: number;
};

export class RelayError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "RelayError";
  }

  /** The token was not accepted: register again. */
  get isAuth(): boolean {
    return this.status === 401;
  }

  /** Not worth hammering: the relay refused this account. */
  get isSetup(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 401 && this.status !== 429;
  }
}

export type RelayDeps = {
  config: RelayConfig;
  /** The user's current Google access token. `force` refreshes it first. */
  accessToken(force?: boolean): Promise<string>;
  fetch(url: string, init?: RequestInit): Promise<Response>;
  watch(topic: string): Promise<GmailWatchResponse>;
  store: { load(): WatchState | null; save(state: WatchState): void };
  /** Newest historyId from a ping. */
  onNotify(historyId: string): void;
  /** Start, or back after a gap: do one normal history check in case a ping was missed. */
  onCatchUp(): void;
  clock: Clock;
  log?: (message: string) => void;
  random?: () => number;
};

export function clampPollSec(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_POLL_SEC;
  return Math.min(MAX_POLL_SEC, Math.max(MIN_POLL_SEC, Math.round(n)));
}

export async function registerWithRelay(deps: Pick<RelayDeps, "config" | "accessToken" | "fetch">): Promise<RegisterResult> {
  const call = async (force: boolean): Promise<Response> => {
    const token = await deps.accessToken(force);
    return deps.fetch(`${deps.config.baseUrl}/api/gmail-register`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
  };
  let response = await call(false);
  // 401 may just be an expired access token: refresh it once and try again.
  if (response.status === 401) response = await call(true);
  if (!response.ok) throw new RelayError(response.status, `register failed (${response.status})`);
  const body = (await response.json()) as Partial<RegisterResult>;
  if (
    typeof body.channel !== "string" ||
    typeof body.token !== "string" ||
    typeof body.expiresAt !== "number" ||
    typeof body.watchTopic !== "string" ||
    !/^projects\/[^/]+\/topics\/[^/]+$/.test(body.watchTopic)
  ) {
    throw new RelayError(502, "the relay answered with something unexpected");
  }
  return { ...(body as RegisterResult), pollSec: clampPollSec(body.pollSec) };
}

/** One listen call. Returns the newest historyId Gmail told the relay about (or null) and the next interval. */
export async function listenOnce(deps: Pick<RelayDeps, "config" | "fetch">, token: string): Promise<{ historyId: string | null; pollSec: number }> {
  const response = await deps.fetch(`${deps.config.baseUrl}/api/gmail-listen`, { method: "GET", headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) throw new RelayError(response.status, `listen failed (${response.status})`);
  const body = (await response.json()) as { historyId?: unknown; pollSec?: unknown };
  const historyId = typeof body.historyId === "string" && /^\d{1,20}$/.test(body.historyId) ? body.historyId : null;
  return { historyId, pollSec: clampPollSec(body.pollSec) };
}

function isNewer(candidate: string, seen: string | null): boolean {
  if (seen === null) return true;
  try {
    return BigInt(candidate) > BigInt(seen);
  } catch {
    return false;
  }
}

export class RelayPush {
  private running = false;
  private runId = 0;
  private statusValue: PushStatus = { state: "off" };
  private listening = false;
  private watchOk = false;
  private failures = 0;
  private lastError: string | undefined;
  private watchProblem: string | undefined;
  private watchExpiresAt: number | undefined;
  private lastNotificationAt: number | undefined;
  /** Newest historyId already handed to the sync worker. Kept across reconnects so a repeat is not a ping. */
  private lastSeen: string | null = null;
  private needsCatchUp = true;

  constructor(private readonly deps: RelayDeps) {}

  get status(): PushStatus {
    return this.statusValue;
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
    this.watchProblem = undefined;
    this.listening = false;
    this.watchOk = false;
    this.needsCatchUp = true;
    this.update();
    void this.loop(run);
  }

  stop(): void {
    this.running = false;
    this.runId += 1;
    this.listening = false;
    this.watchOk = false;
    this.update();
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
    } else if (this.listening && this.watchOk) state = "active";
    else state = "starting";
    this.statusValue = { state, detail, watchExpiresAt: this.watchExpiresAt, lastNotificationAt: this.lastNotificationAt };
  }

  private log(message: string): void {
    this.deps.log?.(`[z8l] push relay: ${message}`);
  }

  private backoff(attempt: number): number {
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** Math.max(0, attempt - 1));
    return base + Math.floor((this.deps.random ?? Math.random)() * 1000);
  }

  /** Register, watch, poll until the token needs renewing; on any failure back off and try again. */
  private async loop(run: number): Promise<void> {
    const { clock } = this.deps;
    while (this.alive(run)) {
      let wait = 0;
      try {
        const register = await registerWithRelay(this.deps);
        if (!this.alive(run)) return;
        await this.ensureWatch(register.watchTopic);
        if (!this.alive(run)) return;
        await this.poll(run, register);
        // Returned normally: the token is due for renewal or we were stopped. Not a failure.
      } catch (error) {
        if (!this.alive(run)) return;
        this.failures += 1;
        this.listening = false;
        this.needsCatchUp = true;
        this.lastError = describeFailure(error);
        this.log(`attempt failed: ${error instanceof Error ? error.message : String(error)}`);
        const setup =
          (error instanceof RelayError && error.isSetup) ||
          (error instanceof GmailAPIError && error.status >= 400 && error.status < 500 && error.status !== 429 && !error.isUnauthorized);
        wait = setup ? SETUP_RETRY_MS : this.backoff(this.failures);
      }
      this.update();
      if (wait > 0) await clock.sleep(wait);
    }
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

  /** Ask the relay every `pollSec` seconds until the token is due for renewal. Throws on any relay failure. */
  private async poll(run: number, register: RegisterResult): Promise<void> {
    const { clock } = this.deps;
    let pollSec = register.pollSec;
    let watchCheckAt = clock.now() + RENEW_CHECK_MS;
    let answered = false;
    while (this.alive(run) && clock.now() < register.expiresAt * 1000 - TOKEN_REFRESH_LEAD_MS) {
      let answer: { historyId: string | null; pollSec: number };
      try {
        answer = await listenOnce(this.deps, register.token);
      } catch (error) {
        // A token that expires mid-session is routine: register again straight away. One that is refused the
        // very first time is a real problem, so it goes through the normal backoff instead of a tight loop.
        if (error instanceof RelayError && error.isAuth && answered) return;
        throw error;
      }
      if (!this.alive(run)) return;
      answered = true;
      pollSec = answer.pollSec;
      this.failures = 0;
      this.lastError = undefined;
      if (!this.listening) {
        this.listening = true;
        this.log("listening");
      }
      this.update();
      if (this.needsCatchUp) {
        // After a start or a gap, one normal history check covers anything sent meanwhile. The ping we are
        // looking at is covered by it too, so remember it without a second nudge.
        this.needsCatchUp = false;
        if (answer.historyId !== null && isNewer(answer.historyId, this.lastSeen)) this.lastSeen = answer.historyId;
        this.deps.onCatchUp();
      } else if (answer.historyId !== null && isNewer(answer.historyId, this.lastSeen)) {
        this.lastSeen = answer.historyId;
        this.lastNotificationAt = clock.now();
        this.update();
        this.deps.onNotify(answer.historyId);
      }
      if (clock.now() >= watchCheckAt) {
        watchCheckAt = clock.now() + RENEW_CHECK_MS;
        try {
          await this.ensureWatch(register.watchTopic);
        } catch (error) {
          this.watchProblem = describeFailure(error);
          this.update();
          this.log(`watch renewal failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      // A little jitter so many apps never ask in the same second.
      const jitter = Math.floor((this.deps.random ?? Math.random)() * pollSec * 100);
      await clock.sleep(pollSec * 1000 + jitter);
    }
  }
}

function describeFailure(error: unknown): string {
  if (error instanceof RelayError) {
    if (error.status === 401) return "Google would not vouch for this sign-in. Sign out and back in.";
    if (error.status === 429 || error.status === 503) return "The push relay is at its free limit or switched off. Mail keeps updating by checking.";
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
