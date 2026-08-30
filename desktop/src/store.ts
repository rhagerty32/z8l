import { useSyncExternalStore } from "react";
import { desktopAPI, type Bootstrap, type DataMode, type GoogleProfile } from "./desktopApi";
import { peopleMap, personal, seedPersonal } from "./fixtures";
import { conversationTitle, snippet } from "./format";
import type {
  Account,
  ComposeDraft,
  Conversation,
  InboxTab,
  Mailbox,
  Message,
  Nav,
  Person,
} from "./types";
import { loadLockedNames, saveLockedName } from "./lockedNames";
import { initialsFrom } from "./person";
import { appendedTo } from "./mailSignature";
import { getSignature } from "./signatureStore";
import { editorPlainText } from "./editorSettings";

export type SettingsSection = "accounts" | "theme" | "shortcuts" | "signature";

export type AppState = {
  account: Account | null;
  people: Record<string, Person>;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  nav: Nav;
  selectedID: string | null;
  search: string;
  composing: boolean;
  compose: ComposeDraft;
  draftByThread: Record<string, string>;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  dataMode: DataMode;
  oauthConfigured: boolean;
  electron: boolean;
  google: GoogleProfile | null;
  signingIn: boolean;
  authError: string | null;
  syncFraction: number;
  syncLabel: string;
  draftReplyAvailable: boolean;
  draftReplyHelp: string;
};

const emptyCompose: ComposeDraft = { to: "", subject: "", body: "" };

let state: AppState = {
  account: null,
  people: {},
  conversations: [],
  messages: {},
  nav: { kind: "tab", tab: "primary" },
  selectedID: null,
  search: "",
  composing: false,
  compose: emptyCompose,
  draftByThread: {},
  settingsOpen: false,
  settingsSection: "theme",
  dataMode: "dummy",
  oauthConfigured: false,
  electron: false,
  google: null,
  signingIn: false,
  authError: null,
  syncFraction: 0,
  syncLabel: "",
  draftReplyAvailable: false,
  draftReplyHelp: "Draft a reply with Apple Intelligence",
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function set(patch: Partial<AppState> | ((prev: AppState) => AppState)) {
  state = typeof patch === "function" ? patch(state) : { ...state, ...patch };
  emit();
}

export function getState() {
  return state;
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppState() {
  return useSyncExternalStore(subscribe, getState, getState);
}

function selfEmails(account: Account | null) {
  return new Set(account ? [account.email] : []);
}

export function listedConversations(s: AppState = state): Conversation[] {
  const q = s.search.trim().toLowerCase();
  const matches = s.conversations.filter((c) => {
    if (!inNav(c, s.nav)) return false;
    if (!q) return true;
    const people = s.people;
    const self = selfEmails(s.account);
    const title = conversationTitle(c, people, self).toLowerCase();
    const preview = snippet(s.messages[c.id] ?? []).toLowerCase();
    const names = c.participantEmails.map((e) => people[e]?.name ?? e).join(" ").toLowerCase();
    return title.includes(q) || preview.includes(q) || names.includes(q);
  });
  return matches.sort((a, b) => {
    if (Boolean(a.pinnedAt) !== Boolean(b.pinnedAt)) return a.pinnedAt ? -1 : 1;
    return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
  });
}

function inNav(c: Conversation, nav: Nav): boolean {
  if (nav.kind === "unread") return c.unread && (c.mailbox === "inbox" || c.mailbox === "sent");
  if (nav.kind === "tab") {
    if (nav.tab === "primary" && c.mailbox === "sent") return true;
    return c.mailbox === "inbox" && c.inboxTab === nav.tab;
  }
  return c.mailbox === nav.mailbox;
}

export function unreadCount(s: AppState, nav: Nav): number {
  return s.conversations.filter((c) => c.unread && inNav(c, nav)).length;
}

function withLockedNames(people: Record<string, Person>): Record<string, Person> {
  const locked = loadLockedNames();
  const next = { ...people };
  for (const [email, name] of Object.entries(locked)) {
    const prev = next[email];
    next[email] = {
      name,
      email,
      initials: initialsFrom(name),
      color: prev?.color ?? "gray",
      title: prev?.title,
      company: prev?.company,
      phone: prev?.phone,
      website: prev?.website,
      address: prev?.address,
      nameLocked: true,
    };
  }
  return next;
}

function dummyMailbox(): Pick<AppState, "account" | "people" | "conversations" | "messages" | "selectedID"> {
  const seed = seedPersonal();
  const selectedID = seed.conversations.find((c) => c.unread)?.id ?? seed.conversations[0]?.id ?? null;
  return {
    account: personal,
    people: withLockedNames(peopleMap()),
    conversations: seed.conversations.map((c) => (c.id === selectedID ? { ...c, unread: false } : c)),
    messages: seed.messages,
    selectedID,
  };
}

function pickSelected(conversations: Conversation[], nav: Nav, current: string | null): string | null {
  if (current && conversations.some((c) => c.id === current)) return current;
  const listed = listedConversations({ ...state, conversations, nav });
  return listed[0]?.id ?? conversations[0]?.id ?? null;
}

function applySnapshot(boot: Bootstrap, resetSelection = false) {
  const flags: Partial<AppState> = {
    dataMode: boot.dataMode,
    oauthConfigured: boot.oauthConfigured,
    electron: boot.electron,
    google: boot.google,
    signingIn: boot.signingIn,
    authError: boot.authError,
    syncFraction: boot.syncFraction,
    syncLabel: boot.syncLabel,
  };

  if (boot.dataMode === "dummy") {
    const dummyReady = state.account?.email === personal.email && state.conversations.length > 0;
    if (!dummyReady) {
      set({
        ...flags,
        ...dummyMailbox(),
        nav: { kind: "tab", tab: "primary" },
        search: "",
        composing: false,
        compose: emptyCompose,
      });
      return;
    }
    set(flags);
    return;
  }

  const selectedID = resetSelection
    ? pickSelected(boot.conversations, { kind: "tab", tab: "primary" }, null)
    : pickSelected(boot.conversations, state.nav, state.selectedID);
  set({
    ...flags,
    account: boot.account,
    people: withLockedNames(boot.people),
    conversations: boot.conversations,
    messages: boot.messages,
    selectedID,
  });
}

export async function boot() {
  const api = desktopAPI();
  if (!api || typeof api.bootstrap !== "function") {
    set({ electron: false, dataMode: "dummy", ...dummyMailbox() });
    return;
  }
  api.onSnapshot((next) => applySnapshot(next));
  api.onSyncProgress((progress) => {
    set({ syncFraction: progress.fraction, syncLabel: progress.label });
  });
  try {
    const snapshot = await api.bootstrap();
    applySnapshot(snapshot, true);
    const status = await api.draftStatus?.();
    if (status) {
      set({ draftReplyAvailable: status.available, draftReplyHelp: status.help });
    }
  } catch (error) {
    set({
      electron: true,
      ...dummyMailbox(),
      authError: error instanceof Error ? error.message : String(error),
    });
  }
}

export function actions() {
  return {
    async setDataMode(mode: DataMode) {
      const api = desktopAPI();
      if (!api) {
        applySnapshot(
          {
            dataMode: "dummy",
            oauthConfigured: false,
            electron: false,
            google: null,
            signingIn: false,
            authError: mode === "real" ? "Google sign-in needs the Electron app (`npm run dev`)." : null,
            syncFraction: 0,
            syncLabel: "",
            account: null,
            people: {},
            conversations: [],
            messages: {},
          },
          true,
        );
        return;
      }
      const snapshot = await api.setDataMode(mode);
      applySnapshot(snapshot, true);
    },

    async connectGoogle() {
      const api = desktopAPI();
      if (!api || typeof api.googleSignIn !== "function") {
        set({
          authError: "Google sign-in needs the Electron app (`npm run dev`).",
          settingsOpen: true,
          settingsSection: "accounts",
        });
        return;
      }
      if (state.electron && !state.oauthConfigured) {
        set({
          authError:
            "Add a Desktop OAuth client ID to desktop/.env (GOOGLE_CLIENT_ID). Copy desktop/.env.example, then restart npm run dev.",
          settingsOpen: true,
          settingsSection: "accounts",
          signingIn: false,
        });
        return;
      }
      set({ settingsOpen: true, settingsSection: "accounts", signingIn: true, authError: null });
      try {
        const snapshot = await api.googleSignIn();
        applySnapshot(snapshot);
      } catch (error) {
        set({
          signingIn: false,
          authError: error instanceof Error ? error.message : String(error),
        });
      }
    },

    cancelGoogle() {
      void desktopAPI()?.googleCancel();
    },

    async disconnectGoogle() {
      const api = desktopAPI();
      if (!api) return;
      const snapshot = await api.googleSignOut();
      applySnapshot(snapshot, true);
    },

    async resync() {
      await desktopAPI()?.resync();
    },

    selectNav(nav: Nav) {
      const next = { ...state, nav, composing: false, settingsOpen: false };
      const listed = listedConversations(next);
      const selectedID = listed.some((c) => c.id === state.selectedID)
        ? state.selectedID
        : (listed[0]?.id ?? null);
      set({
        nav,
        composing: false,
        selectedID,
        conversations: state.conversations.map((c) =>
          c.id === selectedID ? { ...c, unread: false } : c,
        ),
      });
      if (selectedID && state.dataMode === "real") {
        void desktopAPI()?.markRead(selectedID);
        void desktopAPI()?.hydrateThread(selectedID);
      }
    },

    selectConversation(id: string) {
      set((prev) => ({
        ...prev,
        selectedID: id,
        composing: false,
        conversations: prev.conversations.map((c) => (c.id === id ? { ...c, unread: false } : c)),
      }));
      if (state.dataMode === "real") {
        void desktopAPI()?.markRead(id);
        void desktopAPI()?.hydrateThread(id);
      }
    },

    setSearch(search: string) {
      set({ search });
    },

    setThreadDraft(id: string, body: string) {
      set({ draftByThread: { ...state.draftByThread, [id]: body } });
    },

    sendReply(conversationID: string) {
      const html = state.draftByThread[conversationID] ?? "";
      const body = editorPlainText(html);
      if (!body || !state.account) return;
      const conversation = state.conversations.find((c) => c.id === conversationID);
      if (!conversation) return;
      const now = new Date().toISOString();
      const signed = appendedTo(getSignature(), html, true);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID,
        from: state.account.email,
        sentAt: now,
        body: signed,
        recipientEmails: conversation.participantEmails.filter((e) => e !== state.account?.email),
        attachments: [],
      };
      const restDrafts = { ...state.draftByThread };
      delete restDrafts[conversationID];
      set({
        messages: {
          ...state.messages,
          [conversationID]: [...(state.messages[conversationID] ?? []), message],
        },
        conversations: state.conversations.map((c) =>
          c.id === conversationID ? { ...c, lastMessageAt: now, unread: false } : c,
        ),
        draftByThread: restDrafts,
      });
    },

    beginCompose() {
      if (state.dataMode === "real" && !state.account) {
        set({ settingsOpen: true, settingsSection: "accounts" });
        return;
      }
      set({ composing: true, selectedID: null, compose: emptyCompose, settingsOpen: false });
    },

    cancelCompose() {
      set({ composing: false, compose: emptyCompose });
    },

    patchCompose(patch: Partial<ComposeDraft>) {
      set({ compose: { ...state.compose, ...patch } });
    },

    sendNew() {
      const to = state.compose.to.trim().toLowerCase();
      const html = state.compose.body;
      const body = editorPlainText(html);
      if (!state.account || !to || !body) return;
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const person = state.people[to] ?? {
        name: to.split("@")[0] ?? to,
        email: to,
        initials: (to[0] ?? "?").toUpperCase(),
        color: "gray",
      };
      const conversation: Conversation = {
        id,
        accountID: state.account.email,
        mailbox: "inbox",
        inboxTab: "primary",
        subject: state.compose.subject.trim(),
        participantEmails: [to, state.account.email],
        lastMessageAt: now,
        unread: false,
        localTitle: null,
        pinnedAt: null,
      };
      const signed = appendedTo(getSignature(), html, false);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID: id,
        from: state.account.email,
        sentAt: now,
        body: signed,
        recipientEmails: [to],
        attachments: [],
      };
      set({
        people: { ...state.people, [to]: person },
        conversations: [conversation, ...state.conversations],
        messages: { ...state.messages, [id]: [message] },
        composing: false,
        compose: emptyCompose,
        selectedID: id,
        nav: { kind: "tab", tab: "primary" },
      });
    },

    archive(id: string) {
      if (state.dataMode === "real") {
        void desktopAPI()?.archive(id);
        return;
      }
      moveMailbox(id, "archive");
    },

    trash(id: string) {
      if (state.dataMode === "real") {
        void desktopAPI()?.trash(id);
        return;
      }
      moveMailbox(id, "trash");
    },

    markUnread(id: string) {
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: true } : c)),
      });
      if (state.dataMode === "real") void desktopAPI()?.markUnread(id);
    },

    togglePin(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      const nextPinned = conversation?.pinnedAt ? null : new Date().toISOString();
      set({
        conversations: state.conversations.map((c) =>
          c.id === id ? { ...c, pinnedAt: nextPinned } : c,
        ),
      });
      if (state.dataMode === "real") void desktopAPI()?.pin(id, Boolean(nextPinned));
    },

    renamePerson(email: string, name: string) {
      const trimmed = name.trim();
      const key = email.trim().toLowerCase();
      if (!trimmed || !key) return;
      if (state.account?.email.toLowerCase() === key) return;
      const prev = state.people[key];
      const person: Person = {
        name: trimmed,
        email: key,
        initials: initialsFrom(trimmed),
        color: prev?.color ?? "gray",
        title: prev?.title,
        company: prev?.company,
        phone: prev?.phone,
        website: prev?.website,
        address: prev?.address,
        nameLocked: true,
      };
      set({ people: { ...state.people, [key]: person } });
      saveLockedName(key, trimmed);
      if (state.dataMode === "real") void desktopAPI()?.renamePerson?.(key, trimmed);
    },

    selectRelative(delta: number) {
      const listed = listedConversations();
      if (listed.length === 0) return;
      const index = listed.findIndex((c) => c.id === state.selectedID);
      const next = listed[Math.min(listed.length - 1, Math.max(0, (index < 0 ? 0 : index) + delta))];
      if (next) actions().selectConversation(next.id);
    },

    openSettings(section: SettingsSection = "theme") {
      set({ settingsOpen: true, composing: false, settingsSection: section });
    },

    selectSettingsSection(section: SettingsSection) {
      set({ settingsSection: section });
    },

    closeSettings() {
      set({ settingsOpen: false });
    },
  };
}

function moveMailbox(id: string, mailbox: Mailbox) {
  const listedAfter = (next: AppState) => listedConversations(next);
  set((prev) => {
    const updated: AppState = {
      ...prev,
      composing: false,
      conversations: prev.conversations.map((c) =>
        c.id === id ? { ...c, mailbox, inboxTab: mailbox === "inbox" ? c.inboxTab : null } : c,
      ),
    };
    const still = listedAfter(updated);
    return {
      ...updated,
      selectedID: still.some((c) => c.id === id) ? id : (still[0]?.id ?? null),
    };
  });
}

export const TABS: { id: InboxTab; label: string }[] = [
  { id: "primary", label: "Primary" },
  { id: "social", label: "Social" },
  { id: "promotions", label: "Promotions" },
  { id: "updates", label: "Updates" },
  { id: "forums", label: "Forums" },
];

export const FOLDERS: { id: "drafts" | "spam" | "trash"; label: string }[] = [
  { id: "drafts", label: "Drafts" },
  { id: "spam", label: "Spam" },
  { id: "trash", label: "Trash" },
];
