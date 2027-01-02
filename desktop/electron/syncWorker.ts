import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import path from "node:path";
import { blobsDir, prefsPath, userDataDir } from "./paths.js";
import { GMAIL_SETTINGS_SCOPE, googleConfig, scheduleConfig, uiPreviewConfig } from "./config.js";
import { broadcastToWindows } from "./ipcSend.js";
import { blobStore } from "./blobs.js";
import { isEmptyDiff, MailMirror } from "./snapshotDiff.js";
import { restoreRemovedConversation } from "./writeRollback.js";
import { isLocalComposeDraftID, removeDraftMessages } from "./draftDelete.js";
import { DraftDeleteOutbox, DraftDeleteWaitError, type DraftDeleteIntent } from "./draftDeleteOutbox.js";
import {
  formatGmailQuotaWait,
  GmailAPIClient,
  GmailAPIError,
  isGmailQuotaError,
  isGmailQuotaWaitMessage,
  isStalePageTokenError,
  limiterFor,
  normalizeGmailLabelColor,
  normalizeLabelName,
  MAX_BATCH_MODIFY_IDS,
} from "./gmailApi.js";
import { keepHydratedRead, keepLocalMailbox, shouldKeepLocalMailbox } from "./keepHydratedRead.js";
import { applyPersistFork, applyPersistUnfork, type PersistForkPayload, type PersistUnforkPayload } from "./forks.js";
import { labelsAfterUntrash } from "./labelsAfterUntrash.js";
import {
  externallyDeletedLabelIDs,
  gmailLabelsEqual,
  overlayPendingLabels,
  type PendingCreatedLabel,
  type PendingLabelEdit,
} from "./labelPending.js";
import { decodeBase64Url } from "./pkce.js";
import {
  accountFromProfile,
  hashedColor,
  htmlHasUnresolvedCid,
  initialsFrom,
  messageHasLeftoverInlineChips,
  normalizeRfcMessageID,
  setInlineImageSink,
  stableUuid,
} from "./gmailMap.js";
import { parseProfile } from "./personProfile.js";
import { smartCardFields } from "./smartCardParse.js";
import {
  BLANK_GMAIL_DRAFT_ERROR,
  gmailDraftPayloadHasUserContent,
} from "./draftUserContent.js";
import {
  buildRfc822,
  exclusiveRecipientLanes,
  loadOutgoingAttachments,
  replySubject,
  uniquedEmails,
} from "./gmailOutgoing.js";
import { buildReactionRfc822 } from "./emailReaction.js";
import { gapReconcileCandidates, GmailPartialFetchError, GmailSync, GmailSyncError, isStaleInboxThread, listMailboxPage, mergeListPrefixes } from "./gmailSync.js";
import { sentThreadOrder, threadsMissingSentMessages } from "./sentReconcile.js";
import {
  reconcileCandidates,
  reconcileDue,
  RECONCILE_LISTS,
  RECONCILE_PAGE_THREADS,
  RECONCILE_SUPPRESS_MS,
  type FreshMailboxList,
  type ReconcileMailbox,
} from "./reconcileSync.js";
import {
  autoReadChanges,
  autoReadStatus,
  resolveAutoReadTarget,
  type AutoReadStatus,
} from "./autoReadFilter.js";
import {
  accountUnreadFromCounts,
  labelCountsEqual,
  shiftLabelCounts,
  sidebarLabelIds,
  type CountedThread,
} from "./labelCounts.js";
import {
  FILE_SEARCH_PAGE_SIZE,
  fileSearchRequest,
  gmailFileSearchText,
  gmailListWithTrash,
  gmailQueryIncludesSpam,
  gmailSearchRequest,
  admitToPrefixes,
  contiguousPrefix,
  extendPrefix,
  FIRST_LIST_ROWS,
  firstListQuery,
  OLDER_PREFETCH_THREADS,
  forwardFill,
  listFillProgress,
  type ListFill,
  olderPrefetchRoom,
  olderQuery,
  readyPrefixLength,
  searchQuery,
  type OlderQuery,
  threadsNeedingFiles,
} from "./olderMail.js";
import { BODY_CULL_EVERY_MS, cullStaleBodies, heavyBodyBytes, newestInboxThreadIDs, NEWEST_INBOX_BODY_KEEP, pruneThreadBodies } from "./bodyCull.js";
import {
  measureCacheUsage,
  planPrune,
  pruneProtection,
  pruneUnreferencedBlobs,
  readStoragePruneSettings,
  referencedBlobNames,
  requestSearchPrune,
  searchBytesByThread,
  searchIndexFile,
  thresholdBytes,
  writeStoragePruneReport,
  STORAGE_PRUNE_EVERY_MS,
  type PruneCandidate,
  type StoragePruneReport,
} from "./storagePrune.js";
import { createThreadPrefetchQueue } from "./threadPrefetch.js";
import { SPACE_BACKFILL_DETAIL, SPACE_BACKFILL_PAGE, spaceBackfillRequest, type SpaceBackfillPage } from "./spaceBackfillPolicy.js";
import {
  CALENDAR_SCOPE,
  CalendarScopeError,
  CALENDAR_READ_SCOPE,
  calendarAccess,
  calendarGranted,
  calendarUpgradeScopes,
  calendarWindow,
  fetchCalendarEvents,
  type CalendarEventRow,
  type CalendarStatus,
} from "./calendarApi.js";
import { withMessageFace } from "./conversationFace.js";
import { esignDocumentTitle } from "./esignParse.js";
import { InviteSync, type InviteDayResult, type InviteRsvpResult } from "./inviteSync.js";
import { BackgroundSyncs, combineSyncIndicator, type BackgroundSync } from "./syncActivity.js";
import { classifySyncFailure, SyncHealthTracker, UNKNOWN_SYNC_HEALTH } from "./syncHealth.js";
import type { ConversationInvite } from "./types.js";
import { isNewerThanSynced, type PushLike, type PushStatus } from "./gmailPush.js";
import { createGmailPush } from "./gmailPushRuntime.js";
import {
  decidePoll,
  fallbackPollMs,
  incrementalSyncWork,
  newInboxPrefetchIDs,
  type PollReason,
} from "./syncPace.js";
import { Priority, realClock, type PriorityValue } from "./gmailQuota.js";
import { SyncFixQueue, type SyncFixRequest } from "./syncFixQueue.js";
import {
  SyncFixResyncGate,
  clearSyncFixPending,
  noteSyncFixMisses,
  noteSyncFixRemoval,
  parseSyncFixPending,
  pruneSyncFixPending,
  serializeSyncFixPending,
  unionSyncFixRequired,
  type SyncFixPendingState,
} from "./syncFixGate.js";
import {
  deleteThreadForever,
  deltaCovers,
  hasNewInbound,
  mailboxBelongsToOtherAccount,
  mergeLabelDelta,
  preserveFreshMessages,
  rollbackLabelIDs,
  rollbackValue,
  scopedWriteKind,
  trashGmailMessage,
  type LabelDelta,
} from "./syncFixWrites.js";
import { HydrateFlights } from "./hydrateFlights.js";
import { WriteEchoes } from "./historyEchoes.js";
import { LabelBatcher, type BatchEntry } from "./labelBatcher.js";
import { buildFilterRule, describeFilter, isBlockFilter, isSenderRoute, isSenderRouteFilter, senderRouteFilterAction, type FilterDraft } from "./filterRules.js";
import { categoryModifyDelta, inboxTabFromCategoryLabel, isInboxTab } from "./categoryLabels.js";
import {
  applyLabelIds,
  deserializeMailFilter,
  isGmailSettingsScopeError,
  mailFilterSearchQuery,
  parseMailFilterDraft,
  replaceGmailFilter,
  serializeMailFilter,
  verifiedForwardingAddresses,
  type MailFilterView,
} from "./gmailFilters.js";
import { attachmentOverLimit, attachmentTooLargeMessage, MAX_ATTACHMENT_BYTES } from "./attachmentLimit.js";
import { LabelOutbox, OutboxRunner, intentLabels, knownFromMessages, type ArchiveIntent, type IntentKind } from "./labelOutbox.js";
import { notifyIntentEnqueued } from "./deviceSync/opsHook.js";
import { fileOutboxStorage } from "./labelOutboxStore.js";
import { SendOutbox, fileSendOutboxStorage, sendLog } from "./sendOutbox.js";
import { recordNerdEvent, recordNerdLatency } from "./nerdCounters.js";
import { sqliteLabelOutboxStorage, sqliteSendOutboxStorage } from "./actionQueue.js";
import { createPushHealthMonitor, pushHealthFromRelay, type PushHealthSnapshot } from "./pushHealth.js";
import { RelayPush } from "./relayPush.js";
import { unsubscribeMessage, type UnsubscribePayload } from "./unsubscribeRuntime.js";
import type { UnsubscribeResult } from "./unsubscribe.js";
import {
  applyDirectoryNames,
  emptyMail,
  applyPersonPhotos,
  mailStore,
  patchConversation,
  quotaBackoffStore,
  removeConversations,
  setConversationMessagesUnread,
  upsertCache,
} from "./mailStore.js";
import {
  cancelGoogleSignIn,
  dropGrantedScope,
  GoogleAuthError,
  grantScopes,
  signInWithGoogle,
  validAccessToken,
} from "./oauth.js";
import {
  deleteScheduleIngest,
  getScheduleIngest,
  patchScheduleIngest,
  postScheduleIngest,
  scheduleIngestAmbiguous,
  type SchedulePatchBody,
} from "./scheduleMail.js";
import { isPlaceholderPhoto, ProfilePhotoSync } from "./profilePhotoSync.js";
import { tokenStore } from "./tokenStore.js";
import type {
  Bootstrap,
  BootstrapFlags,
  Conversation,
  InboxTab,
  Mailbox,
  GmailLabel,
  GmailLabelColor,
  FetchAttachmentPayload,
  FetchAttachmentResult,
  GoogleSession,
  MailCache,
  Message,
  Person,
  GmailDraftSave,
  SendMailAttachment,
  SendMailPayload,
  SendReactionPayload,
  SendReactionResult,
  SendMailResult,
  ScheduleMailPayload,
  ScheduleMailResult,
  SyncProgress,
  SyncedDelta,
  SyncedMail,
  WriteFailure,
  WriteFailureOp,
} from "./types.js";

type SyncKind = "full" | "automatic";
type SyncPart = "all" | "mail" | "labels" | "drafts" | "counts";

function syncPartOf(raw: unknown): SyncPart | null {
  if (raw === "all" || raw === "mail" || raw === "labels" || raw === "drafts" || raw === "counts") return raw;
  return null;
}

type PendingLabelWrite = { op: WriteFailureOp; conversationID: string; undo: UndoWrite; intentSeq?: number; intentKind?: IntentKind; account?: string };

/**
 * Fallback history.list poll. Gmail push does the real-time work when configured;
 * this only catches dropped notifications.
 */
/** Safety net for threads history.list can miss. Two list calls (20 units) per run. */
const PEEK_EVERY_MS = 10 * 60_000;
/** How many of the newest snippet-only inbox threads get their full body fetched after a sync. */
const WARM_NEWEST_BODIES = NEWEST_INBOX_BODY_KEEP;
const PEEK_EVERY_WITH_PUSH_MS = 30 * 60_000;
/** Background hashing of repeat-attachment candidates (#24). Small files only, two downloads at a time. */
const HASH_MAX_BYTES = 10_000_000;
const HASH_CONCURRENCY = 2;
const HASH_BATCH_LIMIT = 24;
const QUOTA_BACKOFF_MIN_MS = 60_000;
const QUOTA_BACKOFF_DEFAULT_MS = 120_000;
const QUOTA_BACKOFF_MAX_MS = 15 * 60_000;

/** The renderer is sent this (always the same object) while nobody is signed in, so a delta is flags only. */
const EMPTY_CACHE: MailCache = emptyMail();
/** How long the first-sync pipeline's Calendar fetch stays good for the first Spaces read. */
const CALENDAR_WARM_MS = 2 * 60_000;

setInlineImageSink((mime, bytes) => blobStore.put(bytes, mime));

type UndoWrite = () => void;

function sessionPhoto(session: { pictureURL?: string }): string | undefined {
  const picture = session.pictureURL?.trim();
  if (!picture || isPlaceholderPhoto(picture)) return undefined;
  return picture;
}

const MAILBOXES = new Set<Mailbox>(["inbox", "sent", "drafts", "trash", "spam", "archive"]);
const INBOX_TABS = new Set<InboxTab>(["primary", "social", "promotions", "updates", "forums"]);

function trashRestoreOf(value: unknown): { mailbox: Mailbox; inboxTab: InboxTab | null } | null {
  if (!value || typeof value !== "object") return null;
  const mailbox = (value as { mailbox?: unknown }).mailbox;
  if (typeof mailbox !== "string" || !MAILBOXES.has(mailbox as Mailbox) || mailbox === "trash") return null;
  const tab = (value as { inboxTab?: unknown }).inboxTab;
  const inboxTab = typeof tab === "string" && INBOX_TABS.has(tab as InboxTab) ? (tab as InboxTab) : null;
  return { mailbox: mailbox as Mailbox, inboxTab };
}

function countSnap(conversation: Pick<Conversation, "mailbox" | "inboxTab" | "userLabelIDs" | "unread">): CountedThread {
  return {
    mailbox: conversation.mailbox,
    inboxTab: conversation.inboxTab,
    userLabelIDs: conversation.userLabelIDs ?? [],
    unread: conversation.unread,
  };
}

type OlderPageResult = { added: number; exhausted: boolean; settled: boolean };

type PrefetchLimit = { threads: number; beforeMs: number | null; goal: number };

function readPrefetchLimit(request: unknown): PrefetchLimit {
  const fallback: PrefetchLimit = { threads: OLDER_PREFETCH_THREADS, beforeMs: null, goal: OLDER_PREFETCH_THREADS };
  if (!request || typeof request !== "object") return fallback;
  const raw = (request as { backfill?: unknown }).backfill;
  if (!raw || typeof raw !== "object") return fallback;
  const threads = (raw as { threads?: unknown }).threads;
  const beforeMs = (raw as { beforeMs?: unknown }).beforeMs;
  const goal = (raw as { goal?: unknown }).goal;
  const cap = typeof threads === "number" && Number.isFinite(threads) && threads > 0 ? Math.floor(threads) : fallback.threads;
  return {
    threads: cap,
    beforeMs: typeof beforeMs === "number" && Number.isFinite(beforeMs) ? beforeMs : null,
    goal: typeof goal === "number" && Number.isFinite(goal) && goal > 0 ? Math.floor(goal) : cap,
  };
}

function listFillName(key: string, labels: { id: string; name: string }[]): string {
  if (key === "q:all") return "All mail";
  if (key === "q:unread") return "Unread";
  if (key === "box:inbox") return "Inbox";
  if (key === "box:archive") return "Archive";
  if (key === "box:sent") return "Sent";
  if (key === "box:drafts") return "Drafts";
  if (key === "box:trash") return "Trash";
  if (key === "box:spam") return "Spam";
  if (key.startsWith("box:tab:")) {
    const tab = key.slice("box:tab:".length);
    return tab ? tab.charAt(0).toUpperCase() + tab.slice(1) : "Inbox";
  }
  if (key.startsWith("label:")) {
    const id = key.slice("label:".length);
    return labels.find((label) => label.id === id)?.name || "Label";
  }
  return "Mail";
}

function oldestPrefixMs(cache: MailCache, key: string): number | null {
  const ids = cache.listPrefixes?.[key];
  if (!ids || ids.length === 0) return null;
  const want = new Set(ids);
  let oldest: number | null = null;
  for (const conversation of cache.conversations) {
    if (!conversation.gmailThreadID || !want.has(conversation.gmailThreadID)) continue;
    const at = Date.parse(conversation.lastMessageAt);
    if (!Number.isFinite(at)) continue;
    if (oldest === null || at < oldest) oldest = at;
  }
  return oldest;
}

const MARK_READ_QUERY =
  /^is:unread(?: (?:-?category:(?:primary|social|promotions|updates|forums)|in:(?:inbox|sent|drafts|spam|trash)|-in:(?:inbox|spam|trash|drafts)|label:(?:Label_[A-Za-z0-9_-]{1,80}|"[^"\\]{1,80}"|[\w][\w/.-]{0,79})))+$/;

const COUNT_LABEL =
  /^(?:INBOX|SENT|DRAFT|SPAM|TRASH|UNREAD|IMPORTANT|CATEGORY_(?:PERSONAL|SOCIAL|PROMOTIONS|UPDATES|FORUMS)|Label_[A-Za-z0-9_-]{1,80})$/;

function isMarkReadQuery(query: string): boolean {
  return query.length <= 160 && MARK_READ_QUERY.test(query);
}

function isCountLabel(id: string): boolean {
  return COUNT_LABEL.test(id);
}

const ESIGN_FROM = "esignature-noreply@google.com";

function loadLabelOutboxRows(): ArchiveIntent[] {
  const stored = mailStore.loadActionPayloads("label") as ArchiveIntent[];
  if (stored.length > 0) return stored;
  const legacy = fileOutboxStorage(() => path.join(userDataDir(), "label-outbox.json"));
  const rows = legacy.load();
  if (rows.length > 0) {
    mailStore.replaceActionPayloads("label", rows);
    legacy.save([]);
    legacy.flush();
  }
  return rows;
}

function loadSendOutboxRows(): import("./types.js").QueuedSendRecord[] {
  const stored = mailStore.loadActionPayloads("send") as import("./types.js").QueuedSendRecord[];
  const legacy = fileSendOutboxStorage(() => path.join(userDataDir(), "send-outbox.json"));
  const rows = legacy.load();
  if (rows.length === 0) return stored;
  // Clear the legacy file whether or not its rows win: left in place, it
  // resurrects already-sent/undone mail the first launch after the SQLite
  // rows drain to empty (the label migration above clears for this reason).
  if (stored.length === 0) mailStore.replaceActionPayloads("send", rows);
  legacy.save([]);
  return stored.length > 0 ? stored : rows;
}

function isEsignConversation(conversation: Conversation): boolean {
  if (conversation.esign) return true;
  if (esignDocumentTitle(conversation.subject)) return true;
  return conversation.participantEmails.some((email) => email.toLowerCase() === ESIGN_FROM);
}

class SyncWorker {
  /** Attachment parts being hashed right now, so reopening a thread never starts the same download twice. */
  private hashing = new Set<string>();
  /** Loaded once, on first use. It used to be parsed at import and again in restore(). */
  private loadedCache: MailCache | null = null;
  private seq = 0;
  private mirror = new MailMirror();
  private lastFlagsKey = "";

  private get cache(): MailCache {
    if (!this.loadedCache) this.loadedCache = this.outbox.reconcile(mailStore.load());
    return this.loadedCache;
  }

  /**
   * Every cache write goes through here, so a read from Gmail that started before an archive landed
   * (incremental sync, peek, paging, search, hydrate, full sync) cannot put INBOX back on a thread
   * whose archive is pending or just confirmed. See labelOutbox.ts.
   */
  private set cache(value: MailCache) {
    this.releaseReadSpamOnNewInbound(value);
    this.loadedCache = this.outbox.reconcile(value);
  }

  /**
   * A reply that arrived after a mark-read / report-spam click releases that
   * intent before reconcile can re-apply it over the new message. Archive and
   * trash already release inside labelOutbox; read/spam did not.
   */
  private releaseReadSpamOnNewInbound(value: MailCache): void {
    for (const intent of this.outbox.all()) {
      if (intent.kind !== "read" && intent.kind !== "spam") continue;
      if (value.account && intent.account && intent.account !== value.account.email) continue;
      const conversation = value.conversations.find((c) => c.gmailThreadID === intent.threadID);
      if (!conversation) continue;
      if (hasNewInbound(intent, conversation, value.messages[conversation.id])) {
        this.outbox.cancel(intent.threadID, intent.kind);
      }
    }
  }
  private signingIn = false;
  private authErrorBeforeSignIn: string | null = null;
  private signInGeneration = 0;
  private authError: string | null = null;
  /** Last completed mail sync's outcome; lastSyncedAt lives on the cache. */
  private readonly syncHealth = new SyncHealthTracker();
  /** lastSyncedAt value the renderer was last sent, so idle successes can refresh it before it looks stale. */
  private lastPushedSyncedAt: number | null = null;
  private syncFraction = 0;
  private syncLabel = "";
  /** True after a push that told the renderer a mail sync is running. */
  private mailSyncingPushed = false;
  /** Calendar fetch and invite backfill, shown under the same syncing indicator once Gmail's pull is done. */
  private readonly backgroundSyncs = new BackgroundSyncs();
  /** Calendar events fetched by the first-sync pipeline, handed to the first Spaces read. */
  private calendarWarm: { at: number; result: Promise<{ events: CalendarEventRow[] } | { error: string; revoked?: boolean }> } | null = null;
  private syncing = false;
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private gmailPush: PushLike | null = null;
  private windowFocused = true;
  private lastFocusPollAt = 0;
  private mailboxChangedThisSync = false;
  private readonly echoes = new WriteEchoes();
  private readonly labelBatcher = new LabelBatcher<PendingLabelWrite>(
    {
      batchModify: (ids, add, remove) =>
        this.batchAccountOK
          ? this.tryClient((client) => client.batchModifyMessages(ids, add, remove))
          : Promise.resolve("The signed-in account changed before this change was sent."),
      modifyThread: (threadID, add, remove) =>
        this.batchAccountOK
          ? this.tryClient((client) => client.modifyThread(threadID, add, remove))
          : Promise.resolve("The signed-in account changed before this change was sent."),
    },
    {
      onWriting: (entries) => {
        const email = tokenStore.load()?.email;
        this.batchAccountOK = entries.every((entry) => !entry.meta.account || entry.meta.account === email);
        for (const entry of entries) {
          // Scoped writes echo only on their messages; a thread-wide echo would
          // swallow an external change on a reply that arrived after the click.
          this.echoes.note([entry.threadID], entry.add, entry.remove, Date.now(), entry.messageIDs ?? undefined);
        }
      },
      onFailed: (entries, message) => {
        // Durable intents are not dropped on a batcher failure: offline (or a
        // 401, a quota pause) replays through the outbox runner for every
        // group, and a permanent refusal rolls back when the runner gives up.
        const rollback: typeof entries = [];
        let replay = false;
        for (const entry of entries) {
          if (entry.meta.intentSeq === undefined || !entry.meta.intentKind) {
            rollback.push(entry);
            continue;
          }
          const live = this.outbox.get(entry.threadID, entry.meta.intentKind);
          if (entry.meta.account && entry.meta.account !== tokenStore.load()?.email) {
            if (live && live.seq === entry.meta.intentSeq) this.outbox.dropped(entry.threadID, live.seq);
            continue;
          }
          if (live) this.outbox.release(live);
          replay = true;
        }
        if (rollback.length > 0) this.rollBackLabelWrites(rollback, message);
        if (replay) this.kickOutbox();
      },
      onSucceeded: (entries) => {
        let replay = false;
        for (const entry of entries) {
          if (entry.meta.intentSeq === undefined || !entry.meta.intentKind) continue;
          const live = this.outbox.get(entry.threadID, entry.meta.intentKind);
          if (!live) continue;
          const owed: LabelDelta = { add: live.add ?? [], remove: live.remove ?? [] };
          const covers =
            (live.kind !== "labels" && live.kind !== "category") ||
            deltaCovers({ add: entry.add, remove: entry.remove }, owed);
          if (live.seq !== entry.meta.intentSeq || !covers) {
            // A newer edit merged into this intent while the write was in
            // flight; this success does not cover it. Release and replay.
            this.outbox.release(live);
            replay = true;
          } else {
            this.outbox.succeeded(entry.threadID, live.seq);
          }
        }
        if (replay) this.kickOutbox();
        else this.scheduleOutbox();
      },
    },
  );
  /** Archive and Unarchive intents: on SQLite the moment they are made, retried until Gmail has them. */
  private readonly outboxStorage = sqliteLabelOutboxStorage({
    load: () => loadLabelOutboxRows(),
    save: (rows) => mailStore.replaceActionPayloads("label", rows),
  });
  /** Undo-send jobs, persisted in SQLite before the renderer clears the draft. */
  private readonly sendOutbox = new SendOutbox(
    sqliteSendOutboxStorage({
      load: () => loadSendOutboxRows(),
      save: (rows) => mailStore.replaceActionPayloads("send", rows),
    }),
    {
      send: (payload) => this.sendMail(payload),
      onResult: (event) => broadcastToWindows("z8l:send-result", event),
      // Local-only aggregate counters for Stats for nerds. Never uploaded.
      onStats: (event) => {
        const dir = userDataDir();
        if (event.kind === "enqueued") recordNerdEvent(dir, "send_enqueued");
        else if (event.kind === "undone") recordNerdEvent(dir, "send_undone");
        else if (event.kind === "failed") recordNerdEvent(dir, "send_failed");
        else if (event.kind === "offline") recordNerdEvent(dir, "send_offline");
        else if (event.kind === "sent") {
          recordNerdEvent(dir, "send_sent");
          recordNerdLatency(dir, "send_buffer_ms", event.bufferMs);
          recordNerdLatency(dir, "send_transport_ms", event.transportMs);
        }
      },
    },
  );
  /** Draft-delete intents, persisted before any link is forgotten, retried
   *  with backoff until Gmail confirms. See draftDeleteOutbox.ts. */
  private readonly draftDeleteOutbox = new DraftDeleteOutbox(
    {
      load: () => mailStore.loadActionPayloads("draftDelete") as DraftDeleteIntent[],
      save: (rows) => mailStore.replaceActionPayloads("draftDelete", rows),
    },
    {
      deleteDraft: (intent) => this.runDraftDelete(intent),
      log: (line) => console.log(line),
    },
  );
  private readonly outbox = new LabelOutbox(this.outboxStorage, realClock, notifyIntentEnqueued);
  private readonly outboxRunner = new OutboxRunner(this.outbox, {
    clock: realClock,
    send: (intent, attempt) => this.sendIntent(intent, attempt.forceRefresh),
    onGaveUp: (intent, message) => this.rollBackIntent(intent, message),
  });
  private outboxTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncGate = new SyncFixResyncGate();
  /** Bumped on sign-out and account switch; stale closures must not write into the new mailbox. */
  private accountGen = 0;
  /** Sync generation of the async context, for watchdog-abandoned ingest refusal. */
  private readonly syncContext = new AsyncLocalStorage<number>();
  private readonly syncQueue = new SyncFixQueue(
    (request, gen) => this.syncContext.run(gen, () => this.runQueuedSync(request, gen)),
    {
      watchdogMs: (request) => (request.kind === "full" || request.userVisible ? 10 * 60_000 : 5 * 60_000),
      onWatchdog: (request) => {
        console.log(`[z8l] sync watchdog: abandoning ${request.kind} sync that outlived its deadline`);
        this.syncing = false;
        this.syncFraction = 0;
        this.syncLabel = "";
        this.recordFailure(new Error("Sync timed out and was restarted. Mail may be stale until the next sync."), true);
        this.pushProgress();
        this.push();
        this.mailSyncingPushed = false;
      },
    },
  );
  /** Label-count generation: a refresh that started before a local shift must not clobber it. */
  private countGen = 0;
  /** When each Gmail message was first seen locally, for the ingest freshness guard. */
  private readonly messageFirstSeenAt = new Map<string, number>();
  /** Persisted parked-thread requirements (see syncFixGate). Loaded lazily per account. */
  private pendingState: SyncFixPendingState | null = null;
  /** Batcher account gate, set by onWriting for the batch about to be sent. */
  private batchAccountOK = true;
  private hydrating = new HydrateFlights();
  private threadPrefetch = createThreadPrefetchQueue({
    isWarm: (id) => !this.threadNeedsPrefetch(id),
    hydrate: (id) => this.hydrateThread(id, Priority.background),
  });
  private olderFlight = new Map<string, Promise<OlderPageResult>>();
  /** The list being filled in the background. A newer sidebar view replaces it. */
  private prefetchRequest: unknown = null;
  private prefetchGen = 0;
  private prefetchTail: Promise<void> = Promise.resolve();
  /** Space history or a share body fetch. The sidebar list fill waits while this is in the future. */
  private spaceBusyUntil = 0;
  /** Threads on hand versus the prefetch cap. Null when that fill is not running. */
  private listFill: ListFill | null = null;
  /** Cap and date of the fill `listFill` belongs to. A new target may start the bar over. */
  private listFillTarget = "";
  /** Threads opened this session. Their bodies are kept on disk until the next launch. */
  private bodyKeep = new Set<string>();
  /** The open thread and a few neighbors. Everyone else stays in SQLite. */
  private readonly memoryHot = new Set<string>();
  /** Thread bodies whose disk write is still in flight. */
  private readonly spillingThreads = new Set<string>();
  private prefetchLimit: { threads: number; beforeMs: number | null; goal: number } = {
    threads: OLDER_PREFETCH_THREADS,
    beforeMs: null,
    goal: OLDER_PREFETCH_THREADS,
  };
  private bodyCullTimer: ReturnType<typeof setTimeout> | null = null;
  private storagePruneTimer: ReturnType<typeof setTimeout> | null = null;
  private storagePruneRunning = false;
  /** One background pass that fills signature threads so the list pie stays current. */
  private esignWarming = false;
  private searchGen = new Map<string, number>();
  /** Newest command-bar file search. An older one that finishes later reports `stale` and adds nothing. */
  private fileSearchGen = 0;
  /** Threads this session already fetched with part names, so a repeat search does not fetch them again. */
  private readonly fileDetailThreads = new Set<string>();
  private photosRefreshing = false;
  private photosQueued = false;
  private sendAsFetchedAt = 0;
  private sendAsAccount = "";
  private labelsFetchedAt = 0;
  /** User labels deleted this session. An in-flight labels.list must not put them back. */
  private readonly deletedLabelIDs = new Set<string>();
  /** Renames Gmail has not listed yet. Expire so external renames are never masked forever. */
  private readonly pendingRenames = new Map<string, PendingLabelEdit<string>>();
  /** Colors Gmail has not listed yet. Same expiry rule as renames. */
  private readonly pendingColors = new Map<string, PendingLabelEdit<GmailLabelColor | null>>();
  /** Creates a list in flight would miss. Kept until listed, deleted, or expired. */
  private pendingCreated: PendingCreatedLabel[] = [];
  private peekedAt = 0;
  /**
   * Periodic reconciliation state, in-memory only. Null lastReconcileAt =
   * not yet this launch (see reconcileDue for when the first pass runs;
   * a full sync stamps it). recentlyReconciled suppresses re-queueing a
   * candidate whose disagreement does not converge on re-fetch.
   */
  private lastReconcileAt: number | null = null;
  private reconcileLaunchedAt = Date.now();
  private readonly recentlyReconciled = new Map<string, number>();
  private sentHeadAt = 0;
  /** Short Sent reads of one message. Past the cap we stop asking Gmail for that id. */
  private sentGapTries = new Map<string, number>();
  private quotaQuietUntil = 0;
  private quotaStrikes = 0;
  private quotaLogged = false;
  private quotaResumeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Called after every push that changed the mailbox, so a waiting banner click can open. */
  private mailboxListeners = new Set<() => void>();
  /** Opt-in usage statistics: genuinely new incoming messages per applied history delta. */
  onReceivedMail: ((count: number) => void) | null = null;
  /** Opt-in usage statistics: one per message Gmail accepted, any send path. */
  onEmailSent: (() => void) | null = null;
  /** First Google account on this Mac. The welcome window can grow into the mailbox. */
  onGoogleConnected: (() => void) | null = null;
  /** Calendar invites: detection at sync, the background scanner, Calendar RSVP state. */
  private inviteSyncInstance: InviteSync | null = null;

  private get uiPreview(): boolean {
    return uiPreviewConfig.isEnabled();
  }

  /**
   * Somebody is signed in, so the window shows their mail and Gmail work runs. This is the only mode there
   * is: nobody signed in means an empty mailbox and the signed-out screen, never sample data.
   */
  private get live(): boolean {
    return !this.uiPreview && tokenStore.load() !== null;
  }

  /** A sync is running and this account has never finished one (history id lands when the full pull ends). */
  private get firstSync(): boolean {
    return this.syncLabel !== "" && !this.cache.historyID;
  }

  /** Parked-thread requirements for the signed-in account, persisted in SQLite. */
  private ensurePendingState(email?: string): SyncFixPendingState {
    const account = (email ?? tokenStore.load()?.email ?? this.cache.account?.email ?? "").toLowerCase();
    if (this.pendingState && this.pendingState.account === account) return this.pendingState;
    this.pendingState = parseSyncFixPending(mailStore.loadActionPayloads("syncFixPending"), account);
    return this.pendingState;
  }

  private savePendingState(): void {
    if (!this.pendingState) return;
    mailStore.replaceActionPayloads("syncFixPending", serializeSyncFixPending(this.pendingState));
  }

  private pendingRequiredMap(): Map<string, string[]> {
    const state = this.ensurePendingState();
    return new Map(
      [...state.rows.values()].filter((row) => row.required.length > 0).map((row) => [row.threadID, [...row.required]]),
    );
  }

  /** Park threads a partial fetch could not return, so a later poll retries them. */
  private parkFailed(mail: { failedThreadIDs?: string[] } | null | undefined): void {
    if (mail?.failedThreadIDs?.length) this.rememberPending(mail.failedThreadIDs);
  }

  /** Surface an auth failure in the UI instead of leaving stale mail looking current. */
  private noteAuthError(error: unknown): boolean {
    const root = error instanceof GmailPartialFetchError ? error.failure : error;
    const auth =
      root instanceof GoogleAuthError ||
      (root instanceof GmailAPIError && (root.isUnauthorized || (root.status === 403 && !root.isQuotaExceeded)));
    if (!auth) return false;
    // During a reconnect the old token keeps failing in the background; those
    // failures must not resurrect the error card the sign-in is fixing.
    if (this.signingIn) return true;
    if (this.authError !== messageOf(root)) {
      this.authError = messageOf(root);
      this.push();
    }
    return true;
  }

  /**
   * Drop the whole local mailbox and cancel in-flight work's right to write
   * into it. Sign-out and an account switch both go through here; the caller
   * owns the token. Queued label/send intents belong to the old account and
   * must never replay as the new one.
   */
  private clearMailbox(): void {
    this.accountGen += 1;
    this.stopLive();
    // Draft-delete intents are account-scoped and content-free (ids only):
    // they survive sign-out/switch and wait for their account, instead of
    // letting a cleared draft resurrect on the next sign-in.
    const draftDeletes = this.draftDeleteOutbox.list();
    mailStore.clear();
    if (draftDeletes.length > 0) mailStore.replaceActionPayloads("draftDelete", draftDeletes);
    this.outbox.clear();
    this.sendOutbox.clear();
    this.pendingState = null;
    mailStore.replaceActionPayloads("syncFixPending", []);
    this.cache = emptyMail();
    this.authError = null;
    this.syncHealth.reset();
    this.lastPushedSyncedAt = null;
    this.clearQuotaBackoff();
    this.syncFraction = 0;
    this.syncLabel = "";
    this.syncing = false;
    this.backgroundSyncs.clear();
    this.calendarWarm = null;
    this.peekedAt = 0;
    this.lastReconcileAt = null;
    this.reconcileLaunchedAt = Date.now();
    this.recentlyReconciled.clear();
    this.sentHeadAt = 0;
    this.sentGapTries.clear();
    this.deletedLabelIDs.clear();
    this.pendingRenames.clear();
    this.pendingColors.clear();
    this.pendingCreated = [];
    this.labelsFetchedAt = 0;
    this.sendAsFetchedAt = 0;
    this.sendAsAccount = "";
    this.searchGen.clear();
    this.fileDetailThreads.clear();
    this.bodyKeep.clear();
    this.memoryHot.clear();
    this.messageFirstSeenAt.clear();
    this.olderFlight.clear();
    this.prefetchRequest = null;
    this.prefetchGen += 1;
    this.listFill = null;
    this.countGen += 1;
    this.resyncGate.reset();
  }

  restore(): void {
    if (this.uiPreview) {
      this.stopLive();
      this.syncFraction = 0;
      this.syncLabel = "";
      this.authError = null;
      this.syncHealth.reset();
      return;
    }
    // Load the saved mailbox from SQLite before the window asks for it.
    // Auth refresh and Gmail stay off this path.
    void this.cache;
    this.restoreQuotaBackoff();
    const session = tokenStore.load();
    if (!session) {
      this.deferRestoreWork();
      return;
    }
    // A token swapped under an old mailbox (grant flow, another install)
    // must not sync the new account into the old account's threads.
    if (
      mailboxBelongsToOtherAccount(
        this.cache.account?.email,
        this.cache.conversations.map((c) => c.accountID),
        session.email,
      )
    ) {
      console.log(`[z8l] mailbox belongs to another account; clearing before syncing ${session.email}`);
      this.clearMailbox();
    }
    this.ensurePendingState(session.email);
    if (!this.cache.account) {
      this.cache.account = accountFromProfile(session.email, session.name);
    }
    this.ensureAccountPerson(session);
    this.hydratePhotos();
    this.persist();
    // Archives that were still waiting for Gmail when the app last quit go out now.
    this.kickOutbox();
    // Sends queued in the undo window when the app last quit/crashed complete
    // now; one caught mid-send becomes a failed record for draft restore.
    this.sendOutbox.recover();
    if (this.inQuotaBackoff()) {
      this.sweepQuotaBackoff(false);
    } else {
      void this.queueSync(
        "automatic",
        Boolean(!this.cache.historyID || this.cache.conversations.length === 0),
      ).then((ok) => {
        if (ok) void this.refreshPhotos();
      });
    }
    this.startLive();
    this.deferRestoreWork();
  }

  private restoreWorkStarted = false;

  private deferRestoreWork(): void {
    if (this.restoreWorkStarted) return;
    this.restoreWorkStarted = true;
    setImmediate(() => this.finishRestore());
  }

  private finishRestore(): void {
    this.migrateInlineImages();
    this.applyBodyCull();
    this.scheduleBodyCull();
    void this.runStoragePrune();
    this.scheduleStoragePrune();
    if (tokenStore.load()) this.warmEsignThreads();
  }

  /** Full snapshot. Resets the delta baseline, so the next push is relative to this one. */
  bootstrap(): Bootstrap {
    this.sweepQuotaBackoff(false);
    const flags = this.flags();
    const live = flags.google !== null;
    this.mirror.reset(live ? this.cache : EMPTY_CACHE);
    this.lastFlagsKey = JSON.stringify(flags);
    this.lastPushedSyncedAt = flags.lastSyncedAt ?? null;
    return {
      ...flags,
      seq: ++this.seq,
      account: live ? this.cache.account : null,
      people: live ? this.cache.people : {},
      conversations: live ? this.cache.conversations : [],
      messages: live ? this.cache.messages : {},
      gmailLabels: live ? this.cache.gmailLabels : [],
    };
  }

  private flags(): BootstrapFlags {
    const uiPreview = this.uiPreview;
    const session = uiPreview ? null : tokenStore.load();
    return {
      uiPreview,
      oauthConfigured: uiPreview ? false : googleConfig.isConfigured(),
      scheduleConfigured: uiPreview ? false : googleConfig.isConfigured() && scheduleConfig.isConfigured(),
      electron: true,
      google: session
        ? { email: session.email, displayName: session.name, pictureURL: session.pictureURL }
        : null,
      signingIn: uiPreview ? false : this.signingIn,
      authError: uiPreview ? null : this.authError,
      syncFraction: uiPreview ? 0 : this.indicator().fraction,
      syncLabel: uiPreview ? "" : this.indicator().label,
      syncHealth: uiPreview ? { ...UNKNOWN_SYNC_HEALTH } : this.syncHealth.snapshot(),
      lastSyncedAt: uiPreview || !session ? null : this.cache.lastSyncedAt,
      mailSyncing: uiPreview ? false : this.syncing,
      firstSync: uiPreview ? false : this.firstSync,
      mailDbRecovered: uiPreview ? false : mailStore.recoveredFromCorruption(),
      accountUnread: uiPreview ? null : (this.cache.accountUnread ?? null),
      labelCounts: uiPreview ? null : (this.cache.labelCounts ?? null),
      listPrefixes: uiPreview ? {} : (this.cache.listPrefixes ?? {}),
      listFill: uiPreview ? null : this.listFill,
      account: session ? this.cache.account : null,
    };
  }

  async signIn(): Promise<Bootstrap> {
    if (this.uiPreview) {
      this.authError = "UI preview mode — Google sign-in is disabled.";
      this.signingIn = false;
      this.push();
      return this.bootstrap();
    }
    this.authErrorBeforeSignIn = this.authError;
    this.authError = null;
    this.signingIn = true;
    const generation = this.signInGeneration;
    const firstConnect = tokenStore.load() == null;
    this.push();
    const previousEmail = tokenStore.load()?.email;
    try {
      const session = await signInWithGoogle();
      if (generation !== this.signInGeneration) {
        this.signingIn = false;
        return this.bootstrap();
      }
      if (
        (previousEmail && previousEmail.toLowerCase() !== session.email.toLowerCase()) ||
        mailboxBelongsToOtherAccount(
          this.cache.account?.email,
          this.cache.conversations.map((c) => c.accountID),
          session.email,
        )
      ) {
        console.log(`[z8l] account switch to ${session.email}; clearing the previous mailbox`);
        this.clearMailbox();
      }
      this.ensurePendingState(session.email);
      this.cache.account = accountFromProfile(session.email, session.name);
      this.ensureAccountPerson(session);
      this.persist();
      this.signingIn = false;
      // Re-auth succeeded: the expired-sign-in error is done now, not when
      // the first full sync finishes. Background failures against the old
      // token may have re-set it while the browser prompt was open.
      this.authError = null;
      this.authErrorBeforeSignIn = null;
      if (firstConnect) this.onGoogleConnected?.();
      // The token is saved, so the window now shows this account. Say "Syncing…" from this push on,
      // before the queued sync starts.
      this.syncFraction = 0.02;
      this.syncLabel = `Syncing ${session.email}…`;
      this.push();
      this.pushProgress();
      void this.refreshPhotos();
      const synced = await this.firstSyncPipeline();
      // Live updates (relay push, or the fallback poll) run even when the first sync failed,
      // so mail arrives on its own once Gmail answers again.
      this.startLive();
      if (!synced && !this.authError) {
        // The list's error state with Retry. Without it a failed first sync is a silent empty inbox.
        this.authError = "Couldn’t load your mail. Check your connection and try again.";
      }
    } catch (error) {
      this.signingIn = false;
      if (isCanceled(error)) {
        // Abandoned reconnect: back to the error card, not a clean slate.
        if (tokenStore.load()) this.authError = this.authErrorBeforeSignIn;
        this.push();
        return this.bootstrap();
      }
      this.authError = messageOf(error);
      this.push();
    }
    return this.bootstrap();
  }

  /**
   * A brand-new Google connection: Gmail's full pull, the Calendar fetch, local search indexing and
   * invite detection all start now, side by side, instead of one after another. Gmail's pull is
   * awaited (sign-in returns when the mail is there); the Calendar fetch and the invite backfill
   * keep the shared syncing indicator up until they settle. SQLite stays consistent because every
   * write goes through this worker's single connection (the search process only reads, in WAL).
   */
  private async firstSyncPipeline(): Promise<boolean> {
    // Indexing: the search process starts for this account on the mailbox signal, before any mail lands.
    this.notifyMailbox();
    const calendar = this.warmCalendar();
    // Invites: the backfill's sweep and scans run while Gmail pulls; hits land on threads as they arrive.
    const invites = this.invites.needsBackfill() ? this.invites.backfill() : this.invites.sweep(true);
    const background = Promise.allSettled([calendar, invites]).then((results) => {
      for (const r of results) if (r.status === "rejected") console.log("[z8l] first sync task failed:", messageOf(r.reason));
    });
    const synced = await this.queueSync("full", true);
    // After the pull, threads that arrived meanwhile get any invite the scans stored (and RSVP state).
    void background.then(() => this.invites.refreshRsvps(true)).catch(() => undefined);
    return synced;
  }

  /** Fetch Calendar events in the background (when granted) under the shared indicator; Spaces reads them first. */
  private warmCalendar(): Promise<void> {
    if (!this.live || !calendarGranted(tokenStore.load()?.scopes)) return Promise.resolve();
    this.setBackgroundSync("calendar", { label: "Syncing calendar…", done: 0, total: 1 });
    const result = this.loadCalendarEvents().catch((error: unknown) => ({ error: messageOf(error) }));
    this.calendarWarm = { at: Date.now(), result };
    return result.then(
      (r) => {
        if ("error" in r) this.calendarWarm = null;
        this.setBackgroundSync("calendar", null);
      },
      () => this.setBackgroundSync("calendar", null),
    );
  }

  private notifyMailbox(): void {
    for (const listener of this.mailboxListeners) {
      try {
        listener();
      } catch (error) {
        console.log("[z8l] mailbox listener failed:", messageOf(error));
      }
    }
  }

  cancelSignIn(): void {
    this.signInGeneration += 1;
    cancelGoogleSignIn();
    this.signingIn = false;
    if (this.authError && /canceled|cancelled/i.test(this.authError)) this.authError = null;
    if (!this.authError && tokenStore.load()) this.authError = this.authErrorBeforeSignIn;
    // Always send a snapshot. A no-op push would leave the welcome screen stuck on Waiting.
    broadcastToWindows("z8l:snapshot", this.bootstrap());
  }

  signOut(): Bootstrap {
    const session = tokenStore.load();
    // Token first, so in-flight Gmail work fails instead of landing after the clear.
    if (session) tokenStore.delete(session.email);
    this.clearMailbox();
    this.push();
    return this.bootstrap();
  }

  async resync(): Promise<void> {
    if (this.uiPreview) return;
    this.authError = null;
    this.clearQuotaBackoff();
    if (this.syncing) {
      this.syncFraction = Math.max(this.syncFraction, 0.02);
      this.syncLabel = this.syncLabel || "Resync queued…";
      this.pushProgress();
      this.push();
    }
    await this.queueSync("full", true);
    broadcastToWindows("z8l:snapshot", this.bootstrap());
  }

  /** New mail since the last history cursor. Does not rebuild the recent mailbox. */
  async checkMail(): Promise<void> {
    if (this.uiPreview) return;
    this.authError = null;
    await this.queueSync("automatic", true);
  }

  /** One piece of a manual sync: mail, labels, drafts, or unread counts. */
  async syncPart(raw: unknown): Promise<void> {
    if (this.uiPreview) return;
    const part = syncPartOf(raw);
    if (!part) return;
    this.authError = null;
    if (part === "all") {
      await this.queueSync("automatic", true);
      return;
    }
    await this.syncQueue.enqueue({ kind: "automatic", userVisible: true, part });
    broadcastToWindows("z8l:snapshot", this.bootstrap());
  }

  async persistFork(payload: PersistForkPayload): Promise<void> {
    const next = applyPersistFork(this.cache, payload);
    this.cache = { ...this.cache, conversations: next.conversations, messages: next.messages };
    this.persist();
    this.push();
  }

  async persistUnfork(payload: PersistUnforkPayload): Promise<void> {
    const next = applyPersistUnfork(this.cache, payload);
    this.cache = { ...this.cache, conversations: next.conversations, messages: next.messages };
    this.persist();
    this.push();
  }

  async renameConversation(conversationID: string, localTitle: string | null): Promise<void> {
    this.cache = patchConversation(this.cache, conversationID, { localTitle });
    this.persist();
    this.push();
  }

  async setSpam(conversationID: string, spam: boolean): Promise<void> {
    this.cancelIntentFor(conversationID, spam ? "spam" : "unspam");
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    const undoFields = this.undoConversationPatch(conversationID, {
      mailbox: spam ? "spam" : "inbox",
      inboxTab: spam ? null : (conversation?.inboxTab ?? "primary"),
    });
    const undoCount = conversation
      ? this.countChange(conversation, {
          ...countSnap(conversation),
          mailbox: spam ? "spam" : "inbox",
          inboxTab: spam ? null : (conversation.inboxTab ?? "primary"),
        })
      : () => {};
    const undo = () => {
      undoFields();
      undoCount();
    };
    this.cache = patchConversation(this.cache, conversationID, {
      mailbox: spam ? "spam" : "inbox",
      inboxTab: spam ? null : (conversation?.inboxTab ?? "primary"),
    });
    this.admitConversation(conversationID);
    this.persist();
    this.push();
    if (conversation?.forkParentID) return;
    const prevMailbox = conversation
      ? { mailbox: conversation.mailbox, inboxTab: conversation.inboxTab }
      : undefined;
    if (spam) await this.modify("setSpam", conversationID, ["SPAM"], ["INBOX"], undo, prevMailbox);
    else await this.modify("unspam", conversationID, ["INBOX"], ["SPAM"], undo, prevMailbox);
  }

  async deleteMessage(conversationID: string, messageID: string): Promise<void> {
    if (isLocalComposeDraftID(conversationID)) {
      console.warn("[z8l] deleteMessage got a local compose draft; the renderer owns those:", conversationID);
      return;
    }
    const target = this.messagesOf(conversationID).find((message) => message.id === messageID);
    if (target?.isDraft && target.gmailMessageID) {
      // Gmail drafts only go away through drafts.delete. Dropping it locally (or trashing the thread) brings it back.
      await this.deleteDrafts(conversationID, [messageID]);
      return;
    }
    const remaining = this.messagesOf(conversationID).filter((message) => message.id !== messageID);
    if (remaining.length === 0) {
      await this.trash(conversationID);
      return;
    }
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    const last = remaining.at(-1);
    const unread = remaining.some((message) => message.unread && !message.fromSelf && !message.isDraft);
    const undoCount =
      conversation && conversation.unread !== unread
        ? this.countChange(conversation, { ...countSnap(conversation), unread })
        : () => {};
    const gen = this.accountGen;
    this.cache = {
      ...this.cache,
      messages: { ...this.cache.messages, [conversationID]: remaining },
      conversations: this.cache.conversations.map((c) =>
        c.id === conversationID && last ? { ...c, lastMessageAt: last.sentAt, unread } : c,
      ),
    };
    this.stampFace(conversationID, remaining);
    this.persist();
    this.push();
    // The message must actually leave Gmail, or the next sync resurrects it.
    // A purely local message (optimistic send, fork copy) has nothing to trash.
    if (!target?.gmailMessageID || conversation?.forkParentID || !this.live) return;
    const gmailMessageID = target.gmailMessageID;
    const threadID = conversation?.gmailThreadID;
    await this.labelBatcher.drain();
    if (threadID) this.echoes.note([threadID], ["TRASH"], ["INBOX"], Date.now(), [gmailMessageID]);
    await this.writeToGmail("trash", conversationID, () => {
      if (gen !== this.accountGen) return;
      const current = this.messagesOf(conversationID);
      if (current.some((message) => message.id === messageID)) return;
      const restored = [...current, target].sort(
        (a, b) => (Date.parse(a.sentAt) || 0) - (Date.parse(b.sentAt) || 0) || a.id.localeCompare(b.id),
      );
      this.cache = { ...this.cache, messages: { ...this.cache.messages, [conversationID]: restored } };
      this.stampFace(conversationID, restored);
      undoCount();
    }, (client) => trashGmailMessage(client, gmailMessageID));
  }

  /** A forwarded Gmail file has an id, not bytes. Fetch it before the RFC message is built. */
  private async bytesForOutgoing(files: SendMailAttachment[]): Promise<SendMailAttachment[]> {
    const ready: SendMailAttachment[] = [];
    for (const file of files) {
      if (file.dataURL || file.fileURL) {
        ready.push(file);
        continue;
      }
      if (!file.gmailMessageID || !file.gmailAttachmentID) continue;
      const fetched = await this.fetchAttachment({
        gmailMessageID: file.gmailMessageID,
        gmailAttachmentID: file.gmailAttachmentID,
        filename: file.filename,
      });
      if (!fetched?.dataURL) throw new Error(`Could not read “${file.filename}” for sending.`);
      ready.push({ filename: file.filename, mimeType: fetched.mimeType || file.mimeType, dataURL: fetched.dataURL });
    }
    return ready;
  }

  /** A send-as alias is only honored when Gmail lists it for this account. */
  private resolveFromEmail(requested: string | undefined): { name: string; email: string } {
    const account = this.cache.account!;
    const wanted = requested?.trim().toLowerCase();
    if (!wanted || wanted === account.email.toLowerCase()) {
      return { name: account.displayName, email: account.email };
    }
    const aliases = new Set((account.selfEmails ?? []).map((e) => e.trim().toLowerCase()));
    if (!aliases.has(wanted)) throw new Error(`${wanted} is not a verified send-as address on this account.`);
    return { name: account.displayName, email: wanted };
  }

  async sendMail(payload: SendMailPayload): Promise<SendMailResult> {
    if (!this.live) {
      // Never fake success here: the outbox would delete the record and the
      // renderer would show Sent for mail that never left. Throwing makes
      // it a definite failure, so the draft comes back instead.
      throw new Error("Not signed in to Gmail.");
    }
    sendLog("transport.start", { id: payload.optimisticMessage.id, kind: payload.kind });
    const account = this.cache.account;
    const sessionEmail = tokenStore.load()?.email;
    if (!sessionEmail || !account) {
      throw new Error("Not signed in to Gmail.");
    }
    // A queued send belongs to the account that queued it, never the next one.
    const tagged = (payload as SendMailPayload & { syncFixAccount?: string }).syncFixAccount;
    if (tagged && tagged.toLowerCase() !== sessionEmail.toLowerCase()) {
      throw new Error("This message was queued under a different account, so it was not sent.");
    }
    const gen = this.accountGen;

    this.stageOptimistic(payload);
    this.persist();

    const { to, cc, bcc } = exclusiveRecipientLanes(payload.to, payload.cc, payload.bcc);
    if (to.length === 0) {
      this.dropOptimistic(payload);
      this.persist();
      this.push();
      throw new Error("Add at least one recipient.");
    }

    try {
      const attachments = loadOutgoingAttachments(await this.bytesForOutgoing(payload.attachments ?? []));
      const text = payload.text === "" ? " " : payload.text;
      const html = payload.html?.trim() ? payload.html : undefined;
      const from = this.resolveFromEmail(payload.fromEmail);
      const rfc822 = buildRfc822({
        fromName: from.name,
        fromEmail: from.email,
        to,
        cc,
        bcc,
        subject: payload.kind === "reply" ? replySubject(payload.subject) : payload.subject,
        body: text,
        htmlBody: html,
        attachments,
        inReplyTo: payload.inReplyTo,
        references: payload.references,
      });
      if (gen !== this.accountGen || tokenStore.load()?.email.toLowerCase() !== account.email.toLowerCase()) {
        throw new Error("The signed-in account changed before this message was sent.");
      }
      const gmailT0 = performance.now();
      const sent = await this.withSendClient((client) => client.sendMessage(rfc822, payload.threadId));
      sendLog("transport.gmail-accepted", {
        id: payload.optimisticMessage.id,
        durMs: (performance.now() - gmailT0).toFixed(1),
      });
      // Count here, not in the send-mail IPC handler: normal sends go
      // through the durable undo queue and never touch that handler.
      try { this.onEmailSent?.(); } catch { /* statistics must never break sending */ }
      const threadId = sent.threadId || payload.threadId || sent.id;
      console.log(`[z8l] sent ${sent.id} thread ${threadId}`);
      // Gmail has accepted: the send is settled. Discarding the Gmail draft
      // and ingesting the sent thread (which retries for seconds when Gmail
      // is slow to surface the message) run in the background, so the
      // outbox result — and the renderer's Sent state — never waits on
      // them. The optimistic row stays on screen, stamped with the real
      // thread id, until the ingest swaps in Gmail's copy.
      if (payload.kind === "new") {
        this.cache = {
          ...this.cache,
          conversations: this.cache.conversations.map((item) =>
            item.id === payload.optimisticConversationID ? { ...item, gmailThreadID: threadId } : item,
          ),
        };
      }
      this.persist();
      this.push();
      sendLog("transport.settled", { id: payload.optimisticMessage.id });
      void this.finishSentIngest(payload, account.email, threadId, sent.id, gen);
      return { conversationID: payload.optimisticConversationID };
    } catch (error) {
      this.dropOptimistic(payload);
      this.persist();
      this.push();
      console.log("[z8l] send failed:", messageOf(error));
      throw error;
    }
  }

  /**
   * Post-accept cleanup, off the send's critical path: delete the Gmail
   * draft copy and ingest Gmail's version of the thread, then swap out the
   * optimistic row. Failure here never un-sends anything — the optimistic
   * row (already stamped with the thread id) stays until a later sync
   * reconciles it, and ingestSentThread remembers the thread as pending.
   */
  private async finishSentIngest(
    payload: SendMailPayload,
    email: string,
    threadId: string,
    sentID: string,
    gen: number,
  ): Promise<void> {
    const t0 = performance.now();
    this.discardSentDraft(payload);
    let refreshed: { conversationID?: string; confirmed: boolean } = { confirmed: false };
    try {
      refreshed = await this.ingestSentThread(email, threadId, sentID);
    } catch (error) {
      console.log("[z8l] sent, but refresh failed:", messageOf(error));
    }
    sendLog("transport.ingest-done", {
      id: payload.optimisticMessage.id,
      confirmed: refreshed.confirmed,
      durMs: (performance.now() - t0).toFixed(1),
    });
    if (gen !== this.accountGen) return;
    const ingestedID = refreshed.conversationID;
    if (!ingestedID || !refreshed.confirmed) return;
    this.stampForwardLink(payload, ingestedID);
    this.carryOptimisticLabels(payload, ingestedID);
    this.dropOptimistic(payload);
    this.persist();
    const stayInParent = Boolean(payload.kind === "new" && payload.conversation?.forwardParentID);
    this.push(stayInParent ? undefined : ingestedID);
  }

  /**
   * Queue an undo-send durably. Returns only once the record is fsynced, so
   * the renderer clears the draft after this resolves, never before.
   */
  queueSend(payload: SendMailPayload, delayMs: number): { id: string; deadline: number } {
    if (!this.live) throw new Error("Not signed in to Gmail.");
    const email = tokenStore.load()?.email ?? this.cache.account?.email;
    if (email) {
      (payload as SendMailPayload & { syncFixAccount?: string }).syncFixAccount = email;
    }
    sendLog("ipc.queue-send", { id: payload.optimisticMessage.id, delayMs });
    const record = this.sendOutbox.enqueue(payload, delayMs);
    return { id: record.id, deadline: record.deadline };
  }

  /** Undo a queued send. False when it already left. */
  cancelQueuedSend(id: string): boolean {
    return this.sendOutbox.cancel(id);
  }

  listQueuedSends() {
    return this.sendOutbox.list();
  }

  /** Failed queued sends awaiting draft restore in the renderer. */
  listFailedSends() {
    return this.sendOutbox.failed();
  }

  ackFailedSend(id: string): void {
    this.sendOutbox.ack(id);
  }

  /** Quit flush: queued sends go out now instead of dying with the undo timer. */
  async flushQueuedSends(): Promise<void> {
    if (!this.live) return;
    sendLog("ipc.flush-queued-sends");
    await this.sendOutbox.flushAll();
  }

  /** Save the composer text as a Gmail draft. A reply uses the same thread. */
  async upsertGmailDraft(input: GmailDraftSave): Promise<{ draftId: string; gmailMessageID: string }> {
    if (this.uiPreview) throw new Error("UI preview does not write to Gmail.");
    const account = this.cache.account;
    if (!tokenStore.load() || !account) throw new Error("Not signed in to Gmail.");
    const to = uniquedEmails(input.to ?? []);
    const cc = uniquedEmails(input.cc ?? []);
    const bcc = uniquedEmails(input.bcc ?? []);
    const attachments = loadOutgoingAttachments(await this.bytesForOutgoing(input.attachments ?? []));
    if (
      !gmailDraftPayloadHasUserContent(
        { text: input.text, html: input.html, attachments: input.attachments },
        input.signatureTexts ?? [],
      )
    ) {
      const existing = input.draftId?.trim();
      if (existing) this.enqueueDraftDelete({ draftId: existing, reason: "cleared" });
      throw new Error(BLANK_GMAIL_DRAFT_ERROR);
    }
    const text = input.text ? input.text : " ";
    const html = input.html?.trim() ? input.html : undefined;
    const from = this.resolveFromEmail(input.fromEmail);
    const rfc822 = buildRfc822({
      fromName: from.name,
      fromEmail: from.email,
      to,
      cc,
      bcc,
      subject: input.kind === "reply" ? replySubject(input.subject ?? "") : (input.subject ?? ""),
      body: text,
      htmlBody: html,
      attachments,
      inReplyTo: input.inReplyTo,
      references: input.references,
    });
    const threadId = input.threadId?.trim() || undefined;
    const draft = await this.withSendClient(async (client) => {
      const existing = input.draftId?.trim();
      if (!existing) return client.createDraft(rfc822, threadId);
      try {
        return await client.updateDraft(existing, rfc822, threadId);
      } catch (error) {
        // The draft was deleted elsewhere (phone, Gmail web). Recreating it
        // here is how deleted drafts resurrect; tell the renderer instead
        // and let merge rules decide what new typing earns.
        if (error instanceof GmailAPIError && error.isNotFound) {
          throw new Error(`GMAIL_DRAFT_GONE: draft ${existing} no longer exists in Gmail.`);
        }
        throw error;
      }
    });
    const draftId = draft.id?.trim();
    if (!draftId) throw new Error("Gmail did not return a draft id.");
    return { draftId, gmailMessageID: draft.message?.id?.trim() ?? "" };
  }

  /**
   * Enqueue a durable draft-delete intent. Resolves once persisted in the
   * main process — before the renderer forgets any link — and the outbox
   * retries until Gmail confirms. Never fire-and-forget again.
   */
  async deleteGmailDraft(
    intent: string | { draftId?: string; gmailMessageID?: string; reason?: string },
  ): Promise<void> {
    if (this.uiPreview) return;
    const row = typeof intent === "string" ? { draftId: intent } : intent;
    this.enqueueDraftDelete(row);
  }

  private enqueueDraftDelete(input: { draftId?: string; gmailMessageID?: string; reason?: string }) {
    const account = (tokenStore.load()?.email ?? this.cache.account?.email ?? "").toLowerCase();
    this.draftDeleteOutbox.enqueue({ ...input, account });
  }

  private async runDraftDelete(intent: DraftDeleteIntent): Promise<void> {
    const email = (tokenStore.load()?.email ?? "").toLowerCase();
    if (!email || (intent.account && intent.account !== email)) {
      throw new DraftDeleteWaitError();
    }
    await this.withSendClient(async (client) => {
      let draftId = intent.draftId.trim();
      if (!draftId && intent.gmailMessageID) {
        draftId = (await client.draftIdForMessage(intent.gmailMessageID)) ?? "";
        if (!draftId) return; // Already gone in Gmail: done.
      }
      if (draftId) await client.deleteDraft(draftId);
    });
  }

  async lookupGmailDraftId(gmailMessageID: string): Promise<string | null> {
    const id = gmailMessageID.trim();
    if (!id || this.uiPreview || !tokenStore.load()) return null;
    return this.withSendClient((client) => client.draftIdForMessage(id));
  }

  /**
   * Post-send draft cleanup goes through the durable outbox: every captured
   * draft id and message id is persisted as a delete intent, retried with
   * backoff across quit/offline. No more two tries then give up.
   */
  private discardSentDraft(payload: SendMailPayload): void {
    const draftIds = new Set<string>();
    if (payload.gmailDraftId?.trim()) draftIds.add(payload.gmailDraftId.trim());
    for (const id of payload.gmailDraftIds ?? []) {
      if (id?.trim()) draftIds.add(id.trim());
    }
    for (const draftId of draftIds) this.enqueueDraftDelete({ draftId, reason: "sent" });
    for (const gmailMessageID of payload.gmailDraftMessageIDs ?? []) {
      if (gmailMessageID?.trim()) {
        this.enqueueDraftDelete({ gmailMessageID: gmailMessageID.trim(), reason: "sent" });
      }
    }
  }

  /**
   * Sends a Gmail-style emoji reaction: a reply in the same thread carrying the
   * text/vnd.google.email-reaction+json part. No optimistic bubble is staged; the renderer shows the chip.
   */
  async sendReaction(payload: SendReactionPayload): Promise<SendReactionResult> {
    if (this.uiPreview) {
      return { gmailMessageID: "", skipped: true };
    }
    const account = this.cache.account;
    if (!tokenStore.load() || !account) {
      throw new Error("Not signed in to Gmail.");
    }
    const to = uniquedEmails(payload.to);
    const cc = uniquedEmails(payload.cc).filter((email) => !to.includes(email));
    if (to.length === 0) throw new Error("No one to send the reaction to.");
    const rfc822 = buildReactionRfc822({
      fromName: account.displayName,
      fromEmail: account.email,
      to,
      cc,
      subject: payload.subject,
      emoji: payload.emoji,
      inReplyTo: payload.inReplyTo,
      references: payload.references,
    });
    const sent = await this.withSendClient((client) => client.sendMessage(rfc822, payload.threadId));
    const threadId = sent.threadId || payload.threadId;
    if (threadId) {
      try {
        await this.ingestSentThread(account.email, threadId, sent.id);
        this.persist();
        this.push();
      } catch (error) {
        console.log("[z8l] reaction sent, but refresh failed:", messageOf(error));
      }
    }
    return { gmailMessageID: sent.id, threadId };
  }

  async scheduleMail(payload: ScheduleMailPayload): Promise<ScheduleMailResult> {
    if (!this.live) {
      throw new Error("Scheduled send needs a signed-in Google account.");
    }
    if (!scheduleConfig.isConfigured()) {
      throw new Error("Scheduled send is not configured.");
    }
    const account = this.cache.account;
    const session = tokenStore.load();
    if (!session?.refreshToken || !account) {
      throw new Error("Not signed in to Gmail.");
    }

    const untilApproved = payload.review?.untilApproved === true;
    const sendAtMs = payload.sendAt ? Date.parse(payload.sendAt) : NaN;
    if (!untilApproved && (!Number.isFinite(sendAtMs) || sendAtMs <= Date.now())) {
      throw new Error("Choose a send time in the future.");
    }

    const { to, cc, bcc } = exclusiveRecipientLanes(payload.to, payload.cc, payload.bcc);
    if (to.length === 0) {
      throw new Error("Add at least one recipient.");
    }

    const attachments = loadOutgoingAttachments(await this.bytesForOutgoing(payload.attachments ?? []));
    const text = payload.text === "" ? " " : payload.text;
    const html = payload.html?.trim() ? payload.html : undefined;
    const from = this.resolveFromEmail(payload.fromEmail);
    const rfc822 = buildRfc822({
      fromName: from.name,
      fromEmail: from.email,
      to,
      cc,
      bcc,
      subject: payload.kind === "reply" ? replySubject(payload.subject) : payload.subject,
      body: text,
      htmlBody: html,
      attachments,
      inReplyTo: payload.inReplyTo,
      references: payload.references,
    });

    // Schedule joins the send protocol: the autosave draft the renderer
    // captured is updated into the scheduled draft instead of a second
    // draft being created beside it. Only a draft Gmail no longer has
    // (deleted elsewhere) falls back to create — scheduling is explicit
    // user intent, unlike an autosave resurrecting a deleted draft.
    const capturedDraftId = payload.gmailDraftId?.trim() || "";
    const draft = await this.withSendClient(async (client) => {
      if (!capturedDraftId) return client.createDraft(rfc822, payload.threadId);
      try {
        return await client.updateDraft(capturedDraftId, rfc822, payload.threadId);
      } catch (error) {
        if (error instanceof GmailAPIError && error.isNotFound) {
          return client.createDraft(rfc822, payload.threadId);
        }
        throw error;
      }
    });
    const draftId = draft.id?.trim();
    if (!draftId) {
      throw new Error("Gmail did not return a draft id.");
    }

    const ingestPayload = {
      draftId,
      sendAt: untilApproved ? null : new Date(sendAtMs).toISOString(),
      refreshToken: session.refreshToken,
      idempotencyKey: payload.idempotencyKey,
      senderEmail: account.email,
      review: payload.review,
    };
    let ingest = await postScheduleIngest(ingestPayload);
    if (!ingest.ok && scheduleIngestAmbiguous(ingest)) {
      // The worker may have recorded the schedule before the failure. One
      // retry with the same idempotency key replays that record instead of
      // creating a second schedule (and the replay cleanup below deletes
      // this attempt's duplicate draft).
      ingest = await postScheduleIngest(ingestPayload);
    }
    if (!ingest.ok) {
      if (!scheduleIngestAmbiguous(ingest)) {
        // Definitively rejected: no schedule exists, so the draft we just
        // created is an orphan. Delete it rather than leaving a duplicate
        // for the reader's retry to sit beside.
        this.enqueueDraftDelete({ draftId, reason: "deleted" });
      }
      // Ambiguous: keep the draft. The worker may reference it, and the
      // reader's retry replays by idempotency key and cleans up then.
      throw new Error(ingest.error || "Could not queue the scheduled send.");
    }

    const scheduledDraftId = ingest.replay && ingest.draftId ? ingest.draftId : draftId;
    if (ingest.replay && scheduledDraftId !== draftId) {
      this.enqueueDraftDelete({ draftId, reason: "deleted" });
    }
    // Extra captured drafts (open + parked copies, adopted message ids)
    // are deleted durably now that the schedule owns the primary draft.
    for (const extra of payload.gmailDraftIds ?? []) {
      if (extra?.trim() && extra.trim() !== scheduledDraftId) {
        this.enqueueDraftDelete({ draftId: extra.trim(), reason: "scheduled" });
      }
    }
    const scheduledMessageID = draft.message?.id?.trim() ?? "";
    for (const gmailMessageID of payload.gmailDraftMessageIDs ?? []) {
      // The primary draft's own message id is captured too; deleting it
      // would delete the scheduled draft itself.
      if (gmailMessageID?.trim() && gmailMessageID.trim() !== scheduledMessageID) {
        this.enqueueDraftDelete({ gmailMessageID: gmailMessageID.trim(), reason: "scheduled" });
      }
    }

    recordNerdEvent(userDataDir(), "send_scheduled");
    console.log(`[z8l] scheduled draft ${scheduledDraftId} for ${ingest.sendAt ?? payload.sendAt ?? "approval"}`);
    return {
      scheduleId: ingest.id ?? scheduledDraftId,
      sendAt: ingest.sendAt === undefined ? payload.sendAt : ingest.sendAt,
      draftId: scheduledDraftId,
      actionLinks: ingest.actionLinks,
    };
  }

  async sendReviewPreview(payload: {
    to: string[];
    subject: string;
    text: string;
    html?: string;
    replyTo: string;
    attachments: { filename: string; mimeType?: string; dataURL?: string; fileURL?: string }[];
    fromEmail?: string;
  }): Promise<{ messageId: string; threadId: string }> {
    const account = this.cache.account;
    if (!account) throw new Error("Not signed in to Gmail.");
    const attachments = loadOutgoingAttachments(payload.attachments ?? []);
    const from = this.resolveFromEmail(payload.fromEmail);
    const rfc822 = buildRfc822({
      fromName: from.name,
      fromEmail: from.email,
      to: uniquedEmails(payload.to),
      cc: [],
      bcc: [],
      replyTo: payload.replyTo,
      subject: payload.subject,
      body: payload.text === "" ? " " : payload.text,
      htmlBody: payload.html?.trim() ? payload.html : undefined,
      attachments,
    });
    const sent = await this.withSendClient((client) => client.sendMessage(rfc822));
    return { messageId: sent.id, threadId: sent.threadId || sent.id };
  }

  async patchScheduledMail(payload: { scheduleId: string; patch: Record<string, unknown> }) {
    const result = await patchScheduleIngest(payload.scheduleId, payload.patch as SchedulePatchBody);
    if (!result.ok) throw new Error(result.error || "Could not update the scheduled send.");
    return result;
  }

  async getScheduledMail(scheduleId: string) {
    const result = await getScheduleIngest(scheduleId);
    if (!result.ok) throw new Error(result.error || "Could not read the scheduled send.");
    if (result.status === 404) return null;
    return result.record ?? null;
  }

  async updateScheduledDraft(payload: ScheduleMailPayload & { draftId: string }): Promise<void> {
    const account = this.cache.account;
    if (!account) throw new Error("Not signed in to Gmail.");
    const attachments = loadOutgoingAttachments(await this.bytesForOutgoing(payload.attachments ?? []));
    const lanes = exclusiveRecipientLanes(payload.to, payload.cc, payload.bcc);
    const from = this.resolveFromEmail(payload.fromEmail);
    const rfc822 = buildRfc822({
      fromName: from.name,
      fromEmail: from.email,
      to: lanes.to,
      cc: lanes.cc,
      bcc: lanes.bcc,
      subject: payload.kind === "reply" ? replySubject(payload.subject) : payload.subject,
      body: payload.text === "" ? " " : payload.text,
      htmlBody: payload.html?.trim() ? payload.html : undefined,
      attachments,
      inReplyTo: payload.inReplyTo,
      references: payload.references,
    });
    await this.withSendClient((client) => client.updateDraft(payload.draftId, rfc822, payload.threadId));
  }

  async cancelScheduledMail(payload: {
    scheduleId: string;
    draftId?: string;
    keepDraft?: boolean;
  }): Promise<void> {
    const scheduleId = payload.scheduleId.trim();
    if (scheduleId) {
      const result = await deleteScheduleIngest(scheduleId);
      if (!result.ok) throw new Error(result.error || "Could not cancel the scheduled send.");
    }
    const draftId = payload.draftId?.trim();
    if (!draftId || payload.keepDraft) return;
    this.enqueueDraftDelete({ draftId, reason: "deleted" });
  }

  /**
   * Bodies for a share. Several threads at once, words and HTML only.
   * Inline images stay out of this path so one logo cannot hold the upload.
   */
  private noteSpaceWork(): void {
    this.spaceBusyUntil = Date.now() + 20_000;
  }

  private spaceWorkPending(): boolean {
    return Date.now() < this.spaceBusyUntil;
  }

  /** Keep inbox prefetch and Space header pages off Gmail while a share pass is fetching bodies. */
  holdShareGmail(): void {
    const until = Date.now() + 180_000;
    this.spaceBusyUntil = Math.max(this.spaceBusyUntil, until);
  }

  /** The share pass is done fetching. Header backfill may use Gmail again. */
  releaseShareGmail(): void {
    this.spaceBusyUntil = Math.min(this.spaceBusyUntil, Date.now() + 20_000);
  }

  async hydrateShareBodies(conversationIDs: string[]): Promise<void> {
    if (!this.live || conversationIDs.length === 0) return;
    this.holdShareGmail();
    if (this.inQuotaBackoff()) return;
    const byEmail = new Map<string, string[]>();
    for (const id of conversationIDs) {
      const conversation = this.cache.conversations.find((c) => c.id === id);
      if (!conversation?.gmailThreadID || !conversation.accountID || conversation.forkParentID) continue;
      const existing = this.messagesOf(id);
      if (existing.length > 0 && existing.every((m) => !m.isPartial)) continue;
      const list = byEmail.get(conversation.accountID) ?? [];
      if (!list.includes(conversation.gmailThreadID)) list.push(conversation.gmailThreadID);
      byEmail.set(conversation.accountID, list);
    }
    for (const [email, threadIDs] of byEmail) {
      if (threadIDs.length === 0 || this.inQuotaBackoff()) return;
      try {
        const token = await validAccessToken();
        const mail = await GmailSync.hydrate(email, token, threadIDs, "full", Priority.interactive, { skipInlineImages: true });
        this.parkFailed(mail);
        for (const conversation of mail.conversations) {
          this.applyHydrated(conversation.id, {
            conversations: [conversation],
            messages: { [conversation.id]: mail.messages[conversation.id] ?? [] },
            people: mail.people,
          });
        }
      } catch (error) {
        if (isGmailQuotaError(error)) {
          this.noteQuota(error);
          return;
        }
        this.noteAuthError(error);
        console.log("[z8l] share body fetch failed:", messageOf(error));
      }
    }
  }

  async hydrateThread(conversationID: string, priority: PriorityValue = Priority.interactive): Promise<void> {
    if (!this.live) return;
    this.bodyKeep.add(conversationID);
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (conversation?.forkParentID) return;
    const threadID = conversation?.gmailThreadID;
    const email = conversation?.accountID;
    if (!conversation || !threadID || !email) return;
    this.touchMemory(conversationID);
    // Invites first, push second: the open thread's first frame already carries every parsed
    // invite (and the hint that holds a vendor template behind the loading card), never raw .ics mail.
    try {
      this.invites.noteOpen(conversationID);
    } catch (error) {
      console.log("[z8l] invite open check failed:", messageOf(error));
    }
    const interactive = priority < Priority.background;
    // Background prefetch must not load snippet lists into the heap or push them
    // to the renderer (that would wipe a cached full body). A click still adopts.
    const existing = interactive
      ? this.messagesOf(conversationID)
      : (this.cache.messages[conversationID] ?? this.readThreadQuiet(conversationID));
    if (interactive) this.push();
    const unresolvedCid = existing.some(
      (m) => htmlHasUnresolvedCid(m.htmlBody) || htmlHasUnresolvedCid(m.rawHtmlBody),
    );
    const missingRawHtml = existing.some((m) => !m.isPartial && !m.rawHtmlBody && Boolean(m.htmlBody));
    const leftoverInlineChips = existing.some((m) => messageHasLeftoverInlineChips(m));
    // A Gmail draft save comes back as a snippet. The composer already has that text.
    // Refetching the thread replaces every bubble and flashes the loading skeleton.
    const textReady = existing.length > 0 && !existing.some(snippetBlocksPane);
    if (textReady && !unresolvedCid && !missingRawHtml && !leftoverInlineChips) {
      return;
    }
    if (this.inQuotaBackoff()) return;
    const priorityRef = { current: priority };
    return this.hydrating.run(
      conversationID,
      priority,
      () => this.fetchFullThread(conversationID, email, threadID, priorityRef),
      (next) => {
        priorityRef.current = next;
        limiterFor("me").promote(conversationID, next);
      },
    );
  }

  private async fetchFullThread(
    conversationID: string,
    email: string,
    threadID: string,
    priorityRef: { current: PriorityValue },
  ): Promise<void> {
    try {
      const token = await validAccessToken();
      const mail = await GmailSync.hydrate(email, token, [threadID], "full", priorityRef.current, {
        // Text first, inline images second: the bubble does not wait on image round trips.
        onBody: (body) => this.applyHydrated(conversationID, body),
        quotaKey: conversationID,
        priorityRef,
      });
      this.parkFailed(mail);
      this.applyHydrated(conversationID, mail);
    } catch (error) {
      if (isGmailQuotaError(error)) {
        this.noteQuota(error);
        return;
      }
      if (!this.noteAuthError(error) && tokenStore.load()?.email.toLowerCase() === email.toLowerCase()) {
        // Park it: a transient failure opening a thread must not be the end
        // of that thread's updates. The pending drain retries, and a real
        // 404 goes through the removal park instead of deleting at once.
        this.rememberPending([threadID]);
      }
      console.log("[z8l] full thread fetch failed:", messageOf(error));
    }
  }

  private applyHydrated(conversationID: string, mail: SyncedMail): void {
    if (mail.conversations.length === 0) return;
    const current = this.cache.conversations.find((item) => item.id === conversationID);
    // Keep-read must not swallow a reply that arrived after the thread was read.
    const knownIDs = new Set(
      (this.cache.messages[conversationID] ?? this.readThreadQuiet(conversationID))
        .map((m) => m.gmailMessageID)
        .filter((id): id is string => Boolean(id)),
    );
    const newUnread = (mail.messages[conversationID] ?? []).some(
      (m) => m.gmailMessageID && !knownIDs.has(m.gmailMessageID) && m.unread && !m.fromSelf && !m.isDraft,
    );
    const stillRead = current?.unread === false && !newUnread;
    let hydrated = stillRead ? keepHydratedRead(mail, conversationID) : mail;
    const incoming = hydrated.conversations.find((item) => item.id === conversationID);
    if (current && incoming && shouldKeepLocalMailbox(current.mailbox, incoming.mailbox)) {
      hydrated = keepLocalMailbox(hydrated, conversationID, current.mailbox, current.inboxTab);
    }
    this.ingest({ ...hydrated, replaceMessages: true }, "eager");
    this.persist();
    this.push();
  }

  /**
   * After sync brings in new mail, fetch the full bodies of the newest inbox threads that only
   * have Gmail's snippet, in the background. Opening one then shows the whole message at once.
   */
  /** Fetch full bodies for newly arrived Inbox threads before older background warming. */
  private warmNewInboxBodies(ids: readonly string[]): void {
    if (!this.live || ids.length === 0) return;
    void (async () => {
      for (const id of ids) {
        if (this.spaceWorkPending()) return;
        await this.hydrateThread(id, Priority.interactive).catch(() => undefined);
      }
    })();
  }

  private warmNewestBodies(onlyIDs?: Iterable<string>): void {
    if (!this.live) return;
    const only = onlyIDs ? new Set(onlyIDs) : undefined;
    const ids = this.cache.conversations
      .filter((conversation) => !only || only.has(conversation.id))
      .filter((conversation) => conversation.mailbox === "inbox" && !conversation.forkParentID)
      .sort((a, b) => (Date.parse(b.lastMessageAt) || 0) - (Date.parse(a.lastMessageAt) || 0))
      .slice(0, WARM_NEWEST_BODIES)
      .map((conversation) => conversation.id);
    if (ids.length === 0) return;
    void (async () => {
      for (const id of ids) {
        if (this.spaceWorkPending()) return;
        await this.hydrateThread(id, Priority.background).catch(() => undefined);
      }
    })();
  }

  /** Signature threads: stamp the list pie from local bodies, and fetch any thread that is still a snippet. */
  private warmEsignThreads(): void {
    if (!this.live) return;
    const fetchIDs: string[] = [];
    let changed = false;
    for (const conversation of this.cache.conversations) {
      if (!isEsignConversation(conversation)) continue;
      const list = this.readThreadQuiet(conversation.id);
      const partial = list.length === 0 || list.some((message) => message.isPartial);
      const newest = [...list].sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id)).at(-1);
      if (!partial) {
        const prev = conversation;
        this.stampFace(conversation.id, list);
        const next = this.cache.conversations.find((item) => item.id === conversation.id);
        if (next && next !== prev) changed = true;
        continue;
      }
      // The face already includes this newest message. A later cull leaves the same id.
      if (conversation.esign?.through && newest && conversation.esign.through === newest.id) continue;
      if (conversation.forkParentID || !conversation.gmailThreadID) continue;
      fetchIDs.push(conversation.id);
    }
    if (changed) {
      this.persist();
      this.push();
    }
    if (fetchIDs.length === 0 || this.esignWarming || this.inQuotaBackoff()) return;
    this.esignWarming = true;
    void (async () => {
      try {
        for (const id of fetchIDs) {
          if (this.inQuotaBackoff()) return;
          await this.hydrateThread(id, Priority.background).catch(() => undefined);
        }
      } finally {
        this.esignWarming = false;
      }
    })();
  }

  /** Next page of the list the sidebar is showing. One flight per cursor key. */
  loadOlder(request: unknown): Promise<OlderPageResult> {
    if (!this.live) return Promise.resolve({ added: 0, exhausted: true, settled: true });
    const query = olderQuery(request);
    if (!query) return Promise.resolve({ added: 0, exhausted: true, settled: true });
    // The first screen of a newly opened list is interactive so rows paint. A
    // near-bottom continuation yields to visible body prefetch so scrolling
    // the list does not starve 120-unit hydrates of quota and slots.
    const length = this.cache.listPrefixes?.[query.key]?.length ?? 0;
    const priority = length < FIRST_LIST_ROWS ? Priority.interactive : Priority.background;
    return this.startOlder(query, priority);
  }

  /**
   * Keep downloading the list on screen until `OLDER_PREFETCH_THREADS` are local,
   * at background priority so a send or an open goes first. Scrolling then reads
   * SQLite. One list at a time; switching the sidebar drops the previous fill.
   */
  prefetchOlder(request: unknown): void {
    if (!this.live) return;
    const query = olderQuery(request);
    if (!query) return;
    this.prefetchGen += 1;
    const gen = this.prefetchGen;
    this.prefetchRequest = request;
    const length = this.cache.listPrefixes?.[query.key]?.length ?? 0;
    this.prefetchLimit = readPrefetchLimit(request);
    const capped = this.prefetchLimit.beforeMs == null && length >= this.prefetchLimit.threads;
    if (capped) {
      this.publishListFill(query, true);
      if (query.key !== "box:sent") {
        this.prefetchRequest = null;
        return;
      }
      // The long fill is done. Opening Sent still checks the newest page for mail that just went out.
      this.prefetchTail = this.prefetchTail
        .then(async () => {
          if (this.prefetchGen !== gen) return;
          await this.refreshSentHead().catch((error) => {
            console.log("[z8l] sent head refresh failed:", messageOf(error));
          });
        })
        .catch((error) => {
          console.log("[z8l] older prefetch failed:", messageOf(error));
        });
      return;
    }
    console.log(`[z8l] older ${query.key}: filling the local list toward ${this.prefetchLimit.goal} (have ${length})`);
    this.publishListFill(query, true);
    // Twenty rows is enough to paint the list. The long fill stays in the background,
    // so opening another mailbox is not stuck behind a thousand-thread page.
    if (length < FIRST_LIST_ROWS && this.cache.pageCursors[query.key] !== "") {
      console.log(`[z8l] older ${query.key}: first ${FIRST_LIST_ROWS}`);
      void this.startOlder(firstListQuery(query), Priority.interactive);
    }
    this.prefetchTail = this.prefetchTail
      .then(async () => {
        if (query.key === "box:sent") {
          await this.refreshSentHead().catch((error) => {
            console.log("[z8l] sent head refresh failed:", messageOf(error));
          });
        }
        if (this.prefetchGen !== gen) return;
        await this.runOlderPrefetch(query, gen);
      })
      .catch((error) => {
        console.log("[z8l] older prefetch failed:", messageOf(error));
      });
  }

  private async runOlderPrefetch(query: OlderQuery, gen: number): Promise<void> {
    let misses = 0;
    while (this.prefetchGen === gen) {
      if (!this.live) return;
      if (this.inQuotaBackoff()) return;
      if (this.spaceWorkPending()) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        continue;
      }
      const length = this.cache.listPrefixes?.[query.key]?.length ?? 0;
      const exhausted = this.cache.pageCursors[query.key] === "";
      const oldest = oldestPrefixMs(this.cache, query.key);
      const reachedDate = this.prefetchLimit.beforeMs != null && oldest != null && oldest <= this.prefetchLimit.beforeMs;
      if (reachedDate || !olderPrefetchRoom(length, exhausted, this.prefetchLimit.threads)) {
        if (this.prefetchGen !== gen) return;
        this.prefetchRequest = null;
        this.publishListFill(query, false);
        return;
      }
      const page = await this.startOlder(query, Priority.background);
      if (this.prefetchGen !== gen) return;
      this.publishListFill(query, true);
      if (!page.settled) {
        if (this.inQuotaBackoff()) return;
        misses += 1;
        if (misses >= 3) {
          if (this.prefetchGen !== gen) return;
          this.prefetchRequest = null;
          this.publishListFill(query, false);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
        continue;
      }
      misses = 0;
      if (page.exhausted) {
        if (this.prefetchGen !== gen) return;
        this.prefetchRequest = null;
        this.publishListFill(query, false);
        return;
      }
    }
  }

  /** Keep the sidebar count in step with the prefix. Does not push; the caller already does. */
  private noteListFill(query: OlderQuery): void {
    if (!this.prefetchRequest) return;
    const active = olderQuery(this.prefetchRequest);
    if (!active || active.key !== query.key) return;
    this.publishListFill(query, true, false);
  }

  private publishListFill(query: OlderQuery, active: boolean, push = true): void {
    const have = this.cache.listPrefixes?.[query.key]?.length ?? 0;
    const exhausted = this.cache.pageCursors[query.key] === "";
    const oldest = oldestPrefixMs(this.cache, query.key);
    const reachedDate = this.prefetchLimit.beforeMs != null && oldest != null && oldest <= this.prefetchLimit.beforeMs;
    let goal = this.prefetchLimit.goal;
    const openEnded = this.prefetchLimit.beforeMs == null && this.prefetchLimit.threads >= 1_000_000;
    const dateOpen = this.prefetchLimit.beforeMs != null && !reachedDate;
    // A count uses the chosen total. A date or all-time fill has no fixed total, so the bar
    // stays visibly underway instead of sitting at 0% of a million-thread ceiling.
    if (!exhausted && (openEnded || (dateOpen && have >= goal * 0.9))) {
      goal = Math.ceil(Math.max(have + 1, have / 0.75, goal));
    }
    const counted = this.prefetchLimit.beforeMs == null && !openEnded;
    const next = listFillProgress(have, exhausted || reachedDate, active, goal);
    const target = next ? `${this.prefetchLimit.threads}:${this.prefetchLimit.beforeMs ?? ""}:${this.prefetchLimit.goal}` : "";
    const sameTarget = target === this.listFillTarget;
    const priorOldest = sameTarget ? this.listFill?.oldest : null;
    const reached =
      priorOldest != null && (oldest == null || oldest > priorOldest) ? priorOldest : oldest;
    const described = next
      ? {
          ...next,
          saved: Math.max(0, Math.floor(have)),
          list: listFillName(query.key, this.cache.gmailLabels),
          cap: counted ? this.prefetchLimit.goal : null,
          until: this.prefetchLimit.beforeMs,
          oldest: reached,
        }
      : null;
    const shown = forwardFill(this.listFill, described, target === this.listFillTarget);
    this.listFillTarget = target;
    const prev = this.listFill;
    if (prev === shown) return;
    if (
      prev &&
      shown &&
      prev.have === shown.have &&
      prev.goal === shown.goal &&
      prev.saved === shown.saved &&
      prev.list === shown.list &&
      prev.cap === shown.cap &&
      prev.until === shown.until &&
      prev.oldest === shown.oldest
    ) {
      return;
    }
    this.listFill = shown;
    if (push) this.push();
  }

  /** Replace week-old message bodies with snippets. Opened threads and the newest inbox stay whole. */
  private applyBodyCull(): boolean {
    const now = Date.now();
    let changed = false;
    const resident = { ...this.cache.messages };
    const keep = new Set(this.bodyKeep);
    for (const id of newestInboxThreadIDs(this.cache.conversations)) keep.add(id);
    mailStore.forEachThread((id, list) => {
      const current = resident[id] ?? list;
      const input = { [id]: current };
      const next = cullStaleBodies(input, now, keep);
      if (next === input) return;
      changed = true;
      const culled = next[id] ?? [];
      if (resident[id]) resident[id] = culled;
      else {
        try {
          mailStore.writeThread(id, culled);
        } catch (error) {
          console.log("[z8l] body cull write failed:", messageOf(error));
        }
      }
      this.stampFace(id, culled);
    });
    if (changed) this.cache = { ...this.cache, messages: resident };
    return changed;
  }

  private scheduleBodyCull(): void {
    if (this.bodyCullTimer) clearTimeout(this.bodyCullTimer);
    this.bodyCullTimer = setTimeout(() => {
      this.bodyCullTimer = null;
      if (this.applyBodyCull()) {
        this.persist();
        this.push();
      }
      this.scheduleBodyCull();
    }, BODY_CULL_EVERY_MS);
    this.bodyCullTimer.unref?.();
  }

  private scheduleStoragePrune(): void {
    if (this.storagePruneTimer) clearTimeout(this.storagePruneTimer);
    this.storagePruneTimer = setTimeout(() => {
      this.storagePruneTimer = null;
      void this.runStoragePrune();
      this.scheduleStoragePrune();
    }, STORAGE_PRUNE_EVERY_MS);
    this.storagePruneTimer.unref?.();
  }

  /**
   * Auto-prune oldest cached mail at the user's storage threshold
   * (issue #138). Local cache only — Gmail is never touched, thread rows
   * and snippets stay, and opening a pruned thread re-fetches its body
   * through hydrateThread. Bounded batch per pass; the timer repeats
   * while the cache is over. Returns the quiet report Settings shows,
   * or null when disabled or already under the threshold.
   */
  async runStoragePrune(): Promise<StoragePruneReport | null> {
    if (this.storagePruneRunning || !this.live) return null;
    const settings = readStoragePruneSettings(prefsPath());
    if (!settings.enabled) return null;
    const limit = thresholdBytes(settings);
    const before = measureCacheUsage(userDataDir()).totalBytes;
    if (before <= limit) return null;
    this.storagePruneRunning = true;
    try {
      const now = Date.now();
      const email = this.cache.account?.email ?? tokenStore.load()?.email ?? "";
      const searchBytes = email ? searchBytesByThread(searchIndexFile(userDataDir(), email)) : new Map<string, number>();
      const labelsByID = new Map(this.cache.gmailLabels.map((label) => [label.id, label]));
      const keep = new Set(this.bodyKeep);
      for (const id of newestInboxThreadIDs(this.cache.conversations)) keep.add(id);
      const conversations = new Map(this.cache.conversations.map((c) => [c.id, c]));
      const resident = { ...this.cache.messages };
      const lists = new Map<string, Message[]>();
      const blobNamesByThread = new Map<string, Set<string>>();
      const candidates: PruneCandidate[] = [];
      mailStore.forEachThread((id, diskList) => {
        const list = resident[id] ?? diskList;
        lists.set(id, list);
        blobNamesByThread.set(id, referencedBlobNames([list]));
        const conversation = conversations.get(id);
        if (!conversation) return;
        if (pruneProtection(conversation, list, labelsByID, keep, now)) return;
        const bodyBytes = list.reduce(
          (sum, message) =>
            sum + (message.isDraft || message.scheduledAt || message.scheduleId || message.unread ? 0 : heavyBodyBytes(message)),
          0,
        );
        const bytes = bodyBytes + (conversation.gmailThreadID ? (searchBytes.get(conversation.gmailThreadID) ?? 0) : 0);
        if (bytes <= 0) return;
        candidates.push({
          conversationID: id,
          gmailThreadID: conversation.gmailThreadID ?? null,
          lastMessageAtMs: Date.parse(conversation.lastMessageAt) || 0,
          bytes,
          tier: conversation.starred || conversation.important ? 1 : 0,
        });
      });
      const excess = before - limit;
      const plan = planPrune(candidates, excess);
      const planned = new Set(plan.threads.map((thread) => thread.conversationID));
      let residentChanged = false;
      const gmailMessageIDs: string[] = [];
      const referenced = new Set<string>();
      for (const [id, names] of blobNamesByThread) {
        if (planned.has(id)) continue;
        for (const name of names) referenced.add(name);
      }
      for (const thread of plan.threads) {
        const list = lists.get(thread.conversationID) ?? [];
        for (const message of list) if (message.gmailMessageID) gmailMessageIDs.push(message.gmailMessageID);
        const pruned = pruneThreadBodies(list);
        for (const name of referencedBlobNames([pruned.messages])) referenced.add(name);
        if (!pruned.changed) continue;
        if (resident[thread.conversationID]) {
          resident[thread.conversationID] = pruned.messages;
          residentChanged = true;
        } else {
          try {
            mailStore.writeThread(thread.conversationID, pruned.messages);
          } catch (error) {
            console.log("[z8l] storage prune write failed:", messageOf(error));
          }
        }
        this.stampFace(thread.conversationID, pruned.messages);
      }
      if (residentChanged) this.cache = { ...this.cache, messages: resident };
      if (plan.threads.length > 0) {
        try {
          mailStore.pruneThreadArtifacts([...planned], gmailMessageIDs);
        } catch (error) {
          console.log("[z8l] storage prune artifacts failed:", messageOf(error));
        }
        if (email) {
          requestSearchPrune(
            email,
            plan.threads.map((thread) => thread.gmailThreadID).filter((id): id is string => Boolean(id)),
          );
        }
      }
      const blobs = pruneUnreferencedBlobs(blobsDir(), referenced, Math.max(0, excess - plan.estimatedBytes));
      this.persist();
      await mailStore.flush();
      mailStore.compact();
      const after = measureCacheUsage(userDataDir()).totalBytes;
      const report: StoragePruneReport = {
        at: now,
        thresholdBytes: limit,
        beforeBytes: before,
        afterBytes: after,
        prunedBytes: plan.estimatedBytes + blobs.bytes,
        threads: plan.threads.length,
        cutoffAt: plan.threads.length ? Math.max(...plan.threads.map((thread) => thread.lastMessageAtMs)) : null,
        exhausted: after > limit && candidates.length <= plan.threads.length,
      };
      writeStoragePruneReport(userDataDir(), report);
      console.log(
        `[z8l] storage prune: ${report.threads} thread(s), cache ${before} -> ${after} bytes (threshold ${limit})`,
      );
      if (residentChanged) this.push();
      return report;
    } catch (error) {
      console.log("[z8l] storage prune failed:", messageOf(error));
      return null;
    } finally {
      this.storagePruneRunning = false;
    }
  }

  private resumeOlderPrefetch(): void {
    const request = this.prefetchRequest;
    if (!request || !this.live || this.inQuotaBackoff()) return;
    this.prefetchOlder(request);
  }

  /** One page of `query`. Shares an in-flight page with a scroll or a prefetch of the same list. */
  private startOlder(query: OlderQuery, priority: PriorityValue): Promise<OlderPageResult> {
    const inflight = this.olderFlight.get(query.key);
    if (inflight) return inflight;
    const run = this.fetchOlder(query, false, priority)
      .catch((error) => {
        const root = error instanceof GmailPartialFetchError ? error.failure : error;
        if (isGmailQuotaError(root)) this.noteQuota(root);
        else {
          this.noteAuthError(root);
          console.log("[z8l] older mail failed:", messageOf(root));
        }
        return { added: 0, exhausted: false, settled: false };
      })
      .finally(() => {
        this.olderFlight.delete(query.key);
      });
    this.olderFlight.set(query.key, run);
    return run;
  }

  /**
   * One page of Gmail's own search (`users.threads.list?q=`). The query is passed through, so
   * operators match the Gmail website. Threads already cached are not fetched again. A new search
   * (`more: false`) starts at the first page; scroll passes `more: true`.
   */
  async searchMail(request: unknown): Promise<{
    conversationIDs: string[];
    exhausted: boolean;
    added: number;
    stale?: boolean;
    error?: string;
  }> {
    const empty = { conversationIDs: [] as string[], exhausted: true, added: 0 };
    if (!this.live) return empty;
    const parsed = searchQuery(request);
    if (!parsed) return empty;
    const email = this.cache.account?.email;
    if (!email || !tokenStore.load()) return { ...empty, error: "Connect Google to search all mail" };
    let gen = this.searchGen.get(parsed.spec.key) ?? 0;
    if (!parsed.more) {
      gen += 1;
      this.searchGen.set(parsed.spec.key, gen);
      const pageCursors = { ...this.cache.pageCursors };
      delete pageCursors[parsed.spec.key];
      this.cache = { ...this.cache, pageCursors };
    }
    return this.fetchSearch(parsed.spec, gen, email);
  }

  private async fetchSearch(
    query: OlderQuery,
    gen: number,
    email: string,
  ): Promise<{ conversationIDs: string[]; exhausted: boolean; added: number; stale?: boolean; error?: string }> {
    const stale = { conversationIDs: [] as string[], exhausted: false, added: 0, stale: true as const };
    if (this.searchGen.get(query.key) !== gen) return stale;
    const before = this.cache.pageCursors[query.key];
    if (before === "") return { conversationIDs: [], exhausted: true, added: 0 };
    if (this.inQuotaBackoff()) {
      return { conversationIDs: [], exhausted: false, added: 0, error: "Gmail is rate limited. Try again in a moment." };
    }
    try {
      const token = await validAccessToken();
      if (this.searchGen.get(query.key) !== gen) return stale;
      const client = new GmailAPIClient(token, { priority: Priority.interactive });
      const scoped = gmailSearchRequest(query.query ?? "");
      const page = await client.messageThreadPage({
        query: scoped.query,
        maxResults: query.pageSize,
        pageToken: before || undefined,
        includeSpamTrash: scoped.includeSpamTrash,
      });
      console.log(`[z8l] gmail search '${query.query}' as '${scoped.query}' -> ${page.ids.length} threads`);
      if (this.searchGen.get(query.key) !== gen) return stale;
      const known = new Set(
        this.cache.conversations.map((c) => c.gmailThreadID).filter((id): id is string => Boolean(id)),
      );
      const fresh = page.ids.filter((id) => !known.has(id));
      let added = 0;
      let partial = false;
      if (fresh.length > 0) {
        const mail = await GmailSync.hydrate(email, token, fresh, "metadata", Priority.interactive);
        if (this.searchGen.get(query.key) !== gen) return stale;
        this.parkFailed(mail);
        partial = Boolean(mail.failedThreadIDs?.length);
        added = mail.conversations.length;
        if (added > 0) {
          this.ingest({ ...mail, replaceMessages: true });
          this.persist();
          this.push();
        }
      }
      if (this.searchGen.get(query.key) !== gen) return stale;
      // A partial page does not advance the cursor: the failed threads are
      // parked for the pending drain, and this page is retried as-is.
      const next = partial ? (before ?? "") : (page.nextPageToken ?? "");
      if (!partial && this.cache.pageCursors[query.key] === before) {
        this.cache = { ...this.cache, pageCursors: { ...this.cache.pageCursors, [query.key]: next } };
        this.persist();
      }
      const allowSpam = gmailQueryIncludesSpam(query.query ?? "");
      const listed = allowSpam
        ? page.ids
        : page.ids.filter((id) => {
            const conversation = this.cache.conversations.find((item) => item.gmailThreadID === id);
            return !conversation || conversation.mailbox !== "spam";
          });
      return {
        conversationIDs: listed.map((id) => stableUuid("thread", email, id)),
        exhausted: !partial && next === "",
        added,
      };
    } catch (error) {
      if (this.searchGen.get(query.key) !== gen) return stale;
      const root = error instanceof GmailPartialFetchError ? error.failure : error;
      if (error instanceof GmailPartialFetchError) this.parkFailed(error);
      if (isGmailQuotaError(root)) this.noteQuota(root);
      else {
        this.noteAuthError(root);
        console.log("[z8l] gmail search failed:", messageOf(root));
      }
      return { conversationIDs: [], exhausted: false, added: 0, error: messageOf(root) };
    }
  }

  /**
   * One page of a Space's quiet history backfill. Background priority, so live mail and anything the
   * user clicks go first; it backs off with the rest of Gmail work under quota pressure. Threads come
   * in as headers, snippets and attachment names ("files" detail): no bodies are stored, so the 7-day
   * body rule in bodyCull.ts applies unchanged. The page token is the caller's to keep, which is how a
   * pass resumes after a quit.
   */
  async backfillSpace(request: unknown): Promise<SpaceBackfillPage> {
    const parsed = spaceBackfillRequest(request);
    if (!parsed) return { ids: [], next: "", added: 0, error: "Bad backfill request" };
    // Header pages stay at background priority so live mail stays first.
    this.noteSpaceWork();
    if (!this.live) return { ids: [], next: "", added: 0, skipped: true };
    const email = this.cache.account?.email;
    if (!email || !tokenStore.load()) return { ids: [], next: parsed.pageToken ?? "", added: 0, error: "Connect Google first" };
    if (this.inQuotaBackoff()) return { ids: [], next: parsed.pageToken ?? "", added: 0, error: "Gmail is rate limited. Try again in a moment.", retry: true };
    try {
      const token = await validAccessToken();
      const client = new GmailAPIClient(token, { priority: Priority.background });
      const page = await client.messageThreadPage({ query: parsed.query, maxResults: SPACE_BACKFILL_PAGE, pageToken: parsed.pageToken });
      const known = new Set(this.cache.conversations.map((c) => c.gmailThreadID).filter((id): id is string => Boolean(id)));
      const fresh = page.ids.filter((id) => !known.has(id));
      let added = 0;
      let partial = false;
      if (fresh.length > 0) {
        const mail = await GmailSync.hydrate(email, token, fresh, SPACE_BACKFILL_DETAIL, Priority.background);
        this.parkFailed(mail);
        partial = Boolean(mail.failedThreadIDs?.length);
        added = mail.conversations.length;
        if (added > 0) {
          this.ingest({ ...mail, replaceMessages: true });
          this.persist();
          this.push();
        }
      }
      if (partial) {
        return {
          ids: page.ids.map((id) => stableUuid("thread", email, id)),
          next: parsed.pageToken ?? "",
          added,
          error: "Some threads could not be fetched yet.",
          retry: true,
        };
      }
      return { ids: page.ids.map((id) => stableUuid("thread", email, id)), next: page.nextPageToken ?? "", added };
    } catch (error) {
      const root = error instanceof GmailPartialFetchError ? error.failure : error;
      if (isGmailQuotaError(root)) {
        this.noteQuota(root);
        return { ids: [], next: parsed.pageToken ?? "", added: 0, error: messageOf(root), retry: true };
      }
      if (error instanceof GmailPartialFetchError) this.parkFailed(error);
      this.noteAuthError(root);
      console.log("[z8l] space backfill failed:", messageOf(root));
      return { ids: [], next: parsed.pageToken ?? "", added: 0, error: messageOf(root), retry: true };
    }
  }

  /** Calendar grant state for the one signed-in account: none, read (day view, RSVP state) or events (also RSVP). */
  calendarStatus(): CalendarStatus {
    if (this.uiPreview) return { granted: false, access: "none" };
    const scopes = tokenStore.load()?.scopes;
    return { granted: calendarGranted(scopes), access: calendarAccess(scopes) };
  }

  /**
   * Incremental consent for calendar.events on the same account (Connect Calendar, or the upgrade
   * for someone who only has Gmail or calendar.readonly). Mail, tokens and mail.sqlite stay as they are.
   */
  async grantCalendar(): Promise<{ ok: true } | { ok: false; error: string }> {
    if (this.uiPreview) return { ok: false, error: "UI preview mode — Google sign-in is disabled." };
    try {
      const missing = calendarUpgradeScopes(tokenStore.load()?.scopes);
      if (missing.length) await grantScopes(missing);
      void this.invites.refreshRsvps(true).then((n) => (n ? this.push() : undefined));
      // Calendar just turned on (or gained RSVP): look through the mailbox for invites once more.
      if (missing.length) {
        void this.invites.requestBackfill("calendar-connected").catch((error) => console.log("[z8l] invite backfill failed:", messageOf(error)));
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
  }

  /** Events for Spaces: a year back, two months ahead. A missing scope drops the grant. Any other failure stays visible. */
  async calendarEvents(): Promise<{ events: CalendarEventRow[] } | { error: string; revoked?: boolean }> {
    if (!this.live) return { events: [] };
    if (!calendarGranted(tokenStore.load()?.scopes)) return { error: "Calendar is not connected.", revoked: true };
    // The first-sync pipeline already fetched these (or is fetching them): hand that over once.
    const warm = this.calendarWarm;
    if (warm && Date.now() - warm.at < CALENDAR_WARM_MS) {
      this.calendarWarm = null;
      const result = await warm.result;
      if ("events" in result) return result;
    }
    return this.loadCalendarEvents();
  }

  private async loadCalendarEvents(): Promise<{ events: CalendarEventRow[] } | { error: string; revoked?: boolean }> {
    if (!this.live) return { events: [] };
    if (!calendarGranted(tokenStore.load()?.scopes)) return { error: "Calendar is not connected.", revoked: true };
    const load = async (forceRefresh: boolean) => fetchCalendarEvents(await validAccessToken(forceRefresh), calendarWindow(Date.now()));
    try {
      return { events: await load(false) };
    } catch (error) {
      if (error instanceof CalendarScopeError) {
        try {
          return { events: await load(true) };
        } catch (again) {
          if (!(again instanceof CalendarScopeError)) return { error: messageOf(again) };
          console.log("[z8l] calendar: token has no calendar scope after refresh");
          dropGrantedScope(CALENDAR_SCOPE);
          dropGrantedScope(CALENDAR_READ_SCOPE);
          return { error: again.message, revoked: true };
        }
      }
      console.log("[z8l] calendar:", messageOf(error));
      return { error: messageOf(error) };
    }
  }

  /**
   * Older files for the command bar. Asks Gmail for mail that has a file and matches the query,
   * caches the threads we do not have yet (the same metadata fetch a mail search uses), and
   * pushes them, so the renderer finds the files by searching what it already holds. One page,
   * no cursor: it never moves the thread list's own search or its page cursors.
   */
  async searchFiles(request: unknown): Promise<{ added: number; stale?: boolean; error?: string }> {
    if (!this.live) return { added: 0 };
    const parsed = fileSearchRequest(request);
    const sent = parsed ? gmailFileSearchText(parsed.query) : null;
    if (!parsed || !sent) return { added: 0 };
    const email = this.cache.account?.email;
    if (!email || !tokenStore.load()) return { added: 0, error: "Connect Google to search all mail" };
    this.fileSearchGen += 1;
    const gen = this.fileSearchGen;
    if (this.inQuotaBackoff()) return { added: 0, error: "Gmail is rate limited. Try again in a moment." };
    try {
      const token = await validAccessToken();
      if (gen !== this.fileSearchGen) return { added: 0, stale: true };
      const client = new GmailAPIClient(token, { priority: Priority.interactive });
      const scoped = gmailListWithTrash(sent);
      const page = await client.messageThreadPage({
        query: scoped.query,
        maxResults: FILE_SEARCH_PAGE_SIZE,
        includeSpamTrash: scoped.includeSpamTrash,
      });
      console.log(`[z8l] gmail file search '${parsed.query}' -> ${page.ids.length} threads`);
      if (gen !== this.fileSearchGen) return { added: 0, stale: true };
      const wanted = threadsNeedingFiles(this.cache, page.ids, this.fileDetailThreads);
      if (wanted.length === 0) return { added: 0 };
      const mail = await GmailSync.hydrate(email, token, wanted, "files", Priority.interactive);
      this.parkFailed(mail);
      const arrived = new Set(mail.conversations.map((c) => c.gmailThreadID));
      for (const id of wanted) if (arrived.has(id)) this.fileDetailThreads.add(id);
      if (mail.conversations.length > 0) {
        // Written even when a newer search has started: the threads are real mail, and the newer search wants them too.
        this.ingest({ ...mail, replaceMessages: true });
        this.persist();
        this.push();
      }
      if (gen !== this.fileSearchGen) return { added: mail.conversations.length, stale: true };
      return { added: mail.conversations.length };
    } catch (error) {
      if (gen !== this.fileSearchGen) return { added: 0, stale: true };
      const root = error instanceof GmailPartialFetchError ? error.failure : error;
      if (error instanceof GmailPartialFetchError) this.parkFailed(error);
      if (isGmailQuotaError(root)) this.noteQuota(root);
      else {
        this.noteAuthError(root);
        console.log("[z8l] gmail file search failed:", messageOf(root));
      }
      return { added: 0, error: messageOf(root) };
    }
  }

  private async fetchOlder(
    query: OlderQuery,
    rebuilt = false,
    priority: PriorityValue = Priority.interactive,
  ): Promise<OlderPageResult> {
    const email = this.cache.account?.email;
    if (!email) return { added: 0, exhausted: true, settled: true };
    if (this.inQuotaBackoff()) return { added: 0, exhausted: false, settled: false };
    const gen = this.accountGen;
    const token = await validAccessToken();
    const known = () =>
      new Set(this.cache.conversations.map((c) => c.gmailThreadID).filter((id): id is string => Boolean(id)));
    if (!this.cache.listPrefixes?.[query.key]) {
      console.log(`[z8l] older ${query.key}: walking from the newest until the first missing page`);
      const client = new GmailAPIClient(token, { priority });
      const established = await contiguousPrefix(
        known(),
        (pageToken) => listMailboxPage(client, query, pageToken),
        40,
        (ids) => {
          this.cache = {
            ...this.cache,
            listPrefixes: { ...this.cache.listPrefixes, [query.key]: ids },
          };
          this.noteListFill(query);
          this.push();
        },
      );
      const pageCursors = { ...this.cache.pageCursors };
      if (established.nextToken === undefined) delete pageCursors[query.key];
      else pageCursors[query.key] = established.nextToken;
      this.cache = {
        ...this.cache,
        pageCursors,
        listPrefixes: { ...this.cache.listPrefixes, [query.key]: established.ids },
      };
      this.persist();
      this.push();
      if (established.exhausted) return { added: 0, exhausted: true, settled: true };
    }
    const before = this.cache.pageCursors[query.key];
    if (before === "") return { added: 0, exhausted: true, settled: true };
    console.log(`[z8l] older ${query.key}: fetching the next page`);
    // Threads already in the cache are ready. A fetched thread becomes ready when it arrives,
    // and the list grows only through the first one that is still in flight, so the bottom
    // stays in Gmail's order instead of waiting for the whole page.
    const ready = known();
    const arrived = new Map<string, SyncedMail>();
    let order: string[] = [];
    let shown = 0;
    const showReady = () => {
      if (gen !== this.accountGen) return;
      const end = readyPrefixLength(order, ready);
      if (end <= shown) return;
      const conversations: SyncedMail["conversations"] = [];
      const messages: SyncedMail["messages"] = {};
      const people: SyncedMail["people"] = [];
      for (const id of order.slice(shown, end)) {
        const mail = arrived.get(id);
        if (!mail) continue;
        conversations.push(...mail.conversations);
        Object.assign(messages, mail.messages);
        people.push(...mail.people);
        arrived.delete(id);
      }
      if (conversations.length > 0) {
        this.ingest({ conversations, messages, people, replaceMessages: true });
      }
      this.cache = {
        ...this.cache,
        listPrefixes: {
          ...this.cache.listPrefixes,
          [query.key]: extendPrefix(this.cache.listPrefixes?.[query.key] ?? [], order.slice(0, end)),
        },
      };
      shown = end;
      this.noteListFill(query);
      this.push();
    };
    let page;
    try {
      page = await GmailSync.pullOlder(
        email,
        token,
        query,
        ready,
        before || undefined,
        (mail, gmailThreadID) => {
          if (!gmailThreadID) return;
          ready.add(gmailThreadID);
          arrived.set(gmailThreadID, mail);
          showReady();
        },
        (ids) => {
          order = ids;
          const fresh = ids.filter((id) => !ready.has(id)).length;
          console.log(`[z8l] older ${query.key}: ${ids.length} threads, ${fresh} to fetch`);
          showReady();
        },
        priority,
      );
    } catch (error) {
      // isStalePageTokenError covers page_token/pageToken spellings the
      // old /page\s*token/ check missed, which left a dead cursor
      // replaying forever instead of rebuilding the prefix.
      const tokenRejected = !rebuilt && Boolean(before) && isStalePageTokenError(error);
      if (!tokenRejected) {
        if (shown > 0) this.persist();
        throw error;
      }
      const listPrefixes = { ...this.cache.listPrefixes };
      delete listPrefixes[query.key];
      const pageCursors = { ...this.cache.pageCursors };
      delete pageCursors[query.key];
      this.cache = { ...this.cache, listPrefixes, pageCursors };
      return this.fetchOlder(query, true, priority);
    }
    if (gen !== this.accountGen) return { added: 0, exhausted: false, settled: false };
    if (page.mail.failedThreadIDs?.length) {
      // Park the poison thread and let the prefix move past it; the pending
      // drain retries it and admit() puts it in its lists when it lands.
      this.parkFailed(page.mail);
      for (const id of page.mail.failedThreadIDs) ready.add(id);
      showReady();
    }
    const pageCursors = { ...this.cache.pageCursors };
    const complete = shown === order.length;
    if (page.cursor !== undefined && complete) pageCursors[query.key] = page.cursor;
    this.cache = { ...this.cache, pageCursors };
    this.persist();
    this.push();
    console.log(`[z8l] older ${query.key}: ${shown} of ${order.length} threads on the list`);
    return {
      added: shown,
      exhausted: complete && page.cursor !== undefined && page.exhausted,
      settled: complete,
    };
  }

  /**
   * RFC 5322 Message-ID for "copy message link". Metadata sync already stores it for every message it
   * maps, so this is a cache read. Only a message with no stored id (a draft just sent, an old cache)
   * costs one 20-unit `messages.get`, at interactive priority; the result is cached.
   */
  async resolveMessageID(conversationID: string, messageID: string): Promise<string | null> {
    const list = this.messagesOf(conversationID);
    const message = list.find((m) => m.id === messageID);
    if (!message) return null;
    if (message.rfcMessageID) return message.rfcMessageID;
    if (!this.live || !message.gmailMessageID || this.inQuotaBackoff()) return null;
    try {
      const token = await validAccessToken();
      const raw = await new GmailAPIClient(token, { priority: Priority.interactive }).rfcMessageID(message.gmailMessageID);
      const id = normalizeRfcMessageID(raw);
      if (!id) return null;
      this.cache = {
        ...this.cache,
        messages: {
          ...this.cache.messages,
          [conversationID]: this.messagesOf(conversationID).map((m) =>
            m.id === messageID ? { ...m, rfcMessageID: id } : m,
          ),
        },
      };
      this.persist();
      return id;
    } catch (error) {
      if (isGmailQuotaError(error)) this.noteQuota(error);
      else console.log("[z8l] message id fetch failed:", messageOf(error));
      return null;
    }
  }

  /**
   * True when a background warm would still call Gmail. Already-hydrated SQLite
   * threads return false so they never consume a prefetch slot.
   */
  private threadNeedsPrefetch(conversationID: string): boolean {
    if (!this.live) return false;
    const conversation = this.cache.conversations.find((item) => item.id === conversationID);
    if (!conversation || conversation.forkParentID || !conversation.gmailThreadID) return false;
    const existing = this.cache.messages[conversationID] ?? this.readThreadQuiet(conversationID);
    const textReady = existing.length > 0 && !existing.some(snippetBlocksPane);
    if (!textReady) return true;
    const unresolvedCid = existing.some(
      (m) => htmlHasUnresolvedCid(m.htmlBody) || htmlHasUnresolvedCid(m.rawHtmlBody),
    );
    const missingRawHtml = existing.some((m) => !m.isPartial && !m.rawHtmlBody && Boolean(m.htmlBody));
    const leftoverInlineChips = existing.some((m) => messageHasLeftoverInlineChips(m));
    return unresolvedCid || missingRawHtml || leftoverInlineChips;
  }

  /**
   * Warm the cache for threads the user is likely to open next (visible rows, j/k, triage).
   * Same fetch as opening a thread, minus marking it read. A few run at once at background
   * priority; a thread the user actually opened, or any send, goes ahead in the Gmail quota queue.
   * `visible` replaces the viewport set so a scroll drops queued off-screen rows. `nudge` is the
   * neighbors of the selection. `enqueue: false` updates that set without starting hydrates.
   */
  async prefetchThreads(
    ids: string[],
    options?: { lane?: "visible" | "nudge"; enqueue?: boolean },
  ): Promise<void> {
    if (!this.live) return;
    const lane = options?.lane === "visible" ? "visible" : "nudge";
    const enqueue = options?.enqueue !== false;
    if (lane === "visible") {
      if (enqueue) this.threadPrefetch.prefetchVisible(ids);
      else this.threadPrefetch.setVisible(ids);
      return;
    }
    this.threadPrefetch.prefetchNudge(ids);
  }

  async unsubscribe(payload: UnsubscribePayload): Promise<UnsubscribeResult> {
    const messages = this.messagesOf(payload.conversationID);
    const wanted = payload.messageID ? messages.filter((m) => m.id === payload.messageID) : [...messages].reverse();
    const message = wanted.find((m) => m.unsubscribe) ?? wanted[0];
    const email = message?.from.toLowerCase();
    const sender = (email && this.cache.people[email]?.name) || email || "this sender";
    if (!this.live) {
      return { ok: true, method: "one-click", message: `Unsubscribed from ${sender}` };
    }
    return unsubscribeMessage({
      message,
      bodyLink: payload.bodyLink,
      sender,
      account: this.cache.account,
      withSendClient: (fn) => this.withSendClient(fn),
    });
  }

  async fetchAttachment(payload: FetchAttachmentPayload): Promise<FetchAttachmentResult | null> {
    if (!this.live) return null;
    const messageID = payload.gmailMessageID?.trim();
    const attachmentID = payload.gmailAttachmentID?.trim();
    if (!messageID || !attachmentID || !tokenStore.load()) return null;
    const maxBytes = MAX_ATTACHMENT_BYTES;
    if (attachmentOverLimit(payload.byteCount)) {
      return {
        dataURL: "",
        byteCount: payload.byteCount ?? 0,
        mimeType: payload.mimeType ?? "",
        error: attachmentTooLargeMessage(payload.filename, payload.byteCount ?? 0),
      };
    }
    try {
      return await this.withSendClient(async (client) => {
        const att = await client.attachment(messageID, attachmentID);
        if (!att?.data) return null;
        const bytes = decodeBase64Url(att.data);
        if (bytes.length === 0) return null;
        if (bytes.length > maxBytes) {
          return {
            dataURL: "",
            byteCount: bytes.length,
            mimeType: payload.mimeType ?? "",
            error: attachmentTooLargeMessage(payload.filename, bytes.length),
          };
        }
        const mimeType = sniffAttachmentMime(bytes, payload.filename ?? "");
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        const partKey = payload.partKey?.trim();
        if (partKey) {
          mailStore.putAttachmentHash({
            gmailMessageID: messageID,
            partKey,
            sha256,
            byteCount: bytes.length,
            mimeType,
            hashedAt: Date.now(),
          });
        }
        return {
          dataURL: `data:${mimeType};base64,${bytes.toString("base64")}`,
          byteCount: bytes.length,
          mimeType,
          sha256,
        };
      });
    } catch (error) {
      console.log("[z8l] attachment fetch failed:", messageOf(error));
      return null;
    }
  }

  /** The signed-in address and its send-as aliases, lowercase. */
  ownAddresses(): string[] {
    const account = this.cache.account;
    const email = account?.email ?? tokenStore.load()?.email ?? "";
    return [...new Set([email, ...(account?.selfEmails ?? [])].map((e) => e.trim().toLowerCase()).filter(Boolean))];
  }

  /** Content hashes already saved for these messages, keyed `gmailMessageID|partKey`. No Gmail call. */
  attachmentHashes(gmailMessageIDs: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const row of mailStore.attachmentHashes(gmailMessageIDs.slice(0, 500))) out[`${row.gmailMessageID}|${row.partKey}`] = row.sha256;
    return out;
  }

  /**
   * Hash repeat candidates without showing them: at most two downloads at once, background priority,
   * files up to 10 MB, and nothing at all while Gmail quota is backing off. The bytes are dropped after hashing.
   */
  async hashAttachments(items: FetchAttachmentPayload[]): Promise<Record<string, string>> {
    if (!this.live) return {};
    const wanted = new Map<string, FetchAttachmentPayload>();
    for (const item of items.slice(0, HASH_BATCH_LIMIT)) {
      const messageID = item?.gmailMessageID?.trim();
      const attachmentID = item?.gmailAttachmentID?.trim();
      const partKey = item?.partKey?.trim();
      if (!messageID || !attachmentID || !partKey) continue;
      if (typeof item.byteCount === "number" && item.byteCount > HASH_MAX_BYTES) continue;
      wanted.set(`${messageID}|${partKey}`, { ...item, gmailMessageID: messageID, gmailAttachmentID: attachmentID, partKey });
    }
    const out = this.attachmentHashes([...new Set([...wanted.values()].map((item) => item.gmailMessageID))]);
    const queue = [...wanted.entries()].filter(([key]) => !out[key] && !this.hashing.has(key));
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        if (this.inQuotaBackoff()) return;
        const [key, item] = next;
        this.hashing.add(key);
        try {
          const sha256 = await this.hashOne(item);
          if (sha256) out[key] = sha256;
        } catch (error) {
          console.log("[z8l] attachment hash failed:", messageOf(error));
          if (isGmailQuotaError(error)) this.noteQuota(error);
        } finally {
          this.hashing.delete(key);
        }
      }
    };
    await Promise.all(Array.from({ length: HASH_CONCURRENCY }, worker));
    return out;
  }

  private async hashOne(item: FetchAttachmentPayload): Promise<string | null> {
    const run = async (force: boolean) => {
      const token = await validAccessToken(force);
      const att = await new GmailAPIClient(token, { priority: Priority.background }).attachment(
        item.gmailMessageID,
        item.gmailAttachmentID,
      );
      return att?.data ? decodeBase64Url(att.data) : null;
    };
    let bytes: Buffer | null;
    try {
      bytes = await run(false);
    } catch (error) {
      if (!(error instanceof GmailAPIError && error.isUnauthorized)) throw error;
      bytes = await run(true);
    }
    if (!bytes || bytes.length === 0 || bytes.length > HASH_MAX_BYTES) return null;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    mailStore.putAttachmentHash({
      gmailMessageID: item.gmailMessageID,
      partKey: item.partKey as string,
      sha256,
      byteCount: bytes.length,
      mimeType: item.mimeType ?? null,
      hashedAt: Date.now(),
    });
    return sha256;
  }

  async archive(conversationID: string): Promise<void> {
    this.moveToInboxOrArchive(conversationID, "archive");
  }

  async unarchive(conversationID: string): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation || conversation.mailbox !== "archive") return;
    this.moveToInboxOrArchive(conversationID, "unarchive");
  }

  /**
   * Show the change now, then record it as a durable intent. The Gmail write, its retries, and keeping
   * sync from undoing it all belong to the outbox. Returns as soon as the intent is on disk.
   */
  private moveToInboxOrArchive(conversationID: string, kind: "archive" | "unarchive"): void {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    const threadID = conversation.gmailThreadID;
    const live = Boolean(threadID) && !conversation.forkParentID && this.live;
    const prev = { mailbox: conversation.mailbox, inboxTab: conversation.inboxTab };
    // The intent must exist before the cache changes, or the cache setter would not guard the new state.
    if (live && threadID) {
      const next = countSnap(conversation);
      if (kind === "archive") {
        next.mailbox = "archive";
        next.inboxTab = null;
      } else {
        next.mailbox = "inbox";
        next.inboxTab = conversation.inboxTab ?? "primary";
      }
      this.countChange(conversation, next);
      this.outbox.enqueue({
        threadID,
        conversationID,
        kind,
        account: this.cache.account?.email ?? tokenStore.load()?.email ?? "",
        prev,
        ...knownFromMessages(this.messagesOf(conversationID), conversation.lastMessageAt),
      });
    }
    this.cache = patchConversation(
      this.cache,
      conversationID,
      kind === "archive"
        ? { mailbox: "archive", inboxTab: null }
        : { mailbox: "inbox", inboxTab: conversation.inboxTab ?? "primary" },
    );
    this.admitConversation(conversationID);
    this.persist();
    this.push();
    if (live) this.kickOutbox();
  }

  /** A write from another path (spam, trash) takes over the thread's labels. Drop any archive intent so it cannot fight it. */
  private cancelIntentFor(conversationID: string, kind?: IntentKind): void {
    const threadID = this.cache.conversations.find((c) => c.id === conversationID)?.gmailThreadID;
    if (threadID) this.outbox.cancel(threadID, kind);
  }

  private async sendIntent(intent: ArchiveIntent, forceRefresh: boolean): Promise<void> {
    const session = tokenStore.load();
    if (!session) throw new Error("Not signed in to Gmail.");
    if (intent.account && intent.account.toLowerCase() !== session.email.toLowerCase()) {
      // Another account's intent must never replay under this one.
      this.outbox.dropped(intent.threadID, intent.seq);
      return;
    }
    const live = this.outbox.get(intent.threadID, intent.kind);
    if (!live || live.seq !== intent.seq) {
      if (live) this.outbox.release(live);
      return;
    }
    const { add, remove } = intentLabels(intent);
    try {
      const token = await validAccessToken(forceRefresh);
      const client = new GmailAPIClient(token, { priority: Priority.interactive });
      if (intent.kind === "trash" || intent.kind === "untrash") {
        // Queued label writes for this thread go first so they cannot land after the trash.
        await this.labelBatcher.drain();
        if (intent.kind === "trash") {
          this.echoes.note([intent.threadID], ["TRASH"], ["INBOX"]);
          await client.trashThread(intent.threadID);
        } else {
          const labels = labelsAfterUntrash(intent.prev.mailbox);
          this.echoes.note(
            [intent.threadID],
            ["INBOX", ...(labels?.add ?? [])],
            ["TRASH", ...(labels?.remove ?? [])],
          );
          await client.untrashThread(intent.threadID);
          if (labels && (labels.add.length > 0 || labels.remove.length > 0)) {
            await client.modifyThread(intent.threadID, labels.add, labels.remove);
          }
        }
      } else if (scopedWriteKind(intent.kind) && intent.knownMessageIDs.length > 0) {
        // Archive/read/spam name the messages known at click time. A reply
        // that arrived after must keep INBOX/UNREAD and stay out of Spam.
        // Star/category/important/labels are thread-wide below: a cached
        // subset let uncached messages escape and pull the thread back.
        this.echoes.note([intent.threadID], add, remove, Date.now(), intent.knownMessageIDs);
        const ids = intent.knownMessageIDs;
        for (let index = 0; index < ids.length; index += MAX_BATCH_MODIFY_IDS) {
          await client.batchModifyMessages(ids.slice(index, index + MAX_BATCH_MODIFY_IDS), add, remove);
        }
      } else {
        this.echoes.note([intent.threadID], add, remove);
        await client.modifyThread(intent.threadID, add, remove);
      }
      const newer = this.outbox.get(intent.threadID, intent.kind);
      if (newer && newer.seq !== intent.seq) {
        // Superseded while sending: release the claim the runner's stale
        // settlement would otherwise leak, and replay the newer intent.
        this.outbox.release(newer);
        queueMicrotask(() => this.kickOutbox());
      }
    } catch (error) {
      console.log(`[z8l] ${intent.kind} failed (will retry if it can):`, messageOf(error));
      if (isGmailQuotaError(error)) this.noteQuota(error);
      else this.noteAuthError(error);
      throw error;
    }
  }

  /** Gmail refused for good, or the retries ran out. Put the thread back where it was, say so, and offer Retry. */
  private rollBackIntent(intent: ArchiveIntent, message: string): void {
    const sessionEmail = tokenStore.load()?.email;
    if (intent.account && sessionEmail && intent.account.toLowerCase() !== sessionEmail.toLowerCase()) return;
    const current = this.cache.conversations.find((c) => c.id === intent.conversationID);
    if (current) {
      // Value-matched: only fields still holding this intent's optimistic
      // value go back. A newer edit or external change stays.
      const patch: Partial<Conversation> = {};
      const mailboxTarget: Partial<Conversation> | null =
        intent.kind === "archive" ? { mailbox: "archive", inboxTab: null }
        : intent.kind === "unarchive" ? { mailbox: "inbox" }
        : intent.kind === "trash" ? { mailbox: "trash", inboxTab: null }
        : intent.kind === "untrash" ? { mailbox: intent.prev.mailbox, inboxTab: intent.prev.inboxTab }
        : intent.kind === "spam" ? { mailbox: "spam", inboxTab: null }
        : intent.kind === "unspam" ? { mailbox: "inbox" }
        : null;
      if (mailboxTarget && current.mailbox === mailboxTarget.mailbox) {
        if (intent.kind === "untrash") {
          patch.mailbox = "trash";
          patch.inboxTab = null;
        } else {
          patch.mailbox = intent.prev.mailbox;
          patch.inboxTab = intent.prev.inboxTab;
        }
      }
      if ((intent.kind === "read" || intent.kind === "unread") && intent.prev.unread !== undefined) {
        patch.unread = rollbackValue(intent.prev.unread, intent.kind === "unread", current.unread);
      }
      if (intent.kind === "labels" && intent.prev.userLabelIDs) {
        patch.userLabelIDs = rollbackLabelIDs(
          current.userLabelIDs ?? [],
          { add: intent.add ?? [], remove: intent.remove ?? [] },
          intent.prev.userLabelIDs,
        );
      }
      if ((intent.kind === "star" || intent.kind === "unstar") && intent.prev.starred !== undefined) {
        patch.starred = rollbackValue(intent.prev.starred, intent.kind === "star", current.starred ?? false);
      }
      if (intent.kind === "category" && current.mailbox === "inbox") {
        const targetTab = (intent.add ?? []).map(inboxTabFromCategoryLabel).find((tab) => tab !== null);
        if (!targetTab || current.inboxTab === targetTab) patch.inboxTab = intent.prev.inboxTab;
      }
      if ((intent.kind === "important" || intent.kind === "unimportant") && intent.prev.important !== undefined) {
        patch.important = rollbackValue(intent.prev.important, intent.kind === "important", current.important ?? false);
      }
      if (Object.keys(patch).length > 0) {
        const from = countSnap(current);
        this.cache = patchConversation(this.cache, intent.conversationID, patch);
        if ((intent.kind === "read" || intent.kind === "unread") && patch.unread !== undefined) {
          this.cache = setConversationMessagesUnread(this.cache, intent.conversationID, patch.unread, sessionEmail);
        }
        const restored = this.cache.conversations.find((c) => c.id === intent.conversationID);
        if (restored) this.countChange(restored, countSnap(restored), from);
        this.admitConversation(intent.conversationID);
        this.persist();
        this.push();
      }
    }
    const op: WriteFailureOp =
      intent.kind === "read" ? "markRead"
      : intent.kind === "unread" ? "markUnread"
      : intent.kind === "spam" ? "setSpam"
      : intent.kind;
    const payload: WriteFailure = { op, conversationID: intent.conversationID, message };
    broadcastToWindows("z8l:write-failed", payload);
  }

  /** A sync just reached Gmail, so the network is up: do not make waiting archives sit out their backoff. */
  private outboxOnline(): void {
    if (this.outbox.size === 0) return;
    this.outbox.retryNow();
    this.kickOutbox();
  }

  private kickOutbox(): void {
    void this.outboxRunner
      .tick()
      .catch((error) => console.log("[z8l] label outbox:", messageOf(error)))
      .finally(() => this.scheduleOutbox());
  }

  private scheduleOutbox(): void {
    if (this.outboxTimer) clearTimeout(this.outboxTimer);
    this.outboxTimer = null;
    const at = this.outbox.nextWakeAt();
    if (at === null) return;
    this.outboxTimer = setTimeout(() => {
      this.outboxTimer = null;
      this.kickOutbox();
    }, Math.max(50, at - Date.now()));
    this.outboxTimer.unref?.();
  }

  async trash(conversationID: string): Promise<void> {
    if (isLocalComposeDraftID(conversationID)) {
      console.warn("[z8l] trash got a local compose draft; the renderer owns those:", conversationID);
      return;
    }
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    if (conversation.mailbox === "drafts") {
      // Gmail drafts can't be trashed, and threads.trash would also trash any real messages in the thread.
      await this.deleteDrafts(conversationID);
      return;
    }
    if (conversation.mailbox === "trash") {
      const undoRemoval = this.undoRemoval(conversationID);
      const undoCount = this.countChange(conversation, {
        ...countSnap(conversation),
        mailbox: "archive",
        inboxTab: null,
        userLabelIDs: [],
        unread: false,
      });
      const undo = () => {
        undoRemoval();
        undoCount();
      };
      const knownMessageIDs = this.messagesOf(conversationID)
        .map((m) => m.gmailMessageID)
        .filter((id): id is string => Boolean(id));
      this.cache = removeConversations(this.cache, [conversationID]);
      this.persist();
      this.push();
      if (!conversation.forkParentID && conversation.gmailThreadID) {
        const threadID = conversation.gmailThreadID;
        await this.deleteForeverRemote(conversationID, threadID, undo, knownMessageIDs);
      }
      return;
    }
    const undoCount = this.countChange(conversation, { ...countSnap(conversation), mailbox: "trash", inboxTab: null });
    void undoCount;
    // Durable intent first, then the optimistic patch: quit/crash/offline
    // replays the trash instead of diverging from Gmail.
    const intent = this.recordIntent(conversationID, "trash", [], [], {
      mailbox: conversation.mailbox,
      inboxTab: conversation.inboxTab,
    }, false);
    this.cache = patchConversation(this.cache, conversationID, { mailbox: "trash", inboxTab: null });
    this.admitConversation(conversationID);
    this.persist();
    this.push();
    if (intent) this.kickOutbox();
  }

  async untrash(conversationID: string, restore: unknown): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    const back = trashRestoreOf(restore);
    const mailbox = back?.mailbox ?? "inbox";
    const inboxTab = mailbox === "inbox" ? (back?.inboxTab ?? "primary") : null;
    const undoCount = this.countChange(conversation, { ...countSnap(conversation), mailbox, inboxTab });
    void undoCount;
    const intent = this.recordIntent(conversationID, "untrash", [], [], { mailbox, inboxTab }, false);
    this.cache = patchConversation(this.cache, conversationID, { mailbox, inboxTab });
    this.admitConversation(conversationID);
    this.persist();
    this.push();
    if (intent) this.kickOutbox();
  }

  /**
   * Delete Gmail drafts in a conversation (all of them, or only `messageIDs`).
   * Non-draft messages are left alone. Durable delete intents are enqueued
   * before the cache drops the drafts, and the outbox retries until Gmail
   * confirms — a failed or interrupted delete no longer puts the draft back
   * on screen or leaves it in Gmail to resurrect. Permanent, like Gmail's
   * own Discard drafts, so there is no Undo.
   */
  async deleteDrafts(conversationID: string, messageIDs?: string[]): Promise<void> {
    if (isLocalComposeDraftID(conversationID)) return;
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    if (!messageIDs && this.messagesOf(conversationID).length === 0) {
      // Sync can list a Drafts thread before its messages are cached. Load them so there is something to delete.
      await this.hydrateThread(conversationID).catch(() => undefined);
    }
    const removal = removeDraftMessages(this.cache, conversationID, messageIDs);
    if (removal.removed.length === 0) {
      console.warn("[z8l] no Gmail drafts to delete in", conversationID);
      return;
    }
    for (const message of removal.removed) {
      if (message.gmailMessageID) {
        this.enqueueDraftDelete({ gmailMessageID: message.gmailMessageID, reason: "deleted" });
      }
    }
    this.cache = removal.cache;
    this.admitConversation(conversationID);
    const after = this.cache.conversations.find((c) => c.id === conversationID);
    this.countChange(
      conversation,
      after
        ? countSnap(after)
        : { mailbox: "archive", inboxTab: null, userLabelIDs: [], unread: false },
    );
    this.persist();
    this.push();
    const threadID = conversation.gmailThreadID;
    if (threadID) this.echoes.note([threadID], [], ["DRAFT"]);
  }

  /**
   * Delete forever. Queued label writes go first so they cannot land after
   * it. gmailApi has no threads.delete today: deleteThreadForever uses it if
   * it appears, and otherwise fails honestly (local removal rolls back)
   * instead of re-trashing and resurrecting on the next sync.
   */
  private async deleteForeverRemote(
    conversationID: string,
    threadID: string,
    undo: UndoWrite,
    knownMessageIDs: string[],
  ): Promise<void> {
    await this.labelBatcher.drain();
    await this.writeToGmail("trash", conversationID, undo, (client) =>
      deleteThreadForever(client, threadID, knownMessageIDs),
    );
  }

  async markRead(conversationID: string): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    const undoFields = this.undoConversationPatch(conversationID, { unread: false }, true);
    const undoCount = conversation
      ? this.countChange(conversation, { ...countSnap(conversation), unread: false })
      : () => {};
    const undo = () => {
      undoFields();
      undoCount();
    };
    this.cache = setConversationMessagesUnread(
      patchConversation(this.cache, conversationID, { unread: false }),
      conversationID,
      false,
    );
    this.persist();
    this.push();
    if (conversation?.forkParentID) return;
    await this.modify("markRead", conversationID, [], ["UNREAD"], undo);
  }

  async markUnread(conversationID: string): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    const undoFields = this.undoConversationPatch(conversationID, { unread: true }, true);
    const undoCount = conversation
      ? this.countChange(conversation, { ...countSnap(conversation), unread: true })
      : () => {};
    const undo = () => {
      undoFields();
      undoCount();
    };
    this.cache = setConversationMessagesUnread(
      patchConversation(this.cache, conversationID, { unread: true }),
      conversationID,
      true,
      this.cache.account?.email,
    );
    this.admitConversation(conversationID);
    this.persist();
    this.push();
    if (conversation?.forkParentID) return;
    await this.modify("markUnread", conversationID, ["UNREAD"], [], undo);
  }

  /**
   * Clear UNREAD on every message Gmail still lists for this sidebar search.
   * The threads stored in this window are not the whole row. A second pass catches a message the first pass missed.
   */
  async markQueryRead(query: unknown, labelIds: unknown): Promise<void> {
    if (typeof query !== "string" || !isMarkReadQuery(query)) return;
    const labels = Array.isArray(labelIds) ? labelIds.filter((id): id is string => typeof id === "string" && isCountLabel(id)) : [];
    if (!this.live) return;
    await this.labelBatcher.drain();
    const first = await this.clearUnreadQuery(query);
    const second = await this.clearUnreadQuery(query);
    this.readCachedThreads(new Set([...first.threadIDs, ...second.threadIDs]));
    if (second.messageIDs.length === 0) this.zeroLabelUnread(labels);
    const session = tokenStore.load();
    if (session) {
      try {
        const token = await validAccessToken();
        await this.refreshLabelCounts(token, Priority.interactive);
      } catch {
        /* the zeroed badges stay until the next count sync */
      }
    }
    if (second.messageIDs.length === 0) this.zeroLabelUnread(labels);
    this.persist();
    this.push();
  }

  private async clearUnreadQuery(query: string): Promise<{ messageIDs: string[]; threadIDs: string[] }> {
    const found = { messageIDs: [] as string[], threadIDs: [] as string[] };
    const failure = await this.tryClient(async (client) => {
      const page = await client.listMatchingMessages(query, 2000);
      found.messageIDs = page.messageIDs;
      found.threadIDs = page.threadIDs;
      if (page.threadIDs.length > 0) this.echoes.note(page.threadIDs, [], ["UNREAD"]);
      for (let index = 0; index < page.messageIDs.length; index += 1000) {
        await client.batchModifyMessages(page.messageIDs.slice(index, index + 1000), [], ["UNREAD"]);
      }
    });
    if (failure) console.log("[z8l] mark query read:", failure);
    return found;
  }

  /** Threads this window already has. Gmail's search can include them before the per-thread write lands. */
  private readCachedThreads(threadIDs: Set<string>): void {
    if (threadIDs.size === 0) return;
    for (const conversation of this.cache.conversations) {
      if (!conversation.unread || !conversation.gmailThreadID || !threadIDs.has(conversation.gmailThreadID)) continue;
      this.countChange(conversation, { ...countSnap(conversation), unread: false });
      this.cache = setConversationMessagesUnread(
        patchConversation(this.cache, conversation.id, { unread: false }),
        conversation.id,
        false,
      );
    }
  }

  private zeroLabelUnread(labelIds: string[]): void {
    if (!this.cache.labelCounts || labelIds.length === 0) return;
    const labelCounts = { ...this.cache.labelCounts };
    let changed = false;
    for (const id of labelIds) {
      const row = labelCounts[id];
      if (!row || row.threadsUnread === 0) continue;
      labelCounts[id] = { ...row, threadsUnread: 0 };
      changed = true;
    }
    if (!changed) return;
    this.cache = {
      ...this.cache,
      labelCounts,
      accountUnread: accountUnreadFromCounts(labelCounts) ?? this.cache.accountUnread ?? null,
    };
  }

  /** Which of our mark-read filters are on. Empty when filter access has not been granted yet. */
  async autoReadFilters(): Promise<AutoReadStatus> {
    const empty: AutoReadStatus = { categories: [], labelIds: [] };
    const session = tokenStore.load();
    if (!session?.scopes.includes(GMAIL_SETTINGS_SCOPE)) return empty;
    try {
      const token = await validAccessToken();
      const filters = await new GmailAPIClient(token, { priority: Priority.interactive }).listFilters();
      return autoReadStatus(filters, this.cache.gmailLabels);
    } catch (error) {
      console.log("[z8l] auto-read filters:", messageOf(error));
      return empty;
    }
  }

  /**
   * Turn a Gmail "mark as read" filter on or off for one sidebar stream.
   * The first time, Google asks for filter access. Mail already in the mailbox is left alone.
   */
  async setAutoRead(
    target: unknown,
    on: boolean,
  ): Promise<{ ok: true; status: AutoReadStatus } | { ok: false; error: string }> {
    const spec = resolveAutoReadTarget(target, this.cache.gmailLabels);
    if (!spec) return { ok: false, error: "That mailbox can’t mark new mail read." };
    try {
      await grantScopes([GMAIL_SETTINGS_SCOPE]);
      return { ok: true, status: await this.writeAutoRead(spec.queries, on) };
    } catch (error) {
      if (!isSettingsScopeError(error)) {
        console.log("[z8l] auto-read filter failed:", messageOf(error));
        return { ok: false, error: friendlyFilterError(error) };
      }
    }
    dropGrantedScope(GMAIL_SETTINGS_SCOPE);
    try {
      await grantScopes([GMAIL_SETTINGS_SCOPE]);
      return { ok: true, status: await this.writeAutoRead(spec.queries, on) };
    } catch (error) {
      console.log("[z8l] auto-read filter failed:", messageOf(error));
      return { ok: false, error: friendlyFilterError(error) };
    }
  }

  /** Run a Gmail-settings call, asking for the settings scope once if needed. */
  private async withSettingsClient<T>(
    run: (client: GmailAPIClient) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
    const attempt = async (): Promise<T> => {
      await grantScopes([GMAIL_SETTINGS_SCOPE]);
      const token = await validAccessToken();
      return run(new GmailAPIClient(token, { priority: Priority.interactive }));
    };
    try {
      return { ok: true, value: await attempt() };
    } catch (error) {
      if (!isSettingsScopeError(error)) {
        console.log("[z8l] gmail settings failed:", messageOf(error));
        return { ok: false, error: friendlyFilterError(error) };
      }
    }
    dropGrantedScope(GMAIL_SETTINGS_SCOPE);
    try {
      return { ok: true, value: await attempt() };
    } catch (error) {
      console.log("[z8l] gmail settings failed:", messageOf(error));
      return { ok: false, error: friendlyFilterError(error) };
    }
  }

  /** Every Gmail filter, described for Settings. Empty until settings access is granted. */
  async listFilterRules(): Promise<{ id: string; description: string; block: boolean }[]> {
    const session = tokenStore.load();
    if (!session?.scopes.includes(GMAIL_SETTINGS_SCOPE)) return [];
    try {
      const token = await validAccessToken();
      const filters = await new GmailAPIClient(token, { priority: Priority.interactive }).listFilters();
      const nameOf = (id: string) => this.cache.gmailLabels.find((l) => l.id === id)?.name;
      return filters
        .filter((f) => f.id)
        .map((f) => ({ id: f.id!, description: describeFilter(f, nameOf), block: isBlockFilter(f) }));
    } catch (error) {
      console.log("[z8l] list filters:", messageOf(error));
      return [];
    }
  }

  async createFilterRule(draft: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
    const rule = buildFilterRule((draft ?? {}) as FilterDraft);
    if ("error" in rule) return { ok: false, error: rule.error };
    const result = await this.withSettingsClient((client) => client.createFilterRule(rule));
    return result.ok ? { ok: true } : result;
  }

  async deleteFilterRule(id: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
    if (typeof id !== "string" || !id.trim()) return { ok: false, error: "Missing filter." };
    const result = await this.withSettingsClient((client) => client.deleteFilter(id.trim()));
    return result.ok ? { ok: true } : result;
  }

  /** Filters & forwarding for Settings. Missing scope is a reconnect prompt, not a raw 403. */
  async listMailFilters(): Promise<
    | { ok: true; filters: MailFilterView[]; forwarding: string[] }
    | { ok: false; needsScope: true }
    | { ok: false; error: string }
  > {
    const ready = await this.settingsClientIfGranted();
    if (!ready.ok) return ready;
    try {
      const [filters, forwarding] = await Promise.all([
        ready.client.listFilters(),
        ready.client.listForwardingAddresses(),
      ]);
      const labels = this.cache.gmailLabels.map((label) => ({ id: label.id, name: label.name }));
      return {
        ok: true,
        filters: filters.filter((filter) => filter.id).map((filter) => deserializeMailFilter(filter, labels)),
        forwarding: verifiedForwardingAddresses(
          forwarding.map((row) => ({
            email: row.forwardingEmail ?? "",
            verificationStatus: row.verificationStatus ?? "",
          })),
        ),
      };
    } catch (error) {
      if (isGmailSettingsScopeError(error)) return { ok: false, needsScope: true };
      console.log("[z8l] list mail filters:", messageOf(error));
      return { ok: false, error: friendlyFilterError(error) };
    }
  }

  async grantGmailSettings(): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await grantScopes([GMAIL_SETTINGS_SCOPE]);
      return { ok: true };
    } catch (error) {
      console.log("[z8l] grant gmail settings:", messageOf(error));
      return { ok: false, error: friendlyFilterError(error) };
    }
  }

  /** Stored Google grants for Settings › Account. Empty when nobody is signed in. */
  googleScopes(): string[] {
    return tokenStore.load()?.scopes ?? [];
  }

  async countMailFilterMatches(draft: unknown): Promise<
    | { ok: true; count: number }
    | { ok: false; needsScope: true }
    | { ok: false; error: string }
  > {
    const parsed = parseMailFilterDraft(draft);
    const query = mailFilterSearchQuery(parsed);
    if (!query) return { ok: true, count: 0 };
    const ready = await this.settingsClientIfGranted();
    if (!ready.ok) return "needsScope" in ready ? ready : { ok: true, count: 0 };
    try {
      const page = await ready.client.listMatchingMessages(query, 500);
      return { ok: true, count: page.threadIDs.length };
    } catch (error) {
      if (isGmailSettingsScopeError(error)) return { ok: false, needsScope: true };
      console.log("[z8l] count filter matches:", messageOf(error));
      return { ok: false, error: "Couldn’t count matching threads." };
    }
  }

  async saveMailFilter(
    draft: unknown,
    editId?: unknown,
    applyExisting?: unknown,
  ): Promise<
    | { ok: true; warning?: string }
    | { ok: false; needsScope: true }
    | { ok: false; error: string }
  > {
    const parsed = parseMailFilterDraft(draft);
    const rule = serializeMailFilter(parsed);
    if ("error" in rule) return { ok: false, error: rule.error };
    const ready = await this.settingsClientIfGranted();
    if (!ready.ok) return ready;
    try {
      if (parsed.forward) {
        const forwarding = verifiedForwardingAddresses(
          (await ready.client.listForwardingAddresses()).map((row) => ({
            email: row.forwardingEmail ?? "",
            verificationStatus: row.verificationStatus ?? "",
          })),
        );
        if (!forwarding.includes(parsed.forward)) {
          return { ok: false, error: "Gmail requires verifying that forwarding address first." };
        }
      }
      const id = typeof editId === "string" ? editId.trim() : "";
      if (id) {
        const replaced = await replaceGmailFilter({
          create: () => ready.client.createFilterRule(rule),
          deleteOld: () => ready.client.deleteFilter(id),
        });
        if (!replaced.ok) return { ok: false, error: replaced.error };
        const applyWarning = applyExisting === true ? await this.tryApplyMailFilter(ready.client, parsed) : undefined;
        if (!replaced.deletedOld) {
          return {
            ok: true,
            warning: applyWarning ?? "Saved the new filter, but Gmail could not remove the old one.",
          };
        }
        return applyWarning ? { ok: true, warning: applyWarning } : { ok: true };
      }
      await ready.client.createFilterRule(rule);
      const applyWarning = applyExisting === true ? await this.tryApplyMailFilter(ready.client, parsed) : undefined;
      return applyWarning ? { ok: true, warning: applyWarning } : { ok: true };
    } catch (error) {
      if (isGmailSettingsScopeError(error)) return { ok: false, needsScope: true };
      console.log("[z8l] save mail filter:", messageOf(error));
      return { ok: false, error: friendlyFilterError(error) };
    }
  }

  async deleteMailFilter(id: unknown): Promise<
    | { ok: true }
    | { ok: false; needsScope: true }
    | { ok: false; error: string }
  > {
    if (typeof id !== "string" || !id.trim()) return { ok: false, error: "Missing filter." };
    const ready = await this.settingsClientIfGranted();
    if (!ready.ok) return ready;
    try {
      await ready.client.deleteFilter(id.trim());
      return { ok: true };
    } catch (error) {
      if (isGmailSettingsScopeError(error)) return { ok: false, needsScope: true };
      console.log("[z8l] delete mail filter:", messageOf(error));
      return { ok: false, error: friendlyFilterError(error) };
    }
  }

  private async settingsClientIfGranted(): Promise<
    | { ok: true; client: GmailAPIClient }
    | { ok: false; needsScope: true }
    | { ok: false; error: string }
  > {
    const session = tokenStore.load();
    if (!session) return { ok: false, error: "Sign in with Google to manage filters." };
    if (!session.scopes.includes(GMAIL_SETTINGS_SCOPE)) return { ok: false, needsScope: true };
    try {
      const token = await validAccessToken();
      return { ok: true, client: new GmailAPIClient(token, { priority: Priority.interactive }) };
    } catch (error) {
      console.log("[z8l] gmail settings token:", messageOf(error));
      return { ok: false, error: friendlyFilterError(error) };
    }
  }

  private async tryApplyMailFilter(
    client: GmailAPIClient,
    draft: ReturnType<typeof parseMailFilterDraft>,
  ): Promise<string | undefined> {
    try {
      await this.applyMailFilterToMatches(client, draft);
      return undefined;
    } catch (error) {
      console.log("[z8l] apply mail filter:", messageOf(error));
      return "Saved the filter, but matching conversations were not updated.";
    }
  }

  private async applyMailFilterToMatches(
    client: GmailAPIClient,
    draft: ReturnType<typeof parseMailFilterDraft>,
  ): Promise<void> {
    const labels = applyLabelIds(draft);
    if (labels.addLabelIds.length === 0 && labels.removeLabelIds.length === 0) return;
    const query = mailFilterSearchQuery(draft);
    if (!query) return;
    const page = await client.listMatchingMessages(query, 2000);
    if (page.threadIDs.length) this.echoes.note(page.threadIDs, labels.addLabelIds, labels.removeLabelIds);
    for (let index = 0; index < page.messageIDs.length; index += 1000) {
      await client.batchModifyMessages(
        page.messageIDs.slice(index, index + 1000),
        labels.addLabelIds,
        labels.removeLabelIds,
      );
    }
  }

  /** True Block sender: Gmail filter that deletes their future mail. */
  async blockSender(email: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
    if (typeof email !== "string" || !email.includes("@")) {
      return { ok: false, error: "Enter a sender email to block." };
    }
    const result = await this.withSettingsClient((client) => client.blockSender(email));
    return result.ok ? { ok: true } : result;
  }

  /**
   * Future mail from this address lands in `tab`. Replaces any existing
   * category filter for that from-address. Does not recategorize mail already here.
   */
  async categorizeSender(email: unknown, tab: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!isInboxTab(tab)) return { ok: false, error: "Pick a category." };
    return this.routeSender(email, { kind: "category", tab });
  }

  /**
   * Future mail from this address lands in a mailbox or category.
   * Replaces any existing from-only route filter for that sender.
   * Does not rewrite mail that is already here.
   */
  async routeSender(email: unknown, route: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
    if (typeof email !== "string" || !email.includes("@")) {
      return { ok: false, error: "Enter a sender email to route." };
    }
    if (!isSenderRoute(route)) return { ok: false, error: "Pick a destination." };
    const from = email.trim().toLowerCase();
    const result = await this.withSettingsClient(async (client) => {
      const filters = await client.listFilters();
      for (const filter of filters) {
        if (!filter.id || !isSenderRouteFilter(filter, from)) continue;
        await client.deleteFilter(filter.id);
      }
      await client.createFilterRule({ criteria: { from }, action: senderRouteFilterAction(route) });
    });
    return result.ok ? { ok: true } : result;
  }

  async vacationSettings(): Promise<
    | { ok: true; value: import("./gmailApi.js").VacationSettings }
    | { ok: false; error: string }
  > {
    const session = tokenStore.load();
    if (!session?.scopes.includes(GMAIL_SETTINGS_SCOPE)) {
      return {
        ok: true,
        value: {
          enableAutoReply: false,
          responseSubject: "",
          responseBodyPlainText: "",
          restrictToContacts: false,
          restrictToDomain: false,
        },
      };
    }
    return this.withSettingsClient((client) => client.getVacation());
  }

  async updateVacationSettings(
    settings: unknown,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const body = (settings ?? {}) as Record<string, unknown>;
    const clean: import("./gmailApi.js").VacationSettings = {
      enableAutoReply: body.enableAutoReply === true,
      responseSubject: typeof body.responseSubject === "string" ? body.responseSubject.slice(0, 500) : "",
      responseBodyPlainText:
        typeof body.responseBodyPlainText === "string" ? body.responseBodyPlainText.slice(0, 10_000) : "",
      restrictToContacts: body.restrictToContacts === true,
      restrictToDomain: body.restrictToDomain === true,
      ...(typeof body.startTime === "string" && body.startTime ? { startTime: body.startTime } : {}),
      ...(typeof body.endTime === "string" && body.endTime ? { endTime: body.endTime } : {}),
    };
    if (clean.enableAutoReply && !clean.responseBodyPlainText.trim()) {
      return { ok: false, error: "Write the auto-reply message first." };
    }
    const result = await this.withSettingsClient((client) => client.updateVacation(clean));
    return result.ok ? { ok: true } : result;
  }

  /** Send-as identities for the composer From picker. */
  async sendAsIdentities(): Promise<import("./gmailApi.js").SendAsIdentity[]> {
    if (!tokenStore.load()) return [];
    try {
      const token = await validAccessToken();
      return await new GmailAPIClient(token, { priority: Priority.interactive }).listSendAsDetails();
    } catch (error) {
      console.log("[z8l] send-as list:", messageOf(error));
      return [];
    }
  }

  private async writeAutoRead(queries: string[], on: boolean): Promise<AutoReadStatus> {
    const token = await validAccessToken();
    const client = new GmailAPIClient(token, { priority: Priority.interactive });
    const current = await client.listFilters();
    const change = autoReadChanges(current, queries, on);
    for (const query of change.create) await client.createFilter(query);
    for (const id of change.deleteIds) await client.deleteFilter(id);
    return autoReadStatus(await client.listFilters(), this.cache.gmailLabels);
  }

  /** Quota and auth failures from label mutations surface the same way sync failures do. */
  private noteLabelMutationError(error: unknown): void {
    if (isGmailQuotaError(error)) this.noteQuota(error);
    else this.noteAuthError(error);
  }

  /**
   * Delete a user label on Gmail, then drop it from the local catalog and from every thread.
   * A label that only exists in this window (`local-…`) is dropped here. 404 means Gmail already deleted it.
   */
  async deleteUserLabel(id: string): Promise<void> {
    const labelID = typeof id === "string" ? id.trim() : "";
    if (!labelID) return;
    const gen = this.accountGen;
    const onGmail = labelID.startsWith("Label_");
    if (onGmail && !this.uiPreview) {
      this.deletedLabelIDs.add(labelID);
      try {
        const token = await validAccessToken();
        await new GmailAPIClient(token, { priority: Priority.interactive }).deleteUserLabel(labelID);
      } catch (error) {
        if (!(error instanceof GmailAPIError && error.isNotFound)) {
          if (gen === this.accountGen) this.deletedLabelIDs.delete(labelID);
          this.noteLabelMutationError(error);
          throw error;
        }
      }
    }
    if (gen !== this.accountGen) return;
    this.pendingCreated = this.pendingCreated.filter((entry) => entry.label.id !== labelID);
    this.pendingRenames.delete(labelID);
    this.pendingColors.delete(labelID);
    this.forgetUserLabel(labelID);
  }

  /**
   * Create a label on Gmail and remember it here so a stale labels.list cannot drop it.
   * A name Gmail already has is adopted (its color patched when it differs)
   * instead of creating a second label. An ambiguous failure (the create may
   * have committed) reconciles by listing and adopting before failing.
   */
  async createUserLabel(input: unknown): Promise<GmailLabel> {
    const body = input && typeof input === "object" ? (input as { name?: unknown; color?: unknown }) : {};
    const name = normalizeLabelName(body.name);
    const color = normalizeGmailLabelColor(body.color);
    if (this.uiPreview || !tokenStore.load()) throw new Error("Not signed in to Gmail.");
    const gen = this.accountGen;
    const token = await validAccessToken();
    const client = new GmailAPIClient(token, { priority: Priority.interactive });
    let created: GmailLabel;
    try {
      created = await client.createUserLabel(name, color);
    } catch (error) {
      const ambiguous =
        error instanceof GmailAPIError && (error.ambiguous || error.status >= 500 || error.status === 0);
      if (!isLabelNameConflict(error) && !ambiguous) {
        this.noteLabelMutationError(error);
        throw error;
      }
      let listed: GmailLabel[];
      try {
        listed = await client.listUserLabels();
      } catch {
        this.noteLabelMutationError(error);
        throw error;
      }
      const found = listed.find((label) => label.name.toLowerCase() === name.toLowerCase());
      if (!found) {
        this.noteLabelMutationError(error);
        throw error;
      }
      created = found;
      if (color && (found.color?.backgroundColor ?? null) !== color.backgroundColor) {
        // Conflict-adopt must not fake the requested color: patch Gmail, or
        // surface the failure with Gmail's label already remembered.
        try {
          created = (await client.setUserLabelColor(found.id, color)) ?? { ...found, color };
        } catch (colorError) {
          if (gen === this.accountGen) this.rememberUserLabel(found);
          this.noteLabelMutationError(colorError);
          throw colorError;
        }
      }
    }
    if (gen !== this.accountGen) return created;
    this.deletedLabelIDs.delete(created.id);
    this.pendingCreated = this.pendingCreated.filter((entry) => entry.label.id !== created.id);
    this.pendingCreated.push({ label: created, at: Date.now() });
    this.rememberUserLabel(created);
    return created;
  }

  /** Add or remove user labels on one thread. The renderer already showed the change. */
  async setThreadUserLabels(conversationID: string, add: string[], remove: string[]): Promise<void> {
    const addIds = add.filter((id) => id.startsWith("Label_"));
    const removeIds = remove.filter((id) => id.startsWith("Label_"));
    if (!conversationID || (!addIds.length && !removeIds.length) || this.uiPreview) return;
    const conversation = this.cache.conversations.find((item) => item.id === conversationID);
    const threadID = conversation?.gmailThreadID;
    if (!conversation || !threadID) return;
    const prev = conversation.userLabelIDs ?? [];
    const next = [
      ...prev.filter((id) => !removeIds.includes(id)),
      ...addIds.filter((id) => !prev.includes(id) && !removeIds.includes(id)),
    ];
    const undoPatch = this.undoConversationPatch(conversationID, { userLabelIDs: next });
    // Sidebar badges (a label's unread, To do's total) move with the toggle,
    // not at the next counts refresh; a failed write puts both back.
    const undoCount = this.countChange(conversation, { ...countSnap(conversation), userLabelIDs: next });
    const undo = () => {
      undoPatch();
      undoCount();
    };
    this.cache = patchConversation(this.cache, conversationID, { userLabelIDs: next });
    this.admitConversation(conversationID);
    this.persist();
    this.push();
    if (conversation.forkParentID) return;
    // Through the batcher, serialized with every other label write for this
    // thread; the durable intent merges with any unsent label delta and
    // replays offline instead of rolling back and throwing.
    await this.modify("labels", conversationID, addIds, removeIds, undo);
  }

  /** Rename a user label. Gmail labels are patched there so the next sync keeps the new name. */
  async renameUserLabel(id: string, name: string): Promise<void> {
    const labelID = typeof id === "string" ? id.trim() : "";
    if (!labelID) return;
    const next = normalizeLabelName(name);
    const gen = this.accountGen;
    if (labelID.startsWith("Label_") && !this.uiPreview) {
      this.pendingRenames.set(labelID, { value: next, at: Date.now() });
      try {
        const token = await validAccessToken();
        await new GmailAPIClient(token, { priority: Priority.interactive }).updateUserLabel(labelID, next);
      } catch (error) {
        if (gen === this.accountGen && this.pendingRenames.get(labelID)?.value === next) {
          this.pendingRenames.delete(labelID);
        }
        if (error instanceof GmailAPIError && error.isNotFound) {
          // Gmail already deleted it: forget it here instead of resurrecting
          // a renamed ghost. The push removes it from the window too.
          if (gen === this.accountGen) {
            this.deletedLabelIDs.add(labelID);
            this.pendingCreated = this.pendingCreated.filter((entry) => entry.label.id !== labelID);
            this.pendingColors.delete(labelID);
            this.forgetUserLabel(labelID);
          }
          return;
        }
        this.noteLabelMutationError(error);
        throw error;
      }
    }
    if (gen !== this.accountGen) return;
    this.pendingCreated = this.pendingCreated.map((entry) =>
      entry.label.id === labelID ? { ...entry, label: { ...entry.label, name: next } } : entry,
    );
    this.applyLabelName(labelID, next);
  }

  /** Set or clear a user label's color on Gmail; returns the label Gmail stored. */
  async setUserLabelColor(id: string, color: unknown): Promise<GmailLabel | null> {
    const labelID = typeof id === "string" ? id.trim() : "";
    if (!labelID || !labelID.startsWith("Label_") || this.uiPreview) return null;
    const next = color == null ? null : normalizeGmailLabelColor(color);
    if (color != null && !next) throw new Error("That color isn't one Gmail allows for labels.");
    const gen = this.accountGen;
    this.pendingColors.set(labelID, { value: next, at: Date.now() });
    let updated: GmailLabel | null;
    try {
      const token = await validAccessToken();
      updated = await new GmailAPIClient(token, { priority: Priority.interactive }).setUserLabelColor(
        labelID,
        next,
      );
    } catch (error) {
      if (gen === this.accountGen && this.pendingColors.get(labelID)?.value === next) {
        this.pendingColors.delete(labelID);
      }
      if (error instanceof GmailAPIError && error.isNotFound && gen === this.accountGen) {
        this.deletedLabelIDs.add(labelID);
        this.pendingCreated = this.pendingCreated.filter((entry) => entry.label.id !== labelID);
        this.pendingRenames.delete(labelID);
        this.forgetUserLabel(labelID);
      }
      this.noteLabelMutationError(error);
      throw error;
    }
    if (gen !== this.accountGen) return updated;
    const current = this.cache.gmailLabels.find((label) => label.id === labelID);
    const adopted: GmailLabel | null = updated
      ? { ...current, ...updated, color: updated.color }
      : current
        ? { ...current, color: next ?? undefined }
        : null;
    if (adopted) {
      this.pendingCreated = this.pendingCreated.map((entry) =>
        entry.label.id === labelID ? { ...entry, label: adopted } : entry,
      );
      this.rememberUserLabel(adopted);
    }
    return adopted;
  }

  private rememberUserLabel(label: GmailLabel): void {
    const gmailLabels = [
      ...this.cache.gmailLabels.filter(
        (item) => item.id !== label.id && item.name.toLowerCase() !== label.name.toLowerCase(),
      ),
      label,
    ].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    // Seed a zero count for a brand-new label so its badge is defined
    // before the next counts refresh; never overwrite a real count.
    let labelCounts = this.cache.labelCounts;
    if (labelCounts && !Object.prototype.hasOwnProperty.call(labelCounts, label.id)) {
      labelCounts = { ...labelCounts, [label.id]: { threadsUnread: 0, threadsTotal: 0 } };
    }
    if (gmailLabelsEqual(this.cache.gmailLabels, gmailLabels) && labelCounts === this.cache.labelCounts) return;
    this.cache = { ...this.cache, gmailLabels, labelCounts };
    this.persist();
    this.push();
  }

  private applyLabelName(id: string, name: string): void {
    if (!this.cache.gmailLabels.some((label) => label.id === id)) return;
    const gmailLabels = this.cache.gmailLabels
      .map((label) => (label.id === id ? { ...label, name } : label))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    if (gmailLabelsEqual(this.cache.gmailLabels, gmailLabels)) return;
    this.cache = { ...this.cache, gmailLabels };
    this.persist();
    this.push();
  }

  /** Remove one label from the catalog, sidebar counts, and cached threads, then push. */
  private forgetUserLabel(id: string): void {
    const gmailLabels = this.cache.gmailLabels.filter((label) => label.id !== id);
    let labelCounts = this.cache.labelCounts;
    if (labelCounts && Object.prototype.hasOwnProperty.call(labelCounts, id)) {
      labelCounts = { ...labelCounts };
      delete labelCounts[id];
    }
    const conversations = this.cache.conversations.map((conversation) => {
      if (!conversation.userLabelIDs?.includes(id)) return conversation;
      return {
        ...conversation,
        userLabelIDs: conversation.userLabelIDs.filter((labelID) => labelID !== id),
      };
    });
    const labelsChanged = gmailLabels.length !== this.cache.gmailLabels.length;
    const countsChanged = labelCounts !== this.cache.labelCounts;
    const threadsChanged = conversations.some((conversation, index) => conversation !== this.cache.conversations[index]);
    if (!labelsChanged && !countsChanged && !threadsChanged) return;
    this.cache = { ...this.cache, gmailLabels, conversations, labelCounts };
    this.persist();
    this.push();
  }

  /**
   * Snooze/mute have no Gmail API; mirror them as z8l/* user labels so the
   * state is at least visible (and filterable) in Gmail instead of silently
   * diverging. The label is created on first use.
   */
  async syncThreadTag(conversationID: string, tag: unknown, on: boolean): Promise<void> {
    const name = tag === "snoozed" ? "z8l/Snoozed" : tag === "muted" ? "z8l/Muted" : null;
    if (!name || this.uiPreview || !tokenStore.load()) return;
    try {
      let label = this.cache.gmailLabels.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!label) {
        if (!on) return;
        label = await this.createUserLabel({ name });
      }
      await this.setThreadUserLabels(conversationID, on ? [label.id] : [], on ? [] : [label.id]);
    } catch (error) {
      console.log(`[z8l] ${name} label sync:`, messageOf(error));
    }
  }

  /** Star/unstar syncs to Gmail's STARRED label (durable intent + batcher). */
  async setStarred(conversationID: string, starred: boolean): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    const undoFields = this.undoConversationPatch(conversationID, { starred });
    this.cache = patchConversation(this.cache, conversationID, { starred });
    this.persist();
    this.push();
    if (conversation.forkParentID) return;
    if (starred) await this.modify("star", conversationID, ["STARRED"], [], undoFields);
    else await this.modify("unstar", conversationID, [], ["STARRED"], undoFields);
  }

  /** Move a thread to a Gmail inbox category (durable intent + batcher). */
  async setInboxCategory(conversationID: string, tab: unknown): Promise<void> {
    if (!isInboxTab(tab)) return;
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    if (conversation.mailbox !== "inbox") return;
    if (conversation.inboxTab === tab) return;
    const delta = categoryModifyDelta(tab);
    const prevMailbox = { mailbox: conversation.mailbox, inboxTab: conversation.inboxTab };
    const undoFields = this.undoConversationPatch(conversationID, { inboxTab: tab });
    const undoCount = this.countChange(conversation, { ...countSnap(conversation), inboxTab: tab });
    this.cache = patchConversation(this.cache, conversationID, { inboxTab: tab });
    this.admitConversation(conversationID);
    this.persist();
    this.push();
    if (conversation.forkParentID) return;
    await this.modify(
      "category",
      conversationID,
      delta.add,
      delta.remove,
      () => {
        undoFields();
        undoCount();
      },
      prevMailbox,
    );
  }

  /** Important/unimportant syncs to Gmail's IMPORTANT label (durable intent + batcher). */
  async setImportant(conversationID: string, important: boolean): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    const undoFields = this.undoConversationPatch(conversationID, { important });
    this.cache = patchConversation(this.cache, conversationID, { important });
    this.persist();
    this.push();
    if (conversation.forkParentID) return;
    if (important) await this.modify("important", conversationID, ["IMPORTANT"], [], undoFields);
    else await this.modify("unimportant", conversationID, [], ["IMPORTANT"], undoFields);
  }

  async pin(conversationID: string, pinned: boolean): Promise<void> {
    this.cache = patchConversation(this.cache, conversationID, {
      pinnedAt: pinned ? new Date().toISOString() : null,
    });
    this.persist();
    this.push();
  }

  renamePerson(email: string, name: string): Bootstrap {
    const trimmed = name.trim();
    const key = email.trim().toLowerCase();
    if (!trimmed || !key) return this.bootstrap();
    if (this.cache.account?.email.toLowerCase() === key) return this.bootstrap();
    const prev = this.cache.people[key];
    this.cache = {
      ...this.cache,
      people: {
        ...this.cache.people,
        [key]: {
          name: trimmed,
          email: key,
          initials: initialsFrom(trimmed),
          color: prev?.color ?? "gray",
          title: prev?.title,
          company: prev?.company,
          phone: prev?.phone,
          website: prev?.website,
          address: prev?.address,
          signatureText: prev?.signatureText,
          signaturePhones: prev?.signaturePhones,
          signatureLocked: prev?.signatureLocked,
          nameLocked: true,
          nameSource: "contact",
          seenNames: prev?.seenNames,
          pictureURL: prev?.pictureURL,
        },
      },
    };
    this.persist();
    this.push();
    return this.bootstrap();
  }

  lockSignature(email: string, signature: string, conversationID: string, messageID: string): Bootstrap {
    const text = signature.trim();
    const key = email.trim().toLowerCase();
    if (!key) return this.bootstrap();
    const prev = this.cache.people[key];
    if (!prev) return this.bootstrap();
    if (!text) {
      const cleared = { ...prev, signatureLocked: true as const };
      delete cleared.signatureText;
      this.cache = { ...this.cache, people: { ...this.cache.people, [key]: cleared } };
      this.persist();
      this.push();
      return this.bootstrap();
    }
    const profile = parseProfile(text, prev.name, key);
    const extra = profile.phones.filter((phone) => phone && phone !== profile.phone);
    const person = {
      ...prev,
      title: profile.title || undefined,
      company: profile.company || undefined,
      phone: profile.phone || undefined,
      website: profile.website || undefined,
      address: profile.address || undefined,
      signatureText: text,
      signatureLocked: true as const,
    };
    if (extra.length) person.signaturePhones = extra;
    else delete person.signaturePhones;
    const list = this.cache.messages[conversationID];
    const messages = list
      ? {
          ...this.cache.messages,
          [conversationID]: list.map((message) => (message.id === messageID ? { ...message, signatureBody: text } : message)),
        }
      : this.cache.messages;
    this.cache = {
      ...this.cache,
      people: { ...this.cache.people, [key]: person },
      messages,
    };
    this.persist();
    this.push();
    return this.bootstrap();
  }

  async poll(reason: PollReason = "timer"): Promise<void> {
    if (!this.live) return;
    if (!tokenStore.load()) return;
    this.sweepQuotaBackoff(true);
    if (this.inQuotaBackoff()) return;
    const decision = decidePoll({
      reason,
      syncing: this.syncing,
      now: Date.now(),
      lastFocusPollAt: this.lastFocusPollAt,
    });
    if (reason === "focus" && decision !== "skip") this.lastFocusPollAt = Date.now();
    if (decision === "skip") return;
    // The queue coalesces: a poll during a sync becomes the one waiting sync.
    await this.queueSync("automatic", false);
  }

  /** Sleep, lock, or a dropped network left the relay socket stale. Rejoin and catch up. */
  reconnectPush(): void {
    this.gmailPush?.reconnectIfNeeded?.();
  }

  setWindowFocused(focused: boolean): void {
    if (this.windowFocused === focused) return;
    this.windowFocused = focused;
    if (this.live) this.armLiveTimer();
  }

  /** A Gmail push notification arrived. Sync now unless we already hold that history id. */
  private async nudge(historyId: string): Promise<void> {
    if (!this.live) return;
    if (!isNewerThanSynced(historyId, this.cache.historyID)) return;
    this.sweepQuotaBackoff(true);
    if (this.inQuotaBackoff()) return;
    await this.queueSync("automatic", false);
  }

  syncedHistoryID(): string {
    return this.cache.historyID;
  }

  pushStatus(): PushStatus {
    return this.gmailPush?.status ?? { state: "off" };
  }

  private readonly pushHealthMonitor = createPushHealthMonitor({
    onChange: (snapshot) => broadcastToWindows("z8l:push-health", snapshot),
  });
  private pushHealthTimer: ReturnType<typeof setInterval> | null = null;

  pushHealth(): PushHealthSnapshot {
    this.notePushHealth();
    return this.pushHealthMonitor.snapshot();
  }

  reconnectPushAndCheck(): void {
    this.reconnectPush();
    void this.checkMail();
  }

  private notePushHealth(): void {
    const status = this.pushStatus();
    const socket =
      this.gmailPush instanceof RelayPush
        ? this.gmailPush.healthSocket()
        : { joined: status.state === "active", lastHeartbeatAt: status.state === "active" ? Date.now() : null };
    const state = !this.live || status.state === "off"
      ? "connected"
      : pushHealthFromRelay(status, { ...socket, now: Date.now() });
    this.pushHealthMonitor.note(state, status.detail);
  }

  private armPushHealth(): void {
    if (this.pushHealthTimer) return;
    this.pushHealthTimer = setInterval(() => this.notePushHealth(), 2_000);
    this.pushHealthTimer.unref?.();
    this.notePushHealth();
  }

  private stopPushHealth(): void {
    if (this.pushHealthTimer) clearInterval(this.pushHealthTimer);
    this.pushHealthTimer = null;
    this.pushHealthMonitor.note("connected");
  }

  private startLive(): void {
    // Draft deletes queued under this account (or waiting for it) retry now.
    this.draftDeleteOutbox.kick();
    this.stopLive();
    this.gmailPush = createGmailPush(
      (historyId) => void this.nudge(historyId),
      () => void this.poll("push"),
      (payload) => this.remoteDismissListener?.(payload),
    );
    this.gmailPush?.start();
    this.armLiveTimer();
    this.armPushHealth();
  }

  private armLiveTimer(): void {
    if (this.liveTimer) {
      clearTimeout(this.liveTimer);
      this.liveTimer = null;
    }
    const wait = fallbackPollMs(this.windowFocused, this.syncHealth.snapshot().consecutiveFailures);
    this.liveTimer = setTimeout(() => {
      void this.poll("timer");
      this.armLiveTimer();
    }, wait);
  }

  private stopLive(): void {
    if (this.liveTimer) {
      clearTimeout(this.liveTimer);
      this.liveTimer = null;
    }
    this.gmailPush?.stop();
    this.stopPushHealth();
  }

  private queueSync(kind: SyncKind, userVisible: boolean): Promise<boolean> {
    return this.syncQueue.enqueue({ kind, userVisible });
  }

  private async runQueuedSync(request: SyncFixRequest, gen: number): Promise<boolean> {
    if (request.part && request.part !== "mail") return this.runScopedSync(request.part, gen);
    return this.sync(request.kind, request.userVisible, gen);
  }

  /** Throw when this sync was abandoned by the watchdog; its writes must not land. */
  private assertSyncCurrent(): void {
    const gen = this.syncContext.getStore();
    if (gen !== undefined && this.syncQueue.isAbandoned(gen)) {
      throw new Error("Sync was abandoned by the watchdog.");
    }
  }

  private async sync(kind: SyncKind, userVisible: boolean, gen: number): Promise<boolean> {
    if (!tokenStore.load()) return false;
    if (!userVisible && this.inQuotaBackoff()) return false;
    this.syncing = true;
    this.noteMailSyncing();
    const accountGen = this.accountGen;
    const authErrorBefore = this.authError;
    const healthBefore = JSON.stringify(this.syncHealth.snapshot());
    if (userVisible) this.showSyncStep("Checking for mail…", 0.08);
    try {
      try {
        await this.runSync(kind, userVisible, false);
        this.assertSyncCurrent();
        if (accountGen !== this.accountGen) return false;
        this.markSyncSuccess();
        this.clearQuotaBackoff();
        this.outboxOnline();
        return true;
      } catch (error) {
        if (error instanceof GmailAPIError && error.isUnauthorized && !this.syncQueue.isAbandoned(gen)) {
          console.log("[z8l] Gmail 401, forcing token refresh");
          await this.runSync(kind, userVisible, true);
          this.assertSyncCurrent();
          if (accountGen !== this.accountGen) return false;
          this.markSyncSuccess();
          this.clearQuotaBackoff();
          this.outboxOnline();
          return true;
        }
        throw error;
      }
    } catch (error) {
      if (this.syncQueue.isAbandoned(gen) || accountGen !== this.accountGen) return false;
      if (isCanceled(error)) return false;
      this.recordFailure(error, userVisible);
      return false;
    } finally {
      if (!this.syncQueue.isAbandoned(gen) && accountGen === this.accountGen) {
        this.syncing = false;
        if (userVisible) {
          this.syncFraction = 0;
          this.syncLabel = "";
          this.pushProgress();
        }
        const healthMoved = JSON.stringify(this.syncHealth.snapshot()) !== healthBefore;
        const syncedAt = this.cache.lastSyncedAt;
        const syncedAtStaleForRenderer =
          syncedAt !== null &&
          (this.lastPushedSyncedAt === null || syncedAt - this.lastPushedSyncedAt >= 120_000);
        if (
          userVisible ||
          healthMoved ||
          syncedAtStaleForRenderer ||
          this.authError !== authErrorBefore ||
          this.mailSyncingPushed
        ) {
          this.push();
        }
        this.mailSyncingPushed = false;
      }
    }
  }

  private async runSync(kind: SyncKind, userVisible: boolean, forceRefresh: boolean): Promise<void> {
    const session = tokenStore.load();
    if (!session) return;
    const token = await validAccessToken(forceRefresh);
    const email = session.email;
    // Inbox mail lands first. Labels, send-as, and drafts wait until that check finishes.
    if (userVisible) this.showSyncStep("Checking for mail…", 0.12);
    if (kind === "full") {
      await this.runFullSync(email, token, userVisible);
    } else {
      this.mailboxChangedThisSync = false;
      await this.syncMailboxChanges(email, token, userVisible);
    }
    this.assertSyncCurrent();
    if (userVisible) this.showSyncStep("Syncing labels…", 0.78);
    await this.refreshUserLabels(
      token,
      kind === "full" || userVisible || this.cache.gmailLabels.length === 0,
      userVisible ? Priority.interactive : Priority.background,
    );
    await this.refreshSendAs(token);
    this.assertSyncCurrent();
    if (kind === "full") {
      if (userVisible) await this.pullDraftsIsolated(email, token);
      if (userVisible) this.showSyncStep("Updating label counts…", 0.92);
      await this.refreshLabelCounts(token, userVisible ? Priority.interactive : Priority.background);
      return;
    }
    if (userVisible) await this.pullDraftsIsolated(email, token);
  }

  /** A drafts failure must not fail a mail sync that already landed. */
  private async pullDraftsIsolated(email: string, token: string): Promise<void> {
    try {
      await this.pullDrafts(email, token);
    } catch (error) {
      if (isGmailQuotaError(error)) throw error;
      if (this.noteAuthError(error)) throw error;
      if (error instanceof GmailPartialFetchError) this.parkFailed(error);
      console.log("[z8l] drafts sync failed (mail sync kept):", messageOf(error));
    }
  }

  /** Catch-up/peek failures are isolated from history sync, except quota/auth. */
  private async isolatedSyncStep(label: string, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (isGmailQuotaError(error)) throw error;
      if (this.noteAuthError(error)) throw error;
      this.assertSyncCurrent();
      console.log(`[z8l] ${label} failed (history sync kept):`, messageOf(error));
    }
  }

  /** History, and a peek when that history did not already rebuild the mailbox. */
  private async syncMailboxChanges(email: string, token: string, userVisible: boolean): Promise<boolean> {
    let didFull = false;
    if (this.cache.catchUpTokens) {
      await this.isolatedSyncStep("catch-up continuation", () => this.runCatchUp(email, token, false));
    }
    this.assertSyncCurrent();
    if (this.cache.historyID) {
      try {
        await this.runIncrementalSync(email, token);
      } catch (error) {
        if (error instanceof GmailSyncError && error.kind === "historyExpired") {
          const decision = this.resyncGate.decide(Date.now(), this.cache.historyID, userVisible);
          if (decision === "skip") {
            // Same stuck cursor, recovery already ran this interval. Refetching
            // the same delta every poll burned the quota that would fix it.
            console.log(
              `[z8l] history expired for ${email}; recovery already ran, next full resync in ${Math.round(this.resyncGate.retryInMs(Date.now()) / 1000)}s`,
            );
            return false;
          }
          if (error.threadIDs.length > 0) this.rememberPending(error.threadIDs);
          if (decision === "full") {
            console.log(`[z8l] history expired for ${email}, full sync`);
            const overlap = this.knownThreadIDs();
            await this.runFullSync(email, token, userVisible);
            didFull = true;
            await this.isolatedSyncStep("catch-up after resync", () => this.runCatchUp(email, token, true, overlap));
            await this.isolatedSyncStep("pending drain", () => this.drainPending(email, token));
          } else {
            console.log(
              `[z8l] history expired for ${email}; bounded recovery, next full resync in ${Math.round(this.resyncGate.retryInMs(Date.now()) / 1000)}s`,
            );
            await this.isolatedSyncStep("catch-up recovery", () =>
              this.runCatchUp(email, token, true, this.knownThreadIDs()),
            );
            await this.isolatedSyncStep("peek recovery", () => this.runPeekNew(email, token, true));
            await this.isolatedSyncStep("pending drain", () => this.drainPending(email, token));
          }
        } else {
          throw error;
        }
      }
    } else {
      await this.runFullSync(email, token, userVisible);
      didFull = true;
    }
    this.assertSyncCurrent();
    if ((this.cache.pendingThreadIDs?.length ?? 0) > 0) {
      await this.isolatedSyncStep("pending drain", () => this.drainPending(email, token));
    }
    if (!didFull) {
      const work = incrementalSyncWork({
        didFull: false,
        peekDue: this.peekIsDue(),
        catchUpTokens: Boolean(this.cache.catchUpTokens),
        mailboxChanged: this.mailboxChangedThisSync,
        userVisible,
      });
      // The full Inbox/Sent walk is the periodic safety net, not every push.
      if (work.restartCatchUp && this.knownThreadIDs().size > 0) {
        await this.isolatedSyncStep("catch-up restart", () =>
          this.runCatchUp(email, token, true, this.knownThreadIDs()),
        );
      }
      void this.refreshSentHead().catch((error) => {
        console.log("[z8l] sent head refresh failed:", messageOf(error));
      });
      if (work.peek) await this.isolatedSyncStep("peek", () => this.runPeekNew(email, token));
      // Periodic reconciliation, after history/catch-up/peek have had
      // their chance so it only queues what they missed. A full sync
      // already listed every mailbox and gap-reconciled, so this runs
      // on the incremental path only; quota backoff defers it without
      // consuming the interval.
      if (
        !this.inQuotaBackoff() &&
        reconcileDue({
          now: Date.now(),
          lastReconcileAt: this.lastReconcileAt,
          launchedAt: this.reconcileLaunchedAt,
          lastSyncedAt: this.cache.lastSyncedAt,
        })
      ) {
        await this.isolatedSyncStep("reconcile", () => this.runReconcile(email, token));
      }
      if (work.refreshLabelCounts) {
        if (userVisible) this.showSyncStep("Updating label counts…", 0.92);
        await this.refreshLabelCounts(token, userVisible ? Priority.interactive : Priority.background);
      }
    }
    return didFull;
  }

  private peekIsDue(): boolean {
    const peekEvery = this.gmailPush?.active ? PEEK_EVERY_WITH_PUSH_MS : PEEK_EVERY_MS;
    return Date.now() - this.peekedAt >= peekEvery;
  }

  /**
   * One reconciliation pass: list the first page of every mailbox, diff
   * against the cache, and re-fetch disagreements through the pending
   * drain (absence never evicts; the fetched labels re-file the thread).
   *
   * lastReconcileAt stamps on attempt, not success: a persistently
   * failing pass retries next interval instead of on every poll, and a
   * quota/auth failure still propagates through isolatedSyncStep. Other
   * errors are isolated there, so a failed pass never fails the sync.
   * Listing is sequential and all-or-nothing — a partial set of lists
   * would manufacture absent/moved candidates from missing data.
   */
  private async runReconcile(email: string, token: string): Promise<void> {
    this.lastReconcileAt = Date.now();
    const client = new GmailAPIClient(token, { priority: Priority.background });
    const fresh: Partial<Record<ReconcileMailbox, FreshMailboxList>> = {};
    for (const list of RECONCILE_LISTS) {
      const page = await client.messageThreadPage({
        labelIds: list.labelIds,
        query: list.query,
        maxResults: RECONCILE_PAGE_THREADS,
        minThreads: RECONCILE_PAGE_THREADS,
      });
      fresh[list.mailbox] = { ids: page.ids, exhausted: !page.nextPageToken };
    }
    this.assertSyncCurrent();
    const now = Date.now();
    for (const [id, queuedAt] of this.recentlyReconciled) {
      if (now - queuedAt >= RECONCILE_SUPPRESS_MS) this.recentlyReconciled.delete(id);
    }
    const result = reconcileCandidates({
      local: this.cache.conversations,
      fresh,
      pendingIDs: new Set(this.cache.pendingThreadIDs ?? []),
      suppressIDs: new Set(this.recentlyReconciled.keys()),
    });
    const { counts } = result;
    console.log(
      `[z8l] reconcile ${email}: ${counts.freshThreads} fresh, ${counts.unknown} unknown, ` +
        `${counts.moved} moved, ${counts.absent} absent, queueing ${result.gmailThreadIDs.length}` +
        (counts.cappedOut > 0 ? ` (${counts.cappedOut} over cap)` : ""),
    );
    if (result.gmailThreadIDs.length === 0) return;
    for (const id of result.gmailThreadIDs) this.recentlyReconciled.set(id, now);
    this.rememberPending(result.gmailThreadIDs);
    await this.drainPending(email, token);
  }

  /** One menu choice. `all` stays on the normal sync path. */
  private async runScopedSync(part: Exclude<SyncPart, "all">, gen: number): Promise<boolean> {
    if (!tokenStore.load()) return false;
    this.syncing = true;
    this.noteMailSyncing();
    const accountGen = this.accountGen;
    try {
      const session = tokenStore.load();
      if (!session) return false;
      const token = await validAccessToken();
      if (part === "labels") {
        this.showSyncStep("Syncing labels…", 0.2);
        const changed = await this.refreshUserLabels(token, true, Priority.interactive);
        if (changed && accountGen === this.accountGen) {
          this.showSyncStep("Updating label counts…", 0.6);
          await this.refreshLabelCounts(token, Priority.interactive);
        }
        return true;
      }
      if (part === "drafts") {
        await this.pullDrafts(session.email, token);
        return true;
      }
      if (part === "counts") {
        this.showSyncStep("Updating label counts…", 0.4);
        await this.refreshLabelCounts(token, Priority.interactive);
        return true;
      }
      this.showSyncStep("Checking for mail…", 0.2);
      await this.syncMailboxChanges(session.email, token, true);
      this.assertSyncCurrent();
      if (accountGen !== this.accountGen) return false;
      this.markSyncSuccess();
      return true;
    } catch (error) {
      if (this.syncQueue.isAbandoned(gen) || accountGen !== this.accountGen) return false;
      if (!isCanceled(error)) this.recordFailure(error, true);
      return false;
    } finally {
      if (!this.syncQueue.isAbandoned(gen) && accountGen === this.accountGen) {
        this.syncing = false;
        this.syncFraction = 0;
        this.syncLabel = "";
        this.pushProgress();
        this.push();
        this.mailSyncingPushed = false;
      }
    }
  }

  /** Replace sidebar badges with Gmail's label counts. A failed call leaves the previous numbers in place. */
  private async refreshLabelCounts(token: string, priority: PriorityValue = Priority.background): Promise<void> {
    if (this.inQuotaBackoff()) return;
    const gen = ++this.countGen;
    const accountGen = this.accountGen;
    try {
      const counts = await new GmailAPIClient(token, { priority }).labelThreadCounts(
        sidebarLabelIds(this.cache.gmailLabels.map((label) => label.id)),
      );
      // A local count shift (or a newer refresh, or an account switch) while
      // this was in flight wins; applying these totals would clobber it.
      if (gen !== this.countGen || accountGen !== this.accountGen) return;
      const accountUnread = accountUnreadFromCounts(counts) ?? this.cache.accountUnread ?? null;
      if (labelCountsEqual(this.cache.labelCounts, counts) && accountUnread === (this.cache.accountUnread ?? null)) return;
      this.cache = { ...this.cache, labelCounts: counts, accountUnread };
      this.persist();
      this.push();
    } catch (error) {
      if (isGmailQuotaError(error)) this.noteQuota(error);
      else {
        this.noteAuthError(error);
        console.log("[z8l] label counts failed:", messageOf(error));
      }
    }
  }

  private async runFullSync(email: string, token: string, userVisible: boolean): Promise<void> {
    const historyID = this.cache.historyID;
    let mail: SyncedMail;
    try {
      mail = await GmailSync.pull(
        email,
        token,
        async (fraction, label) => {
          if (!userVisible) return;
          this.syncFraction = fraction;
          this.syncLabel = label;
          this.pushProgress();
        },
        async (inbox) => {
          this.ingest(inbox);
          if (!this.cache.account) {
            this.cache.account = accountFromProfile(email, tokenStore.load()?.name ?? email);
          }
          this.persist();
          this.push();
        },
      );
    } catch (error) {
      // The gate is consumed only by a full sync that succeeds.
      this.resyncGate.recordFullFailure(Date.now(), historyID);
      throw error;
    }
    this.assertSyncCurrent();
    this.resyncGate.recordFullSuccess(Date.now());
    // Gap reconciliation: local threads the fresh first pages say moved
    // during the gap (archived/trashed/spammed elsewhere) get re-fetched and
    // re-filed via the pending drain — absence alone never evicts.
    const localBefore = this.cache.conversations.map((c) => ({
      gmailThreadID: c.gmailThreadID,
      mailbox: c.mailbox,
      lastMessageAt: c.lastMessageAt,
    }));
    this.ingest({
      ...mail,
      historyID: mail.historyID,
      pageCursors: mail.pageCursors,
      removedIDs: (mail as { removedConversationIDs?: string[] }).removedConversationIDs,
    });
    if (mail.listPrefixes) {
      // Merge, never wipe: tab/label/search prefixes the full pull did not
      // rebuild stay established instead of re-walking from scratch.
      this.cache = { ...this.cache, listPrefixes: mergeListPrefixes(this.cache.listPrefixes, mail.listPrefixes) };
      const freshOldestAt: Record<string, number> = {};
      for (const conversation of mail.conversations) {
        const key = `box:${conversation.mailbox}`;
        const at = Date.parse(conversation.lastMessageAt);
        if (Number.isFinite(at) && (freshOldestAt[key] === undefined || at < freshOldestAt[key])) {
          freshOldestAt[key] = at;
        }
      }
      const exhausted: Record<string, boolean> = {};
      for (const key of Object.keys(mail.listPrefixes)) {
        exhausted[key] = !(mail.pageCursors?.[key]);
      }
      const candidates = gapReconcileCandidates({
        local: localBefore,
        fresh: mail.listPrefixes,
        exhausted,
        freshOldestAt,
        alreadyFetched: new Set(
          mail.conversations.map((c) => c.gmailThreadID).filter((id): id is string => Boolean(id)),
        ),
      });
      if (candidates.gmailThreadIDs.length > 0) {
        console.log(`[z8l] gap reconcile: re-fetching ${candidates.gmailThreadIDs.length} moved thread(s)`);
        this.rememberPending(candidates.gmailThreadIDs);
      }
    }
    this.parkFailed(mail);
    // A full sync just listed every mailbox and gap-reconciled above;
    // the periodic pass is not due again for a full interval.
    this.lastReconcileAt = Date.now();
    if (!this.cache.account) {
      this.cache.account = accountFromProfile(email, tokenStore.load()?.name ?? email);
    }
    this.persist();
    this.push();
    console.log(`[z8l] synced ${mail.conversations.length} threads for ${email}`);
    this.warmNewestBodies();
    this.warmEsignThreads();
    this.inviteBackground();
    void this.refreshPhotos();
  }

  private async runIncrementalSync(email: string, token: string): Promise<void> {
    const delta = await GmailSync.pullChanges(email, token, this.cache.historyID, {
      echoes: this.echoes,
      pendingThreadIDs: this.cache.pendingThreadIDs,
      requiredByThread: this.pendingRequiredMap(),
      knownThreadIDs: this.knownThreadIDs(),
    });
    this.applyHistoryDelta(email, delta);
  }

  /** Gmail thread ids already in this mailbox. A 404 for one of these is a delete, not a retry. */
  private knownThreadIDs(): Set<string> {
    return new Set(this.cache.conversations.map((c) => c.gmailThreadID).filter((id): id is string => Boolean(id)));
  }

  /**
   * Known threads this mailbox currently keeps out of Inbox (archive, sent, trash, …).
   * Gmail listing one of these in Inbox means a reply (or unarchive) landed and we have to re-fetch.
   * Spam stays out: a spam thread listed in Inbox is not treated as a restore.
   */
  private staleInboxThreadIDs(): Set<string> {
    return new Set(
      this.cache.conversations
        .filter(isStaleInboxThread)
        .map((conversation) => conversation.gmailThreadID as string),
    );
  }

  /** Keep thread ids that history named and this poll could not fetch. */
  private rememberPending(threadIDs: readonly string[]): void {
    const next = [...new Set([...(this.cache.pendingThreadIDs ?? []), ...threadIDs].filter((id) => id.length > 0))];
    if (next.length === (this.cache.pendingThreadIDs?.length ?? 0)) return;
    console.log(`[z8l] holding ${next.length} threads until Gmail returns them`);
    this.cache = { ...this.cache, pendingThreadIDs: next };
    this.persist();
  }

  /**
   * Apply one history result. A thread that was not ready stays in `pendingThreadIDs`
   * and the history cursor still moves, so the next poll retries that thread instead of
   * the whole history list.
   */
  /** Keep the message ids a short read still owes us. After several misses, accept the thread. */
  private notePendingRequired(delta: SyncedDelta): Set<string> {
    const state = this.ensurePendingState();
    let changed = unionSyncFixRequired(state, delta.pendingRequired ?? {});
    const { giveUp, changed: missChanged } = noteSyncFixMisses(state, delta.withheldThreadIDs ?? [], Date.now());
    changed = changed || missChanged;
    for (const id of giveUp) {
      console.log(`[z8l] giving up on a short read of ${id} after repeated misses`);
      clearSyncFixPending(state, id);
      changed = true;
    }
    const still = new Set(delta.pendingThreadIDs);
    if (pruneSyncFixPending(state, still)) changed = true;
    if (changed) this.savePendingState();
    return new Set(giveUp);
  }

  private applyHistoryDelta(email: string, delta: SyncedDelta): void {
    this.assertSyncCurrent();
    if (delta.receivedCount) {
      try {
        this.onReceivedMail?.(delta.receivedCount);
      } catch {
        /* statistics must never break sync */
      }
    }
    const state = this.ensurePendingState(email);
    const requiredBefore = this.pendingRequiredMap();
    const giveUp = this.notePendingRequired(delta);
    // Withhold a short read that is still missing a previously required
    // message, even if this delta's own required set was narrower.
    const conversations: SyncedDelta["conversations"] = [];
    const messages: SyncedDelta["messages"] = { ...delta.messages };
    const withheld: string[] = [];
    for (const conversation of delta.conversations) {
      const threadID = conversation.gmailThreadID;
      const required = threadID ? requiredBefore.get(threadID) : undefined;
      if (threadID && required && !giveUp.has(threadID)) {
        const present = new Set(
          (delta.messages[conversation.id] ?? []).map((m) => m.gmailMessageID).filter(Boolean),
        );
        if (required.some((id) => !present.has(id))) {
          withheld.push(threadID);
          delete messages[conversation.id];
          continue;
        }
      }
      conversations.push(conversation);
      if (threadID && clearSyncFixPending(state, threadID)) this.savePendingState();
    }
    // 404 park: a known thread Gmail could not return is not deleted on the
    // first 404. Park it, recheck on a later poll, delete only if it 404s again.
    const removed: string[] = [];
    const parkedRemovals: string[] = [];
    for (const conversationID of delta.removedConversationIDs) {
      const conversation = this.cache.conversations.find((c) => c.id === conversationID);
      const threadID = conversation?.gmailThreadID;
      if (!conversation || !threadID || conversation.forkParentID) {
        removed.push(conversationID);
        continue;
      }
      if (noteSyncFixRemoval(state, threadID, Date.now())) {
        clearSyncFixPending(state, threadID);
        removed.push(conversationID);
      } else {
        parkedRemovals.push(threadID);
      }
    }
    if (parkedRemovals.length > 0) this.savePendingState();
    const pending = [...new Set([...delta.pendingThreadIDs, ...withheld, ...parkedRemovals])];
    const had = new Set(this.cache.pendingThreadIDs ?? []);
    const parked = pending.filter((id) => !had.has(id));
    if (parked.length > 0) {
      console.log(`[z8l] ${parked.length} threads were not ready; retrying until Gmail returns them`);
    }
    const quiet = conversations.length === 0 && removed.length === 0 && delta.people.length === 0;
    if (!quiet) this.mailboxChangedThisSync = true;
    if (quiet) {
      const historyMoved = Boolean(delta.historyID) && delta.historyID !== this.cache.historyID;
      const pendingMoved = pending.join("\0") !== (this.cache.pendingThreadIDs ?? []).join("\0");
      if (historyMoved || pendingMoved) {
        this.cache = {
          ...this.cache,
          ...(historyMoved ? { historyID: delta.historyID } : {}),
          pendingThreadIDs: pending.length > 0 ? pending : undefined,
        };
        this.persist();
      }
      this.inviteBackground();
      this.warmEsignThreads();
      return;
    }
    const knownIDs = new Set(this.cache.conversations.map((conversation) => conversation.id));
    this.ingest({
      ...delta,
      conversations,
      messages,
      historyID: delta.historyID,
      replaceMessages: true,
      removedIDs: removed,
    });
    this.admit(conversations);
    this.cache = { ...this.cache, pendingThreadIDs: pending.length > 0 ? pending : undefined };
    this.persist();
    this.push();
    if (conversations.length || removed.length) {
      console.log(`[z8l] live ${email}: ${conversations.length} updated, ${removed.length} removed`);
      this.warmNewInboxBodies(newInboxPrefetchIDs(conversations, knownIDs));
      this.warmNewestBodies(conversations.map((c) => c.id));
      void this.refreshPhotos();
    }
    this.inviteBackground();
    this.warmEsignThreads();
  }

  /** Fetch parked threads without reading history again. A few batches per poll, then the next poll continues. */
  private async drainPending(email: string, token: string): Promise<void> {
    for (let batch = 0; batch < 5 && (this.cache.pendingThreadIDs?.length ?? 0) > 0; batch += 1) {
      const before = this.cache.pendingThreadIDs?.length ?? 0;
      const delta = await GmailSync.pullChanges(email, token, this.cache.historyID, {
        echoes: this.echoes,
        pendingThreadIDs: this.cache.pendingThreadIDs,
        requiredByThread: this.pendingRequiredMap(),
        knownThreadIDs: this.knownThreadIDs(),
        pendingOnly: true,
      });
      this.applyHistoryDelta(email, delta);
      const after = this.cache.pendingThreadIDs?.length ?? 0;
      if (after >= before) return;
    }
  }

  /**
   * Walk Inbox and Sent from the newest page until a page is already stored.
   * `restart` begins at the top after a history gap. A saved token continues a gap that was too wide for one pass.
   */
  private async runCatchUp(email: string, token: string, restart: boolean, overlap?: ReadonlySet<string>): Promise<void> {
    const known = this.knownThreadIDs();
    if (restart && known.size === 0) return;
    const result = await GmailSync.catchUpNew(
      email,
      token,
      known,
      this.cache.catchUpTokens,
      restart,
      overlap,
      this.staleInboxThreadIDs(),
    );
    this.parkFailed(result.mail);
    if (result.mail.conversations.length > 0) {
      this.ingest({ ...result.mail, replaceMessages: true });
      this.admit(result.mail.conversations);
      console.log(`[z8l] catch-up ${email}: ${result.mail.conversations.length} threads`);
    }
    const next = result.catchUpTokens;
    const same = JSON.stringify(next ?? {}) === JSON.stringify(this.cache.catchUpTokens ?? {});
    if (result.mail.conversations.length === 0 && same) return;
    this.cache = { ...this.cache, catchUpTokens: next };
    this.persist();
    if (result.mail.conversations.length > 0) {
      this.push();
      this.warmNewestBodies(result.mail.conversations.map((c) => c.id));
    }
  }

  /** Drafts already in Gmail that this mailbox has not stored, plus the Drafts list order. */
  private async pullDrafts(email: string, token: string): Promise<void> {
    this.showSyncStep("Syncing drafts…", 0.7);
    const byThread = new Map<string, (typeof this.cache.conversations)[number]>();
    for (const conversation of this.cache.conversations) {
      if (conversation.gmailThreadID) byThread.set(conversation.gmailThreadID, conversation);
    }
    let result: Awaited<ReturnType<typeof GmailSync.pullUnknownDrafts>>;
    try {
      result = await GmailSync.pullUnknownDrafts(
      email,
      token,
      new Set(byThread.keys()),
      (done, total) => {
        this.showSyncStep(`Syncing drafts ${done} of ${total}…`, 0.7 + 0.15 * (done / Math.max(total, 1)));
      },
      (threadId) => {
        const conversation = byThread.get(threadId);
        if (!conversation || conversation.mailbox === "drafts") return false;
        const messages = this.cache.messages[conversation.id] ?? this.messagesOf(conversation.id);
        return !messages.some((message) => message.isDraft && !message.scheduledAt && !message.scheduleId);
        },
      );
    } catch (error) {
      // One deleted/poison draft must not discard the whole drafts walk.
      if (error instanceof GmailPartialFetchError) this.parkFailed(error);
      throw error;
    }
    const previous = this.cache.listPrefixes?.["box:drafts"];
    const listed = result.listedThreadIDs;
    const samePrefix =
      previous !== undefined &&
      previous.length === listed.length &&
      previous.every((id, index) => id === listed[index]);
    if (!samePrefix) {
      this.cache = {
        ...this.cache,
        listPrefixes: { ...(this.cache.listPrefixes ?? {}), "box:drafts": listed },
      };
    }
    this.parkFailed(result.mail);
    const arrived = result.mail.conversations.length > 0;
    if (arrived) {
      this.ingest({ ...result.mail, replaceMessages: true });
      this.admit(result.mail.conversations);
    }
    if (!arrived && samePrefix) return;
    this.persist();
    this.push();
    if (arrived) console.log(`[z8l] drafts ${email}: ${result.mail.conversations.length} new`);
  }

  private async runPeekNew(email: string, token: string, force = false): Promise<void> {
    const peekEvery = this.gmailPush?.active ? PEEK_EVERY_WITH_PUSH_MS : PEEK_EVERY_MS;
    if (!force && Date.now() - this.peekedAt < peekEvery) return;
    const known = new Set(
      this.cache.conversations.map((c) => c.gmailThreadID).filter((id): id is string => Boolean(id)),
    );
    const mail = await GmailSync.peekNewThreads(email, token, known, this.staleInboxThreadIDs());
    // Stamp only after success: a failed peek used to suppress the safety
    // net for the whole peek interval.
    this.peekedAt = Date.now();
    this.parkFailed(mail);
    if (mail.conversations.length === 0) return;
    const knownIDs = new Set(this.cache.conversations.map((conversation) => conversation.id));
    this.ingest({ ...mail, replaceMessages: true });
    this.admit(mail.conversations);
    this.persist();
    this.push();
    console.log(`[z8l] peek ${email}: ${mail.conversations.length} new threads`);
    this.warmNewInboxBodies(newInboxPrefetchIDs(mail.conversations, knownIDs));
    this.warmNewestBodies(mail.conversations.map((c) => c.id));
    void this.refreshPhotos();
  }

  /** Record a durable intent for a label write the batcher is about to send. */
  private recordIntent(
    conversationID: string,
    kind: IntentKind,
    add: string[] = [],
    remove: string[] = [],
    prevOverride?: Partial<ArchiveIntent["prev"]>,
    claim = true,
  ): ArchiveIntent | null {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    const threadID = conversation?.gmailThreadID;
    if (!conversation || !threadID || conversation.forkParentID || !this.live) return null;
    const known = knownFromMessages(this.messagesOf(conversationID), conversation.lastMessageAt);
    if (kind === "read" || kind === "unread") {
      // Scoped to inbound messages known at click time: a later reply must
      // not be marked read, and sent/draft copies never carry UNREAD.
      known.knownMessageIDs = this.messagesOf(conversationID)
        .filter((m) => m.gmailMessageID && !m.fromSelf && !m.isDraft)
        .map((m) => m.gmailMessageID as string);
    }
    const intent = this.outbox.enqueue({
      threadID,
      conversationID,
      kind,
      account: this.cache.account?.email ?? tokenStore.load()?.email ?? "",
      add: add.length ? add : undefined,
      remove: remove.length ? remove : undefined,
      prev: {
        mailbox: conversation.mailbox,
        inboxTab: conversation.inboxTab,
        unread: conversation.unread,
        userLabelIDs: conversation.userLabelIDs ?? [],
        starred: conversation.starred ?? false,
        important: conversation.important ?? false,
        ...prevOverride,
      },
      ...known,
    });
    if (claim) {
      // Claim it so the runner does not also send while the batcher owns the write.
      // If the process dies first, the persisted intent is unconfirmed and replays on launch.
      this.outbox.begin(intent);
    }
    return intent;
  }

  /**
   * Intent for a write whose optimistic patch already landed: prev is the
   * exact inverse of the delta (spam's prior mailbox comes from the caller).
   */
  private recordIntentBefore(
    conversationID: string,
    kind: IntentKind,
    add: string[],
    remove: string[],
    prevMailbox?: { mailbox: Mailbox; inboxTab: InboxTab | null },
  ): ArchiveIntent | null {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return null;
    const prev: Partial<ArchiveIntent["prev"]> = { ...(prevMailbox ?? {}) };
    if (kind === "spam" && !prevMailbox) { prev.mailbox = "inbox"; prev.inboxTab = "primary"; }
    if (kind === "unspam" && !prevMailbox) { prev.mailbox = "spam"; prev.inboxTab = null; }
    if (kind === "read") prev.unread = true;
    if (kind === "unread") prev.unread = false;
    if (kind === "star") prev.starred = false;
    if (kind === "unstar") prev.starred = true;
    if (kind === "important") prev.important = false;
    if (kind === "unimportant") prev.important = true;
    if (kind === "labels") {
      const current = conversation.userLabelIDs ?? [];
      prev.userLabelIDs = [
        ...current.filter((id) => !add.includes(id)),
        ...remove.filter((id) => !current.includes(id)),
      ];
      const threadID = conversation.gmailThreadID;
      const existing = threadID ? this.outbox.get(threadID, "labels") : undefined;
      if (existing && !existing.confirmedAt) {
        // Merge into the unsent delta instead of replacing it: add A offline
        // then remove B must still write A. Enqueue keeps the original prev.
        const merged = mergeLabelDelta({ add: existing.add ?? [], remove: existing.remove ?? [] }, { add, remove });
        return this.recordIntent(conversationID, kind, merged.add, merged.remove, prev);
      }
    }
    return this.recordIntent(conversationID, kind, add, remove, prev);
  }

  private async modify(
    op: WriteFailureOp,
    conversationID: string,
    add: string[],
    remove: string[],
    undo: UndoWrite,
    prevMailbox?: { mailbox: Mailbox; inboxTab: InboxTab | null },
  ): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    const threadID = conversation?.gmailThreadID;
    if (!threadID) return;
    const kind: IntentKind | null =
      op === "setSpam" ? "spam"
      : op === "unspam" ? "unspam"
      : op === "markRead" ? "read"
      : op === "markUnread" ? "unread"
      : op === "labels" ? "labels"
      : op === "star" ? "star"
      : op === "unstar" ? "unstar"
      : op === "category" ? "category"
      : op === "important" ? "important"
      : op === "unimportant" ? "unimportant"
      : null;
    // prev must be the state before the optimistic patch; callers patch first,
    // so derive prev from the delta for read/star/labels where it is exact.
    const intent = kind ? this.recordIntentBefore(conversationID, kind, add, remove, prevMailbox) : null;
    // Bulk actions arrive as one call per thread. Queue them so a burst becomes a few batchModify calls.
    // Read/unread/spam are scoped to the messages known at click time so a
    // reply arriving during the batch window is not marked read or spammed.
    // Everything else is thread-wide (messageIDs null): a cached subset let
    // uncached messages escape star/category/label writes.
    const scoped = kind !== null && scopedWriteKind(kind);
    const messageIDs = scoped && intent && intent.knownMessageIDs.length > 0 ? [...intent.knownMessageIDs] : null;
    await this.labelBatcher.submit({
      threadID,
      add,
      remove,
      messageIDs,
      meta: {
        op,
        conversationID,
        undo,
        intentSeq: intent?.seq,
        intentKind: kind ?? undefined,
        account: tokenStore.load()?.email,
      },
    });
  }

  /** A label write failed after its change was shown. Put every thread in the failed call back, once, and offer Retry. */
  private rollBackLabelWrites(entries: BatchEntry<PendingLabelWrite>[], message: string): void {
    for (const entry of entries) entry.meta.undo();
    this.persist();
    this.push();
    const byOp = new Map<WriteFailureOp, string[]>();
    for (const entry of entries) {
      const list = byOp.get(entry.meta.op) ?? [];
      list.push(entry.meta.conversationID);
      byOp.set(entry.meta.op, list);
    }
    for (const [op, ids] of byOp) {
      const payload: WriteFailure = { op, conversationID: ids[0]!, message };
      if (ids.length > 1) payload.conversationIDs = ids;
      broadcastToWindows("z8l:write-failed", payload);
    }
  }

  /**
   * Run a Gmail write that already showed its result locally. If it fails, put the
   * local change back, push that, and tell the renderer so it can offer Retry.
   */
  private async writeToGmail(
    op: WriteFailureOp,
    conversationID: string,
    undo: UndoWrite,
    fn: (client: GmailAPIClient) => Promise<void>,
  ): Promise<void> {
    const failure = await this.tryClient(fn);
    if (failure === null) return;
    undo();
    this.persist();
    this.push();
    const payload: WriteFailure = { op, conversationID, message: failure };
    broadcastToWindows("z8l:write-failed", payload);
  }

  /**
   * Move Gmail's sidebar totals for one thread, and remember how to put them back.
   * `before` defaults to the thread as it is now. Local forks are not in those totals.
   */
  private countChange(conversation: Conversation, after: CountedThread, before: CountedThread = countSnap(conversation)): UndoWrite {
    if (!conversation.gmailThreadID || conversation.forkParentID || !this.cache.labelCounts) return () => {};
    const gen = this.accountGen;
    const prevCounts = this.cache.labelCounts;
    const prevUnread = this.cache.accountUnread ?? null;
    const labelCounts = shiftLabelCounts(prevCounts, before, after);
    this.countGen += 1;
    this.cache = {
      ...this.cache,
      labelCounts,
      accountUnread: accountUnreadFromCounts(labelCounts) ?? prevUnread,
    };
    return () => {
      if (gen !== this.accountGen || !this.cache.labelCounts) return;
      this.countGen += 1;
      if (this.cache.labelCounts === labelCounts) {
        this.cache = { ...this.cache, labelCounts: prevCounts, accountUnread: prevUnread };
        return;
      }
      // Newer shifts landed meanwhile: undo only this shift, not the snapshot.
      const next = shiftLabelCounts(this.cache.labelCounts, after, before);
      this.cache = {
        ...this.cache,
        labelCounts: next,
        accountUnread: accountUnreadFromCounts(next) ?? this.cache.accountUnread ?? null,
      };
    };
  }

  /**
   * Value-matched rollback: restore the previous fields only where the
   * current value is still the optimistic value this write installed, so a
   * newer edit or an external change is never clobbered.
   */
  private undoConversationPatch(
    conversationID: string,
    expected: Partial<Conversation>,
    withMessages = false,
  ): UndoWrite {
    const gen = this.accountGen;
    const before = this.cache.conversations.find((c) => c.id === conversationID);
    const prev: Partial<Conversation> = {};
    if (before) {
      for (const key of Object.keys(expected) as (keyof Conversation)[]) {
        (prev as Record<string, unknown>)[key] = before[key];
      }
    }
    const prevMessages = withMessages ? this.cache.messages[conversationID] : undefined;
    return () => {
      if (gen !== this.accountGen || !before) return;
      const current = this.cache.conversations.find((c) => c.id === conversationID);
      if (!current) return;
      const patch: Partial<Conversation> = {};
      for (const key of Object.keys(expected) as (keyof Conversation)[]) {
        (patch as Record<string, unknown>)[key] = rollbackValue(prev[key], expected[key], current[key]);
      }
      let next = patchConversation(this.cache, conversationID, patch);
      const list = next.messages[conversationID];
      if (prevMessages && list && typeof expected.unread === "boolean") {
        const prevByID = new Map(prevMessages.map((m) => [m.id, m]));
        next = {
          ...next,
          messages: {
            ...next.messages,
            [conversationID]: list.map((message) => {
              const old = prevByID.get(message.id);
              if (!old || Boolean(message.unread) !== expected.unread) return message;
              return { ...message, unread: old.unread };
            }),
          },
        };
      }
      this.cache = next;
      this.admitConversation(conversationID);
    };
  }

  private undoRemoval(conversationID: string): UndoWrite {
    const gen = this.accountGen;
    const restore = restoreRemovedConversation(this.cache, conversationID);
    return () => {
      if (gen !== this.accountGen) return;
      this.cache = restore(this.cache);
      this.admitConversation(conversationID);
    };
  }

  /** Admit one conversation to the list prefixes for wherever it now lives. */
  private admitConversation(conversationID: string): void {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (conversation) this.admit([conversation]);
  }

  /**
   * Gmail often omits a message from threads.get for a second after send.
   * Saving that short thread, then dropping the local copy, loses the send.
   */
  private async ingestSentThread(
    email: string,
    threadID: string,
    mustInclude?: string,
  ): Promise<{ conversationID?: string; confirmed: boolean }> {
    const delays = [0, 400, 900, 1600];
    for (const delay of delays) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      const token = await validAccessToken();
      const mail = await GmailSync.hydrate(email, token, [threadID], "full");
      const conversationID = mail.conversations[0]?.id;
      const list = conversationID ? (mail.messages[conversationID] ?? []) : [];
      const confirmed = !mustInclude || list.some((message) => message.gmailMessageID === mustInclude);
      if (!confirmed || mail.conversations.length === 0) continue;
      this.ingest({ ...mail, replaceMessages: true });
      this.admit(mail.conversations);
      return { conversationID, confirmed: true };
    }
    this.rememberPending([threadID]);
    return { confirmed: false };
  }

  /** A local new-mail row and Gmail's thread share an id once the send has a thread. Drop the shell. */
  private dropShadowThreads(): void {
    const byGmail = new Map<string, Conversation[]>();
    for (const conversation of this.cache.conversations) {
      const threadID = conversation.gmailThreadID;
      // Forks share the parent's Gmail thread id by design; never treat a
      // fork (or its parent) as a shadow of the other.
      if (!threadID || conversation.forkParentID) continue;
      const group = byGmail.get(threadID) ?? [];
      group.push(conversation);
      byGmail.set(threadID, group);
    }
    const remove: string[] = [];
    for (const group of byGmail.values()) {
      if (group.length < 2) continue;
      const messagesOf = (id: string) => this.cache.messages[id] ?? this.readThreadQuiet(id);
      const real = group.find((conversation) =>
        messagesOf(conversation.id).some((message) => message.gmailMessageID),
      );
      if (!real) continue;
      for (const conversation of group) {
        if (conversation.id === real.id) continue;
        const list = messagesOf(conversation.id);
        if (list.length === 0 || list.every((message) => !message.gmailMessageID)) remove.push(conversation.id);
      }
    }
    if (remove.length > 0) this.cache = removeConversations(this.cache, remove);
  }

  private stageOptimistic(payload: SendMailPayload): void {
    const message = slimMessage(payload.optimisticMessage);
    if (payload.kind === "new" && payload.conversation) {
      const conversation = payload.conversation;
      const people = { ...this.cache.people };
      for (const person of payload.people ?? []) {
        if (!people[person.email]) people[person.email] = person;
      }
      this.cache = {
        ...this.cache,
        people,
        conversations: [
          conversation,
          ...this.cache.conversations.filter((item) => item.id !== conversation.id),
        ],
        messages: { ...this.cache.messages, [conversation.id]: [message] },
      };
      this.admitConversation(conversation.id);
      return;
    }
    const id = payload.optimisticConversationID;
    const existing = this.messagesOf(id);
    if (existing.some((item) => item.id === message.id)) return;
    this.cache = {
      ...this.cache,
      messages: { ...this.cache.messages, [id]: [...existing, message] },
      conversations: this.cache.conversations.map((item) =>
        item.id === id ? { ...item, lastMessageAt: message.sentAt, unread: false } : item,
      ),
    };
  }

  /** Keep the side thread attached to its parent after Gmail replaces the optimistic row. */
  private stampForwardLink(payload: SendMailPayload, ingestedID: string): void {
    const parentID = payload.kind === "new" ? payload.conversation?.forwardParentID : undefined;
    if (!parentID) return;
    const sourceIDs = payload.conversation?.forwardSourceIDs;
    this.cache = {
      ...this.cache,
      conversations: this.cache.conversations.map((item) =>
        item.id === ingestedID
          ? { ...item, forwardParentID: parentID, forwardSourceIDs: sourceIDs }
          : item,
      ),
    };
  }

  /**
   * Labels chosen in the composer live on the optimistic conversation; the
   * renderer used to move them when the send result carried the ingested
   * id, but the result now settles on Gmail accept, before ingest knows
   * that id. Carry them here so the swap does not drop them.
   */
  private carryOptimisticLabels(payload: SendMailPayload, ingestedID: string): void {
    if (payload.kind !== "new" || ingestedID === payload.optimisticConversationID) return;
    const optimistic = this.cache.conversations.find((item) => item.id === payload.optimisticConversationID);
    const labels = optimistic?.userLabelIDs;
    if (!labels?.length) return;
    this.cache = {
      ...this.cache,
      conversations: this.cache.conversations.map((item) =>
        item.id === ingestedID && !item.userLabelIDs?.length ? { ...item, userLabelIDs: labels } : item,
      ),
    };
  }

  private dropOptimistic(payload: SendMailPayload): void {
    if (payload.kind === "new") {
      this.cache = removeConversations(this.cache, [payload.optimisticConversationID]);
      return;
    }
    const id = payload.optimisticConversationID;
    const remaining = this.messagesOf(id).filter(
      (item) => item.id !== payload.optimisticMessage.id,
    );
    this.cache = {
      ...this.cache,
      messages: { ...this.cache.messages, [id]: remaining },
    };
  }

  private async withSendClient<T>(fn: (client: GmailAPIClient) => Promise<T>): Promise<T> {
    try {
      const token = await validAccessToken();
      return await fn(new GmailAPIClient(token, { priority: Priority.send }));
    } catch (error) {
      if (error instanceof GmailAPIError && error.isUnauthorized) {
        const token = await validAccessToken(true);
        return await fn(new GmailAPIClient(token, { priority: Priority.send }));
      }
      throw error;
    }
  }

  /** Run a Gmail call. Returns null on success or the failure text. */
  private async tryClient(fn: (client: GmailAPIClient) => Promise<void>): Promise<string | null> {
    if (!tokenStore.load()) return "Not signed in to Gmail.";
    try {
      const token = await validAccessToken();
      await fn(new GmailAPIClient(token, { priority: Priority.interactive }));
      return null;
    } catch (error) {
      console.log("[z8l] gmail mutate failed:", messageOf(error));
      if (isGmailQuotaError(error)) this.noteQuota(error);
      else this.noteAuthError(error);
      return messageOf(error);
    }
  }

  /** A thread fetched before the delete still carries the label. Drop it before the cache merge. */
  private withoutDeletedLabels(incoming: Parameters<typeof upsertCache>[1]): Parameters<typeof upsertCache>[1] {
    let changed = false;
    const conversations = incoming.conversations.map((conversation) => {
      if (!conversation.userLabelIDs?.some((id) => this.deletedLabelIDs.has(id))) return conversation;
      changed = true;
      return {
        ...conversation,
        userLabelIDs: conversation.userLabelIDs.filter((id) => !this.deletedLabelIDs.has(id)),
      };
    });
    return changed ? { ...incoming, conversations } : incoming;
  }

  /** Merge Gmail mail into the cache, keeping any full body already stored for that thread. */
  private ingest(incoming: Parameters<typeof upsertCache>[1], invitePriority?: "eager"): void {
    this.assertSyncCurrent();
    for (const id of Object.keys(incoming.messages)) {
      if (!this.cache.messages[id]) this.messagesOf(id);
    }
    let mail = this.deletedLabelIDs.size === 0 ? incoming : this.withoutDeletedLabels(incoming);
    // Account guard: mail fetched for a previous account (or after sign-out)
    // must never merge into the current mailbox.
    const sessionEmail = (this.cache.account?.email ?? tokenStore.load()?.email ?? "").toLowerCase();
    const foreign = mail.conversations.filter(
      (c) => c.accountID && c.accountID.toLowerCase() !== sessionEmail,
    );
    if (foreign.length > 0) {
      const foreignIDs = new Set(foreign.map((c) => c.id));
      const messages = { ...mail.messages };
      for (const id of foreignIDs) delete messages[id];
      mail = {
        ...mail,
        conversations: mail.conversations.filter((c) => !foreignIDs.has(c.id)),
        messages,
      };
      if (mail.conversations.length === 0 && !(mail.removedIDs?.length)) return;
    }
    // Freshness guard: a snapshot fetched before a reply landed must not
    // replace-delete that reply, and stale conversation fields must not
    // revert newer local state.
    const now = Date.now();
    if (mail.replaceMessages) {
      const existingByID = new Map(this.cache.conversations.map((c) => [c.id, c]));
      const messages = { ...mail.messages };
      const conversations = mail.conversations.map((conversation) => {
        const existing = existingByID.get(conversation.id);
        const incomingList = messages[conversation.id];
        if (existing && incomingList) {
          messages[conversation.id] = preserveFreshMessages(
            this.cache.messages[conversation.id] ?? this.readThreadQuiet(conversation.id),
            incomingList,
            this.messageFirstSeenAt,
            conversation.id,
            now,
          );
        }
        if (
          existing &&
          (Date.parse(existing.lastMessageAt) || 0) > (Date.parse(conversation.lastMessageAt) || 0)
        ) {
          return {
            ...conversation,
            mailbox: existing.mailbox,
            inboxTab: existing.inboxTab,
            unread: existing.unread,
            starred: existing.starred,
            important: existing.important,
            userLabelIDs: existing.userLabelIDs,
            lastMessageAt: existing.lastMessageAt,
          };
        }
        return conversation;
      });
      mail = { ...mail, conversations, messages };
    }
    for (const [conversationID, list] of Object.entries(mail.messages)) {
      for (const message of list) {
        if (!message.gmailMessageID) continue;
        const key = `${conversationID}\0${message.gmailMessageID}`;
        if (!this.messageFirstSeenAt.has(key)) this.messageFirstSeenAt.set(key, now);
      }
    }
    if (this.messageFirstSeenAt.size > 5000) {
      for (const key of this.messageFirstSeenAt.keys()) {
        this.messageFirstSeenAt.delete(key);
        if (this.messageFirstSeenAt.size <= 2500) break;
      }
    }
    this.cache = upsertCache(this.cache, mail);
    this.dropShadowThreads();
    try {
      const removed = incoming.removedIDs;
      if (removed?.length) this.invites.forget(removed);
      this.invites.noteIngest(Object.keys(mail.messages), invitePriority);
    } catch (error) {
      console.log("[z8l] invite detection failed:", messageOf(error));
    }
  }

  private get invites(): InviteSync {
    this.inviteSyncInstance ??= new InviteSync({
      live: () => this.live,
      blocked: () => this.inQuotaBackoff(),
      conversations: () => this.cache.conversations,
      messagesOf: (id) => this.messagesOf(id),
      replaceMessages: (id, list) => {
        this.cache = { ...this.cache, messages: { ...this.cache.messages, [id]: list } };
        this.stampFace(id, list);
      },
      patchInvite: (id, invite) => this.patchInviteFace(id, invite),
      commit: () => {
        // Push first. persist() drops message bodies the window is not reading, and the
        // diff has to see the invite that was just attached or the open thread keeps the raw .ics.
        this.push();
        this.persist();
      },
      selfEmails: () => {
        const account = this.cache.account;
        const email = account?.email ?? tokenStore.load()?.email ?? "";
        return [...new Set([email, ...(account?.selfEmails ?? [])].map((e) => e.trim().toLowerCase()).filter(Boolean))];
      },
      scopes: () => tokenStore.load()?.scopes ?? [],
      token: (force) => validAccessToken(force),
      store: () => {
        try {
          return mailStore.invites();
        } catch {
          return null;
        }
      },
      gmail: {
        messageParts: async (id) => new GmailAPIClient(await validAccessToken(), { priority: Priority.background }).messageParts(id),
        attachment: async (messageId, attachmentId) =>
          new GmailAPIClient(await validAccessToken(), { priority: Priority.background }).attachment(messageId, attachmentId),
        messageIdPage: async (args) => new GmailAPIClient(await validAccessToken(), { priority: Priority.background }).messageIdPage(args),
      },
      isRetryable: (error) => isGmailQuotaError(error) || (error instanceof TypeError && /fetch/i.test(error.message)),
      noteError: (error) => {
        if (isGmailQuotaError(error)) this.noteQuota(error);
      },
      now: () => Date.now(),
      log: (message) => console.log(`[z8l] ${message}`),
      peekMessages: (id) => this.cache.messages[id] ?? this.readThreadQuiet(id),
      residentMessages: (id) => this.cache.messages[id],
      progress: (progress) =>
        this.setBackgroundSync("invites", progress ? { label: progress.label, done: progress.done, total: progress.total } : null),
      yieldNow: () => new Promise((resolve) => setImmediate(resolve)),
    });
    return this.inviteSyncInstance;
  }

  private patchInviteFace(id: string, invite: ConversationInvite | undefined): void {
    const index = this.cache.conversations.findIndex((conversation) => conversation.id === id);
    if (index < 0) return;
    const conversations = this.cache.conversations.slice();
    conversations[index] = { ...conversations[index]!, invite };
    this.cache = { ...this.cache, conversations };
  }

  /** Sweep for invites and refresh RSVP state from Calendar. Never blocks sync; errors only log. */
  private inviteBackground(): void {
    if (!this.live) return;
    void this.invites
      .sweep()
      // Existing users upgrading to this build with Calendar connected, or a backfill a quit cut short.
      .then(() => this.invites.ensureBackfill())
      .then(() => this.invites.refreshRsvps())
      .catch((error) => console.log("[z8l] invite background failed:", messageOf(error)));
  }

  /** The user's own events around an invite, for the card's day view. */
  inviteDay(request: unknown): Promise<InviteDayResult> {
    if (this.uiPreview) return Promise.resolve({ access: "none" });
    return this.invites.dayView(request);
  }

  /** Yes / Maybe / No on an invite, through Google Calendar. */
  inviteRsvp(request: unknown): Promise<InviteRsvpResult> {
    if (this.uiPreview) return Promise.resolve({ ok: false, error: "UI preview mode — Google sign-in is disabled." });
    return this.invites.rsvp(request);
  }

  /** Load one thread from SQLite the first time this session needs it. */
  private messagesOf(id: string): Message[] {
    const have = this.cache.messages[id];
    if (have) return have;
    const stored = mailStore.readThread(id);
    // Parsed invites live in their own table. Fold them in at load, synchronously, so no push (and
    // no reader frame) ever sees a message from SQLite without the invite the tables already have.
    const list = this.withSmartCards(id, this.hydrateInvites(id, stored));
    this.cache = { ...this.cache, messages: { ...this.cache.messages, [id]: list } };
    // Baseline is what is on disk, so a hydrated message is written back on the next spill.
    mailStore.adoptThread(id, stored);
    if (list !== stored) this.stampFace(id, list);
    return list;
  }

  /** Mail already on disk never goes through map again. Read a card from the stored text. */
  private withSmartCards(id: string, list: Message[]): Message[] {
    if (list.length === 0) return list;
    const subject = this.cache.conversations.find((item) => item.id === id)?.subject ?? "";
    let changed = false;
    const next = list.map((message) => {
      if (message.invite || message.inviteHint) return message;
      const from = message.fromName ? `${message.fromName} <${message.from}>` : message.from;
      const card = smartCardFields({
        from,
        subject,
        body: message.body,
        html: message.htmlBody || message.rawHtmlBody,
      }).smartCard;
      const had = message.smartCard;
      if (!card && !had) return message;
      if (card && had && JSON.stringify(card) === JSON.stringify(had)) return message;
      changed = true;
      if (!card) {
        const rest = { ...message };
        delete rest.smartCard;
        return rest;
      }
      return { ...message, smartCard: card };
    });
    return changed ? next : list;
  }

  private hydrateInvites(id: string, list: Message[]): Message[] {
    if (!this.live || list.length === 0) return list;
    try {
      const threadID = this.cache.conversations.find((c) => c.id === id)?.gmailThreadID ?? "";
      return this.invites.hydrate(id, list, threadID);
    } catch (error) {
      console.log("[z8l] invite hydrate failed:", messageOf(error));
      return list;
    }
  }

  /** A thread from SQLite for reading only (not adopted into the heap). */
  private readThreadQuiet(id: string): Message[] {
    try {
      return mailStore.readThread(id);
    } catch {
      return [];
    }
  }

  /** Remember the thread the window is reading, and forget the ones it left. */
  private touchMemory(id: string): void {
    this.memoryHot.delete(id);
    this.memoryHot.add(id);
    while (this.memoryHot.size > 4) {
      const oldest = this.memoryHot.values().next().value;
      if (!oldest) break;
      this.memoryHot.delete(oldest);
    }
  }

  private stampFace(id: string, list: Message[]): void {
    const index = this.cache.conversations.findIndex((conversation) => conversation.id === id);
    if (index < 0) return;
    const prev = this.cache.conversations[index]!;
    const next = withMessageFace(prev, list);
    if (next === prev) return;
    const conversations = this.cache.conversations.slice();
    conversations[index] = next;
    this.cache = { ...this.cache, conversations };
  }

  /** Write threads the window is not reading and drop them from the heap. */
  private spillColdMessages(): void {
    const messages = this.cache.messages;
    const ids = Object.keys(messages);
    if (ids.length === 0) return;
    const next: MailCache["messages"] = {};
    let conversations = this.cache.conversations;
    let conversationChanged = false;
    let dropped = false;
    for (const id of ids) {
      const list = messages[id] ?? [];
      const index = conversations.findIndex((conversation) => conversation.id === id);
      if (index >= 0) {
        const faced = withMessageFace(conversations[index]!, list);
        if (faced !== conversations[index]) {
          if (!conversationChanged) conversations = conversations.slice();
          conversations[index] = faced;
          conversationChanged = true;
        }
      }
      const keep =
        this.memoryHot.has(id) ||
        // The window holds an older copy (e.g. an invite just attached to an open thread that fell out
        // of the hot set): keep it until the next push sends it, whatever order persist and push run in.
        this.mirror.unsent(id, list) ||
        list.some((message) => message.isDraft || Boolean(message.scheduledAt) || Boolean(message.scheduleId));
      if (keep) {
        next[id] = list;
        continue;
      }
      dropped = true;
      next[id] = list;
      if (this.spillingThreads.has(id)) continue;
      this.spillingThreads.add(id);
      void mailStore.writeThreadAsync(id, list).then(
        () => {
          this.spillingThreads.delete(id);
          this.dropSpilledThread(id, list);
        },
        (error) => {
          this.spillingThreads.delete(id);
          console.log("[z8l] message spill failed:", messageOf(error));
        },
      );
    }
    if (!conversationChanged && !dropped) return;
    this.cache = { ...this.cache, conversations, messages: next };
  }

  /** Drop a thread body after the worker has written it, unless the window opened it again. */
  private dropSpilledThread(id: string, list: Message[]): void {
    if (this.memoryHot.has(id)) return;
    if (this.cache.messages[id] !== list) return;
    const messages = { ...this.cache.messages };
    delete messages[id];
    this.cache = { ...this.cache, messages };
  }

  /** Queue a debounced, atomic cache write. Never blocks the caller on disk. */
  private persist(): void {
    this.spillColdMessages();
    mailStore.schedule(this.cache);
  }

  /** Write any pending cache change now (quit). */
  flushCache(): void {
    mailStore.flushSync();
  }

  /**
   * Move base64 inline images that older caches carry into the blob store. Blobs are
   * written first; the cache is rewritten only afterwards, and the original file is
   * kept as mail.json.pre-blobs until a later launch confirms the blobs are all there.
   * The mailbox itself is mail.sqlite; this backup is only the pre-blob JSON copy.
   */
  private migrateInlineImages(): void {
    try {
      const ids = mailStore.inlineImageThreadIds();
      if (ids.length === 0) {
        if (mailStore.hasBlobBackup()) mailStore.dropBlobBackup();
        return;
      }
      let images = 0;
      let messages = 0;
      let failed = 0;
      for (const id of ids) {
        const list = this.messagesOf(id);
        const result = blobStore.migrateCache({ messages: { [id]: list } });
        images += result.images;
        messages += result.messages;
        failed += result.failed;
      }
      if (images > 0) {
        mailStore.backupBeforeBlobMigration();
        this.persist();
        console.log(
          `[z8l] moved ${images} inline images from ${messages} messages into the blob store` +
            (failed ? ` (${failed} stayed inline)` : ""),
        );
      }
    } catch (error) {
      console.log("[z8l] inline image migration skipped:", messageOf(error));
    }
  }

  private ensureAccountPerson(session: GoogleSession): void {
    const key = session.email.toLowerCase();
    const prev = this.cache.people[key];
    // The account's own name is the Google profile name. A name someone else typed in a To line
    // must not stick, so only a manual rename (nameLocked) outranks the profile.
    const profileName = session.name?.trim();
    const name = prev?.nameLocked
      ? prev.name
      : profileName || prev?.name || key.split("@")[0] || key;
    const next: Person = {
      ...prev,
      name,
      email: key,
      initials: prev?.nameLocked ? prev.initials : initialsFrom(name),
      color: prev?.color ?? hashedColor(key),
      nameSource: prev?.nameLocked ? prev.nameSource : profileName ? "contact" : (prev?.nameSource ?? "local"),
      pictureURL: prev?.pictureURL || sessionPhoto(session),
    };
    // Keep the same object when nothing changed, so it is not pushed again.
    if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
    this.cache.people[key] = next;
  }

  private hydratePhotos(): void {
    this.cache = applyPersonPhotos(this.cache, ProfilePhotoSync.hydrate());
  }

  /** Returns true when the catalog changed. */
  private async refreshUserLabels(
    token: string,
    force = false,
    priority: PriorityValue = Priority.background,
  ): Promise<boolean> {
    const ttlMs = 5 * 60 * 1000;
    if (!force && this.cache.gmailLabels.length > 0 && Date.now() - this.labelsFetchedAt < ttlMs) {
      return false;
    }
    const gen = this.accountGen;
    try {
      const listed = await new GmailAPIClient(token, { priority }).listUserLabels();
      if (gen !== this.accountGen) return false;
      this.labelsFetchedAt = Date.now();
      const merged = overlayPendingLabels(
        listed,
        this.pendingCreated,
        this.pendingRenames,
        this.pendingColors,
        this.deletedLabelIDs,
        Date.now(),
      );
      this.pendingCreated = merged.pendingCreated;
      const labels = merged.labels;
      if (gmailLabelsEqual(this.cache.gmailLabels, labels)) return false;
      // External deletes prune counts and thread label ids, not just the catalog.
      const deletedIDs = externallyDeletedLabelIDs(this.cache.gmailLabels, labels);
      let labelCounts = this.cache.labelCounts;
      if (labelCounts && deletedIDs.length) {
        labelCounts = { ...labelCounts };
        for (const id of deletedIDs) delete labelCounts[id];
      }
      if (labelCounts) {
        let seeded = labelCounts;
        for (const label of labels) {
          if (!Object.prototype.hasOwnProperty.call(seeded, label.id)) {
            if (seeded === labelCounts) seeded = { ...labelCounts };
            seeded[label.id] = { threadsUnread: 0, threadsTotal: 0 };
          }
        }
        labelCounts = seeded;
      }
      const deletedSet = new Set(deletedIDs);
      const conversations = deletedSet.size
        ? this.cache.conversations.map((conversation) =>
            conversation.userLabelIDs?.some((id) => deletedSet.has(id))
              ? {
                  ...conversation,
                  userLabelIDs: conversation.userLabelIDs.filter((id) => !deletedSet.has(id)),
                }
              : conversation,
          )
        : this.cache.conversations;
      this.cache = { ...this.cache, gmailLabels: labels, labelCounts, conversations };
      this.persist();
      this.push();
      return true;
    } catch (error) {
      if (gen !== this.accountGen) return false;
      if (isGmailQuotaError(error)) throw error;
      if (this.noteAuthError(error)) throw error;
      console.log("[z8l] labels refresh failed:", messageOf(error));
      return false;
    }
  }

  /** Send-as aliases are also the user. Fetched once a day, and again if the first try failed. */
  private async refreshSendAs(token: string): Promise<void> {
    const dayMs = 24 * 60 * 60 * 1000;
    const account = this.cache.account;
    if (!account) return;
    if (this.sendAsAccount === account.email && Date.now() - this.sendAsFetchedAt < dayMs) return;
    try {
      const all = await new GmailAPIClient(token).listSendAs();
      this.sendAsFetchedAt = Date.now();
      this.sendAsAccount = account.email;
      const own = account.email.toLowerCase();
      const aliases = all.filter((email) => email !== own);
      const before = account.selfEmails ?? [];
      if (aliases.length === before.length && aliases.every((email, i) => email === before[i])) return;
      this.cache = {
        ...this.cache,
        account: { ...account, selfEmails: aliases.length ? aliases : undefined },
      };
      this.persist();
      this.push();
    } catch (error) {
      if (isGmailQuotaError(error)) throw error;
      if (this.noteAuthError(error)) throw error;
      // Not fatal: sent mail is still recognised through its SENT label.
      console.log("[z8l] send-as refresh failed:", messageOf(error));
    }
  }

  private async refreshPhotos(): Promise<void> {
    if (!this.live) return;
    if (this.inQuotaBackoff()) return;
    if (this.photosRefreshing) {
      this.photosQueued = true;
      return;
    }
    this.photosRefreshing = true;
    try {
      do {
        this.photosQueued = false;
        await this.runPhotoRefresh();
      } while (this.photosQueued);
    } finally {
      this.photosRefreshing = false;
    }
  }

  private async runPhotoRefresh(): Promise<void> {
    const session = tokenStore.load();
    if (!session) return;
    this.ensureAccountPerson(session);
    try {
      const token = await validAccessToken();
      const emails = Object.keys(this.cache.people);
      const hits = await ProfilePhotoSync.refresh({
        accountEmail: session.email,
        accessToken: token,
        pictureURL: session.pictureURL,
        emails,
      });
      let next: MailCache = this.cache;
      if (Object.keys(hits.names).length > 0) {
        next = applyDirectoryNames(next, hits.names, hits.saved);
      }
      if (hits.photos.length > 0) {
        next = applyPersonPhotos(next, hits.photos);
        console.log(`[z8l] cached ${hits.photos.length} profile photos`);
      }
      if (next === this.cache) return;
      this.cache = next;
      this.persist();
      this.push();
    } catch (error) {
      console.log("[z8l] profile photo sync failed:", messageOf(error));
    }
  }

  private restoreQuotaBackoff(): void {
    const saved = quotaBackoffStore.load();
    this.quotaQuietUntil = saved.quietUntil;
    this.quotaStrikes = saved.strikes;
    this.quotaLogged = saved.quietUntil > Date.now();
    this.sweepQuotaBackoff(false);
  }

  private persistQuotaBackoff(): void {
    if (this.quotaQuietUntil > Date.now()) {
      quotaBackoffStore.save({ quietUntil: this.quotaQuietUntil, strikes: this.quotaStrikes });
      return;
    }
    quotaBackoffStore.clear();
  }

  private scheduleQuotaResume(): void {
    if (this.quotaResumeTimer) {
      clearTimeout(this.quotaResumeTimer);
      this.quotaResumeTimer = null;
    }
    const waitMs = this.quotaQuietUntil - Date.now();
    if (waitMs <= 0) return;
    this.quotaResumeTimer = setTimeout(() => {
      this.quotaResumeTimer = null;
      this.sweepQuotaBackoff(true);
      if (this.inQuotaBackoff()) return;
      void this.poll();
      this.resumeOlderPrefetch();
    }, waitMs + 50);
  }

  private sweepQuotaBackoff(push: boolean): void {
    if (this.quotaQuietUntil <= 0) return;
    const remaining = this.quotaQuietUntil - Date.now();
    if (remaining > 0) {
      this.scheduleQuotaResume();
      const next = formatGmailQuotaWait(remaining);
      if (this.authError !== next) {
        this.authError = next;
        if (push) this.push();
      }
      return;
    }
    const hadQuotaPause = isGmailQuotaWaitMessage(this.authError);
    this.clearQuotaBackoff();
    if (hadQuotaPause) this.authError = null;
    if (push && hadQuotaPause) this.push();
  }

  private inQuotaBackoff(): boolean {
    return this.quotaQuietUntil > 0 && Date.now() < this.quotaQuietUntil;
  }

  private clearQuotaBackoff(): void {
    this.quotaQuietUntil = 0;
    this.quotaStrikes = 0;
    this.quotaLogged = false;
    if (this.quotaResumeTimer) {
      clearTimeout(this.quotaResumeTimer);
      this.quotaResumeTimer = null;
    }
    quotaBackoffStore.clear();
  }

  private noteQuota(error: GmailAPIError): void {
    const now = Date.now();
    if (now < this.quotaQuietUntil && this.quotaLogged) {
      this.authError = formatGmailQuotaWait(this.quotaQuietUntil - now);
      this.scheduleQuotaResume();
      return;
    }
    this.quotaStrikes += 1;
    const waitMs = quotaBackoffMs(error, this.quotaStrikes);
    this.quotaQuietUntil = now + waitMs;
    this.authError = formatGmailQuotaWait(waitMs);
    const seconds = Math.max(1, Math.round(waitMs / 1000));
    console.log(`[z8l] Gmail quota exceeded; backing off ${seconds}s`);
    this.quotaLogged = true;
    this.persistQuotaBackoff();
    this.scheduleQuotaResume();
  }

  /**
   * A whole mail sync completed: this is the only place lastSyncedAt
   * advances. Partial ingests, hydrates, and failed attempts never move it.
   */
  private markSyncSuccess(): void {
    this.authError = null;
    const transition = this.syncHealth.noteSuccess();
    const now = Date.now();
    const previous = this.cache.lastSyncedAt;
    this.cache = { ...this.cache, lastSyncedAt: now };
    // Persisting diffs the whole cache in the writer; the in-memory value is
    // what flags carry, so only write it through on a transition or when the
    // stored value is minutes old (restart staleness needs no finer grain).
    if (transition || previous === null || now - previous >= 300_000) this.persist();
    if (transition) this.rearmLiveTimer();
  }

  /** Re-time the fallback poll after health changed its interval (backoff on, or off). */
  private rearmLiveTimer(): void {
    if (this.liveTimer) this.armLiveTimer();
  }

  private recordFailure(error: unknown, userVisible: boolean): void {
    const root = error instanceof GmailPartialFetchError ? error.failure : error;
    this.syncHealth.noteFailure(classifySyncFailure(root), Date.now());
    this.rearmLiveTimer();
    if (isGmailQuotaError(root)) {
      this.noteQuota(root);
      return;
    }
    const authFailure =
      root instanceof GoogleAuthError ||
      (root instanceof GmailAPIError && (root.isUnauthorized || (root.status === 403 && !root.isQuotaExceeded)));
    if ((userVisible || authFailure) && !(this.signingIn && authFailure)) this.authError = messageOf(root);
    console.log("[z8l] sync failed:", messageOf(root));
  }

  /** Conversations in the local mailbox, for matching a banner click to a thread. */
  conversationRefs(): { id: string; gmailThreadID?: string; accountID?: string }[] {
    if (!this.live) return [];
    return this.cache.conversations.map((c) => ({ id: c.id, gmailThreadID: c.gmailThreadID, accountID: c.accountID }));
  }

  signedInAccount(): string | null {
    if (!this.live) return null;
    return this.cache.account?.email ?? tokenStore.load()?.email ?? null;
  }

  /**
   * Local search found threads the renderer has never cached (old mail). Fetch their metadata the
   * same way a Gmail search does and push them, so the rows appear on the next delta. At most 10
   * per call; threads already cached are skipped. Returns the conversation ids now cached.
   */
  async cacheGmailThreads(gmailThreadIDs: string[]): Promise<string[]> {
    const email = this.cache.account?.email ?? tokenStore.load()?.email;
    if (!this.live || !email || this.inQuotaBackoff()) return [];
    const known = new Set(this.cache.conversations.map((c) => c.gmailThreadID).filter(Boolean));
    const wanted = [...new Set(gmailThreadIDs.filter((id) => typeof id === "string" && id && !known.has(id)))].slice(0, 10);
    if (wanted.length === 0) return [];
    try {
      const token = await validAccessToken();
      const mail = await GmailSync.hydrate(email, token, wanted, "metadata", Priority.interactive);
      this.parkFailed(mail);
      if (mail.conversations.length === 0) return [];
      // Search hits for old mail: their invites are parsed now, not on scroll.
      this.ingest({ ...mail, replaceMessages: true }, "eager");
      this.persist();
      this.push();
      return mail.conversations.map((c) => c.id);
    } catch (error) {
      if (error instanceof GmailPartialFetchError) this.parkFailed(error);
      if (isGmailQuotaError(error)) this.noteQuota(error);
      else {
        this.noteAuthError(error);
        console.log("[z8l] local search cache fetch failed:", messageOf(error));
      }
      return [];
    }
  }

  onMailboxChange(listener: () => void): () => void {
    this.mailboxListeners.add(listener);
    return () => this.mailboxListeners.delete(listener);
  }

  private remoteDismissListener: ((payload: unknown) => void) | null = null;

  onNotificationDismiss(listener: (payload: unknown) => void): void {
    this.remoteDismissListener = listener;
  }

  /** Gmail thread ids that are still unread in Inbox. */
  unreadInboxThreadIDs(): Set<string> {
    const ids = new Set<string>();
    if (!this.live) return ids;
    for (const conversation of this.cache.conversations) {
      if (!conversation.unread || conversation.mailbox !== "inbox" || !conversation.gmailThreadID) continue;
      ids.add(conversation.gmailThreadID);
    }
    return ids;
  }

  conversationForThread(threadId: string): { id: string; gmailThreadID?: string; unread: boolean } | null {
    if (!this.live) return null;
    const conversation = this.cache.conversations.find((item) => item.gmailThreadID === threadId);
    return conversation ? { id: conversation.id, gmailThreadID: conversation.gmailThreadID, unread: conversation.unread } : null;
  }

  /** Pull the mailbox after another device dismissed a banner. */
  syncAfterRemoteDismiss(): void {
    void this.poll("push");
  }

  /**
   * A banner named a thread that is not in the local mailbox (an older thread, another label,
   * or mail that arrived after the last sync). Fetch that one Gmail thread when its id is
   * known; otherwise run a sync. Either way the next push lets the click open it.
   */
  async loadThreadForOpen(gmailThreadID: string | undefined): Promise<void> {
    if (!this.live) return;
    const email = this.cache.account?.email ?? tokenStore.load()?.email;
    const threadID = gmailThreadID?.trim();
    if (!threadID || !email || this.inQuotaBackoff()) {
      void this.queueSync("automatic", false);
      return;
    }
    try {
      const token = await validAccessToken();
      const mail = await GmailSync.hydrate(email, token, [threadID], "full", Priority.interactive);
      this.parkFailed(mail);
      if (mail.conversations.length === 0) {
        void this.queueSync("automatic", false);
        return;
      }
      this.ingest({ ...mail, replaceMessages: true }, "eager");
      this.persist();
      this.push();
    } catch (error) {
      if (error instanceof GmailPartialFetchError) this.parkFailed(error);
      if (isGmailQuotaError(error)) this.noteQuota(error);
      else {
        this.noteAuthError(error);
        console.log("[z8l] notification thread fetch failed:", messageOf(error));
      }
      void this.queueSync("automatic", false);
    }
  }

  /**
   * The newest Sent messages from Gmail (`in:sent`, not `threads.list`).
   * A new message on a thread we already have is fetched too. A read that still
   * lacks that message is not saved, so the next poll can try again.
   * The older-page cursor stays put.
   */
  private async refreshSentHead(): Promise<void> {
    if (!this.live || this.inQuotaBackoff()) return;
    if (Date.now() - this.sentHeadAt < 20_000) return;
    const email = this.cache.account?.email;
    if (!email) return;
    this.sentHeadAt = Date.now();
    try {
      const token = await validAccessToken();
      const page = await new GmailAPIClient(token, { priority: Priority.background }).messageIdPage({
        query: "in:sent",
        maxResults: 50,
      });
      const rows = page.messages
        .filter((message) => message.id)
        .map((message) => ({ messageId: message.id, threadId: message.threadId || message.id }));
      const knownIds = new Set<string>();
      for (const list of Object.values(this.cache.messages)) {
        for (const message of list) if (message.gmailMessageID) knownIds.add(message.gmailMessageID);
      }
      const newest = new Map<string, string>();
      for (const row of rows) {
        if (!newest.has(row.threadId)) newest.set(row.threadId, row.messageId);
      }
      const byThread = new Map(
        this.cache.conversations.flatMap((conversation) =>
          conversation.gmailThreadID ? ([[conversation.gmailThreadID, conversation]] as const) : [],
        ),
      );
      const missing: string[] = [];
      for (const threadId of threadsMissingSentMessages(rows, knownIds)) {
        const messageId = newest.get(threadId);
        if (!messageId || (this.sentGapTries.get(messageId) ?? 0) >= 6) continue;
        const conversation = byThread.get(threadId);
        if (conversation && this.messagesOf(conversation.id).some((message) => message.gmailMessageID === messageId)) continue;
        missing.push(threadId);
      }
      let fetched = 0;
      if (missing.length > 0) {
        const mail = await GmailSync.hydrate(email, token, missing, "metadata", Priority.background);
        this.parkFailed(mail);
        const ready = [];
        const readyMessages: typeof mail.messages = {};
        const returned = new Set(mail.conversations.map((conversation) => conversation.gmailThreadID));
        for (const threadId of missing) {
          const messageId = newest.get(threadId);
          if (!messageId || returned.has(threadId)) continue;
          this.noteSentGap(messageId, threadId);
        }
        for (const conversation of mail.conversations) {
          const threadId = conversation.gmailThreadID;
          const messageId = threadId ? newest.get(threadId) : undefined;
          const list = mail.messages[conversation.id] ?? [];
          if (messageId && !list.some((message) => message.gmailMessageID === messageId)) {
            this.noteSentGap(messageId, threadId ?? messageId);
            continue;
          }
          if (messageId) this.sentGapTries.delete(messageId);
          ready.push(conversation);
          readyMessages[conversation.id] = list;
        }
        fetched = ready.length;
        if (ready.length > 0) {
          this.ingest({ conversations: ready, messages: readyMessages, people: mail.people, replaceMessages: true });
          this.admit(ready);
        }
      }
      const order = sentThreadOrder(rows);
      const current = this.cache.listPrefixes?.["box:sent"] ?? [];
      const next = order.slice();
      for (const id of current) {
        if (!next.includes(id)) next.push(id);
      }
      const same = next.length === current.length && next.every((id, index) => id === current[index]);
      if (same && fetched === 0 && missing.length === 0) return;
      this.cache = {
        ...this.cache,
        listPrefixes: { ...(this.cache.listPrefixes ?? {}), "box:sent": next },
      };
      this.persist();
      this.push();
    } catch (error) {
      this.sentHeadAt = 0;
      throw error;
    }
  }

  private noteSentGap(messageId: string, threadId: string): void {
    const tries = (this.sentGapTries.get(messageId) ?? 0) + 1;
    this.sentGapTries.set(messageId, tries);
    if (tries === 6) console.log(`[z8l] sent message ${messageId} is still missing from ${threadId}`);
  }

  /** True when this thread holds a message the user sent, including a reply that is still in the inbox. */
  private threadHasSentMessage(id: string): boolean {
    const self = this.cache.account?.email.trim().toLowerCase() ?? "";
    const aliases = new Set((this.cache.account?.selfEmails ?? []).map((email) => email.trim().toLowerCase()));
    const list = this.cache.messages[id];
    if (!list) return false;
    return list.some((message) => {
      if (message.isDraft || message.scheduledAt) return false;
      if (message.fromSelf) return true;
      const from = message.from.trim().toLowerCase();
      return (self.length > 0 && from === self) || aliases.has(from);
    });
  }

  /** New mail belongs at the top of the lists it is on. A list with no prefix yet is unchanged. */
  private admit(
    conversations: {
      id?: string;
      gmailThreadID?: string;
      mailbox: string;
      inboxTab?: string | null;
      unread?: boolean;
      userLabelIDs?: string[];
      forkParentID?: string;
    }[],
  ): void {
    const prefixes = this.cache.listPrefixes;
    if (!prefixes || conversations.length === 0) return;
    const enriched = conversations
      .filter((conversation) => !conversation.forkParentID)
      .map((conversation) => ({
      ...conversation,
      inSent: conversation.mailbox === "sent" || (conversation.id ? this.threadHasSentMessage(conversation.id) : false),
    }));
    const next = admitToPrefixes(prefixes, enriched);
    if (next === prefixes) return;
    this.cache = { ...this.cache, listPrefixes: next };
  }

  /** Send what changed since the last push. Sends nothing when nothing did. */
  private push(focus?: string): void {
    const flags = this.flags();
    const live = flags.google !== null;
    // Diff before spilling. A parsed invite often lands on a thread this window already
    // has open but that is not one of the four bodies kept in memory. Spilling first
    // drops that body, and the reader keeps showing the .ics file.
    const diff = this.mirror.advance(live ? this.cache : EMPTY_CACHE);
    this.spillColdMessages();
    const flagsKey = JSON.stringify(flags);
    if (!focus && isEmptyDiff(diff) && flagsKey === this.lastFlagsKey) return;
    this.lastFlagsKey = flagsKey;
    this.lastPushedSyncedAt = flags.lastSyncedAt ?? null;
    const baseSeq = this.seq;
    this.seq += 1;
    broadcastToWindows("z8l:delta", {
      ...flags,
      ...diff,
      seq: this.seq,
      baseSeq,
      ...(focus ? { focusConversationID: focus } : {}),
    });
    this.notifyMailbox();
  }

  /** Tell the renderer a mail sync started, including a silent poll. */
  private noteMailSyncing(): void {
    this.mailSyncingPushed = true;
    this.push();
  }

  private showSyncStep(label: string, fraction: number): void {
    this.syncLabel = label;
    this.syncFraction = fraction;
    this.pushProgress();
  }

  private pushProgress(): void {
    const { fraction, label } = this.indicator();
    const payload: SyncProgress = { fraction, label, firstSync: this.firstSync };
    broadcastToWindows("z8l:sync-progress", payload);
  }

  /** What the syncing indicator shows: Gmail's pull while it runs, else the background sync tasks. */
  private indicator(): { label: string; fraction: number } {
    return combineSyncIndicator({ label: this.syncLabel, fraction: this.syncFraction }, this.backgroundSyncs.values());
  }

  /** Start, update or end one background sync task under the shared indicator. */
  private setBackgroundSync(name: string, task: BackgroundSync | null): void {
    if (this.uiPreview) return;
    const edge = this.backgroundSyncs.set(name, task);
    this.pushProgress();
    // Flags carry the label too (sidebar header, "Syncing…" pulse); push them when a task starts or ends.
    if (edge) this.push();
  }
}

function quotaBackoffMs(error: GmailAPIError, strikes: number): number {
  const fromHeader = error.retryAfterMs;
  if (fromHeader && fromHeader >= 5_000) {
    return Math.min(QUOTA_BACKOFF_MAX_MS, fromHeader);
  }
  const exp = QUOTA_BACKOFF_DEFAULT_MS * 2 ** Math.max(0, strikes - 1);
  return Math.min(QUOTA_BACKOFF_MAX_MS, Math.max(QUOTA_BACKOFF_MIN_MS, exp));
}

function isLabelNameConflict(error: unknown): boolean {
  if (!(error instanceof GmailAPIError)) return false;
  if (error.status === 409) return true;
  return error.status === 400 && /exist|conflict/i.test(error.message);
}

function isCanceled(error: unknown): boolean {
  return error instanceof Error && /canceled/i.test(error.message);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A snippet the message pane will paint. The composer owns an unsent draft. */
function snippetBlocksPane(message: Message): boolean {
  if (!message.isPartial) return false;
  if (message.isDraft && !message.scheduledAt && !message.scheduleId) return false;
  return true;
}

function isSettingsScopeError(error: unknown): boolean {
  if (!(error instanceof GmailAPIError) || error.status !== 403 || error.isQuotaExceeded) return false;
  return /insufficient/i.test(`${error.reason ?? ""} ${error.message}`);
}

function friendlyFilterError(error: unknown): string {
  if (error instanceof GoogleAuthError) {
    if (/cancel/i.test(error.message)) return "Google permission was canceled.";
    return error.message.length < 140 ? error.message : "Google didn’t grant filter access.";
  }
  if (error instanceof GmailAPIError) {
    if (error.status === 403) return "Google didn’t allow the filter.";
    if (error.status === 400) return "Gmail rejected that filter.";
  }
  return "Couldn’t update the filter.";
}

function slimMessage(message: Message): Message {
  return {
    ...message,
    attachments: message.attachments.map((file) => ({
      id: file.id,
      filename: file.filename,
      byteCount: file.byteCount,
      kind: file.kind,
    })),
  };
}

function sniffAttachmentMime(bytes: Buffer, filename: string): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "image/png";
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return "application/pdf";
  }
  // Audio: an octet-stream data URL won't play in a media element, so name the codec.
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return "audio/mpeg"; // ID3
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return "audio/mpeg"; // MP3 frame sync
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return "audio/ogg"; // OggS
  }
  if (bytes.length >= 4 && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return "audio/flac"; // fLaC
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  ) {
    return "audio/wav"; // RIFF/WAVE
  }
  // .xlsx and .docx are zip files. The name has to win, or a spreadsheet is fetched as application/zip
  // and the preview treats it as a generic archive.
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const byExt: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    pdf: "application/pdf",
    txt: "text/plain",
    csv: "text/csv",
    tsv: "text/tab-separated-values",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    xlsm: "application/vnd.ms-excel.sheet.macroenabled.12",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    zip: "application/zip",
    gz: "application/gzip",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    wave: "audio/wav",
    m4a: "audio/mp4",
    aac: "audio/aac",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/opus",
    flac: "audio/flac",
    weba: "audio/webm",
    mp4: "video/mp4",
    m4v: "video/x-m4v",
    webm: "video/webm",
    mov: "video/quicktime",
    ogv: "video/ogg",
  };
  if (byExt[ext]) return byExt[ext];
  if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return "video/mp4";
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "video/webm";
  }
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return "application/zip";
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return "application/gzip";
  return "application/octet-stream";
}

export const syncWorker = new SyncWorker();
