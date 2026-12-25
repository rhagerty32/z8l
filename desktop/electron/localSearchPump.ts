/**
 * Gmail → search index pump (plan §5.1), main-process side. Fetches raw threads at background
 * priority through the shared limiter, under its own token bucket (~40 units/s, 10 on battery), so
 * sending and opening mail always go first. No Electron imports: unit-tested in plain Node.
 */
import { GmailAPIError, GmailHistoryTooLargeError, isGmailQuotaError, type GmailHistoryRecord, type GmailThread, type GmailThreadPage } from "./gmailApi.js";
import { gmailUnits } from "./gmailQuota.js";

export type PowerMode = "full" | "slow" | "paused";
export type BackfillPhase = "recent90" | "older" | "done";

export type PumpState = {
  backfill_phase?: BackfillPhase;
  backfill_page_token?: string;
  backfill_started_at?: string;
  recent_pass_complete?: "0" | "1";
  history_id?: string;
  last_reconcile_at?: string;
  /** Threads already stored on this Mac. The sidebar percentage is indexed / this. */
  threads_goal?: string;
};

export type AttachmentNeed = {
  gmailMessageId: string;
  attachmentId: string;
  partId: string;
  filename: string;
  mimeType: string;
  size: number;
  fetchBytes?: boolean;
};

/** Messages the pump sends to the search process (a structural subset of search-worker/protocol.ts HostMsg). */
export type PumpOut =
  | { type: "index-threads"; threads: GmailThread[] }
  | { type: "index-stored"; threads: StoredSearchThread[] }
  | { type: "thread-gone"; gmailThreadIds: string[] }
  | { type: "backfill-page"; ids: string[] }
  | { type: "history"; records: GmailHistoryRecord[]; historyId: string }
  | { type: "reconcile-ids"; liveThreadIds: string[]; complete: boolean }
  | { type: "index-attachment"; gmailMessageId: string; partId: string; filename: string; mimeType: string; dataB64url: string }
  | { type: "attachment-known-sha"; item: AttachmentNeed; sha256: string }
  | { type: "attachment-failed"; gmailMessageId: string; partId: string }
  | { type: "set-state"; values: PumpState }
  | { type: "labels"; labels: { id: string; name: string }[] };

/** Messages from the search process the pump reacts to. */
export type PumpIn =
  | { type: "need-threads"; gmailThreadIds: string[]; urgent?: boolean; forPage?: boolean }
  | { type: "need-attachments"; items: AttachmentNeed[] }
  | { type: "state"; values: PumpState };

export type PumpGmail = {
  /** `messages.list` collapsed to thread ids. `threads.list` misses mail the website shows. */
  messageThreadPage(args: { query?: string; maxResults?: number; pageToken?: string }): Promise<GmailThreadPage>;
  threadIfExists(id: string, detail?: "full"): Promise<GmailThread | null>;
  history(startHistoryId: string, options?: { maxPages?: number }): Promise<{ records: GmailHistoryRecord[]; historyId: string }>;
  profile(): Promise<{ historyId?: string }>;
  attachment(messageId: string, attachmentId: string): Promise<{ size?: number; data?: string }>;
  listUserLabels(): Promise<{ id: string; name: string }[]>;
};

/** One thread read out of mail.sqlite. Same shape the search process indexes. */
export type StoredSearchThread = {
  gmailThreadId: string;
  conversationId: string;
  subject: string;
  labelIds: string[];
  messages: {
    gmailMessageId: string;
    from: string;
    fromName: string;
    sentAt: string;
    body: string;
    quotedBody: string;
    recipients: string[];
    draft: boolean;
    scheduled: boolean;
    unread: boolean;
    automated: boolean;
    rfcMessageId: string;
    reactionTo: string;
    attachments: { filename: string; byteCount: number; mimeType: string; attachmentId: string; partId: string }[];
  }[];
};

export type LocalCorpus = { total: number; ids: string[] };

export type PumpDeps = {
  gmail: () => Promise<PumpGmail>;
  post: (msg: PumpOut) => void;
  /** Read-only lookup in mail.sqlite `attachment_hashes`. */
  knownSha?: (gmailMessageId: string, partKey: string) => string | null;
  /** Threads already on disk. When set, backfill walks these instead of listing Gmail. Null means the mailbox could not be read yet. */
  localCorpus?: () => LocalCorpus | null;
  loadStored?: (gmailThreadIds: string[]) => StoredSearchThread[];
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
  /** Units per second for backfill on AC power. */
  backfillRate?: number;
};

export const BACKFILL_UNITS_PER_SEC = 40;
export const BATTERY_UNITS_PER_SEC = 10;
const WEEK_MS = 7 * 24 * 3600_000;
const QUOTA_BACKOFF_MS = 60_000;

const PASS_QUERY: Record<Exclude<BackfillPhase, "done">, string> = {
  // in:anywhere includes Trash and Spam, so `in:trash` / `in:spam` searches work and restores are label flips.
  recent90: "newer_than:90d in:anywhere",
  older: "older_than:90d in:anywhere",
};

/** Simple token bucket. Capacity covers one full-thread fetch. */
export class TokenBucket {
  private tokens: number;
  private last: number;
  rate: number;
  private readonly capacity: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(rate: number, capacity: number, now: () => number, sleep: (ms: number) => Promise<void>) {
    this.rate = rate;
    this.capacity = capacity;
    this.now = now;
    this.sleep = sleep;
    this.tokens = capacity;
    this.last = now();
  }

  private refill(): void {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.rate);
    this.last = t;
  }

  async take(units: number, rate = this.rate): Promise<void> {
    for (;;) {
      this.refill();
      if (this.tokens >= units) {
        this.tokens -= units;
        return;
      }
      const effective = Math.max(rate, 0.0001);
      await this.sleep(Math.max(5, ((units - this.tokens) / effective) * 1000));
    }
  }
}

const LOCAL_PAGE = 40;

export class LocalSearchPump {
  private readonly deps: Required<Omit<PumpDeps, "knownSha" | "backfillRate" | "localCorpus" | "loadStored">> &
    Pick<PumpDeps, "knownSha" | "localCorpus" | "loadStored">;
  private readonly bucket: TokenBucket;
  private readonly fullRate: number;
  private running = false;
  private power: PowerMode = "full";
  private state: PumpState = {};
  private urgent: string[] = [];
  private threads: string[] = [];
  private attachments: AttachmentNeed[] = [];
  private queued = new Set<string>();
  private pageWaiter: (() => void) | null = null;
  private wake: (() => void) | null = null;
  /** Set when work arrives while the loop is mid-step, so the next idle wait is skipped (no lost wakeups). */
  private kicked = false;
  private quotaUntil = 0;
  private historyBusy = false;
  private turn = 0;
  /** Units spent, for the quota check in §9. */
  unitsSpent = 0;

  constructor(deps: PumpDeps) {
    this.deps = {
      gmail: deps.gmail,
      post: deps.post,
      knownSha: deps.knownSha,
      localCorpus: deps.localCorpus,
      loadStored: deps.loadStored,
      now: deps.now ?? Date.now,
      sleep: deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      log: deps.log ?? (() => {}),
    };
    this.fullRate = deps.backfillRate ?? BACKFILL_UNITS_PER_SEC;
    this.bucket = new TokenBucket(this.fullRate, gmailUnits("threads.get", "full"), this.deps.now, this.deps.sleep);
  }

  get isRunning(): boolean {
    return this.running;
  }

  get snapshot() {
    return { state: { ...this.state }, urgent: this.urgent.length, threads: this.threads.length, attachments: this.attachments.length, power: this.power };
  }

  /**
   * The on-device thread count changed. While a pass is running, only the denominator updates.
   * Once the pass has finished, a new pass picks up threads sync just stored.
   */
  noteLocalCount(total: number): void {
    if (!this.deps.localCorpus) return;
    const goal = String(Math.max(0, Math.floor(total)));
    if (this.state.threads_goal === goal) return;
    const previous = Number(this.state.threads_goal ?? "0");
    const grew = Number(goal) - (Number.isFinite(previous) ? previous : 0);
    if ((this.state.backfill_phase ?? "recent90") === "done") {
      // A few new threads stay in the background. Restarting the pass flashes the sidebar bar.
      if (grew > 100) {
        this.setState({ threads_goal: goal, backfill_phase: "recent90", backfill_page_token: "" });
        this.kick();
      } else {
        this.setState({ threads_goal: goal });
        void this.reconcile();
      }
      return;
    }
    this.setState({ threads_goal: goal });
  }

  setPower(mode: PowerMode): void {
    this.power = mode;
    this.bucket.rate = mode === "slow" ? BATTERY_UNITS_PER_SEC : this.fullRate;
    this.kick();
  }

  /** Start with the state the index stored (from the worker's `state` message). */
  start(state: PumpState): void {
    this.state = { ...state };
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.pageWaiter?.();
    this.kick();
  }

  private kick(): void {
    this.kicked = true;
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }

  private setState(values: PumpState): void {
    this.state = { ...this.state, ...values };
    this.deps.post({ type: "set-state", values });
  }

  onWorkerMessage(msg: PumpIn): void {
    if (msg.type === "state") {
      // The worker echoes the whole saved state after every write. The pump has already moved
      // on, and applying the echo rewinds the cursor so the same threads get read forever.
      if (!this.running) this.state = { ...this.state, ...msg.values };
      return;
    }
    if (msg.type === "need-threads") {
      for (const id of msg.gmailThreadIds) {
        if (msg.urgent) {
          if (!this.urgent.includes(id)) this.urgent.push(id);
          continue;
        }
        if (this.queued.has(id)) continue;
        this.queued.add(id);
        this.threads.push(id);
      }
      if (msg.forPage) {
        const waiter = this.pageWaiter;
        this.pageWaiter = null;
        waiter?.();
      }
      this.kick();
      return;
    }
    if (msg.type === "need-attachments") {
      this.attachments.push(...msg.items);
      this.kick();
    }
  }

  private async spend(units: number, urgent = false): Promise<void> {
    const wait = this.quotaUntil - this.deps.now();
    if (wait > 0) await this.deps.sleep(wait);
    // New mail still indexes while paused (hot Mac, suspend); backfill waits.
    await this.bucket.take(units, urgent ? this.fullRate : this.bucket.rate);
    this.unitsSpent += units;
  }

  private onError(error: unknown, what: string): void {
    if (isGmailQuotaError(error)) {
      this.quotaUntil = this.deps.now() + QUOTA_BACKOFF_MS;
      this.deps.log(`local search: Gmail quota hit during ${what}; backing off`);
      return;
    }
    this.deps.log(`local search: ${what} failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  private async fetchThread(id: string, urgent: boolean): Promise<void> {
    if (this.deps.loadStored) {
      try {
        const stored = this.deps.loadStored([id]);
        if (stored.length) {
          this.deps.post({ type: "index-stored", threads: stored });
          return;
        }
        // History can name a thread sync has not written yet. Fetch that one from Gmail.
        if (!urgent) {
          this.deps.post({ type: "thread-gone", gmailThreadIds: [id] });
          return;
        }
      } finally {
        if (!urgent) this.queued.delete(id);
      }
      if (!urgent) return;
    }
    await this.spend(gmailUnits("threads.get", "full"), urgent);
    try {
      const gmail = await this.deps.gmail();
      const thread = await gmail.threadIfExists(id, "full");
      if (thread) this.deps.post({ type: "index-threads", threads: [thread] });
      else this.deps.post({ type: "thread-gone", gmailThreadIds: [id] });
    } catch (error) {
      this.onError(error, "thread fetch");
      if (isGmailQuotaError(error)) (urgent ? this.urgent : this.threads).unshift(id);
    } finally {
      if (!urgent) this.queued.delete(id);
    }
  }

  private async fetchAttachment(item: AttachmentNeed): Promise<void> {
    if (!item.fetchBytes) {
      const sha = this.deps.knownSha?.(item.gmailMessageId, item.partId) ?? null;
      if (sha) {
        this.deps.post({ type: "attachment-known-sha", item, sha256: sha });
        return;
      }
    }
    await this.spend(gmailUnits("messages.attachments.get"));
    try {
      const gmail = await this.deps.gmail();
      const body = await gmail.attachment(item.gmailMessageId, item.attachmentId);
      if (!body.data) {
        this.deps.post({ type: "attachment-failed", gmailMessageId: item.gmailMessageId, partId: item.partId });
        return;
      }
      this.deps.post({
        type: "index-attachment",
        gmailMessageId: item.gmailMessageId,
        partId: item.partId,
        filename: item.filename,
        mimeType: item.mimeType,
        dataB64url: body.data,
      });
    } catch (error) {
      this.onError(error, "attachment fetch");
      this.deps.post({ type: "attachment-failed", gmailMessageId: item.gmailMessageId, partId: item.partId });
    }
  }

  /** One page of the current backfill pass. Resolves after the worker says which threads it lacks. */
  private async backfillPage(): Promise<void> {
    const phase = this.state.backfill_phase ?? "recent90";
    if (phase === "done") return;
    if (!this.state.backfill_started_at) {
      // The index's own history cursor starts when backfill does.
      await this.spend(gmailUnits("getProfile"));
      try {
        const profile = await (await this.deps.gmail()).profile();
        this.setState({ backfill_started_at: String(this.deps.now()), backfill_phase: phase, ...(profile.historyId && !this.state.history_id ? { history_id: profile.historyId } : {}) });
      } catch (error) {
        this.onError(error, "profile");
        return;
      }
    }
    if (this.deps.localCorpus) {
      await this.backfillLocal();
      return;
    }
    const token = this.state.backfill_page_token || undefined;
    await this.spend(gmailUnits("messages.list"));
    let page: GmailThreadPage;
    try {
      page = await (await this.deps.gmail()).messageThreadPage({ query: PASS_QUERY[phase], maxResults: 100, pageToken: token });
    } catch (error) {
      if (error instanceof GmailAPIError && (error.status === 400 || error.isNotFound) && token) {
        // A stale page token after a restart: start the pass over. Indexed threads are skipped cheaply.
        this.setState({ backfill_page_token: "" });
        return;
      }
      this.onError(error, "backfill page");
      return;
    }
    const answered = new Promise<void>((resolve) => {
      this.pageWaiter = resolve;
    });
    this.deps.post({ type: "backfill-page", ids: page.ids });
    await answered;
    if (!this.running) return;
    // Finish this page's threads before moving the saved cursor, so a crash re-reads the page, not skips it.
    while (this.running && (this.threads.length || this.urgent.length)) await this.step(false);
    if (!this.running) return;
    if (page.nextPageToken) {
      this.setState({ backfill_page_token: page.nextPageToken });
      return;
    }
    if (phase === "recent90") this.setState({ backfill_phase: "older", backfill_page_token: "", recent_pass_complete: "1" });
    else this.setState({ backfill_phase: "done", backfill_page_token: "" });
  }

  /** Walk gmail thread ids already in mail.sqlite. No Gmail list call. */
  private async backfillLocal(): Promise<void> {
    const corpus = this.deps.localCorpus!();
    if (!corpus) return;
    const goal = String(corpus.total);
    if (this.state.threads_goal !== goal) this.setState({ threads_goal: goal });
    // A short all-digit token is an offset from the old pass. Thread ids are longer, and some are all digits.
    const raw = this.state.backfill_page_token ?? "";
    const cursor = raw !== "" && !/^\d{1,6}$/.test(raw) ? raw : "";
    const pending = cursor ? corpus.ids.filter((id) => id > cursor) : corpus.ids;
    const ids = pending.slice(0, LOCAL_PAGE);
    if (ids.length === 0) {
      this.finishLocal(corpus.ids);
      return;
    }
    const answered = new Promise<void>((resolve) => {
      this.pageWaiter = resolve;
    });
    this.deps.post({ type: "backfill-page", ids });
    await answered;
    if (!this.running) return;
    while (this.running && (this.threads.length || this.urgent.length)) await this.step(false);
    if (!this.running) return;
    const last = ids[ids.length - 1]!;
    const more = corpus.ids.some((id) => id > last);
    if (!more) this.finishLocal(corpus.ids);
    else this.setState({ backfill_page_token: last });
  }

  /** The on-device pass is finished. Drop index rows for threads that are not stored locally. */
  private finishLocal(ids: string[]): void {
    this.setState({ backfill_phase: "done", backfill_page_token: "", recent_pass_complete: "1", last_reconcile_at: String(this.deps.now()) });
    this.deps.post({ type: "reconcile-ids", liveThreadIds: ids, complete: true });
  }

  /** One unit of work. Returns false when there was nothing to do. */
  private async step(allowPage: boolean): Promise<boolean> {
    const urgent = this.urgent.shift();
    if (urgent) {
      await this.fetchThread(urgent, true);
      return true;
    }
    if (this.power === "paused") return false;
    this.turn++;
    const preferAttachment = this.turn % 2 === 0;
    if (preferAttachment && this.attachments.length) {
      await this.fetchAttachment(this.attachments.shift()!);
      return true;
    }
    const thread = this.threads.shift();
    if (thread) {
      await this.fetchThread(thread, false);
      return true;
    }
    if (this.attachments.length) {
      await this.fetchAttachment(this.attachments.shift()!);
      return true;
    }
    if (allowPage && (this.state.backfill_phase ?? "recent90") !== "done") {
      await this.backfillPage();
      return true;
    }
    return false;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      let worked = false;
      this.kicked = false;
      try {
        worked = await this.step(true);
      } catch (error) {
        this.onError(error, "pump");
      }
      if (!worked && this.running && !this.kicked) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            this.wake = null;
            resolve();
          }, 30_000);
          (timer as { unref?: () => void }).unref?.();
          this.wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    }
  }

  /** history.list from the index's own cursor. Too large or expired → reconcile. */
  async pollHistory(): Promise<void> {
    if (!this.running || this.historyBusy) return;
    const start = this.state.history_id;
    if (!start) return;
    this.historyBusy = true;
    try {
      await this.spend(gmailUnits("history.list"), true);
      const gmail = await this.deps.gmail();
      const { records, historyId } = await gmail.history(start, { maxPages: 8 });
      this.state.history_id = historyId;
      this.deps.post({ type: "history", records, historyId });
      const last = Number(this.state.last_reconcile_at ?? "0");
      if (this.state.backfill_phase === "done" && this.deps.now() - last > WEEK_MS) await this.reconcile();
    } catch (error) {
      if (error instanceof GmailHistoryTooLargeError || (error instanceof GmailAPIError && error.isNotFound)) {
        await this.reconcile();
      } else {
        this.onError(error, "history poll");
      }
    } finally {
      this.historyBusy = false;
    }
  }

  /** Drop index rows for threads that are no longer on this Mac, and queue the ones still missing. */
  async reconcile(): Promise<void> {
    if (this.deps.localCorpus) {
      const corpus = this.deps.localCorpus();
      if (!corpus) return;
      this.deps.post({ type: "reconcile-ids", liveThreadIds: corpus.ids, complete: true });
      this.setState({ last_reconcile_at: String(this.deps.now()) });
      return;
    }
    try {
      await this.spend(gmailUnits("getProfile"), true);
      const gmail = await this.deps.gmail();
      const profile = await gmail.profile();
      const ids: string[] = [];
      // A thread reappears on a later page through an older message; the
      // live set must name it once.
      const seen = new Set<string>();
      let pageToken: string | undefined;
      do {
        await this.spend(gmailUnits("messages.list"));
        const page = await (await this.deps.gmail()).messageThreadPage({ query: "in:anywhere", maxResults: 100, pageToken });
        for (const id of page.ids) {
          if (seen.has(id)) continue;
          seen.add(id);
          ids.push(id);
        }
        pageToken = page.nextPageToken;
      } while (pageToken && this.running);
      if (!this.running) return;
      this.deps.post({ type: "reconcile-ids", liveThreadIds: ids, complete: true });
      if (profile.historyId) this.setState({ history_id: profile.historyId, last_reconcile_at: String(this.deps.now()) });
      try {
        const labels = await (await this.deps.gmail()).listUserLabels();
        this.deps.post({ type: "labels", labels: labels.map((label) => ({ id: label.id, name: label.name })) });
      } catch {
        // Labels refresh next time.
      }
    } catch (error) {
      this.onError(error, "reconcile");
    }
  }
}
