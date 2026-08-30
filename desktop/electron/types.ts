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
  gmailAttachmentID?: string;
  gmailMessageID?: string;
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
  oauthConfigured: boolean;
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
