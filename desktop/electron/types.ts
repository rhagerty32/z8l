export type PersonColor =
  | "gray"
  | "purple"
  | "green"
  | "yellow"
  | "cyan"
  | "pink"
  | "blue"
  | "orange"
  | "red";

export type Mailbox = "inbox" | "sent" | "drafts" | "trash" | "spam" | "archive";

export type InboxTab = "primary" | "social" | "promotions" | "updates" | "forums";

export type AttachmentKind = "image" | "file";

export type Person = {
  name: string;
  email: string;
  initials: string;
  color: PersonColor;
  title?: string;
  company?: string;
  phone?: string;
  website?: string;
  address?: string;
  signatureText?: string;
  /** Phones after the first one, read from a signature. */
  signaturePhones?: string[];
  /** The user marked this signature in View Raw. Sync must not replace it. */
  signatureLocked?: boolean;
  /** User set this name in z8l; Gmail sync must not replace it. */
  nameLocked?: boolean;
  /** Where `name` came from. Higher-ranked sources replace lower ones; absent on older caches. */
  nameSource?: NameSource;
  /** Up to a few distinct names this address has used in From headers. Two or more means a shared sender. */
  seenNames?: string[];
  pictureURL?: string;
  /** Contact popover edits: a corrected address to display. The contact stays keyed by `email`. */
  displayEmail?: string;
  /** Contact popover edits: phones, websites and addresses after the first one. */
  extraPhones?: string[];
  extraWebsites?: string[];
  extraAddresses?: string[];
  /** True when the user has edited this contact in the popover. */
  hasUserEdits?: boolean;
  /** Newest time you sent mail to this address. Absent until a sent message is seen. */
  lastEmailedAt?: string;
};

/** Weakest to strongest: address local part, a name someone else typed in To/Cc, a name read from a signature, Google "Other contacts", the sender's own From header, a saved Google contact. */
export type NameSource = "local" | "mention" | "signature" | "other" | "header" | "contact";

export type Account = {
  email: string;
  displayName: string;
  color: PersonColor;
  /** Gmail send-as aliases that are also this user. Absent until the first alias fetch. */
  selfEmails?: string[];
};

export type Attachment = {
  id: string;
  filename: string;
  byteCount: number;
  kind: AttachmentKind;
  gmailAttachmentID?: string;
  gmailMessageID?: string;
  /** MIME type from the Gmail part. Used with the byte count to find repeated files. */
  mimeType?: string;
  /** Gmail's part id inside the message. Stable, unlike the attachment id. */
  partId?: string;
  dataURL?: string;
  fileURL?: string;
};

export type Message = {
  id: string;
  conversationID: string;
  from: string;
  sentAt: string;
  body: string;
  recipientEmails: string[];
  toEmails?: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  /** Name from this message's From header, cleaned. Absent on older caches. */
  fromName?: string;
  /** From is a shared or no-reply address (list, notification service), so its name belongs to the message, not the address. */
  fromShared?: boolean;
  /** Gmail labelled this message SENT, so it is the user's even when sent from an alias. */
  fromSelf?: boolean;
  /** Reply-To addresses, lowercase. Reply goes here instead of From when present. */
  replyTo?: string[];
  attachments: Attachment[];
  gmailMessageID?: string;
  rfcMessageID?: string;
  /** Normalized single Message-ID from In-Reply-To. */
  rfcInReplyTo?: string;
  quotedBody?: string;
  signatureBody?: string;
  isPartial?: boolean;
  htmlBody?: string;
  rawHtmlBody?: string;
  isDraft?: boolean;
  scheduledAt?: string;
  scheduleId?: string;
  /** Gmail UNREAD on this message. Absent on older caches. */
  unread?: boolean;
  /** `List-Id` header, for `list:` search. Absent on older caches and on mail with no list. */
  listId?: string;
  /** `Delivered-To` header, for `deliveredto:` search. Absent on older caches. */
  deliveredTo?: string;
  /** Parsed `List-Unsubscribe` / `List-Unsubscribe-Post` headers. Absent on older caches and on mail with no list headers. */
  unsubscribe?: UnsubscribeInfo;
  /**
   * Gmail emoji reaction. A reaction's `to` is the normalized RFC Message-ID from its In-Reply-To; when
   * that message is not in the thread, Gmail shows the reaction as a normal email and so does z8l.
   * `list` and `sentTo` are the List-Id / To+Cc headers, read to apply Gmail's reaction limits.
   */
  reaction?: {
    /** A valid reaction email, hidden in the thread and shown as a chip on its target. */
    emoji?: string;
    to?: string;
    /** A List-Id header is present (mailing list). */
    list?: boolean;
    /** Distinct addresses in To and Cc. */
    sentTo?: number;
  };
  /** Parsed calendar invite (.ics) in this message. */
  invite?: MessageInvite;
  /** Sync saw signs of a calendar part (headers or part tree) that is not parsed yet. */
  inviteHint?: { via: "headers" | "part"; attachmentId?: string };
  /** Notification email rendered as a smart card (easy parse or AI-extracted). */
  smartCard?: import("./smartCardTypes.js").MessageSmartCard;
};

/** Where a meeting happens, read from the invite's join link or location. */
export type InviteProvider = "meet" | "zoom" | "teams" | "webex" | "inPerson" | "other";
/** iCalendar PARTSTAT, lower-cased. */
export type InvitePartstat = "accepted" | "declined" | "tentative" | "needsAction";
/** iTIP METHOD of the .ics part. */
export type InviteMethod = "request" | "cancel" | "reply" | "publish" | "counter" | "other";

/**
 * Parsed `text/calendar` part of one message. Kept on the message (not only in mail.sqlite's
 * calendar_invites table), so a metadata re-sync and the 7-day body cull both carry it.
 */
export type MessageInvite = {
  uid: string;
  recurrenceId?: string;
  sequence: number;
  method: InviteMethod;
  /** SUMMARY, unescaped. Never the email subject with its "Invitation:" prefix. */
  title: string;
  startMs: number;
  endMs: number;
  /** VALUE=DATE: `startMs`/`endMs` are UTC midnights of the calendar days. */
  allDay?: boolean;
  /** IANA zone the organizer wrote the times in. */
  tzid?: string;
  rrule?: string;
  provider: InviteProvider;
  /** https only, and only Meet, Zoom, Teams or Webex hosts. */
  joinUrl?: string;
  location?: string;
  organizer?: string;
  organizerName?: string;
  /** The signed-in user's PARTSTAT in the file. Stale once they answer elsewhere. */
  selfPartstat?: InvitePartstat;
  /** METHOD:REPLY: who answered and how. */
  replyFrom?: string;
  replyPartstat?: InvitePartstat;
  status?: "confirmed" | "tentative" | "cancelled";
  dtstampMs?: number;
  guests?: { total: number; yes: number; no: number; maybe: number; pending: number };
};

/** Row state of a thread's newest invite. "past" is decided at render time. */
export type InviteRowState = "request" | "updated" | "canceled" | "reply";
/** The user's answer, from Google Calendar or an RSVP sent from z8l. */
export type InviteRsvp = "accepted" | "declined" | "tentative";

/** The invite chip a thread row shows in place of its preview line. */
export type ConversationInvite = {
  uid: string;
  title: string;
  provider: InviteProvider;
  startMs: number;
  endMs: number;
  allDay?: boolean;
  state: InviteRowState;
  /** When an update moved the event: the start it moved from, for "9:00 → 11:00 AM". */
  prevStartMs?: number;
  rsvp?: InviteRsvp;
  replyFrom?: string;
  replyPartstat?: InvitePartstat;
  /** Set when the row is about one occurrence of a series (normalized RECURRENCE-ID). */
  recurrenceId?: string;
};

export type UnsubscribeInfo = {
  /** RFC 8058: `List-Unsubscribe-Post: List-Unsubscribe=One-Click` with an https URL. */
  oneClick: boolean;
  https?: string;
  http?: string;
  mailto?: string;
};

export type Conversation = {
  id: string;
  accountID: string;
  mailbox: Mailbox;
  inboxTab: InboxTab | null;
  subject: string;
  participantEmails: string[];
  lastMessageAt: string;
  unread: boolean;
  localTitle: string | null;
  pinnedAt: string | null;
  gmailThreadID?: string;
  userLabelIDs?: string[];
  /** Gmail STARRED on any message in the thread. */
  starred?: boolean;
  /** Gmail IMPORTANT on any message in the thread. Absent on older caches. */
  important?: boolean;
  forkParentID?: string;
  forkMessageIDs?: string[];
  /** This thread lives inside another thread. It stays off the mailbox list. */
  forwardParentID?: string;
  /** Messages in the parent thread that this forward started from. */
  forwardSourceIDs?: string[];
  /** List row, so the window does not need this thread's messages loaded. */
  preview?: string;
  messageCount?: number;
  attachmentCount?: number;
  lastFrom?: string;
  /**
   * Sender of the newest real message — drafts, queued sends and bare
   * reactions skipped — so a row can tell "you sent last" without loading
   * the thread. Absent on older caches; empty when no real message exists.
   */
  lastRealFrom?: string;
  /** Gmail labelled that newest real message SENT (covers send-as aliases). */
  lastRealFromSelf?: boolean;
  /** From-header name on the newest message. Shared senders need this when the thread is not loaded. */
  lastFromName?: string;
  /**
   * Newest non-self, non-draft Gmail message id. Survives message spill so an
   * archive intent can see a new inbound reply without the thread in memory.
   */
  latestInboundMessageID?: string;
  /** Count of non-self, non-draft messages. Paired with `latestInboundMessageID`. */
  inboundCount?: number;
  hasDraft?: boolean;
  hasScheduled?: boolean;
  /** Soonest queued send, when `hasScheduled`. */
  scheduledAt?: string;
  /** Newest calendar invite in the thread, for the row chip. */
  invite?: ConversationInvite;
  /**
   * Signature progress for the list row. Stamped from the full thread,
   * so the pie does not wait for the thread to open.
   */
  esign?: {
    signed: number;
    total: number;
    kind: "progress" | "complete" | "needs-you" | "rejected" | "canceled";
    label: string;
    title?: string;
    /** Newest message id included in this rollup. */
    through?: string;
  };
};

export type GmailLabelColor = {
  textColor: string;
  backgroundColor: string;
};

export type GmailLabelListVisibility = "labelShow" | "labelShowIfUnread" | "labelHide";
export type GmailMessageListVisibility = "show" | "hide";

export type GmailLabel = {
  id: string;
  name: string;
  type: string;
  color?: GmailLabelColor;
  /** Gmail's label-list visibility. Absent on device-only / older cached labels (treated as show). */
  labelListVisibility?: GmailLabelListVisibility;
  /** Gmail's message-list visibility. Absent means show. */
  messageListVisibility?: GmailMessageListVisibility;
};

export type GoogleProfile = {
  email: string;
  displayName: string;
  pictureURL?: string;
};

export type MailCache = {
  account: Account | null;
  people: Record<string, Person>;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  gmailLabels: GmailLabel[];
  historyID: string;
  /**
   * Gmail thread ids history said had arrived, whose threads.get was not ready yet.
   * Kept until the thread is stored. A 404 on a brand-new thread is not a delete.
   */
  pendingThreadIDs?: string[];
  /**
   * Next page token while catching the Inbox or Sent list up to mail already stored.
   * Set when a history gap is wider than one pass. Absent once the lists overlap.
   */
  catchUpTokens?: { inbox?: string; sent?: string };
  pageCursors: Record<string, string>;
  /**
   * Gmail thread ids already walked, newest first, for each list key.
   * The thread list shows this prefix and nothing past the first page it has not finished.
   * Absent until the first full sync or older-mail walk after this field existed.
   */
  listPrefixes?: Record<string, string[]>;
  lastSyncedAt: number | null;
  /**
   * Unread threads in the whole account, excluding spam and trash.
   * Null until `labels.get` has answered. Derived from `labelCounts`.
   */
  accountUnread?: number | null;
  /** `labels.get` thread counts for the sidebar labels. Null until the first fetch. */
  labelCounts?: Record<string, { threadsUnread: number; threadsTotal: number }> | null;
};

export type SyncedMail = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Person[];
  historyID?: string;
  pageCursors?: Record<string, string>;
  /** First page of each mailbox list from a full sync, in Gmail's order. */
  listPrefixes?: Record<string, string[]>;
  /** Threads Gmail would not return this pass. Parked and retried, never silently dropped. */
  failedThreadIDs?: string[];
};

export type SyncedDelta = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Person[];
  removedConversationIDs: string[];
  historyID: string;
  /** Gmail thread ids that still have to be fetched. Empty when every new thread landed. */
  pendingThreadIDs: string[];
  /**
   * Message ids the parked thread must contain. A short threads.get stays parked instead of
   * replacing the thread and dropping the message.
   */
  pendingRequired?: Record<string, string[]>;
  /** Parked because the fetch was missing a message, not because the thread 404ed. */
  withheldThreadIDs?: string[];
  /** New incoming messages in this history batch (usage statistics; 0 for parked retries). */
  receivedCount?: number;
};

export type SyncProgress = {
  fraction: number;
  label: string;
  /** The first full pull for this account: nothing has finished syncing yet. */
  firstSync: boolean;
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
  /** This launch quarantined a corrupt mail.sqlite and is rebuilding the mailbox from Gmail. */
  mailDbRecovered?: boolean;
  /** Unread threads outside spam and trash. Null before Gmail has answered. */
  accountUnread: number | null;
  /** Thread counts for inbox, categories, mailboxes, and user labels. Null before Gmail has answered. */
  labelCounts: Record<string, { threadsUnread: number; threadsTotal: number }> | null;
  /** Newest-first Gmail thread ids the thread list is allowed to show, per list key. */
  listPrefixes: Record<string, string[]>;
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
  /** Position in the push stream. A delta only applies on top of the snapshot with its `baseSeq`. */
  seq?: number;
};

/** Everything in a Bootstrap except the mailbox itself. Small, sent with every delta. */
export type BootstrapFlags = Omit<Bootstrap, "people" | "conversations" | "messages" | "gmailLabels" | "focusConversationID" | "seq">;

/**
 * What changed since the previous push. Conversations and message lists are whole
 * replacements for the ids they name; ids not named are untouched.
 */
export type MailDelta = BootstrapFlags & {
  seq: number;
  baseSeq: number;
  /** Total conversations after applying; the renderer resyncs if its own count disagrees. */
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

/** A Gmail write that failed after the optimistic change was already shown. */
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
  gmailMessageID?: string;
  gmailAttachmentID?: string;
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
  /** Every captured draft id for this composer; see src/desktopApi.ts. */
  gmailDraftIds?: string[];
  /** Captured draft message ids whose draft id is unknown yet. */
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
  fromEmail?: string;
  /** Configured signature text. Blank-draft checks strip these strings. */
  signatureTexts?: string[];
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

export type SendMailResult = {
  conversationID: string;
};

/**
 * One undo-send job persisted in the main process before the renderer clears
 * the draft. Quit/crash inside the undo window no longer loses the send:
 * queued records flush on quit and complete on relaunch; a record found in
 * `sending` at launch crashed mid-send and becomes a failed, ambiguous one
 * (never resent blindly). Failed records stay until the renderer has
 * restored the draft and acked them.
 */
export type QueuedSendRecord = {
  /** Optimistic message id; also the renderer's undo key. */
  id: string;
  payload: SendMailPayload;
  /** Epoch ms when the undo window ends and the send goes out. */
  deadline: number;
  createdAt: number;
  state: "queued" | "sending" | "failed";
  attempts: number;
  error?: string;
  ambiguous?: boolean;
};

/** Main → renderer outcome of a queued send. `offline` means it stays queued and will retry. */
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

export type ScheduleMailPayload = SendMailPayload & {
  sendAt: string | null;
  /**
   * Stable across retries of one user scheduling action (plain sends too,
   * not just Review Window), so a retry after an ambiguous ingest failure
   * replays the server record instead of creating a second schedule.
   */
  idempotencyKey?: string;
  review?: {
    kind: "review";
    reviewerEmails: string[];
    version: number;
    senderEmail: string;
    label?: string;
    untilApproved?: boolean;
    quietHours?: {
      enabled: boolean;
      days: number[];
      start: string;
      end: string;
      timeZone: string;
    };
    previewThreadIds?: string[];
    idempotencyKey?: string;
  };
};

export type ScheduleMailResult = {
  scheduleId: string;
  sendAt: string | null;
  draftId?: string;
  actionLinks?: { email: string; sendEarly: string; hold: string }[];
};

export type ReviewPreviewPayload = {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  replyTo: string;
  attachments: { filename: string; mimeType?: string; dataURL?: string; fileURL?: string }[];
};

export type GoogleSession = {
  email: string;
  name: string;
  pictureURL?: string;
  accessToken: string;
  refreshToken: string;
  expiry: number;
  scopes: string[];
};
