/**
 * One place that turns a banner click into "open this thread in the main window".
 *
 * A click can reach the app several ways: Electron's own `click` event, the Swift
 * delegate's activation file (Apple push banners and anything Electron missed), or the
 * quit-time watcher's pending file. Each source hands the raw id to `request()`. The
 * router holds it until three things are true:
 *   1. the thread is in the local mailbox (it fetches it from Gmail when it is not),
 *   2. the main window's renderer has said it is listening, and
 *   3. the renderer acks that it opened the thread.
 * A reload or a new window clears "listening", so the open is sent again.
 */

/** What a banner points at. Either field may be missing, never both. */
export type NotificationTarget = {
  conversationID?: string;
  gmailThreadID?: string;
  /** The Gmail account the banner was for, when the source knows it. */
  account?: string;
};

export type ConversationRef = { id: string; gmailThreadID?: string; accountID?: string };

/** How long a click may wait for mail to load or a window to come up. */
export const NOTIFICATION_OPEN_MAX_AGE_MS = 2 * 60 * 1000;
/** The same click often arrives from two sources a moment apart. */
export const NOTIFICATION_OPEN_DEDUPE_MS = 4_000;

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Parse a raw click id.
 * - `thread:<gmail thread id>` and `thread:<account>:<gmail thread id>` name a Gmail thread.
 * - `z8l.mail.<id>` / `z8l.snooze.<id>` are banner request ids.
 * - Anything else is a conversation id.
 */
export function parseNotificationTarget(raw: unknown): NotificationTarget | null {
  let text = clean(raw);
  if (!text) return null;
  for (const prefix of ["z8l.mail.", "z8l.snooze."]) {
    if (text.startsWith(prefix)) text = text.slice(prefix.length).trim();
  }
  if (!text) return null;
  if (text.startsWith("thread:")) {
    const rest = text.slice("thread:".length).trim();
    if (!rest) return null;
    const at = rest.lastIndexOf(":");
    if (at > 0 && rest.slice(0, at).includes("@")) {
      const account = rest.slice(0, at).trim();
      const gmailThreadID = rest.slice(at + 1).trim();
      return gmailThreadID ? { gmailThreadID, account } : null;
    }
    return { gmailThreadID: rest };
  }
  return { conversationID: text };
}

/** `thread:<account>:<gmail id>` when both are known, so any process can resolve it later. */
export function notificationThreadRef(account: string, gmailThreadID: string): string {
  const id = gmailThreadID.trim();
  const who = account.trim();
  if (!id) return "";
  return who ? `thread:${who}:${id}` : `thread:${id}`;
}

function sameAccount(a: string | undefined, b: string | undefined): boolean {
  return clean(a).toLowerCase() === clean(b).toLowerCase();
}

/** True when the banner belongs to a different Gmail account than the one signed in. */
export function targetIsForOtherAccount(target: NotificationTarget, signedIn: string | null | undefined): boolean {
  if (!target.account || !clean(signedIn)) return false;
  return !sameAccount(target.account, signedIn ?? "");
}

/**
 * The cached conversation a target names. A Gmail thread id is matched on the cached
 * conversation itself (not re-hashed), so differences in how an email address was
 * written cannot point at a thread that does not exist.
 */
export function resolveNotificationTarget(
  target: NotificationTarget,
  conversations: readonly ConversationRef[],
): string | null {
  if (target.conversationID) {
    const hit = conversations.find((c) => c.id === target.conversationID);
    if (hit) return hit.id;
  }
  if (target.gmailThreadID) {
    const matches = conversations.filter((c) => c.gmailThreadID === target.gmailThreadID);
    const own = target.account ? matches.find((c) => sameAccount(c.accountID, target.account)) : undefined;
    const hit = own ?? matches[0];
    if (hit) return hit.id;
  }
  return null;
}

export type NotificationOpenDeps = {
  now: () => number;
  /** Conversations in the local mailbox right now. */
  conversations: () => readonly ConversationRef[];
  /** The signed-in Gmail account, or null. */
  signedInAccount: () => string | null;
  /** Fetch the thread (or run a sync) so it lands in the mailbox. Called at most once per click. */
  ensureLoaded: (target: NotificationTarget) => void;
  /** Show and focus the main window, creating it when none exists. */
  showMainWindow: () => void;
  /** Ask the main window's renderer to open the thread. */
  sendOpen: (conversationID: string) => void;
  log?: (message: string, extra?: Record<string, unknown>) => void;
};

type Pending = {
  raw: string;
  target: NotificationTarget;
  at: number;
  loadRequested: boolean;
  sentID: string | null;
};

export class NotificationOpenRouter {
  private pending: Pending | null = null;
  private rendererReady = false;
  private lastDone: { raw: string; at: number } | null = null;

  constructor(private readonly deps: NotificationOpenDeps) {}

  /** A banner was clicked. Always brings z8l forward, then opens the thread once it can. */
  request(raw: unknown, source = "click"): void {
    const text = clean(raw);
    const target = parseNotificationTarget(text);
    this.deps.showMainWindow();
    if (!target) return;
    const now = this.deps.now();
    if (this.lastDone && this.lastDone.raw === text && now - this.lastDone.at < NOTIFICATION_OPEN_DEDUPE_MS) return;
    if (this.pending && this.pending.raw === text) {
      this.attempt();
      return;
    }
    if (targetIsForOtherAccount(target, this.deps.signedInAccount())) {
      this.deps.log?.("banner is for another account", { source });
      return;
    }
    this.deps.log?.("open requested", { source });
    this.pending = { raw: text, target, at: now, loadRequested: false, sentID: null };
    this.attempt();
  }

  /** The main window's renderer subscribed to opens (first load or after a reload). */
  markRendererReady(): void {
    this.rendererReady = true;
    if (this.pending) this.pending.sentID = null;
    this.attempt();
  }

  /** The main window is reloading, closed, or crashed. Anything in flight is sent again later. */
  markRendererGone(): void {
    this.rendererReady = false;
    if (this.pending) this.pending.sentID = null;
  }

  /** The renderer opened this thread. */
  acknowledge(conversationID: string): void {
    const id = clean(conversationID);
    if (!this.pending || !id) return;
    if (this.pending.sentID !== id) return;
    this.lastDone = { raw: this.pending.raw, at: this.deps.now() };
    this.pending = null;
  }

  /** Mail changed; a thread we were waiting for may have arrived. */
  mailboxChanged(): void {
    if (this.pending) this.attempt();
  }

  /** For tests and logs. */
  pendingConversation(): NotificationTarget | null {
    return this.pending ? { ...this.pending.target } : null;
  }

  private attempt(): void {
    const pending = this.pending;
    if (!pending) return;
    if (this.deps.now() - pending.at > NOTIFICATION_OPEN_MAX_AGE_MS) {
      this.deps.log?.("open expired");
      this.pending = null;
      return;
    }
    const id = resolveNotificationTarget(pending.target, this.deps.conversations());
    if (!id) {
      if (!pending.loadRequested) {
        pending.loadRequested = true;
        this.deps.ensureLoaded(pending.target);
      }
      return;
    }
    if (!this.rendererReady) return;
    if (pending.sentID === id) return;
    pending.sentID = id;
    this.deps.sendOpen(id);
  }
}
