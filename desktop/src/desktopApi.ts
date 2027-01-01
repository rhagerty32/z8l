import type { ContactHistory } from "../electron/contactHistory.ts";
import type { StatsFacts } from "../electron/statsFacts.ts";
import type { AdvancedStats, NerdEvent } from "../electron/advancedStatsTypes.ts";
export type { AdvancedStats };

export type StoragePruneView = {
  settings: { enabled: boolean; thresholdGB: number };
  cacheBytes: number;
  report: {
    at: number;
    thresholdBytes: number;
    beforeBytes: number;
    afterBytes: number;
    prunedBytes: number;
    threads: number;
    cutoffAt: number | null;
    exhausted: boolean;
  } | null;
};

export type { ContactFileRow, ContactHistory, ContactStats, ContactThreadRow } from "../electron/contactHistory.ts";
import type { AttachmentFileStage } from "./attachmentFileDrag.ts";
import type { AttachmentDrag } from "./attachmentDrag.ts";
import type { LoadOlderRequest, LoadOlderResult } from "./olderMail.ts";

/** Gmail `q` search. `more` asks for the next page of the same query. */
export type GmailUsage = {
  percent: number;
  units: number;
  cap: number;
  pausedMs: number;
  jobs: { label: string; units: number; state: "wait" | "run" }[];
};

export type SearchMailRequest = { query: string; more?: boolean };

/** Mirrors electron/deviceSync/service.ts DeviceSyncStatus (kept local so the renderer tsconfig stays node-free). */
export type DeviceSyncPeer = {
  deviceId: string;
  name: string;
  identityPub: string;
  pairedAt: number;
  lastSyncAt: number | null;
};

export type DeviceSyncStatus = {
  deviceId: string;
  deviceName: string;
  peers: DeviceSyncPeer[];
  connectedPeerId: string | null;
  pairing: {
    qrPayload: string;
    expiresAt: number;
    confirmCode: string | null;
    peerName: string | null;
  } | null;
  progress: {
    peerDeviceId: string;
    peerName: string;
    preparing: boolean;
    receivedChunks: number;
    totalChunks: number;
    totalBytes: number;
    emailCount: number;
  } | null;
  lastError: string | null;
};

export type DeviceSyncRemoteOp = {
  id: string;
  device: string;
  lamport: number;
  wall: number;
  type: string;
  target: string;
  payload: Record<string, unknown>;
};

/** Older files for the command bar: Gmail mail with a file that matches `query`, cached so local search finds them. */
export type SearchFilesRequest = { query: string };

export type SearchFilesResult = {
  /** Threads that were not cached before and are now. */
  added: number;
  /** A newer search replaced this one. */
  stale?: boolean;
  error?: string;
};

export type SearchMailResult = {
  conversationIDs: string[];
  exhausted: boolean;
  added: number;
  stale?: boolean;
  error?: string;
};
import type { AutoReadStatus, AutoReadTarget } from "./autoReadMenu.ts";
import type { Account, Conversation, GmailLabel, Message, Person } from "./types.ts";

export type DrivePreviewItem = {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size: number | null;
  modifiedTime: string | null;
  thumbnailLink: string | null;
  iconLink: string | null;
  webViewLink: string;
};

export type DrivePreview = {
  item: DrivePreviewItem;
  children: DrivePreviewItem[];
  hasMore: boolean;
  childrenUnavailable: boolean;
};

/** One row in the composer Drive picker. */
export type DrivePickerItem = DrivePreviewItem & {
  driveId?: string;
  canDownload: boolean;
  canShare: boolean;
};

export type StoredShortcutBinding = { key: string; meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean };
export type StoredShortcutPrefs = {
  version: 1;
  bindings: Record<string, StoredShortcutBinding>;
  labels: Record<string, StoredShortcutBinding>;
};
export type MenuShortcutItem = {
  group: string;
  id: string;
  label: string;
  binding: StoredShortcutBinding | null;
  /** View menu checkbox. Omitted on ordinary rows. */
  checked?: boolean;
};

export type AppIconStyle = "system" | "light" | "dark" | "clear";

export type GoogleProfile = {
  email: string;
  displayName: string;
  pictureURL?: string;
};

export type SyncProgress = {
  fraction: number;
  label: string;
  /** The first full pull for this account: nothing has finished syncing yet. */
  firstSync: boolean;
};

export type AppUpdatePhase =
  | "idle"
  | "checking"
  | "current"
  | "available"
  | "downloading"
  | "verifying"
  | "ready"
  | "restarting"
  | "error";

/** Mirrors UpdateStatus in electron/updateController.ts. */
export type AppUpdateStatus = {
  phase: AppUpdatePhase;
  version: string;
  current: string;
  packaged: boolean;
  /** 0 to 100. */
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  message?: string;
};

/** Outcome of the last completed mail sync. Mirrors electron/syncHealth.ts. */
export type SyncHealth = {
  status: "unknown" | "healthy" | "offline" | "error";
  consecutiveFailures: number;
  lastFailureAt: number | null;
};

export type Bootstrap = {
  uiPreview?: boolean;
  oauthConfigured: boolean;
  scheduleConfigured: boolean;
  electron: boolean;
  google: GoogleProfile | null;
  signingIn: boolean;
  authError: string | null;
  syncFraction: number;
  syncLabel: string;
  /** Last completed sync's outcome; drives the stale/offline pulse segment. */
  syncHealth?: SyncHealth;
  /** When mail last synced successfully. Failures and partial ingests never advance it. */
  lastSyncedAt?: number | null;
  /** A mail sync is running, including a silent background poll. */
  mailSyncing?: boolean;
  /** A sync is running and the account has never finished one (see SyncProgress). */
  firstSync: boolean;
  /** This launch quarantined a corrupt mail.sqlite and is rebuilding from Gmail. */
  mailDbRecovered?: boolean;
  /** Unread threads outside spam and trash. Null before Gmail has answered. */
  accountUnread: number | null;
  /** Thread counts for inbox, categories, mailboxes, and user labels. Null before Gmail has answered. */
  labelCounts: Record<string, { threadsUnread: number; threadsTotal: number }> | null;
  /** Newest-first Gmail thread ids the thread list may show, per list. Missing until the walk has started. */
  listPrefixes?: Record<string, string[]>;
  /** Threads downloaded toward the local cap. Null when that fill is not running. */
  listFill?: {
    have: number;
    goal: number;
    saved?: number;
    list?: string;
    cap?: number | null;
    until?: number | null;
    oldest?: number | null;
  } | null;
  account: Account | null;
  people: Record<string, Person>;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  gmailLabels?: GmailLabel[];
  focusConversationID?: string;
  /** Position in the push stream; a delta applies only on top of the snapshot with its `baseSeq`. */
  seq?: number;
};

export type BootstrapFlags = Omit<
  Bootstrap,
  "people" | "conversations" | "messages" | "gmailLabels" | "focusConversationID" | "seq"
>;

/** What changed since the previous push. Named conversations and message lists are replaced whole. */
export type MailDelta = BootstrapFlags & {
  seq: number;
  baseSeq: number;
  /** Total conversations after applying. A mismatch means the renderer missed something and resyncs. */
  conversationCount: number;
  upsertedConversations: Conversation[];
  messages: Record<string, Message[]>;
  removedConversationIDs: string[];
  people: Person[];
  gmailLabels?: GmailLabel[];
  focusConversationID?: string;
};

export type WriteFailureOp =
  | "archive"
  | "unarchive"
  | "trash"
  | "untrash"
  | "deleteDraft"
  | "markRead"
  | "markUnread"
  | "setSpam"
  | "unspam"
  | "labels"
  | "star"
  | "unstar"
  | "category"
  | "important"
  | "unimportant";

/** A Gmail write failed after its optimistic change was shown; main already rolled it back. */
export type WriteFailure = {
  op: WriteFailureOp;
  conversationID: string;
  /** Set when one failed Gmail call covered several threads. `conversationID` is the first of them. */
  conversationIDs?: string[];
  message: string;
};

export type SendMailAttachment = {
  filename: string;
  mimeType?: string;
  dataURL?: string;
  fileURL?: string;
  /** Gmail file with no local bytes yet. The send fetches it before the message goes out. */
  gmailMessageID?: string;
  gmailAttachmentID?: string;
};

export type SendReactionPayload = {
  to: string[];
  cc: string[];
  subject: string;
  emoji: string;
  /** Gmail thread to reply in. */
  threadId?: string;
  /** RFC Message-ID of the message being reacted to (single). */
  inReplyTo: string;
  references?: string;
};

export type SendReactionResult = {
  /** Gmail id of the sent reaction email. Empty when nothing was sent (UI preview). */
  gmailMessageID: string;
  threadId?: string;
  skipped?: boolean;
};

export type SendMailPayload = {
  kind: "reply" | "new";
  optimisticConversationID: string;
  optimisticMessage: Message;
  conversation?: Conversation;
  people?: Person[];
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  attachments: SendMailAttachment[];
  /** Send-as alias to send from. Must be one of the account's verified aliases. */
  fromEmail?: string;
  /** Unsent Gmail draft for this composer. Deleted after the message sends. */
  gmailDraftId?: string;
  /** Every Gmail draft captured for this composer (open + parked + adopted).
   *  All are deleted through the durable cleanup outbox after the send;
   *  for a schedule, gmailDraftId is updated into the scheduled draft and
   *  the rest are deleted once the schedule lands. */
  gmailDraftIds?: string[];
  /** Gmail message ids of captured drafts whose draft id is not known yet
   *  (adopted drafts). Main resolves and deletes them via the outbox. */
  gmailDraftMessageIDs?: string[];
};

export type GmailDraftSave = {
  draftId?: string;
  threadId?: string;
  kind: "reply" | "new";
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references?: string;
  attachments: SendMailAttachment[];
  signatureTexts?: string[];
  fromEmail?: string;
};

export type SendMailResult = {
  conversationID: string;
};

/** A queued undo-send persisted in the main process. See electron/sendOutbox.ts. */
export type QueuedSendRecord = {
  id: string;
  payload: SendMailPayload;
  deadline: number;
  createdAt: number;
  state: "queued" | "sending" | "failed";
  attempts: number;
  error?: string;
  ambiguous?: boolean;
};

export type SendResultEvent = {
  id: string;
  status: "sent" | "failed" | "offline";
  conversationID?: string;
  error?: string;
  ambiguous?: boolean;
  /** Offline only: epoch ms of the next retry; undo stays available until then. */
  deadline?: number;
};

export type FetchAttachmentPayload = {
  gmailMessageID: string;
  gmailAttachmentID: string;
  filename?: string;
  /** Gmail part id (or `filename|size` when the part id is unknown). Keys the saved content hash. */
  partKey?: string;
  /** Size from the message, so the background hash pass can skip big files without downloading. */
  byteCount?: number;
  mimeType?: string;
};

export type FetchAttachmentResult = {
  dataURL: string;
  byteCount: number;
  mimeType: string;
  /** SHA-256 of the decoded bytes. Present once a download has been hashed. */
  sha256?: string;
  /** User-facing failure (e.g. over the size limit); dataURL is empty. */
  error?: string;
};

export type ScheduleQuietHours = {
  enabled: boolean;
  days: number[];
  start: string;
  end: string;
  timeZone: string;
};

export type ScheduleReviewMeta = {
  kind: "review";
  reviewerEmails: string[];
  version: number;
  senderEmail: string;
  label?: string;
  untilApproved?: boolean;
  quietHours?: ScheduleQuietHours;
  previewThreadIds?: string[];
  idempotencyKey?: string;
};

export type ScheduleMailPayload = SendMailPayload & {
  sendAt: string | null;
  /** Stable across retries of one scheduling action, plain sends included. */
  idempotencyKey?: string;
  review?: ScheduleReviewMeta;
};

export type ReviewActionLink = {
  email: string;
  sendEarly: string;
  hold: string;
};

export type ScheduleMailResult = {
  scheduleId: string;
  sendAt: string | null;
  draftId?: string;
  actionLinks?: ReviewActionLink[];
};

export type ReviewPreviewPayload = {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo: string;
  attachments: SendMailAttachment[];
  fromEmail?: string;
};

export type ReviewPreviewResult = {
  messageId: string;
  threadId: string;
};

export type SchedulePatch = {
  sendAt?: string | null;
  state?: "scheduled" | "on_hold" | "failed";
  failure?: { reason: string; at: number; status?: number };
  previewThreadIds?: string[];
  reviewerEmails?: string[];
  version?: number;
  quietHours?: ScheduleQuietHours;
  senderEmail?: string;
  untilApproved?: boolean;
  resetVotes?: boolean;
  releaseNow?: boolean;
  label?: string;
  sendEarlyVotes?: string[];
  actionLinks?: ReviewActionLink[];
};

export type PublicSchedule = {
  id?: string;
  draftId?: string;
  sendAt?: number | null;
  state?: "scheduled" | "on_hold" | "failed";
  failure?: { reason: string; at: number; status?: number };
  reviewerEmails?: string[];
  sendEarlyVotes?: string[];
  version?: number;
  previewThreadIds?: string[];
  untilApproved?: boolean;
  quietDeferred?: boolean;
  kind?: string;
  actionLinks?: ReviewActionLink[];
};

export type CancelScheduledMailPayload = {
  scheduleId: string;
  draftId?: string;
  /** Undoing a schedule returns the message to Drafts instead of deleting
   *  the Gmail draft, so draft sync can adopt it again. */
  keepDraft?: boolean;
};

export type DraftStatus = {
  available: boolean;
  help: string;
};

export type DictationStatus = {
  available: boolean;
  help: string;
};

export type DictationStart = { ok: true } | { ok: false; help: string };

export type DictationUiEvent =
  | { type: "ready" }
  | { type: "phase"; message: string; progress?: number }
  | { type: "update"; text: string; stable: string }
  | { type: "error"; message: string }
  | { type: "end" };

export type DictationModelStatus = {
  state: "idle" | "downloading" | "verifying" | "ready" | "error";
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  error: string | null;
  engine: "parakeet" | "apple";
  engineLabel: string;
  downloadLabel: string | null;
};

export type DraftReplyResult = {
  kind: string;
  body: string;
  signOff: string;
};

export type SummaryRequest = {
  conversationID: string;
  /** Summarize one long email instead of the whole thread. */
  messageID?: string;
  /** Cache lookup only, never generate. A miss or stale row returns status "miss". */
  cachedOnly?: boolean;
  /** Bypass a matching cache row and regenerate (the peek's refresh button). */
  force?: boolean;
};

export type SummaryOutcome =
  | {
      status: "ok";
      summary: string;
      generatedAt: number;
      /** True when served from the local cache without running the model. */
      cached: boolean;
    }
  | { status: "miss" }
  | { status: "empty" }
  | { status: "unavailable"; help: string }
  | { status: "error"; message: string };

export type NotificationShowResult = {
  ok: boolean;
  reason?: "unsupported" | "invalid" | "denied" | "failed";
  detail?: string;
};

export type WebhookPostResult = {
  ok: boolean;
  status?: number;
  error?: string;
  /** Why it failed. Never carries the key. */
  failure?: "invalid" | "auth" | "not-found" | "paused" | "rate-limit" | "server" | "timeout" | "network";
};

/** Someone drafting in a thread you also have open. `ids` are the shared Message-IDs. */
export type TypingPeer = {
  email: string;
  name: string;
  ids: string[];
};

/**
 * Live typing (Labs, opt-in): a participant's unsent rich-text reply on a
 * pairwise stream room, or their ready announcement on a group discovery
 * room. Draft text only rides single-addressee payloads and is only
 * rendered for that addressee, from a visible thread participant. Never
 * persisted or logged.
 */
export type TypingStreamPeer = {
  email: string;
  name: string;
  to: string[];
  html: string;
  ready: boolean;
  /** Sender queued the send; receiver holds the ghost until the real message lands. */
  sent?: boolean;
  ids: string[];
};

export type TypingSnapshot = {
  typers: TypingPeer[];
  streams: TypingStreamPeer[];
};

/** What the renderer asks main to announce on a stream room (discovery or pair). */
export type TypingStreamView = {
  id: string;
  to: string[];
  html: string;
  ready: boolean;
  sent?: boolean;
};

export type HubSpotKind = "contact" | "company" | "deal";

export type HubSpotRecord = {
  kind: HubSpotKind;
  id: string;
  name: string;
  subtitle: string;
  /** Kind-specific row line: company domain · industry, contact title ·
   *  company, deal amount · stage. */
  meta?: string;
  /** Second row line: employees · location, email, close date. */
  detail?: string;
  /** hs_last_activity_date, for the row's time. */
  lastActivityAt?: number;
};

export type HubSpotDetailProperty = { label: string; value: string };

export type HubSpotDetailAssociation = {
  kind: HubSpotKind | "ticket";
  id: string;
  name: string;
  subtitle: string;
};

export type HubSpotDetailActivity = {
  id: string;
  type: "note" | "call" | "meeting" | "task";
  timestamp: number;
  title: string;
  body: string;
  endTimestamp?: number;
  location?: string;
  outcome?: string;
  meta?: string;
};

/** Read-only HubSpot record detail. Fetched on demand, never stored. */
export type HubSpotRecordDetail = {
  kind: HubSpotKind;
  id: string;
  title: string;
  subtitle: string;
  properties: HubSpotDetailProperty[];
  associations: HubSpotDetailAssociation[];
  activities: HubSpotDetailActivity[];
  warnings: string[];
};

export type HubSpotLogPayload = {
  subject: string;
  text: string;
  html?: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  associations: { kind: HubSpotKind; id: string }[];
};

export type GoHighLevelContact = {
  id: string;
  name: string;
  email: string;
  phone: string;
  companyName: string;
  tags: string[];
  assignedTo: string;
};

export type GoHighLevelWorkflow = {
  id: string;
  name: string;
  status: string;
};

export type GoHighLevelUpsertInput = {
  email: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  phone?: string;
  companyName?: string;
  tags?: string[];
};

export type GoHighLevelStatus = { configured: boolean; locationId: string };

/** Read-only CRM email from HubSpot/GoHighLevel history. Never cached or indexed. */
export type CrmAttachment = {
  id: string;
  filename: string;
  byteCount: number;
  extension?: string;
  mimeType?: string;
  fileType?: string;
  width?: number;
  height?: number;
  unavailableReason?: string;
};

export type CrmEmail = {
  source: "hubspot" | "gohighlevel";
  id: string;
  subject: string;
  text: string;
  html: string;
  direction: string;
  from: string;
  fromName?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  threadId?: string;
  inReplyToEngagementId?: string;
  to: string[];
  cc: string[];
  timestamp: number;
  redacted: boolean;
  attachmentCount: number;
  attachments?: CrmAttachment[];
};

export type SlackConversation = {
  id: string;
  kind: "channel" | "dm" | "group";
  name: string;
  subtitle: string;
  isPrivate: boolean;
};

export type SlackEmailMessage = {
  from: string;
  sentAt: string;
  body: string;
};

export type SlackAttachmentPayload = {
  filename: string;
  mimeType?: string;
  data: string;
};

export type SlackSendPayload = {
  channelId: string;
  userMessage?: string;
  includeAttachments: boolean;
  subject: string;
  from: string;
  to: string[];
  messages: SlackEmailMessage[];
  attachments: SlackAttachmentPayload[];
};

export type SlackStatus = {
  configured: boolean;
  oauthConfigured: boolean;
  teamName?: string;
  userName?: string;
};

export type LinearStatus = {
  configured: boolean;
  oauthConfigured: boolean;
  userName?: string;
  organizationName?: string;
};

export type LinearIssueHit = {
  id: string;
  identifier: string;
  title: string;
  url: string;
  state: string;
  teamId: string;
};

export type LinearTeamHit = {
  id: string;
  key: string;
  name: string;
};

export type LinearLinkResult = {
  identifier: string;
  url: string;
  already: boolean;
  id?: string;
  team?: LinearTeamHit;
};

export type UnsubscribePayload = {
  conversationID: string;
  messageID?: string;
  bodyLink?: string;
};

export type UnsubscribeResult = {
  ok: boolean;
  method: "one-click" | "mailto" | "browser" | "none";
  message: string;
  /** The user declined the mailto confirm. Not an error. */
  canceled?: boolean;
};

export type GmailPushStatus = {
  state: "off" | "needs-consent" | "starting" | "active" | "error";
  detail?: string;
  watchExpiresAt?: number;
  lastNotificationAt?: number;
};

export type SyncPart = "all" | "mail" | "labels" | "drafts" | "counts";

export type FilterDraftWire = {
  from?: string;
  to?: string;
  subject?: string;
  query?: string;
  hasAttachment?: boolean;
  skipInbox?: boolean;
  markRead?: boolean;
  star?: boolean;
  trash?: boolean;
  labelId?: string;
  category?: "primary" | "social" | "promotions" | "updates" | "forums";
};

export type MailFilterDraftWire = {
  from: string;
  to: string;
  subject: string;
  includes: string;
  excludes: string;
  hasAttachment: boolean;
  sizeComparison: "larger" | "smaller" | "";
  sizeValue: string;
  sizeUnit: "bytes" | "kb" | "mb";
  addLabelIds: string[];
  removeLabelIds: string[];
  skipInbox: boolean;
  markRead: boolean;
  star: boolean;
  neverSpam: boolean;
  trash: boolean;
  forward: string;
  category: "primary" | "social" | "promotions" | "updates" | "forums" | "";
};

export type MailFilterPillWire = {
  kind: "label" | "remove" | "action" | "forward";
  text: string;
};

export type MailFilterViewWire = MailFilterDraftWire & {
  id: string;
  criteriaLine: string;
  pills: MailFilterPillWire[];
  addLabelNames: string[];
  removeLabelNames: string[];
};

export type MailFilterListResult =
  | { ok: true; filters: MailFilterViewWire[]; forwarding: string[] }
  | { ok: false; needsScope: true }
  | { ok: false; error: string };

export type MailFilterWriteResult =
  | { ok: true; warning?: string }
  | { ok: false; needsScope: true }
  | { ok: false; error: string };

export type VacationWire = {
  enableAutoReply: boolean;
  responseSubject: string;
  responseBodyPlainText: string;
  restrictToContacts: boolean;
  restrictToDomain: boolean;
  startTime?: string;
  endTime?: string;
};

export type SendAsWire = { email: string; name: string; isDefault: boolean; isPrimary: boolean };

export type DesktopAPI = {
  platform: string;
  /** True for a local unpackaged build. */
  devBuild?: boolean;
  bootstrap: () => Promise<Bootstrap>;
  googleSignIn: () => Promise<Bootstrap>;
  googleSignOut: () => Promise<Bootstrap>;
  googleCancel: () => Promise<void>;
  resync: () => Promise<void>;
  /** History check for new mail. Falls back to a full sync only when Gmail has no cursor. */
  checkMail?: () => Promise<void>;
  /** Last minute of Gmail quota, and the calls using it right now. */
  gmailUsage?: () => Promise<GmailUsage>;
  /** One piece of Sync. `all` is the same as `checkMail`. */
  syncPart?: (part: SyncPart) => Promise<void>;
  /** Next page of the mailbox, tab, or label on screen. */
  loadOlder?: (request: LoadOlderRequest) => Promise<LoadOlderResult>;
  /** Download later pages of that list while the user reads, up to the local cap. */
  prefetchOlder?: (request: LoadOlderRequest) => Promise<void>;
  /** One page of Gmail search across the whole mailbox. */
  searchMail?: (request: SearchMailRequest) => Promise<SearchMailResult>;
  /** Local hybrid search over a MessagePort to the search process. Disconnected when the setting is off. */
  localSearch?: {
    connected(): boolean;
    query(message: import("../search-worker/protocol.ts").RendererToSearch): boolean;
    onMessage(callback: (message: import("../search-worker/protocol.ts").SearchToRenderer) => void): () => void;
    cacheThreads(gmailThreadIDs: string[]): Promise<string[]>;
    /** Saved choice. `locked` means `Z8L_LOCAL_SEARCH` is forcing the value. */
    status(): Promise<{ enabled: boolean; locked: boolean }>;
    setEnabled(on: boolean): Promise<{ enabled: boolean; locked: boolean }>;
    /** Labs › Larger search model, published from appPrefs. Main restarts the search process on a change. */
    setLargerModel?(on: boolean): Promise<void>;
  };
  /** Command-bar Files: one page of Gmail mail with files, cached into the mailbox. */
  searchFiles?: (request: SearchFilesRequest) => Promise<SearchFilesResult>;
  hydrateThread: (id: string) => Promise<void>;
  /** Threads, messages, and database bytes stored on this Mac. */
  mailUsage?: () => Promise<{ threads: number; messages: number; bytes: number }>;
  /** Storage threshold (issue #138): device-local auto-prune setting + last report. */
  storagePruneSettings?: () => Promise<StoragePruneView>;
  storagePruneSave?: (settings: { enabled: boolean; thresholdGB: number }) => Promise<StoragePruneView>;
  /** Daily totals and local-hour counts. The messages stay in SQLite. */
  statsFacts?: (timeZone: string) => Promise<StatsFacts>;
  /** Advanced stats aggregates, computed locally in the main process. */
  advancedStats?: (accountEmail: string) => Promise<AdvancedStats>;
  /** One allowlisted local-only counter event. Never uploaded. */
  nerdCounter?: (event: NerdEvent, value?: number) => Promise<void>;
  /** Warm the next threads (visible rows, j/k, triage). Same fetch as hydrateThread, no mark-read. */
  prefetchThreads?: (
    ids: string[],
    options?: { lane?: "visible" | "nudge"; enqueue?: boolean },
  ) => Promise<void>;
  /** Message-ID header for a cached message: a cache read, or one metadata fetch when it was never stored. */
  messageRfcID?: (conversationID: string, messageID: string) => Promise<string | null>;
  unsubscribe?: (payload: UnsubscribePayload) => Promise<UnsubscribeResult>;
  gmailPushStatus?: () => Promise<GmailPushStatus>;
  pushHealth?: () => Promise<import("./pushHealthUi").PushHealthView & { unhealthySince?: number | null }>;
  reconnectPushHealth?: () => Promise<import("./pushHealthUi").PushHealthView & { unhealthySince?: number | null }>;
  onPushHealth?: (callback: (health: import("./pushHealthUi").PushHealthView) => void) => () => void;
  /** Open this thread in a window with no sidebar or inbox list. */
  popThread?: (conversationID: string) => Promise<void>;
  fetchAttachment?: (payload: FetchAttachmentPayload) => Promise<FetchAttachmentResult | null>;
  /** Where attachments are saved. `custom` is false when that is the system Downloads folder. */
  downloadFolder?: () => Promise<{ path: string; custom: boolean }>;
  chooseDownloadFolder?: () => Promise<{ path: string; custom: boolean }>;
  resetDownloadFolder?: () => Promise<{ path: string; custom: boolean }>;
  /** Reveal a file saved by an attachment download. False when the path is outside that folder. */
  showInFolder?: (filePath: string) => Promise<boolean>;
  /** The main process reports the path after a silent attachment download finishes. */
  onDownloadSaved?: (cb: (payload: { filename: string; path: string }) => void) => () => void;
  /** Saved content hashes for these Gmail messages, keyed `gmailMessageID|partKey`. A local read, no Gmail call. */
  attachmentHashes?: (gmailMessageIDs: string[]) => Promise<Record<string, string>>;
  /** Hash these attachments in the background (small files, two at a time, never in quota backoff). Returns the hashes it has. */
  hashAttachments?: (items: FetchAttachmentPayload[]) => Promise<Record<string, string>>;
  sendMail?: (payload: SendMailPayload) => Promise<SendMailResult>;
  /** Persist an undo-send in the main process; resolves once durable, before the draft may clear. */
  queueSend?: (payload: SendMailPayload, delayMs: number) => Promise<{ id: string; deadline: number }>;
  /** Undo a queued send. False when it already left. */
  cancelQueuedSend?: (id: string) => Promise<boolean>;
  /** Send every durable queued message now. Used by the undo-window Send now action. */
  flushQueuedSends?: () => Promise<void>;
  listQueuedSends?: () => Promise<QueuedSendRecord[]>;
  /** Failed queued sends awaiting draft restore. */
  listFailedSends?: () => Promise<QueuedSendRecord[]>;
  ackFailedSend?: (id: string) => Promise<void>;
  onSendResult?: (cb: (result: SendResultEvent) => void) => () => void;
  /** Whether `gh` is installed, and whether that login already starred the repo. */
  githubStarOffer?: () => Promise<GitHubStarOffer>;
  /** PUT the star. True only when GitHub returns 204. */
  githubStar?: () => Promise<boolean>;
  /** Opens the repo or the Venmo profile. Other URLs are refused. */
  openSupportLink?: (url: string) => Promise<boolean>;
  /** Create or replace a Gmail draft. A missing draft id creates one. Updating
   *  a draft Gmail no longer has rejects with a GMAIL_DRAFT_GONE error and
   *  never recreates it. */
  upsertGmailDraft?: (input: GmailDraftSave) => Promise<{ draftId: string; gmailMessageID: string }>;
  /** Enqueue a durable draft-delete intent in the main process. Resolves once
   *  the intent is persisted, before any link is forgotten; main retries with
   *  backoff until Gmail confirms. A draft already gone is success. */
  deleteGmailDraft?: (
    intent: string | { draftId?: string; gmailMessageID?: string; reason?: string },
  ) => Promise<void>;
  /** Gmail draft id for a synced message id. Null when Gmail has no draft for it. */
  lookupGmailDraftId?: (gmailMessageID: string) => Promise<string | null>;
  /** Sends a Gmail-style emoji reaction email in the thread. */
  sendReaction?: (payload: SendReactionPayload) => Promise<SendReactionResult>;
  scheduleMail?: (payload: ScheduleMailPayload) => Promise<ScheduleMailResult>;
  cancelScheduledMail?: (payload: CancelScheduledMailPayload) => Promise<void>;
  sendReviewPreview?: (payload: ReviewPreviewPayload) => Promise<ReviewPreviewResult>;
  patchScheduledMail?: (payload: { scheduleId: string; patch: SchedulePatch }) => Promise<PublicSchedule>;
  getScheduledMail?: (scheduleId: string) => Promise<PublicSchedule | null>;
  updateScheduledDraft?: (payload: ScheduleMailPayload & { draftId: string }) => Promise<void>;
  archive: (id: string) => Promise<void>;
  unarchive?: (id: string) => Promise<void>;
  trash: (id: string) => Promise<void>;
  untrash?: (id: string, restore?: { mailbox: string; inboxTab: string | null }) => Promise<void>;
  markRead: (id: string) => Promise<void>;
  /** Clear every unread message Gmail still has for one sidebar search, including mail this window has not stored. */
  markQueryRead?: (query: string, labelIds: string[]) => Promise<void>;
  /** Spaces: local metadata in spaces.sqlite. */
  spacesLoad?: () => Promise<SpacesSnapshotWire>;
  spacesSave?: (spaces: unknown[]) => Promise<{ ok: true; saved: number } | { ok: false; error: string }>;
  spacesBytes?: () => Promise<number>;
  /** One background-priority Gmail page for a Space's history pass. */
  spacesBackfill?: (request: { query: string; pageToken?: string }) => Promise<SpaceBackfillPageWire>;
  /**
   * Google Calendar on the one signed-in account. `access`: none, read (calendar.readonly, from
   * Spaces) or events (calendar.events: also RSVP). `calendarGrant` asks for calendar.events.
   */
  calendarStatus?: () => Promise<{ granted: boolean; access?: CalendarAccessWire }>;
  calendarGrant?: () => Promise<{ ok: true } | { ok: false; error: string }>;
  calendarDismiss?: (dismissed: boolean) => Promise<void>;
  calendarEvents?: () => Promise<{ events: CalendarEventWire[] } | { error: string; revoked?: boolean }>;
  /** The user's events two hours either side of an invite, for its card's day view. */
  inviteDay?: (request: { uid: string; startMs: number; endMs: number }) => Promise<InviteDayWire>;
  /** Yes / Maybe / No through Google Calendar. `needsGrant` asks the window to run calendarGrant first. */
  inviteRsvp?: (request: { uid: string; recurrenceId?: string; startMs?: number; response: "accepted" | "declined" | "tentative" }) => Promise<{ ok: true } | { ok: false; needsGrant?: boolean; error?: string }>;
  /** Spaces sync with Supabase, as the Supabase user linked to the signed-in Google account. */
  /** Header-only copies (sender, recipients, files, short excerpt) of the given threads from the local cache. */
  spacesThreadMeta?: (ids: string[]) => Promise<Record<string, Message[]>>;
  /** The domain icon saved on this Mac, as a data URL. Null when the site has none. */
  spacesDomainIcon?: (domain: string) => Promise<string | null>;
  spacesCloudStatus?: () => Promise<{ configured: boolean; signedIn: boolean; userId: string | null }>;
  spacesCloudPull?: () => Promise<SpacesCloudResult<{ rows: Record<string, unknown>[]; settings: Record<string, unknown> | null; userId: string }>>;
  spacesCloudPush?: (rows: Record<string, unknown>[]) => Promise<SpacesCloudResult<{ written: number }>>;
  spacesCloudSettings?: (settings: Record<string, unknown>) => Promise<SpacesCloudResult<{ saved: true }>>;
  /** Flag a badly parsed message for the nightly parser loop (`public.parser_flags`). */
  submitParserFlag?: (payload: ParserFlagSubmitPayload) => Promise<ParserFlagSubmitResult>;
  settingsSyncStatus?: () => Promise<{ configured: boolean; signedIn: boolean; firstSyncDone: boolean; dirty: number; lastError: string | null }>;
  settingsSyncNow?: () => Promise<{ configured: boolean; signedIn: boolean; firstSyncDone: boolean; dirty: number; lastError: string | null }>;
  settingsLocalChanged?: (payload: unknown) => Promise<unknown>;
  settingsRemoteApplied?: (payload: unknown) => Promise<unknown>;
  onSettingsRemoteApplied?: (callback: (payload: { settings?: unknown[]; plugins?: unknown[] }) => void) => () => void;
  pluginKeySyncStatus?: () => Promise<PluginKeySyncStatus>;
  pluginKeySyncEnable?: () => Promise<PluginKeySyncStatus>;
  pluginKeySyncQr?: () => Promise<string | null>;
  pluginKeySyncRecovery?: () => Promise<string | null>;
  pluginKeySyncEnterRecovery?: (value: string, replace?: boolean) => Promise<PluginKeySyncStatus>;
  pluginKeySyncReset?: () => Promise<PluginKeySyncStatus>;
  pluginKeySyncCopyRecovery?: () => Promise<boolean>;
  /** Gmail filters that mark new mail read, so the sidebar can show a check. */
  autoReadFilters?: () => Promise<AutoReadStatus>;
  /** Create or delete the mark-read filter for one sidebar stream. Existing mail is unchanged. */
  setAutoRead?: (
    target: AutoReadTarget,
    on: boolean,
  ) => Promise<{ ok: true; status: AutoReadStatus } | { ok: false; error: string }>;
  listFilterRules?: () => Promise<{ id: string; description: string; block: boolean }[]>;
  createFilterRule?: (draft: FilterDraftWire) => Promise<{ ok: true } | { ok: false; error: string }>;
  deleteFilterRule?: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  listMailFilters?: () => Promise<MailFilterListResult>;
  grantGmailSettings?: () => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Stored Google OAuth grants for the signed-in account. */
  googleScopes?: () => Promise<string[]>;
  countMailFilterMatches?: (
    draft: MailFilterDraftWire,
  ) => Promise<{ ok: true; count: number } | { ok: false; needsScope: true } | { ok: false; error: string }>;
  saveMailFilter?: (
    draft: MailFilterDraftWire,
    editId?: string,
    applyExisting?: boolean,
  ) => Promise<MailFilterWriteResult>;
  deleteMailFilter?: (id: string) => Promise<MailFilterWriteResult>;
  openGmailForwardingSettings?: () => Promise<boolean>;
  blockSender?: (email: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Future mail from this sender lands in a Gmail inbox category. Existing mail is unchanged. */
  categorizeSender?: (
    email: string,
    tab: "primary" | "social" | "promotions" | "updates" | "forums",
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  routeSender?: (
    email: string,
    route:
      | { kind: "mailbox"; mailbox: "inbox" | "archive" | "spam" | "trash" }
      | { kind: "category"; tab: "primary" | "social" | "promotions" | "updates" | "forums" },
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  vacationSettings?: () => Promise<{ ok: true; value: VacationWire } | { ok: false; error: string }>;
  updateVacationSettings?: (settings: VacationWire) => Promise<{ ok: true } | { ok: false; error: string }>;
  sendAsIdentities?: () => Promise<SendAsWire[]>;
  markUnread: (id: string) => Promise<void>;
  pin: (id: string, pinned: boolean) => Promise<void>;
  /** Star/unstar, synced to Gmail's STARRED label. */
  setStarred?: (id: string, starred: boolean) => Promise<void>;
  /** Move a thread to a Gmail inbox category. */
  setInboxCategory?: (
    id: string,
    tab: "primary" | "social" | "promotions" | "updates" | "forums",
  ) => Promise<void>;
  /** Mark important/unimportant, synced to Gmail's IMPORTANT label. */
  setImportant?: (id: string, important: boolean) => Promise<void>;
  /** Mirror snooze/mute as a z8l/* Gmail label. */
  syncThreadTag?: (id: string, tag: "snoozed" | "muted", on: boolean) => Promise<void>;
  /** Print a thread, or save it as .eml/PDF. Returns the saved path, or null. */
  exportThread?: (payload: {
    format: "eml" | "pdf" | "print";
    filename: string;
    eml: string;
    html: string;
  }) => Promise<string | null>;
  /** Delete a Gmail user label. The main process removes it from the catalog and every cached thread. */
  deleteUserLabel?: (id: string) => Promise<void>;
  /** Rename a Gmail user label. Device-only labels are renamed in the window. */
  renameUserLabel?: (id: string, name: string) => Promise<void>;
  /** Create a Gmail user label. Returns the label Gmail stored, including its id. */
  createUserLabel?: (input: {
    name: string;
    color?: { backgroundColor: string; textColor: string } | null;
  }) => Promise<GmailLabel>;
  /** Set or clear a Gmail user label's color. Returns the label Gmail stored. */
  setUserLabelColor?: (
    id: string,
    color: { backgroundColor: string; textColor: string } | null,
  ) => Promise<GmailLabel | null>;
  /** Add and remove Gmail user labels on one thread. */
  setThreadUserLabels?: (conversationID: string, add: string[], remove: string[]) => Promise<void>;
  persistFork?: (payload: {
    fork: Conversation;
    parent: Conversation;
    forkMessages: Message[];
    parentMessages: Message[];
  }) => Promise<void>;
  persistUnfork?: (payload: {
    forkID: string;
    parent: Conversation;
    parentMessages: Message[];
  }) => Promise<void>;
  renameConversation?: (id: string, localTitle: string | null) => Promise<void>;
  setSpam?: (id: string, spam: boolean) => Promise<void>;
  deleteMessage?: (conversationID: string, messageID: string) => Promise<void>;
  renamePerson?: (email: string, name: string) => Promise<Bootstrap>;
  lockSignature?: (payload: {
    email: string;
    signature: string;
    conversationID: string;
    messageID: string;
  }) => Promise<Bootstrap>;
  loadContactOverrides?: () => Promise<Record<string, unknown>>;
  saveContactOverrides?: (overrides: Record<string, unknown>) => Promise<Record<string, unknown>>;
  loadContactNotes?: () => Promise<Record<string, unknown>>;
  saveContactNotes?: (notes: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /** Settings › Devices: paired phones, pairing QR state, transfer progress. */
  deviceSyncStatus?: () => Promise<DeviceSyncStatus>;
  deviceSyncAddPhone?: () => Promise<DeviceSyncStatus>;
  deviceSyncCancelPairing?: () => Promise<DeviceSyncStatus>;
  deviceSyncUnpair?: (deviceId: string) => Promise<DeviceSyncStatus>;
  onDeviceSyncStatus?: (callback: (status: DeviceSyncStatus) => void) => () => void;
  /** Remote ops main could not apply itself (waiting/draft/settings, uncached threads). */
  onDeviceSyncOps?: (callback: (ops: DeviceSyncRemoteOp[]) => void) => () => void;
  /** Contact page history/files/stats folded from the local mail cache. No Gmail traffic. */
  contactHistory?: (email: string) => Promise<ContactHistory>;
  draftStatus?: () => Promise<DraftStatus>;
  draftReply?: (prompt: string) => Promise<DraftReplyResult>;
  /** On-device streaming dictation. Audio stays on this Mac. */
  dictationStatus?: () => Promise<DictationStatus>;
  dictationStart?: (engine?: "enhanced" | "apple") => Promise<DictationStart>;
  dictationStop?: () => Promise<void>;
  dictationPrewarm?: (engine?: "enhanced" | "apple") => Promise<void>;
  dictationAudio?: (pcm: ArrayBuffer) => void;
  onDictation?: (callback: (event: DictationUiEvent) => void) => () => void;
  dictationModelStatus?: (engine?: "enhanced" | "apple") => Promise<DictationModelStatus>;
  dictationModelDownload?: () => Promise<DictationModelStatus>;
  dictationModelCancel?: () => Promise<DictationModelStatus>;
  dictationModelRemove?: () => Promise<DictationModelStatus>;
  onDictationModel?: (callback: (status: DictationModelStatus) => void) => () => void;
  /** On-device Apple Intelligence summary, cached in SQLite until the thread changes. */
  summary?: (request: SummaryRequest) => Promise<SummaryOutcome>;
  hubspotStatus?: () => Promise<{ configured: boolean }>;
  hubspotSetToken?: (token: string) => Promise<{ configured: boolean }>;
  hubspotSearch?: (query: string) => Promise<HubSpotRecord[]>;
  hubspotSuggest?: (emails: string[]) => Promise<HubSpotRecord[]>;
  hubspotLogEmail?: (payload: HubSpotLogPayload) => Promise<void>;
  hubspotEmailHistory?: (email: string) => Promise<CrmEmail[]>;
  hubspotRecordEmails?: (kind: HubSpotKind, id: string) => Promise<CrmEmail[]>;
  hubspotSearchEmails?: (query: string) => Promise<CrmEmail[]>;
  hubspotEmailThread?: (emailId: string) => Promise<CrmEmail[]>;
  hubspotRecordDetail?: (kind: HubSpotKind, id: string) => Promise<HubSpotRecordDetail>;
  /** Attachment bytes via a fresh HubSpot signed URL, fetched in main. */
  hubspotFetchAttachment?: (fileId: string) => Promise<FetchAttachmentResult | null>;
  /** Web URL for a HubSpot record/logged email, portal resolved in main. */
  hubspotOpenUrl?: (
    kind: HubSpotKind | "email",
    id: string,
    /** Manual portal/domain from plugin settings; main validates them. */
    override?: { portalId?: string; uiDomain?: string },
  ) => Promise<string>;
  gohighlevelStatus?: () => Promise<GoHighLevelStatus>;
  gohighlevelSetCredentials?: (token: string, locationId: string) => Promise<GoHighLevelStatus>;
  gohighlevelApplyLocationId?: (locationId: string) => Promise<GoHighLevelStatus>;
  gohighlevelDisconnect?: () => Promise<GoHighLevelStatus>;
  gohighlevelSearch?: (query: string) => Promise<GoHighLevelContact[]>;
  gohighlevelLookup?: (emails: string[]) => Promise<GoHighLevelContact[]>;
  gohighlevelUpsert?: (input: GoHighLevelUpsertInput) => Promise<GoHighLevelContact>;
  gohighlevelNote?: (contactId: string, body: string) => Promise<void>;
  gohighlevelTags?: (contactId: string, tags: string[]) => Promise<string[]>;
  gohighlevelTask?: (input: { contactId: string; title: string; body?: string; dueDate?: string }) => Promise<{ id: string; title: string }>;
  gohighlevelWorkflows?: () => Promise<GoHighLevelWorkflow[]>;
  gohighlevelEnroll?: (contactId: string, workflowId: string) => Promise<void>;
  gohighlevelLogEmail?: (payload: { subject: string; text: string; to: string[] }) => Promise<number>;
  gohighlevelEmailHistory?: (email: string) => Promise<CrmEmail[]>;
  slackStatus?: () => Promise<SlackStatus>;
  slackConnect?: () => Promise<SlackStatus>;
  slackDisconnect?: () => Promise<SlackStatus>;
  slackCancel?: () => Promise<void>;
  slackListConversations?: (query: string) => Promise<SlackConversation[]>;
  slackSend?: (payload: SlackSendPayload) => Promise<void>;
  linearStatus?: () => Promise<LinearStatus>;
  linearConnect?: () => Promise<LinearStatus>;
  linearDisconnect?: () => Promise<LinearStatus>;
  linearCancel?: () => Promise<void>;
  linearBrowse?: (query: string) => Promise<{ teams: LinearTeamHit[]; issues: LinearIssueHit[] }>;
  linearAttach?: (input: { issueId: string; filename: string; markdown: string }) => Promise<LinearLinkResult>;
  linearCreate?: (input: {
    teamId: string;
    title: string;
    filename: string;
    markdown: string;
  }) => Promise<LinearLinkResult>;
  linearUpdateTeam?: (input: { issueId: string; teamId: string }) => Promise<LinearLinkResult>;
  /** Open Linear's own new-issue screen with the title and description filled in. */
  linearOpenDraft?: (input: { title: string; description: string; teamId?: string }) => Promise<void>;
  ticktickStatus?: () => Promise<{ configured: boolean }>;
  ticktickSetToken?: (token: string) => Promise<{ configured: boolean }>;
  ticktickDisconnect?: () => Promise<{ configured: boolean }>;
  ticktickProjects?: () => Promise<{ id: string; name: string }[]>;
  ticktickTags?: () => Promise<{ name: string; label: string; color: string }[]>;
  ticktickCreate?: (input: {
    title: string;
    projectId: string;
    content: string;
    dueDate?: string;
    timeZone?: string;
    tags?: string[];
  }) => Promise<{ id: string; title: string; url: string }>;
  openTickTickLink?: (url: string) => Promise<boolean>;
  pluginSecrets?: () => Promise<{ grokKey: string; museKey: string }>;
  setPluginSecret?: (kind: "grok" | "muse", key: string) => Promise<{ grokKey: string; museKey: string }>;
  setTheme?: (theme: "system" | "light" | "dark") => Promise<void> | void;
  /** True when the display under this window is taller than it is wide. */
  displayPortrait?: () => Promise<boolean>;
  onDisplayPortrait?: (callback: (portrait: boolean) => void) => () => void;
  /** Saved app icon at window creation, so Settings paints it without waiting on IPC. */
  initialAppIcon?: AppIconStyle | null;
  appIcon?: () => Promise<AppIconStyle>;
  setAppIcon?: (style: AppIconStyle) => Promise<AppIconStyle>;
  /** The Mac's real light/dark mode, and whether the pick stays on the app while z8l is quit. */
  appIconInfo?: () => Promise<{ deviceDark: boolean; persists: boolean }>;
  /** Write current preferences to a .z8l file. */
  exportSettings?: (
    uiSettings: Record<string, string>,
  ) => Promise<{ ok: true; path: string } | { ok: false; canceled?: boolean; error?: string }>;
  /** Write settings as pretty JSON straight into Downloads, dated filename. No secrets. */
  exportSettingsJson?: (
    uiSettings: Record<string, string>,
  ) => Promise<{ ok: true; path: string; filename: string } | { ok: false; error?: string }>;
  /** Write a text file into Downloads under a pre-chosen name, uniquified. */
  saveDownloadFile?: (
    filename: string,
    contents: string,
  ) => Promise<{ ok: true; path: string; filename: string } | { ok: false; error?: string }>;
  /** Read a .z8l file and replace preferences on this Mac. Sign-in stays put. */
  importSettings?: () => Promise<
    | { ok: true; uiSettings: Record<string, string> }
    | { ok: false; canceled?: boolean; error?: string }
  >;
  /** Restore preference defaults. Sign-in stays put. */
  resetSettings?: () => Promise<{ ok: true } | { ok: false; canceled?: boolean; error?: string }>;
  /** Reload the mailbox window after imported settings land in localStorage. */
  reloadApp?: () => Promise<{ ok: true } | { ok: false; error?: string }>;
  /** Settings mirror in prefs.json. Empty when nothing has been saved there yet. */
  loadUiSettings?: () => Promise<Record<string, string>>;
  saveUiSettings?: (settings: Record<string, string>, rev: number) => Promise<Record<string, string>>;
  /** Same write, but it finishes before quit so an update cannot drop the last change. */
  saveUiSettingsNow?: (settings: Record<string, string>, rev: number) => Record<string, string>;
  /** prefs.json `shortcuts`, or null if nothing was ever saved there. */
  shortcutPrefs?: () => Promise<StoredShortcutPrefs | null>;
  setShortcutPrefs?: (shortcuts: StoredShortcutPrefs) => Promise<StoredShortcutPrefs>;
  /** App-menu rows built from the keymap. Main rebuilds the menu on each call. */
  setMenuShortcuts?: (items: MenuShortcutItem[]) => void;
  onMenuAction?: (callback: (id: string) => void) => () => void;
  /** macOS swipe from a mouse back or forward button. Logi Options+ sends this, not a click. */
  onHistoryGesture?: (callback: (direction: "back" | "forward") => void) => () => void;
  /** Option+Up and Option+Down. macOS swallows them before the page sees a keydown. */
  onEditorKey?: (callback: (payload: { key: "ArrowUp" | "ArrowDown"; repeat: boolean }) => void) => () => void;
  windowClose?: () => Promise<void> | void;
  windowMinimize?: () => Promise<void> | void;
  windowZoom?: () => Promise<void> | void;
  setCustomTrafficLights?: (ready: boolean) => Promise<void> | void;
  /** Dock / taskbar unread count. Main channel: `z8l:set-badge-count`. */
  setBadgeCount?: (count: number) => Promise<void> | void;
  /** Installed version. `packaged` is false for `npm run dev`. */
  appVersion?: () => Promise<AppUpdateStatus>;
  /** Check GitHub Releases and download the update. Stops at `ready`. Release builds only. */
  checkForUpdates?: () => Promise<AppUpdateStatus>;
  /** "Restart to update": quit, install the downloaded update and reopen z8l. */
  installUpdate?: () => Promise<AppUpdateStatus>;
  onUpdateStatus?: (callback: (status: AppUpdateStatus) => void) => () => void;
  /** Files and images the OS clipboard has, when the paste event itself has none. */
  readClipboardFiles?: () => Promise<Array<{ name: string; mimeType: string; dataURL: string }>>;
  /** Bytes of a Finder file. Null when the file has no disk path. */
  readDroppedFile?: (file: File) => Promise<
    | { ok: true; name: string; mimeType: string; byteCount: number; dataURL: string }
    | { ok: false; reason: "missing" | "folder" | "too-large" }
    | null
  >;
  /** Disk path for a Finder drop. Empty when the file has none. */
  pathForDroppedFile?: (file: File) => string;
  drivePickerConfigured?: () => Promise<boolean>;
  /** Whether the composer Drive picker can run, and whether full Drive access is granted. Never prompts. */
  drivePickerStatus?: () => Promise<{ configured: boolean; granted: boolean }>;
  /** Explicit grant from the picker's grant step. The only picker call that may open Google consent. */
  drivePickerGrant?: () => Promise<{ ok: true; granted: boolean } | { ok: false; error: string }>;
  driveListItems?: (input: { parentId: string; driveId?: string }) => Promise<
    { ok: true; items: DrivePickerItem[] } | { ok: false; error: string; reason?: "needs-scope" }
  >;
  driveSearchItems?: (input: { query: string; space: "my" | "shared" }) => Promise<
    { ok: true; items: DrivePickerItem[] } | { ok: false; error: string; reason?: "needs-scope" }
  >;
  /** Download a Drive file under 25 MB to attach it. Google-native files come back exported. */
  driveDownloadFile?: (input: { fileId: string }) => Promise<
    | { ok: true; filename: string; mimeType: string; byteCount: number; dataURL: string }
    | { ok: false; error: string; reason?: "needs-scope" }
  >;
  /** Share picked links with To/Cc on send/schedule, without removing existing shares. */
  driveShareLinks?: (input: {
    links: Array<{ fileId: string; shares: Array<{ email: string; role: "reader" | "commenter" | "writer" }> }>;
  }) => Promise<
    | {
        ok: true;
        rejected: Array<{ fileId: string; email: string }>;
        failed: Array<{ fileId: string; error: string }>;
      }
    | { ok: false; error: string; reason?: "needs-scope" }
  >;
  driveEnsureFolder?: (
    name: string,
    parent?: { parentId: string },
  ) => Promise<{ ok: true; id: string; name: string } | { ok: false; error: string }>;
  driveListFolders?: (input: { parentId: string; driveId?: string }) => Promise<
    { ok: true; folders: Array<{ id: string; name: string }> } | { ok: false; error: string }
  >;
  driveListDrives?: () => Promise<
    { ok: true; drives: Array<{ id: string; name: string }> } | { ok: false; error: string }
  >;
  driveSearchFolders?: (input: { query: string; space: "my" | "shared" }) => Promise<
    { ok: true; folders: Array<{ id: string; name: string; driveId?: string }> } | { ok: false; error: string }
  >;
  drivePickFolder?: () => Promise<
    | { ok: true; folder: { id: string; name: string } | null }
    | { ok: false; error: string; reason?: "no-key" }
  >;
  driveUpload?: (input: { uploadId: string; filePath?: string; dataURL?: string; filename?: string; parentId: string; readers: Array<{ email: string; role: "reader" | "commenter" | "writer" }> }) => Promise<
    | { ok: true; url: string; name: string; shared: string[]; rejected: string[] }
    | { ok: false; error: string }
  >;
  onDriveUploadProgress?: (callback: (progress: { uploadId?: string; loaded: number; total: number }) => void) => () => void;
  driveSyncShare?: (input: { fileIds: string[]; readers: string[] }) => Promise<{ ok: true } | { ok: false; error: string }>;
  driveListShares?: (input: { fileId: string }) => Promise<
    { ok: true; people: Array<{ email: string; role: "reader" | "commenter" | "writer" }> } | { ok: false; error: string }
  >;
  driveSetShare?: (input: { fileId: string; email: string; role: "reader" | "commenter" | "writer" }) => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * Preview a Drive link from a message. Without `enable`, main only fetches
   * when full Drive access is already granted (`needs-scope` otherwise, no
   * consent popup); `enable: true` runs the incremental consent first.
   */
  drivePreview?: (input: { id: string; enable?: boolean }) => Promise<
    | { ok: true; preview: DrivePreview }
    | { ok: false; error: string; reason?: "needs-scope" | "denied" }
  >;
  notificationAccess?: () => Promise<{
    supported: boolean;
    permission?: "granted" | "denied" | "default";
    detail?: string;
  }>;
  /** Prompt the OS for notification permission and return the result. */
  requestNotificationAccess?: () => Promise<{
    supported: boolean;
    permission: "granted" | "denied" | "default";
    detail?: string;
  }>;
  /** `focused` means a z8l window is frontmost. `remote` means Apple push will banner on its own. */
  notificationPolicy?: () => Promise<{ focused: boolean; remote: boolean }>;
  /** Opt-in telemetry toggles (Settings › General). Main owns queue/counters. */
  setCrashReportsEnabled?: (on: boolean) => Promise<void> | void;
  setUsageStatsEnabled?: (on: boolean) => Promise<void> | void;
  /**
   * Product analytics event (PostHog, main process). Main allowlists event
   * names and property keys and only accepts short identifier-shaped string
   * values, numbers, and booleans — never pass mail content, addresses, or
   * search text. Inert unless usage statistics are opted in.
   */
  analyticsCapture?: (
    event: string,
    props?: Record<string, string | number | boolean>,
  ) => Promise<void> | void;
  /** Renderer error-boundary report. Main scrubs and queues it if opted in. */
  reportRendererError?: (payload: {
    name: string;
    message: string;
    stack: string | null;
    source: string | null;
  }) => void;
  setMailWatchPrefs?: (payload: {
    enabled: boolean;
    mutedSenders: string[];
    mutedThreadIDs: string[];
    skipLabelIds?: string[];
  }) => Promise<void> | void;
  showNotification?: (payload: {
    title: string;
    subtitle?: string;
    body: string;
    iconDataURL?: string;
    conversationID?: string;
    gmailThreadID?: string;
  }) => Promise<NotificationShowResult | void> | NotificationShowResult | void;
  /** Close other devices' banners for this Gmail thread and update their badge. */
  dismissRemoteNotification?: (payload: { threadId: string; unreadCount?: number }) => Promise<boolean> | boolean;
  onNotificationDismiss?: (callback: (payload: { threadId: string; unreadCount?: number; conversationID?: string }) => void) => () => void;
  /** Put a sign-in code on the clipboard. Other text is refused. */
  copyOtp?: (code: string) => Promise<boolean>;
  scheduleSnoozeNotification?: (payload: {
    conversationID: string;
    fireAt: string;
    title: string;
    subtitle?: string;
    body: string;
  }) => Promise<NotificationShowResult | void> | NotificationShowResult | void;
  cancelSnoozeNotification?: (conversationID: string) => Promise<NotificationShowResult | void> | NotificationShowResult | void;
  cancelAllSnoozeNotifications?: () => Promise<NotificationShowResult | void> | NotificationShowResult | void;
  /** Ids on delivered mail banners. Snooze reminders are left out. */
  deliveredMailNotificationIDs?: () => Promise<string[]>;
  /** Remove mail banners. `clearAll` removes every delivered banner except a snooze reminder. */
  dismissMailNotifications?: (payload: {
    clearAll?: boolean;
    conversationIDs?: string[];
  }) => Promise<NotificationShowResult | void> | NotificationShowResult | void;
  postWebhook?: (payload: {
    url: string;
    key: string;
    /** `test` posts the fixed test message and needs no thread. */
    kind?: "send" | "test";
    threadId?: string;
    prompt?: string;
  }) => Promise<WebhookPostResult>;
  museOpen?: () => Promise<{
    ok: boolean;
    watchUrl?: string;
    jobsUrl?: string;
    ackUrl?: string;
    key?: string;
    error?: string;
  }>;
  musePost?: (payload: {
    jobsUrl: string;
    key: string;
    kind?: "send" | "test";
    threadId?: string;
    prompt?: string;
  }) => Promise<WebhookPostResult & { id?: string }>;
  /** Typers on threads this window has open. Empty until the relay socket is up. */
  typing?: () => Promise<TypingSnapshot>;
  setTyping?: (payload: {
    ids: string[];
    typing: boolean;
    email: string;
    name: string;
    streams?: TypingStreamView[];
  }) => void;
  onTyping?: (callback: (snapshot: TypingSnapshot) => void) => () => void;
  /** Write attachment bytes to a temp file so a later drag can leave the app. */
  stageAttachmentFile?: (payload: AttachmentFileStage) => Promise<boolean>;
  /** Drag the temp file. Sync, during dragstart. The receiver copies it; z8l deletes it later. */
  startAttachmentFileDrag?: (payload: AttachmentFileStage) => boolean;
  /** Tell every window about an attachment drag so a popped-out thread can take the drop. */
  publishAttachmentDrag?: (drag: AttachmentDrag) => void;
  endAttachmentDrag?: () => void;
  onAttachmentDrag?: (callback: (drag: AttachmentDrag) => void) => () => void;
  onAttachmentDragEnd?: (callback: () => void) => () => void;
  onSnapshot: (callback: (snapshot: Bootstrap) => void) => () => void;
  onDelta?: (callback: (delta: MailDelta) => void) => () => void;
  onWriteFailed?: (callback: (failure: WriteFailure) => void) => () => void;
  onSyncProgress: (callback: (progress: SyncProgress) => void) => () => void;
  /** A member's share, while it runs. `total` 0 means it finished. */
  onSpaceSync?: (callback: (progress: { spaceId: string; done: number; total: number }) => void) => () => void;
  onOpenConversation?: (callback: (id: string) => void) => () => void;
  /** This window is subscribed and has its first snapshot; main may send banner opens now. */
  rendererReady?: () => void;
  /** The banner's thread is on screen; main stops holding the click. */
  openedConversation?: (id: string) => void;
  /** ⌘W in the main window. Pop-out windows close themselves instead. */
  onCloseThread?: (callback: () => void) => () => void;
  /** Wi-Fi or another network came back. Main syncs mail and reconnects push. */
  networkOnline?: () => Promise<void>;
};

export function desktopAPI(): DesktopAPI | null {
  return window.z8l ?? null;
}

export type GitHubStarOffer = {
  installed: boolean;
  starred: boolean | null;
  venmoUrl: string;
  githubUrl: string;
};

export type CalendarAccessWire = "none" | "read" | "events";

export type DayViewBlockWire = { id: string; title: string; startMs: number; endMs: number; self?: boolean; conflict?: boolean };

export type InviteDayWire = {
  access: CalendarAccessWire;
  view?: { windowStartMs: number; windowEndMs: number; blocks: DayViewBlockWire[] };
  error?: string;
  revoked?: boolean;
};

export type CalendarEventWire = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  attendees: string[];
  organizer?: string;
  meetLink?: string;
  location?: string;
  description?: string;
  status?: "confirmed" | "tentative" | "cancelled";
  iCalUID?: string;
  responseStatus?: "accepted" | "declined" | "tentative" | "needsAction";
  transparent?: boolean;
};

export type PluginKeySyncStatus = {
  encryptionAvailable: boolean;
  paired: boolean;
  needsPairing: boolean;
  mismatch: boolean;
  decryptFailed: boolean;
  message: string | null;
  keyVersion: number | null;
  fingerprint: string | null;
};

export type SpacesCloudResult<T> = ({ ok: true } & T) | { ok: false; error: string; offline?: boolean; unconfigured?: boolean };

export type ParserFlagSubmitPayload = {
  category: "html" | "quote" | "signature" | "layout" | "smart_card" | "other";
  description: string;
  correction?: string | null;
  gmail_message_id?: string | null;
  rfc_message_id?: string | null;
  sender_domain?: string | null;
  subject?: string | null;
  raw_html?: string | null;
  plain_text?: string | null;
  quoted_body?: string | null;
  signature_body?: string | null;
  parsed_html?: string | null;
  parsed_meta?: Record<string, unknown>;
  hints?: Record<string, unknown>;
};

export type ParserFlagSubmitResult =
  | { ok: true; id?: string }
  | { ok: false; error: string; offline?: boolean; unconfigured?: boolean };

export type SpacesSnapshotWire = {
  spaces: unknown[];
  events: CalendarEventWire[];
  calendarDismissed: boolean;
  eventsFetchedAt: number | null;
  /** Leftover shared-Space cache rows, used once to restore a solo Space after sharing is removed. */
  formerShared?: { name: string; description?: string; rules?: { domains?: string[]; emails?: string[]; exclusions?: string[] } }[];
};

export type SpaceBackfillPageWire = {
  ids: string[];
  next: string;
  added: number;
  error?: string;
  retry?: boolean;
  skipped?: boolean;
};
