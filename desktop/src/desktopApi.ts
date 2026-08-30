import type { Account, Conversation, Message, Person } from "./types";

export type DataMode = "dummy" | "real";

export type AppIconStyle = "light" | "dark" | "clear";

export type GoogleProfile = {
  email: string;
  displayName: string;
  pictureURL?: string;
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

export type DraftStatus = {
  available: boolean;
  help: string;
};

export type DraftReplyResult = {
  kind: string;
  body: string;
  signOff: string;
};

export type DesktopAPI = {
  platform: string;
  bootstrap: () => Promise<Bootstrap>;
  setDataMode: (mode: DataMode) => Promise<Bootstrap>;
  googleSignIn: () => Promise<Bootstrap>;
  googleSignOut: () => Promise<Bootstrap>;
  googleCancel: () => Promise<void>;
  resync: () => Promise<void>;
  hydrateThread: (id: string) => Promise<void>;
  archive: (id: string) => Promise<void>;
  unarchive?: (id: string) => Promise<void>;
  trash: (id: string) => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markUnread: (id: string) => Promise<void>;
  pin: (id: string, pinned: boolean) => Promise<void>;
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
  draftStatus?: () => Promise<DraftStatus>;
  draftReply?: (prompt: string) => Promise<DraftReplyResult>;
  setTheme?: (theme: "system" | "light" | "dark") => Promise<void> | void;
  appIcon?: () => Promise<AppIconStyle>;
  setAppIcon?: (style: AppIconStyle) => Promise<AppIconStyle>;
  windowClose?: () => Promise<void> | void;
  windowMinimize?: () => Promise<void> | void;
  windowZoom?: () => Promise<void> | void;
  setCustomTrafficLights?: (ready: boolean) => Promise<void> | void;
  /** Dock / taskbar unread count. Main channel: `z8l:set-badge-count`. */
  setBadgeCount?: (count: number) => Promise<void> | void;
  onSnapshot: (callback: (snapshot: Bootstrap) => void) => () => void;
  onSyncProgress: (callback: (progress: SyncProgress) => void) => () => void;
};

export function desktopAPI(): DesktopAPI | null {
  return window.z8l ?? null;
}
