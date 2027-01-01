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
  /** HubSpot Files API id for CRM email attachments; bytes fetch on demand. */
  hubspotFileID?: string;
  /** Why HubSpot metadata could not be read (missing Files scope, deleted). */
  hubspotAttachmentError?: string;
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
  /** To header on this message, when known. Older syncs may only have recipientEmails. */
  toEmails?: string[];
  /** Cc header on this message, when known. */
  ccEmails?: string[];
  /** Hidden send-time BCC (e.g. HubSpot). Not shown in the composer draft. */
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
  /** RFC 5322 Message-ID, used to match the same thread across mailboxes. */
  rfcMessageID?: string;
  /** Normalized single Message-ID from In-Reply-To. */
  rfcInReplyTo?: string;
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
  smartCard?: import("./smartCards/types.ts").MessageSmartCard;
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
  /** This thread lives inside another thread, like a Slack thread. It stays off the mailbox list. */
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

export type Nav =
  | { kind: "unread" }
  | { kind: "waiting" }
  | { kind: "todo" }
  | { kind: "snoozed" }
  | { kind: "scheduled" }
  | { kind: "all" }
  | { kind: "tab"; tab: InboxTab }
  | { kind: "z8l"; bucket: Z8lBucket }
  | { kind: "mailbox"; mailbox: Mailbox }
  | { kind: "label"; id: string };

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
