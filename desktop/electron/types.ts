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
  /** User set this name in z8l; Gmail sync must not replace it. */
  nameLocked?: boolean;
  pictureURL?: string;
};

export type Account = {
  email: string;
  displayName: string;
  color: PersonColor;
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
  bccEmails?: string[];
  attachments: Attachment[];
  gmailMessageID?: string;
  rfcMessageID?: string;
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
  /** Parsed `List-Unsubscribe` / `List-Unsubscribe-Post` headers. Absent on older caches and on mail with no list headers. */
  unsubscribe?: UnsubscribeInfo;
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
  forkParentID?: string;
  forkMessageIDs?: string[];
};

export type GmailLabelColor = {
  textColor: string;
  backgroundColor: string;
};

export type GmailLabel = {
  id: string;
  name: string;
  type: string;
  color?: GmailLabelColor;
};

export type DataMode = "dummy" | "real";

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
  pageCursors: Record<string, string>;
  lastSyncedAt: number | null;
};

export type SyncedMail = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Person[];
  historyID?: string;
  pageCursors?: Record<string, string>;
};

export type SyncedDelta = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Person[];
  removedConversationIDs: string[];
  historyID: string;
};

export type SyncProgress = {
  fraction: number;
  label: string;
};

export type Bootstrap = {
  dataMode: DataMode;
  uiPreview?: boolean;
  oauthConfigured: boolean;
  scheduleConfigured: boolean;
  electron: boolean;
  google: GoogleProfile | null;
  signingIn: boolean;
  authError: string | null;
  syncFraction: number;
  syncLabel: string;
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
  | "deleteDraft"
  | "markRead"
  | "markUnread"
  | "setSpam"
  | "unspam";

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
};

export type SendMailResult = {
  conversationID: string;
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
};

export type ScheduleMailPayload = SendMailPayload & {
  sendAt: string | null;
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
