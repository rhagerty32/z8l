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

export type InboxSortMode = "z8l" | "gmail";

export type Z8lBucket = "imbox" | "feed" | "paperTrail";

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
  /** Local bytes for preview or send. Fixtures, composer files, or a Gmail fetch. */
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
  /** Hidden send-time BCC (e.g. HubSpot). Not shown in the composer draft. */
  bccEmails?: string[];
  attachments: Attachment[];
  gmailMessageID?: string;
  /** RFC 5322 Message-ID, used to match the same thread across mailboxes. */
  rfcMessageID?: string;
  quotedBody?: string;
  signatureBody?: string;
  isPartial?: boolean;
  htmlBody?: string;
  /** Original MIME HTML (tables, styles, images) for View Raw. */
  rawHtmlBody?: string;
  /** Gmail DRAFT — not sent yet (scheduled send or leftover compose). */
  isDraft?: boolean;
  /** ISO time the message is queued to send. */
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

export type Nav =
  | { kind: "unread" }
  | { kind: "waiting" }
  | { kind: "snoozed" }
  | { kind: "scheduled" }
  | { kind: "tab"; tab: InboxTab }
  | { kind: "z8l"; bucket: Z8lBucket }
  | { kind: "mailbox"; mailbox: Mailbox }
  | { kind: "label"; id: string };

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

export type ComposeDraft = {
  to: string;
  toEmails?: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  pendingLabels?: GmailLabel[];
  attachments?: Attachment[];
};
