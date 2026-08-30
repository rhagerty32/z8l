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
  /** User set this name in z8l; Gmail sync must not replace it. */
  nameLocked?: boolean;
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
};

export type Message = {
  id: string;
  conversationID: string;
  from: string;
  sentAt: string;
  body: string;
  recipientEmails: string[];
  attachments: Attachment[];
  gmailMessageID?: string;
  quotedBody?: string;
  isPartial?: boolean;
  htmlBody?: string;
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
};

export type Nav =
  | { kind: "unread" }
  | { kind: "tab"; tab: InboxTab }
  | { kind: "mailbox"; mailbox: Mailbox };

export type ComposeDraft = {
  to: string;
  subject: string;
  body: string;
};
