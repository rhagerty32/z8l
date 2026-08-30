import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { desktopAPI, type Bootstrap, type DataMode, type GoogleProfile } from "./desktopApi";
import { getAppPrefs } from "./appPrefs";
import { peopleMap, personal, seedPersonal } from "./fixtures";
import type {
  Account,
  Attachment,
  ComposeDraft,
  Conversation,
  GmailLabel,
  GmailLabelColor,
  InboxTab,
  Mailbox,
  Message,
  Nav,
  Person,
} from "./types";
import {
  loadConversationLabels,
  loadGmailLabels,
  loadLabelHotkeys,
  newLocalLabelID,
  overlayConversationLabels,
  saveConversationLabels,
  saveGmailLabels,
  saveLabelHotkeys,
  sortLabels,
} from "./labelStorage";
import { forkBranchState, forkNavDirection, isForkNavigation, unforkState } from "./fork";
import { loadLockedNames, saveLockedName } from "./lockedNames";
import { ingestMailSnapshot, resetMailNotifications } from "./mailNotifications";
import type { BranchRun } from "./timeline";
import { bindingsEqual, type ShortcutBinding } from "./shortcuts";
import { initialsFrom } from "./person";
import { applyingProfile, parseProfile } from "./personProfile";
import { appendedTo } from "./mailSignature";
import { getSignature } from "./signatureStore";
import { mergeHubSpotBcc } from "./hubspotStore";
import { takeHubSpotAssociations } from "./hubspotAssociations";
import { editorPlainText } from "./editorSettings";
import { looksLikeHtml } from "./emailHtml";
import { pendingLabelIDs, recipientsForSend, type SlashLabel } from "./slashCommands";
import { isWaitingConversation, type WaitingContext } from "./waiting";

export type SettingsSection =
  | "general"
  | "accounts"
  | "theme"
  | "shortcuts"
  | "labels"
  | "signature"
  | "slash"
  | "integrations";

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
  draftAttachmentsByThread: Record<string, Attachment[]>;
  pendingLabelsByThread: Record<string, SlashLabel[]>;
  replyToEmailsByThread: Record<string, string[]>;
  replyCcByThread: Record<string, string[]>;
  replyBccByThread: Record<string, string[]>;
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
  gmailLabels: GmailLabel[];
  labelHotkeys: Record<string, ShortcutBinding>;
};

const emptyCompose: ComposeDraft = {
  to: "",
  toEmails: [],
  cc: [],
  bcc: [],
  subject: "",
  body: "",
  pendingLabels: [],
  attachments: [],
};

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
  draftAttachmentsByThread: {},
  pendingLabelsByThread: {},
  replyToEmailsByThread: {},
  replyCcByThread: {},
  replyBccByThread: {},
  settingsOpen: false,
  settingsSection: "general",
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
  gmailLabels: loadGmailLabels(),
  labelHotkeys: loadLabelHotkeys(),
};

const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function set(patch: Partial<AppState> | ((prev: AppState) => AppState)) {
  state = typeof patch === "function" ? patch(state) : { ...state, ...patch };
  emit();
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function runWithForkTransition(
  from: Conversation | undefined,
  to: Conversation | undefined,
  apply: () => void,
) {
  const canAnimate =
    !prefersReducedMotion() &&
    typeof document !== "undefined" &&
    typeof document.startViewTransition === "function" &&
    isForkNavigation(from, to);
  if (!canAnimate || !from || !to) {
    apply();
    return;
  }
  const dir = forkNavDirection(from, to);
  document.documentElement.dataset.forkDir = dir;
  const transition = document.startViewTransition(() => {
    flushSync(apply);
  });
  void transition.finished.finally(() => {
    if (document.documentElement.dataset.forkDir === dir) {
      delete document.documentElement.dataset.forkDir;
    }
  });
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

function copyAttachment(file: Attachment): Attachment {
  return { ...file, id: crypto.randomUUID() };
}

function samePendingFile(a: Attachment, b: Attachment): boolean {
  if (a.id === b.id) return true;
  if (a.dataURL && b.dataURL) return a.dataURL === b.dataURL && a.filename === b.filename;
  if (a.fileURL && b.fileURL) return a.fileURL === b.fileURL && a.filename === b.filename;
  if (a.gmailAttachmentID && b.gmailAttachmentID) {
    return a.gmailAttachmentID === b.gmailAttachmentID && a.filename === b.filename;
  }
  return a.filename === b.filename && a.byteCount === b.byteCount;
}

function waitingCtx(s: AppState): WaitingContext {
  return {
    accountEmail: s.account?.email,
    googleEmail: s.google?.email,
    messages: s.messages,
  };
}

export function listedConversations(s: AppState = state): Conversation[] {
  const matches = s.conversations.filter((c) => inNav(c, s.nav, s));
  return matches.sort((a, b) => {
    if (Boolean(a.pinnedAt) !== Boolean(b.pinnedAt)) return a.pinnedAt ? -1 : 1;
    return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
  });
}

export function navForConversation(c: Conversation): Nav {
  const foldSent = !getAppPrefs().legacySentMailbox;
  if (c.mailbox === "inbox") return { kind: "tab", tab: c.inboxTab ?? "primary" };
  if (c.mailbox === "sent" && foldSent) return { kind: "tab", tab: "primary" };
  return { kind: "mailbox", mailbox: c.mailbox };
}

function inNav(c: Conversation, nav: Nav, s: AppState): boolean {
  const foldSent = !getAppPrefs().legacySentMailbox;
  if (nav.kind === "unread") {
    if (!c.unread) return false;
    if (c.mailbox === "inbox") return true;
    return foldSent && c.mailbox === "sent";
  }
  if (nav.kind === "waiting") return isWaitingConversation(c, waitingCtx(s));
  if (nav.kind === "tab") {
    if (foldSent && nav.tab === "primary" && c.mailbox === "sent") return true;
    return c.mailbox === "inbox" && c.inboxTab === nav.tab;
  }
  if (nav.kind === "label") return (c.userLabelIDs ?? []).includes(nav.id);
  return c.mailbox === nav.mailbox;
}

export function unreadCount(s: AppState, nav: Nav): number {
  return s.conversations.filter((c) => c.unread && inNav(c, nav, s)).length;
}

export function waitingCount(s: AppState): number {
  const ctx = waitingCtx(s);
  return s.conversations.filter((c) => isWaitingConversation(c, ctx)).length;
}

export function userLabelsOn(conversation: Conversation, labels: GmailLabel[] = state.gmailLabels): GmailLabel[] {
  return (conversation.userLabelIDs ?? []).map(
    (id) => labels.find((label) => label.id === id) ?? { id, name: id, type: "user" },
  );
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
      signatureText: prev?.signatureText,
      nameLocked: true,
      pictureURL: prev?.pictureURL,
    };
  }
  return next;
}

function enrichPeopleFromMessages(
  people: Record<string, Person>,
  messages: Record<string, Message[]>,
): Record<string, Person> {
  const next = { ...people };
  for (const list of Object.values(messages)) {
    for (const message of list) {
      const signature = (message.signatureBody ?? "").trim();
      if (!signature) continue;
      const key = message.from.toLowerCase();
      const prev = next[key] ?? next[message.from];
      if (!prev) continue;
      next[key] = applyingProfile(prev, parseProfile(signature, prev.name, key), signature);
    }
  }
  return next;
}

function dummyMailbox(): Pick<AppState, "account" | "people" | "conversations" | "messages" | "selectedID"> {
  const seed = seedPersonal();
  const selectedID = seed.conversations.find((c) => c.unread)?.id ?? seed.conversations[0]?.id ?? null;
  return {
    account: personal,
    people: withLockedNames(enrichPeopleFromMessages(peopleMap(), seed.messages)),
    conversations: overlayConversationLabels(
      seed.conversations.map((c) => (c.id === selectedID ? { ...c, unread: false } : c)),
    ),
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
    resetMailNotifications();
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
    people: withLockedNames(enrichPeopleFromMessages(boot.people, boot.messages)),
    conversations: overlayConversationLabels(boot.conversations),
    messages: boot.messages,
    selectedID,
  });
  ingestMailSnapshot({
    dataMode: boot.dataMode,
    accountEmail: boot.account?.email ?? null,
    people: state.people,
    conversations: state.conversations,
    messages: state.messages,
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
  api.onOpenConversation?.((id) => actions().openConversation(id));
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
      const from = state.conversations.find((c) => c.id === state.selectedID);
      const to = state.conversations.find((c) => c.id === id);
      runWithForkTransition(from, to, () => {
        set((prev) => ({
          ...prev,
          selectedID: id,
          composing: false,
          conversations: prev.conversations.map((c) => (c.id === id ? { ...c, unread: false } : c)),
        }));
      });
      if (state.dataMode === "real") {
        void desktopAPI()?.markRead(id);
        void desktopAPI()?.hydrateThread(id);
      }
    },

    openConversation(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      set({
        nav: navForConversation(conversation),
        composing: false,
        settingsOpen: false,
      });
      actions().selectConversation(id);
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
      const toEmails = recipientsForSend({
        participantEmails: conversation.participantEmails,
        selfEmail: state.account.email,
        replyToEmails: state.replyToEmailsByThread[conversationID],
      });
      const recipientEmails = uniqueMailAddresses([
        ...toEmails,
        ...(state.replyCcByThread[conversationID] ?? []),
        ...(state.replyBccByThread[conversationID] ?? []),
      ]);
      const bccEmails = mergeHubSpotBcc();
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID,
        from: state.account.email,
        sentAt: now,
        body: signed,
        htmlBody: looksLikeHtml(signed) ? signed : undefined,
        recipientEmails,
        bccEmails: bccEmails.length ? bccEmails : undefined,
        attachments: (state.draftAttachmentsByThread[conversationID] ?? []).map(copyAttachment),
      };
      const extraLabels = pendingLabelIDs(state.pendingLabelsByThread[conversationID] ?? []);
      const userLabelIDs = mergeLabelIDs(conversation.userLabelIDs, extraLabels);
      persistConversationLabels(conversationID, userLabelIDs);
      logHubSpotSend({
        draftId: conversationID,
        subject: conversation.subject,
        html: signed,
        from: state.account.email,
        to: uniqueMailAddresses([...toEmails, ...(state.replyCcByThread[conversationID] ?? [])]),
      });
      const restDrafts = { ...state.draftByThread };
      delete restDrafts[conversationID];
      const restAttach = { ...state.draftAttachmentsByThread };
      delete restAttach[conversationID];
      const restLabels = { ...state.pendingLabelsByThread };
      delete restLabels[conversationID];
      const restReply = { ...state.replyToEmailsByThread };
      delete restReply[conversationID];
      const restCc = { ...state.replyCcByThread };
      delete restCc[conversationID];
      const restBcc = { ...state.replyBccByThread };
      delete restBcc[conversationID];
      set({
        messages: {
          ...state.messages,
          [conversationID]: [...(state.messages[conversationID] ?? []), message],
        },
        conversations: state.conversations.map((c) =>
          c.id === conversationID
            ? { ...c, lastMessageAt: now, unread: false, userLabelIDs }
            : c,
        ),
        draftByThread: restDrafts,
        draftAttachmentsByThread: restAttach,
        pendingLabelsByThread: restLabels,
        replyToEmailsByThread: restReply,
        replyCcByThread: restCc,
        replyBccByThread: restBcc,
      });
    },

    setDraftAttachments(threadID: string, files: Attachment[]) {
      const next = { ...state.draftAttachmentsByThread };
      if (files.length === 0) delete next[threadID];
      else next[threadID] = files;
      set({ draftAttachmentsByThread: next });
    },

    addDraftAttachment(threadID: string, file: Attachment) {
      const current = state.draftAttachmentsByThread[threadID] ?? [];
      if (current.some((item) => samePendingFile(item, file))) return;
      set({
        draftAttachmentsByThread: {
          ...state.draftAttachmentsByThread,
          [threadID]: [...current, copyAttachment(file)],
        },
      });
    },

    setPendingLabels(threadID: string, labels: SlashLabel[]) {
      set({ pendingLabelsByThread: { ...state.pendingLabelsByThread, [threadID]: labels } });
    },

    setReplyToEmails(threadID: string, emails: string[] | null) {
      const next = { ...state.replyToEmailsByThread };
      if (!emails || emails.length === 0) delete next[threadID];
      else next[threadID] = emails;
      set({ replyToEmailsByThread: next });
    },

    beginCompose(seed?: Partial<ComposeDraft>) {
      if (state.dataMode === "real" && !state.account) {
        set({ settingsOpen: true, settingsSection: "accounts" });
        return;
      }
      set({
        composing: true,
        selectedID: null,
        compose: {
          ...emptyCompose,
          ...seed,
          attachments: (seed?.attachments ?? []).map(copyAttachment),
          pendingLabels: seed?.pendingLabels ?? [],
        },
        settingsOpen: false,
      });
    },

    cancelCompose() {
      set({ composing: false, compose: emptyCompose });
    },

    patchCompose(patch: Partial<ComposeDraft>) {
      set({ compose: { ...state.compose, ...patch } });
    },

    sendNew() {
      const toList = uniqueMailAddresses(
        state.compose.toEmails?.length
          ? state.compose.toEmails
          : [state.compose.to.trim().toLowerCase()],
      );
      const cc = uniqueMailAddresses(state.compose.cc ?? []);
      const bcc = uniqueMailAddresses(state.compose.bcc ?? []);
      const to = toList[0] ?? "";
      const html = state.compose.body;
      const body = editorPlainText(html);
      if (!state.account || !to || !body) return;
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const nextPeople = { ...state.people };
      for (const email of toList) {
        if (nextPeople[email]) continue;
        nextPeople[email] = {
          name: email.split("@")[0] ?? email,
          email,
          initials: initialsFrom(email.split("@")[0] ?? email),
          color: "gray",
        };
      }
      const person = nextPeople[to]!;
      const userLabelIDs = pendingLabelIDs(state.compose.pendingLabels ?? []);
      persistConversationLabels(id, userLabelIDs);
      const conversation: Conversation = {
        id,
        accountID: state.account.email,
        mailbox: "inbox",
        inboxTab: "primary",
        subject: state.compose.subject.trim(),
        participantEmails: uniqueMailAddresses([...toList, ...cc, state.account.email]),
        lastMessageAt: now,
        unread: false,
        localTitle: null,
        pinnedAt: null,
        userLabelIDs,
      };
      const signed = appendedTo(getSignature(), html, false);
      const bccEmails = mergeHubSpotBcc();
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID: id,
        from: state.account.email,
        sentAt: now,
        body: signed,
        htmlBody: looksLikeHtml(signed) ? signed : undefined,
        recipientEmails: uniqueMailAddresses([...toList, ...cc, ...bcc]),
        bccEmails: bccEmails.length ? bccEmails : undefined,
        attachments: (state.compose.attachments ?? []).map(copyAttachment),
      };
      logHubSpotSend({
        draftId: "new",
        subject: state.compose.subject.trim(),
        html: signed,
        from: state.account.email,
        to: uniqueMailAddresses([...toList, ...cc]),
      });
      set({
        people: { ...nextPeople, [to]: person },
        conversations: [conversation, ...state.conversations],
        messages: { ...state.messages, [id]: [message] },
        composing: false,
        compose: emptyCompose,
        selectedID: id,
        nav: { kind: "tab", tab: "primary" },
      });
    },

    archive(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation || conversation.mailbox === "trash") return;
      if (conversation.mailbox === "spam") {
        actions().setSpam(id, false);
        return;
      }
      if (conversation.mailbox === "archive") {
        actions().unarchive(id);
        return;
      }
      if (state.dataMode === "real") {
        void desktopAPI()?.archive(id);
        return;
      }
      moveMailbox(id, "archive");
    },

    unarchive(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation || conversation.mailbox !== "archive") return;
      if (state.dataMode === "real") {
        void desktopAPI()?.unarchive?.(id);
        return;
      }
      moveMailbox(id, "inbox");
    },

    trash(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      if (state.dataMode === "real") {
        void desktopAPI()?.trash(id);
        return;
      }
      if (conversation.mailbox === "trash") {
        removeConversation(id);
        return;
      }
      moveMailbox(id, "trash");
    },

    setSpam(id: string, spam: boolean) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      if (state.dataMode === "real") {
        void desktopAPI()?.setSpam?.(id, spam);
        return;
      }
      if (spam) {
        moveMailbox(id, "spam");
        return;
      }
      set((prev) => {
        const updated: AppState = {
          ...prev,
          composing: false,
          conversations: prev.conversations.map((c) =>
            c.id === id ? { ...c, mailbox: "inbox", inboxTab: c.inboxTab ?? "primary" } : c,
          ),
        };
        const still = listedConversations(updated);
        return {
          ...updated,
          selectedID: still.some((c) => c.id === id) ? id : (still[0]?.id ?? null),
        };
      });
    },

    renameConversation(id: string, title: string | null) {
      const trimmed = title?.trim() ?? "";
      const localTitle = trimmed ? trimmed : null;
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, localTitle } : c)),
      });
      if (state.dataMode === "real") void desktopAPI()?.renameConversation?.(id, localTitle);
    },

    unforkConversation(id: string) {
      const next = unforkState(id, state.conversations, state.messages);
      if (!next) return;
      const from = state.conversations.find((c) => c.id === state.selectedID);
      const nextSelected = state.selectedID === id ? next.parentID : state.selectedID;
      const to = next.conversations.find((c) => c.id === nextSelected);
      runWithForkTransition(from, to, () => {
        set({
          conversations: next.conversations,
          messages: next.messages,
          selectedID: nextSelected,
          composing: state.selectedID === id ? false : state.composing,
        });
      });
      if (state.dataMode === "real") {
        const parent = next.conversations.find((c) => c.id === next.parentID);
        if (parent) {
          void desktopAPI()?.persistUnfork?.({
            forkID: id,
            parent,
            parentMessages: next.messages[next.parentID] ?? [],
          });
        }
      }
    },

    deleteMessage(message: Message) {
      const threadID = message.conversationID;
      const remaining = (state.messages[threadID] ?? []).filter((item) => item.id !== message.id);
      if (remaining.length === 0) {
        actions().trash(threadID);
        return;
      }
      const last = remaining.at(-1);
      set({
        messages: { ...state.messages, [threadID]: remaining },
        conversations: state.conversations.map((c) =>
          c.id === threadID && last ? { ...c, lastMessageAt: last.sentAt } : c,
        ),
      });
      if (state.dataMode === "real") void desktopAPI()?.deleteMessage?.(threadID, message.id);
    },

    markUnread(id: string) {
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: true } : c)),
      });
      if (state.dataMode === "real") void desktopAPI()?.markUnread(id);
    },

    forkBranch(run: BranchRun, parentID: string) {
      const parent = state.conversations.find((c) => c.id === parentID);
      if (!parent || parent.forkParentID) return;
      const next = forkBranchState(run, parent, state.conversations, state.messages);
      if (!next) return;
      const fork = next.conversations.find((c) => c.id === next.forkID);
      runWithForkTransition(parent, fork, () => {
        set({
          conversations: next.conversations,
          messages: next.messages,
          selectedID: next.forkID,
          composing: false,
        });
      });
      if (state.dataMode === "real") {
        const fork = next.conversations.find((c) => c.id === next.forkID);
        const updatedParent = next.conversations.find((c) => c.id === parentID);
        if (fork && updatedParent) {
          void desktopAPI()?.persistFork?.({
            fork,
            parent: updatedParent,
            forkMessages: next.messages[next.forkID] ?? [],
            parentMessages: next.messages[parentID] ?? [],
          });
        }
      }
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
        signatureText: prev?.signatureText,
        nameLocked: true,
        pictureURL: prev?.pictureURL,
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

    setConversationLabels(id: string, userLabelIDs: string[]) {
      persistConversationLabels(id, userLabelIDs);
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, userLabelIDs } : c)),
      });
    },

    openSettings(section: SettingsSection = "general") {
      set({ settingsOpen: true, composing: false, settingsSection: section });
    },

    selectSettingsSection(section: SettingsSection) {
      set({ settingsSection: section });
    },

    closeSettings() {
      set({ settingsOpen: false });
    },

    async createUserLabel(name: string) {
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Enter a label name.");
      if (state.gmailLabels.some((label) => label.name.toLowerCase() === trimmed.toLowerCase())) {
        throw new Error(`A label named “${trimmed}” already exists.`);
      }
      const label: GmailLabel = {
        id: newLocalLabelID(),
        name: trimmed,
        type: "user",
      };
      const gmailLabels = sortLabels([...state.gmailLabels, label]);
      saveGmailLabels(gmailLabels);
      set({ gmailLabels });
      return label;
    },

    async renameUserLabel(id: string, name: string) {
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Enter a label name.");
      if (
        state.gmailLabels.some(
          (label) => label.id !== id && label.name.toLowerCase() === trimmed.toLowerCase(),
        )
      ) {
        throw new Error(`A label named “${trimmed}” already exists.`);
      }
      const gmailLabels = sortLabels(
        state.gmailLabels.map((label) => (label.id === id ? { ...label, name: trimmed } : label)),
      );
      saveGmailLabels(gmailLabels);
      set({ gmailLabels });
    },

    async setUserLabelColor(id: string, color: GmailLabelColor | null) {
      const gmailLabels = state.gmailLabels.map((label) =>
        label.id === id ? { ...label, color: color ?? undefined } : label,
      );
      saveGmailLabels(gmailLabels);
      set({ gmailLabels });
    },

    async deleteUserLabel(id: string) {
      const gmailLabels = state.gmailLabels.filter((label) => label.id !== id);
      saveGmailLabels(gmailLabels);
      const map = loadConversationLabels();
      const nextMap: Record<string, string[]> = {};
      for (const [conversationID, ids] of Object.entries(map)) {
        const next = ids.filter((labelID) => labelID !== id);
        if (next.length) nextMap[conversationID] = next;
      }
      saveConversationLabels(nextMap);
      const { [id]: _removed, ...labelHotkeys } = state.labelHotkeys;
      saveLabelHotkeys(labelHotkeys);
      const nav =
        state.nav.kind === "label" && state.nav.id === id ? ({ kind: "tab", tab: "primary" } as Nav) : state.nav;
      set({
        gmailLabels,
        labelHotkeys,
        nav,
        conversations: overlayConversationLabels(
          state.conversations.map((c) => ({
            ...c,
            userLabelIDs: (c.userLabelIDs ?? []).filter((labelID) => labelID !== id),
          })),
        ),
      });
    },

    toggleUserLabel(labelID: string, conversationID?: string | null) {
      const id = conversationID ?? state.selectedID;
      if (!id) return;
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const current = conversation.userLabelIDs ?? [];
      const userLabelIDs = current.includes(labelID)
        ? current.filter((existing) => existing !== labelID)
        : [...current, labelID];
      persistConversationLabels(id, userLabelIDs);
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, userLabelIDs } : c)),
      });
    },

    assignLabelHotkey(labelID: string, binding: ShortcutBinding): string | null {
      const next = { ...state.labelHotkeys };
      let displaced: string | null = null;
      for (const [otherID, other] of Object.entries(next)) {
        if (otherID !== labelID && bindingsEqual(other, binding)) {
          displaced = state.gmailLabels.find((label) => label.id === otherID)?.name ?? otherID;
          delete next[otherID];
        }
      }
      next[labelID] = binding;
      saveLabelHotkeys(next);
      set({ labelHotkeys: next });
      return displaced;
    },

    clearLabelHotkey(labelID: string) {
      const { [labelID]: _removed, ...labelHotkeys } = state.labelHotkeys;
      saveLabelHotkeys(labelHotkeys);
      set({ labelHotkeys });
    },

    setReplyCc(threadID: string, emails: string[]) {
      const next = { ...state.replyCcByThread };
      const list = uniqueMailAddresses(emails);
      if (list.length === 0) delete next[threadID];
      else next[threadID] = list;
      set({ replyCcByThread: next });
    },

    setReplyBcc(threadID: string, emails: string[]) {
      const next = { ...state.replyBccByThread };
      const list = uniqueMailAddresses(emails);
      if (list.length === 0) delete next[threadID];
      else next[threadID] = list;
      set({ replyBccByThread: next });
    },

    setReplyAddressing(threadID: string, book: { to: string[]; cc: string[]; bcc: string[] }) {
      const to = uniqueMailAddresses(book.to);
      const cc = uniqueMailAddresses(book.cc);
      const bcc = uniqueMailAddresses(book.bcc);
      const replyTo = { ...state.replyToEmailsByThread };
      const replyCc = { ...state.replyCcByThread };
      const replyBcc = { ...state.replyBccByThread };
      replyTo[threadID] = to;
      if (cc.length === 0) delete replyCc[threadID];
      else replyCc[threadID] = cc;
      if (bcc.length === 0) delete replyBcc[threadID];
      else replyBcc[threadID] = bcc;
      set({ replyToEmailsByThread: replyTo, replyCcByThread: replyCc, replyBccByThread: replyBcc });
    },

    applyReplyMode(threadID: string, mode: "reply" | "replyAll") {
      const conversation = state.conversations.find((item) => item.id === threadID);
      if (!conversation) return;
      const self = state.account?.email.toLowerCase();
      const room = uniqueMailAddresses(
        conversation.participantEmails.filter((email) => email.toLowerCase() !== self),
      );
      const lastOther = [...(state.messages[threadID] ?? [])]
        .reverse()
        .find((message) => message.from.toLowerCase() !== self);
      const primary = (lastOther?.from ?? room[0] ?? "").toLowerCase();
      let to: string[];
      let cc: string[] = [];
      if (mode === "reply") {
        to = primary && room.includes(primary) ? [primary] : room;
      } else if (primary && room.includes(primary)) {
        to = [primary];
        cc = room.filter((email) => email !== primary);
      } else {
        to = room;
      }
      const replyTo = { ...state.replyToEmailsByThread };
      const replyCc = { ...state.replyCcByThread };
      const replyBcc = { ...state.replyBccByThread };
      if (to.length === 0) delete replyTo[threadID];
      else replyTo[threadID] = to;
      if (cc.length === 0) delete replyCc[threadID];
      else replyCc[threadID] = cc;
      delete replyBcc[threadID];
      set({ replyToEmailsByThread: replyTo, replyCcByThread: replyCc, replyBccByThread: replyBcc });
    },
  };
}

function logHubSpotSend(args: {
  draftId: string;
  subject: string;
  html: string;
  from: string;
  to: string[];
}) {
  const associations = takeHubSpotAssociations(args.draftId);
  if (!associations.length) return;
  void desktopAPI()
    ?.hubspotLogEmail?.({
      subject: args.subject,
      text: editorPlainText(args.html),
      html: args.html,
      from: args.from,
      to: args.to,
      associations: associations.map((item) => ({ kind: item.kind, id: item.id })),
    })
    .catch((error: unknown) => {
      console.warn("[z8l] HubSpot log failed", error);
    });
}

function uniqueMailAddresses(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const key = raw.trim().toLowerCase();
    if (!key.includes("@") || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function mergeLabelIDs(current: string[] | undefined, extra: string[]): string[] {
  const next = [...(current ?? [])];
  for (const id of extra) {
    if (!next.includes(id)) next.push(id);
  }
  return next;
}

function persistConversationLabels(id: string, userLabelIDs: string[]) {
  const map = loadConversationLabels();
  if (userLabelIDs.length) map[id] = userLabelIDs;
  else delete map[id];
  saveConversationLabels(map);
}

function removeConversation(id: string) {
  set((prev) => {
    const conversations = prev.conversations.filter((c) => c.id !== id);
    const messages = { ...prev.messages };
    delete messages[id];
    const listed = listedConversations({ ...prev, conversations, messages });
    return {
      ...prev,
      conversations,
      messages,
      composing: false,
      selectedID: prev.selectedID === id ? (listed[0]?.id ?? null) : prev.selectedID,
    };
  });
}

function moveMailbox(id: string, mailbox: Mailbox) {
  const listedAfter = (next: AppState) => listedConversations(next);
  set((prev) => {
    const updated: AppState = {
      ...prev,
      composing: false,
      conversations: prev.conversations.map((c) =>
        c.id === id
          ? { ...c, mailbox, inboxTab: mailbox === "inbox" ? (c.inboxTab ?? "primary") : null }
          : c,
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

export const FOLDERS: { id: "drafts" | "spam" | "trash" | "archive"; label: string }[] = [
  { id: "drafts", label: "Drafts" },
  { id: "archive", label: "Archive" },
  { id: "spam", label: "Spam" },
  { id: "trash", label: "Trash" },
];
