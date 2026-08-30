import { BrowserWindow } from "electron";
import { googleConfig } from "./config.js";
import { GmailAPIClient, GmailAPIError } from "./gmailApi.js";
import { applyPersistFork, applyPersistUnfork, type PersistForkPayload, type PersistUnforkPayload } from "./forks.js";
import { accountFromProfile, hashedColor, initialsFrom } from "./gmailMap.js";
import { GmailSync, GmailSyncError } from "./gmailSync.js";
import {
  applyDirectoryNames,
  applyPersonPhotos,
  mailStore,
  patchConversation,
  prefsStore,
  removeConversations,
  upsertCache,
  type Prefs,
} from "./mailStore.js";
import { cancelGoogleSignIn, signInWithGoogle, validAccessToken } from "./oauth.js";
import { ProfilePhotoSync } from "./profilePhotoSync.js";
import { tokenStore } from "./tokenStore.js";
import type { Bootstrap, DataMode, GoogleSession, MailCache, SyncProgress } from "./types.js";

type SyncKind = "full" | "automatic";

class SyncWorker {
  private prefs: Prefs = { dataMode: "dummy", appIcon: "light" };
  private cache: MailCache = mailStore.load();
  private signingIn = false;
  private authError: string | null = null;
  private syncFraction = 0;
  private syncLabel = "";
  private syncing = false;
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  private hydrating = new Set<string>();
  private photosRefreshing = false;
  private photosQueued = false;

  restore(): void {
    this.prefs = prefsStore.load();
    this.cache = mailStore.load();
    const session = tokenStore.load();
    if (session) {
      if (!this.cache.account) {
        this.cache.account = accountFromProfile(session.email, session.name);
      }
      this.ensureAccountPerson(session);
      this.hydratePhotos();
      this.persist();
    }
    if (this.prefs.dataMode === "real" && session) {
      void this.sync("automatic", Boolean(!this.cache.historyID || this.cache.conversations.length === 0));
      void this.refreshPhotos();
      this.startLive();
    }
  }

  bootstrap(): Bootstrap {
    const session = tokenStore.load();
    const real = this.prefs.dataMode === "real";
    return {
      dataMode: this.prefs.dataMode,
      oauthConfigured: googleConfig.isConfigured(),
      electron: true,
      google: session
        ? { email: session.email, displayName: session.name, pictureURL: session.pictureURL }
        : null,
      signingIn: this.signingIn,
      authError: this.authError,
      syncFraction: this.syncFraction,
      syncLabel: this.syncLabel,
      account: real ? this.cache.account : null,
      people: real ? this.cache.people : {},
      conversations: real ? this.cache.conversations : [],
      messages: real ? this.cache.messages : {},
    };
  }

  async setDataMode(mode: DataMode): Promise<Bootstrap> {
    this.prefs.dataMode = mode;
    prefsStore.save({ dataMode: mode });
    this.prefs = prefsStore.load();
    if (mode === "real" && tokenStore.load()) {
      this.startLive();
      void this.sync("automatic", !this.cache.historyID);
    } else {
      this.stopLive();
      this.syncFraction = 0;
      this.syncLabel = "";
    }
    this.push();
    return this.bootstrap();
  }

  async signIn(): Promise<Bootstrap> {
    this.authError = null;
    this.signingIn = true;
    this.push();
    try {
      const session = await signInWithGoogle();
      this.cache.account = accountFromProfile(session.email, session.name);
      this.ensureAccountPerson(session);
      this.persist();
      this.signingIn = false;
      this.push();
      void this.refreshPhotos();
      await this.sync("full", this.prefs.dataMode === "real");
      if (this.prefs.dataMode === "real") this.startLive();
    } catch (error) {
      this.signingIn = false;
      if (isCanceled(error)) {
        this.push();
        return this.bootstrap();
      }
      this.authError = messageOf(error);
      this.push();
    }
    return this.bootstrap();
  }

  cancelSignIn(): void {
    cancelGoogleSignIn();
  }

  signOut(): Bootstrap {
    const session = tokenStore.load();
    if (session) tokenStore.delete(session.email);
    this.stopLive();
    mailStore.clear();
    this.cache = mailStore.load();
    this.authError = null;
    this.syncFraction = 0;
    this.syncLabel = "";
    this.push();
    return this.bootstrap();
  }

  async resync(): Promise<void> {
    this.authError = null;
    await this.sync("full", true);
  }

  async persistFork(payload: PersistForkPayload): Promise<void> {
    const next = applyPersistFork(this.cache, payload);
    this.cache = { ...this.cache, conversations: next.conversations, messages: next.messages };
    this.persist();
    this.push();
  }

  async persistUnfork(payload: PersistUnforkPayload): Promise<void> {
    const next = applyPersistUnfork(this.cache, payload);
    this.cache = { ...this.cache, conversations: next.conversations, messages: next.messages };
    this.persist();
    this.push();
  }

  async renameConversation(conversationID: string, localTitle: string | null): Promise<void> {
    this.cache = patchConversation(this.cache, conversationID, { localTitle });
    this.persist();
    this.push();
  }

  async setSpam(conversationID: string, spam: boolean): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    this.cache = patchConversation(this.cache, conversationID, {
      mailbox: spam ? "spam" : "inbox",
      inboxTab: spam ? null : (conversation?.inboxTab ?? "primary"),
    });
    this.persist();
    this.push();
    if (conversation?.forkParentID) return;
    if (spam) await this.modify(conversationID, ["SPAM"], ["INBOX"]);
    else await this.modify(conversationID, ["INBOX"], ["SPAM"]);
  }

  async deleteMessage(conversationID: string, messageID: string): Promise<void> {
    const remaining = (this.cache.messages[conversationID] ?? []).filter((message) => message.id !== messageID);
    if (remaining.length === 0) {
      await this.trash(conversationID);
      return;
    }
    const last = remaining.at(-1);
    this.cache = {
      ...this.cache,
      messages: { ...this.cache.messages, [conversationID]: remaining },
      conversations: this.cache.conversations.map((c) =>
        c.id === conversationID && last ? { ...c, lastMessageAt: last.sentAt } : c,
      ),
    };
    this.persist();
    this.push();
  }

  async hydrateThread(conversationID: string): Promise<void> {
    if (this.prefs.dataMode !== "real") return;
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (conversation?.forkParentID) return;
    const threadID = conversation?.gmailThreadID;
    const email = conversation?.accountID;
    if (!conversation || !threadID || !email) return;
    const existing = this.cache.messages[conversationID] ?? [];
    if (existing.length > 0 && existing.every((m) => !m.isPartial)) return;
    if (this.hydrating.has(conversationID)) return;
    this.hydrating.add(conversationID);
    try {
      const token = await validAccessToken();
      const mail = await GmailSync.hydrate(email, token, [threadID], "full");
      if (mail.conversations.length === 0) return;
      this.cache = upsertCache(this.cache, { ...mail, replaceMessages: true });
      this.persist();
      this.push();
    } catch (error) {
      console.log("[z8l] full thread fetch failed:", messageOf(error));
    } finally {
      this.hydrating.delete(conversationID);
    }
  }

  async archive(conversationID: string): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    this.cache = patchConversation(this.cache, conversationID, { mailbox: "archive", inboxTab: null });
    this.persist();
    this.push();
    if (conversation?.forkParentID) return;
    await this.modify(conversationID, [], ["INBOX"]);
  }

  async unarchive(conversationID: string): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation || conversation.mailbox !== "archive") return;
    this.cache = patchConversation(this.cache, conversationID, {
      mailbox: "inbox",
      inboxTab: conversation.inboxTab ?? "primary",
    });
    this.persist();
    this.push();
    if (conversation.forkParentID) return;
    await this.modify(conversationID, ["INBOX"], []);
  }

  async trash(conversationID: string): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    if (!conversation) return;
    if (conversation.mailbox === "trash") {
      this.cache = removeConversations(this.cache, [conversationID]);
      this.persist();
      this.push();
      if (!conversation.forkParentID) {
        await this.withClient(async (client) => {
          if (conversation.gmailThreadID) {
            await client.trashThread(conversation.gmailThreadID);
          }
        });
      }
      return;
    }
    this.cache = patchConversation(this.cache, conversationID, { mailbox: "trash", inboxTab: null });
    this.persist();
    this.push();
    if (conversation.forkParentID) return;
    await this.withClient(async (client) => {
      if (conversation.gmailThreadID) await client.trashThread(conversation.gmailThreadID);
    });
  }

  async markRead(conversationID: string): Promise<void> {
    this.cache = patchConversation(this.cache, conversationID, { unread: false });
    this.persist();
    this.push();
    await this.modify(conversationID, [], ["UNREAD"]);
  }

  async markUnread(conversationID: string): Promise<void> {
    this.cache = patchConversation(this.cache, conversationID, { unread: true });
    this.persist();
    this.push();
    await this.modify(conversationID, ["UNREAD"], []);
  }

  async pin(conversationID: string, pinned: boolean): Promise<void> {
    this.cache = patchConversation(this.cache, conversationID, {
      pinnedAt: pinned ? new Date().toISOString() : null,
    });
    this.persist();
    this.push();
  }

  renamePerson(email: string, name: string): Bootstrap {
    const trimmed = name.trim();
    const key = email.trim().toLowerCase();
    if (!trimmed || !key) return this.bootstrap();
    if (this.cache.account?.email.toLowerCase() === key) return this.bootstrap();
    const prev = this.cache.people[key];
    this.cache = {
      ...this.cache,
      people: {
        ...this.cache.people,
        [key]: {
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
          pictureURL: prev?.pictureURL,
        },
      },
    };
    this.persist();
    this.push();
    return this.bootstrap();
  }

  async poll(): Promise<void> {
    if (this.prefs.dataMode !== "real") return;
    if (!tokenStore.load()) return;
    await this.sync("automatic", false);
  }

  private startLive(): void {
    this.stopLive();
    this.liveTimer = setInterval(() => {
      void this.poll();
    }, 2000);
  }

  private stopLive(): void {
    if (this.liveTimer) {
      clearInterval(this.liveTimer);
      this.liveTimer = null;
    }
  }

  private async sync(kind: SyncKind, userVisible: boolean): Promise<boolean> {
    if (!tokenStore.load()) return false;
    if (this.syncing) return true;
    this.syncing = true;
    if (userVisible) {
      this.syncFraction = 0.02;
      this.syncLabel = `Syncing ${tokenStore.load()?.email ?? ""}…`;
      this.pushProgress();
    }
    try {
      try {
        await this.runSync(kind, userVisible, false);
        this.authError = null;
        return true;
      } catch (error) {
        if (error instanceof GmailAPIError && error.isUnauthorized) {
          console.log("[z8l] Gmail 401, forcing token refresh");
          await this.runSync(kind, userVisible, true);
          this.authError = null;
          return true;
        }
        throw error;
      }
    } catch (error) {
      if (isCanceled(error)) return false;
      this.recordFailure(error, userVisible);
      return false;
    } finally {
      this.syncing = false;
      if (userVisible) {
        this.syncFraction = 0;
        this.syncLabel = "";
        this.pushProgress();
      }
      this.push();
    }
  }

  private async runSync(kind: SyncKind, userVisible: boolean, forceRefresh: boolean): Promise<void> {
    const session = tokenStore.load();
    if (!session) return;
    const token = await validAccessToken(forceRefresh);
    const email = session.email;
    if (kind === "full") {
      await this.runFullSync(email, token, userVisible);
      return;
    }
    let didFull = false;
    if (this.cache.historyID) {
      try {
        await this.runIncrementalSync(email, token);
      } catch (error) {
        if (error instanceof GmailSyncError && error.kind === "historyExpired") {
          console.log(`[z8l] history expired for ${email}, full sync`);
          await this.runFullSync(email, token, userVisible);
          didFull = true;
        } else {
          throw error;
        }
      }
    } else {
      await this.runFullSync(email, token, userVisible);
      didFull = true;
    }
    if (!didFull) {
      await this.runPeekNew(email, token);
    }
  }

  private async runFullSync(email: string, token: string, userVisible: boolean): Promise<void> {
    const mail = await GmailSync.pull(
      email,
      token,
      async (fraction, label) => {
        if (!userVisible) return;
        this.syncFraction = fraction;
        this.syncLabel = label;
        this.pushProgress();
      },
      async (inbox) => {
        this.cache = upsertCache(this.cache, inbox);
        if (!this.cache.account) {
          this.cache.account = accountFromProfile(email, tokenStore.load()?.name ?? email);
        }
        this.persist();
        this.push();
      },
    );
    this.cache = upsertCache(this.cache, {
      ...mail,
      historyID: mail.historyID,
      pageCursors: mail.pageCursors,
    });
    if (!this.cache.account) {
      this.cache.account = accountFromProfile(email, tokenStore.load()?.name ?? email);
    }
    this.persist();
    this.push();
    console.log(`[z8l] synced ${mail.conversations.length} threads for ${email}`);
    await this.refreshPhotos();
  }

  private async runIncrementalSync(email: string, token: string): Promise<void> {
    const delta = await GmailSync.pullChanges(email, token, this.cache.historyID);
    this.cache = upsertCache(this.cache, {
      ...delta,
      historyID: delta.historyID,
      replaceMessages: true,
      removedIDs: delta.removedConversationIDs,
    });
    this.persist();
    this.push();
    if (delta.conversations.length || delta.removedConversationIDs.length) {
      console.log(
        `[z8l] live ${email}: ${delta.conversations.length} updated, ${delta.removedConversationIDs.length} removed`,
      );
      await this.refreshPhotos();
    }
  }

  private async runPeekNew(email: string, token: string): Promise<void> {
    const known = new Set(
      this.cache.conversations.map((c) => c.gmailThreadID).filter((id): id is string => Boolean(id)),
    );
    const mail = await GmailSync.peekNewThreads(email, token, known);
    if (mail.conversations.length === 0) return;
    this.cache = upsertCache(this.cache, { ...mail, replaceMessages: true });
    this.persist();
    this.push();
    console.log(`[z8l] peek ${email}: ${mail.conversations.length} new threads`);
    await this.refreshPhotos();
  }

  private async modify(conversationID: string, add: string[], remove: string[]): Promise<void> {
    const conversation = this.cache.conversations.find((c) => c.id === conversationID);
    const threadID = conversation?.gmailThreadID;
    if (!threadID) return;
    await this.withClient(async (client) => {
      await client.modifyThread(threadID, add, remove);
    });
  }

  private async withClient(fn: (client: GmailAPIClient) => Promise<void>): Promise<void> {
    if (!tokenStore.load()) return;
    try {
      const token = await validAccessToken();
      await fn(new GmailAPIClient(token));
    } catch (error) {
      console.log("[z8l] gmail mutate failed:", messageOf(error));
    }
  }

  private persist(): void {
    mailStore.save(this.cache);
  }

  private ensureAccountPerson(session: GoogleSession): void {
    const key = session.email.toLowerCase();
    const prev = this.cache.people[key];
    const name = prev?.name || session.name || key.split("@")[0] || key;
    this.cache.people[key] = {
      name,
      email: key,
      initials: prev?.initials || initialsFrom(name),
      color: prev?.color ?? hashedColor(key),
      title: prev?.title,
      company: prev?.company,
      phone: prev?.phone,
      website: prev?.website,
      address: prev?.address,
      nameLocked: prev?.nameLocked,
      pictureURL: prev?.pictureURL,
    };
  }

  private hydratePhotos(): void {
    this.cache = applyPersonPhotos(this.cache, ProfilePhotoSync.hydrate());
  }

  private async refreshPhotos(): Promise<void> {
    if (this.prefs.dataMode !== "real") return;
    if (this.photosRefreshing) {
      this.photosQueued = true;
      return;
    }
    this.photosRefreshing = true;
    try {
      do {
        this.photosQueued = false;
        await this.runPhotoRefresh();
      } while (this.photosQueued);
    } finally {
      this.photosRefreshing = false;
    }
  }

  private async runPhotoRefresh(): Promise<void> {
    const session = tokenStore.load();
    if (!session) return;
    this.ensureAccountPerson(session);
    try {
      const token = await validAccessToken();
      const emails = Object.keys(this.cache.people);
      const hits = await ProfilePhotoSync.refresh({
        accountEmail: session.email,
        accessToken: token,
        pictureURL: session.pictureURL,
        emails,
      });
      let next: MailCache = this.cache;
      if (Object.keys(hits.names).length > 0) {
        next = applyDirectoryNames(next, hits.names);
      }
      if (hits.photos.length > 0) {
        next = applyPersonPhotos(next, hits.photos);
        console.log(`[z8l] cached ${hits.photos.length} profile photos`);
      }
      if (next === this.cache) return;
      this.cache = next;
      this.persist();
      this.push();
    } catch (error) {
      console.log("[z8l] profile photo sync failed:", messageOf(error));
    }
  }

  private recordFailure(error: unknown, userVisible: boolean): void {
    const authFailure =
      error instanceof GmailAPIError && (error.isUnauthorized || error.status === 403);
    if (userVisible || authFailure) this.authError = messageOf(error);
    console.log("[z8l] sync failed:", messageOf(error));
  }

  private push(): void {
    const payload = this.bootstrap();
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send("z8l:snapshot", payload);
    }
  }

  private pushProgress(): void {
    const payload: SyncProgress = { fraction: this.syncFraction, label: this.syncLabel };
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send("z8l:sync-progress", payload);
    }
  }
}

function isCanceled(error: unknown): boolean {
  return error instanceof Error && /canceled/i.test(error.message);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const syncWorker = new SyncWorker();
