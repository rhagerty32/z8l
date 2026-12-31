/**
 * Keep unsent mail on Gmail.
 * A reply stays in that thread's composer and is a Gmail draft on the same thread.
 * A new message is a Gmail draft too. The Drafts list shows it once Gmail sends it back.
 *
 * Draft-storage audit rules baked in here:
 * - One writer: a localStorage lease elects a single window to run this
 *   engine; pop-out windows write draft text to storage and the leader
 *   picks it up via storage events. Followers never push or adopt.
 * - No resurrection: sent/cleared/deleted drafts carry persisted tombstones;
 *   adopt and push both check them. A Gmail update 404 means remote-gone
 *   and is never recreated for the same content.
 * - Correct merge: links carry a base hash. Local-only change pushes,
 *   remote-only change adopts, both-changed preserves the remote text as a
 *   conflict copy instead of silently overwriting it.
 * - Every ending goes through destroyDraftIntent; every delete is a durable
 *   main-process intent, enqueued before any link is forgotten.
 */

import {
  composeDraftById,
  noteComposeGmailDraft,
  listComposeDrafts,
  saveComposeDraft,
  setComposeDraftAccount,
} from "./composeDrafts";
import { desktopAPI, type SendMailAttachment } from "./desktopApi";
import { destroyDraftIntent, enqueueDraftDeletes } from "./destroyDraftIntent";
import {
  decideDraftMerge,
  draftContentHash,
  draftSyncLeaseDecision,
  remoteDraftIsPartial,
  remoteGoneDisposition,
  savedDraftDisposition,
} from "./draftMerge";
import { configuredSignatureTexts } from "./draftSignatures";
import { composeBodyShouldSync, gmailPayloadHasUserBody, isBlankGmailDraftError, replyBodyShouldSync } from "./draftUserContent";
import { emailHtmlFromEditor, outgoingPlainText } from "./editorSettings";
import {
  addDraftTombstone,
  bumpGmailDraftEpoch,
  clearDraftTombstones,
  draftTombstoned,
  forgetGmailDraftLink,
  gmailDraftEpoch,
  gmailDraftFingerprint,
  gmailDraftPaused,
  peekGmailDraftLink,
  putGmailDraftLink,
  setDraftLinkAccount,
  type GmailDraftLink,
} from "./gmailDraftLinks";
import { replyDrafts, setReplyDraft, setReplyDraftAccount } from "./replyDrafts";
import { preferredFromEmail } from "./sendAs";
import { threadingHeadersFromMessages } from "./sendFixes";
import { showsMail } from "./signedOut";
import { anchorMessageForReply, recipientsForSend } from "./replyRecipients";
import { noteDraftSaveFailed, noteDraftSaveIdle, noteDraftSaved, noteDraftSaving } from "./draftSaveStatus";
import { flushComposers } from "./composerFlush";
import { dropOpenDraftLocally, getState, subscribe } from "./store";
import { draftSyncSlicesOf, draftSyncWork } from "./draftSyncGate.ts";
import type { ComposeDraft, Conversation, Message } from "./types";

const OPEN_COMPOSE = "compose:open";
const SAVE_DELAY_MS = 1500;
const LEASE_KEY = "z8l.draftSyncLeader.v1";
const LEASE_STALE_MS = 6000;
const LEASE_HEARTBEAT_MS = 2000;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const running = new Set<string>();
const queued = new Set<string>();
/** Thread ids the user cleared. The value is the Gmail message id when we know it. */
const emptiedReplies = new Map<string, string>();
let droppingReply = false;
let started = false;
let adoptTimer: ReturnType<typeof setTimeout> | null = null;
let previousSelectedID: string | null = null;
let composeHadContent = false;
const windowId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}`;
let isLeader = false;

function readLease(): { windowId: string; at: number } | null {
  try {
    const raw = localStorage.getItem(LEASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { windowId?: unknown; at?: unknown };
    if (typeof parsed.windowId !== "string" || typeof parsed.at !== "number") return null;
    return { windowId: parsed.windowId, at: parsed.at };
  } catch {
    return null;
  }
}

/** Claim or renew the single-writer lease. Followers stay silent. */
function claimLease(): boolean {
  const decision = draftSyncLeaseDecision({
    holder: readLease(),
    windowId,
    now: Date.now(),
    staleMs: LEASE_STALE_MS,
  });
  isLeader = decision === "lead";
  if (isLeader) {
    try {
      localStorage.setItem(LEASE_KEY, JSON.stringify({ windowId, at: Date.now() }));
    } catch {
      /* storage unavailable: single window anyway */
    }
  }
  return isLeader;
}

function releaseLease() {
  if (!isLeader) return;
  isLeader = false;
  try {
    if (readLease()?.windowId === windowId) localStorage.removeItem(LEASE_KEY);
  } catch {
    /* ignore */
  }
}

function ensureAccount() {
  const state = getState();
  const email = state.account?.email ?? null;
  // A transient null account during boot/sign-in must not clear draft
  // storage; only a settled signed-out state scopes to nobody.
  if (!email && (state.signingIn || !state.electron)) return;
  setDraftLinkAccount(email);
  setReplyDraftAccount(email);
  setComposeDraftAccount(email);
}

export function startGmailDraftSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  ensureAccount();
  claimLease();
  previousSelectedID = getState().selectedID;
  replyDrafts.subscribeChange((id) => {
    noteReplyEmptied(id);
    if (isLeader) schedule(id);
  });
  // Gate each pass on the slices it reads. This used to run the
  // O(conversations) reply scans on every store emit, including every
  // keystroke in the new-message composer.
  let previousSlices = draftSyncSlicesOf(getState());
  subscribe(() => {
    ensureAccount();
    if (!isLeader) {
      previousSlices = draftSyncSlicesOf(getState());
      previousSelectedID = getState().selectedID;
      return;
    }
    const state = getState();
    const slices = draftSyncSlicesOf(state);
    const work = draftSyncWork(previousSlices, slices);
    previousSlices = slices;
    if (work.compose) watchCompose();
    if (work.unsavedReplies) watchUnsavedReplies();
    const selected = state.selectedID;
    const left = previousSelectedID;
    previousSelectedID = selected;
    if (left && left !== selected) void dropEmptyReplyDraft(left);
    if ((work.adopt || work.selectionChanged) && selected) adoptRemoteReplyDrafts(selected);
    if (!work.adopt) return;
    if (adoptTimer) clearTimeout(adoptTimer);
    adoptTimer = setTimeout(() => {
      adoptTimer = null;
      adoptRemoteReplyDrafts();
    }, 400);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushGmailDraftSync();
  });
  window.addEventListener("pagehide", releaseLease);
  // Lease heartbeat doubles as the cross-window sweep: draft text a pop-out
  // wrote to storage surfaces here even though this window's store never
  // emitted for it.
  setInterval(() => {
    const wasLeader = isLeader;
    claimLease();
    if (!isLeader) return;
    if (!wasLeader) {
      watchCompose();
      watchUnsavedReplies();
      adoptRemoteReplyDrafts();
      return;
    }
    watchCompose();
    watchUnsavedReplies();
  }, LEASE_HEARTBEAT_MS);
}

export function flushGmailDraftSync() {
  if (!isLeader) return;
  const keys = [...timers.keys()];
  for (const key of keys) {
    const timer = timers.get(key);
    if (timer) clearTimeout(timer);
    timers.delete(key);
    void push(key);
  }
}

function noteReplyEmptied(id: string) {
  if (droppingReply || id.startsWith("compose:")) return;
  if (replyBodyShouldSync(replyDrafts.get(id), replyFiles(id).length)) {
    // Typing again: this composer is alive. Id-less tombstones clear; the
    // old Gmail draft's id tombstone stays so it cannot come back.
    if (emptiedReplies.has(id)) clearDraftTombstones(id);
    emptiedReplies.delete(id);
    return;
  }
  if (!emptiedReplies.has(id)) {
    // Delete-to-empty: bump the epoch so a save already in flight discards
    // (and durably deletes) the draft id it returns instead of linking it.
    bumpGmailDraftEpoch(id);
  }
  emptiedReplies.set(id, peekGmailDraftLink(id)?.gmailMessageID ?? "");
}

function replyFiles(id: string) {
  return getState().draftAttachmentsByThread[id] ?? [];
}

function openReplyDrafts(id: string): Message[] {
  return (getState().messages[id] ?? []).filter(
    (message) => message.isDraft && !message.scheduledAt && !message.scheduleId,
  );
}

function cancelScheduled(key: string) {
  const timer = timers.get(key);
  if (timer) clearTimeout(timer);
  timers.delete(key);
  queued.delete(key);
}

/** The user cleared this reply and then opened something else. Delete the Gmail draft now. */
async function dropEmptyReplyDraft(id: string) {
  if (!emptiedReplies.has(id)) return;
  if (replyBodyShouldSync(replyDrafts.get(id), replyFiles(id).length)) return;
  const link = peekGmailDraftLink(id);
  const messageId = link?.gmailMessageID || emptiedReplies.get(id) || "";
  const scheduled = new Set(
    (getState().messages[id] ?? [])
      .filter((message) => message.scheduledAt || message.scheduleId)
      .map((message) => message.gmailMessageID)
      .filter((value): value is string => Boolean(value)),
  );
  if (messageId && scheduled.has(messageId)) {
    emptiedReplies.delete(id);
    return;
  }
  const open = openReplyDrafts(id).filter((message) => !message.gmailMessageID || !scheduled.has(message.gmailMessageID));
  emptiedReplies.delete(id);
  dropOpenDraftLocally(id);
  cancelScheduled(id);
  droppingReply = true;
  try {
    destroyDraftIntent({
      key: id,
      reason: "cleared",
      messages: open,
      messageIDs: messageId ? [messageId] : [],
      clearReplyText: true,
    });
  } finally {
    droppingReply = false;
  }
}

function schedule(key: string, reset = true) {
  if (!isLeader || gmailDraftPaused(key)) return;
  if (!reset && timers.has(key)) return;
  const existing = timers.get(key);
  if (existing) clearTimeout(existing);
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      void push(key);
    }, SAVE_DELAY_MS),
  );
}

function watchCompose() {
  const state = getState();
  if (!showsMail(state) || state.uiPreview) return;
  if (state.composing) {
    const hasContent = composeHasContent(state.compose);
    if (hasContent) {
      if (!composeHadContent) clearDraftTombstones(OPEN_COMPOSE);
      const fingerprint = composeFingerprint(state.compose);
      if (peekGmailDraftLink(OPEN_COMPOSE)?.fingerprint !== fingerprint) schedule(OPEN_COMPOSE, false);
    } else {
      if (composeHadContent) {
        // Compose-new emptied: an in-flight save must not resurrect it.
        bumpGmailDraftEpoch(OPEN_COMPOSE);
      }
      if (peekGmailDraftLink(OPEN_COMPOSE)?.draftId) schedule(OPEN_COMPOSE, false);
    }
    composeHadContent = hasContent;
    return;
  }
  composeHadContent = false;
  if (gmailDraftPaused(OPEN_COMPOSE)) return;
  const open = peekGmailDraftLink(OPEN_COMPOSE);
  rebindOpenCompose();
  if (open?.draftId && peekGmailDraftLink(OPEN_COMPOSE)) schedule(OPEN_COMPOSE, false);
  for (const draft of listComposeDrafts()) {
    const key = `compose:${draft.id}`;
    if (draftTombstoned(key, { draftId: draft.gmailDraftId, gmailMessageID: draft.gmailMessageID })) {
      continue;
    }
    if (!composeHasContent(draft.compose)) {
      schedule(key, false);
      continue;
    }
    const fingerprint = composeFingerprint(draft.compose);
    if (peekGmailDraftLink(key)?.fingerprint === fingerprint && draft.gmailDraftId) continue;
    schedule(key, false);
  }
}

function watchUnsavedReplies() {
  const state = getState();
  if (!showsMail(state) || state.uiPreview) return;
  const byID = new Map(state.conversations.map((item) => [item.id, item]));
  for (const conversation of state.conversations) {
    if (gmailDraftPaused(conversation.id)) continue;
    if (!replyBodyShouldSync(replyDrafts.get(conversation.id), replyFiles(conversation.id).length)) continue;
    const parent = conversation.forkParentID ? byID.get(conversation.forkParentID) : undefined;
    if (!(conversation.gmailThreadID ?? parent?.gmailThreadID)) continue;
    const link = peekGmailDraftLink(conversation.id);
    if (link?.draftId || link?.gmailMessageID) continue;
    schedule(conversation.id, false);
  }
}

function rebindOpenCompose() {
  const link = peekGmailDraftLink(OPEN_COMPOSE);
  if (!link?.draftId) return;
  const parked = listComposeDrafts().find(
    (item) => !item.gmailDraftId && composeFingerprint(item.compose) === link.fingerprint,
  );
  if (!parked) return;
  noteComposeGmailDraft(parked.id, link.draftId, link.gmailMessageID);
  putGmailDraftLink(`compose:${parked.id}`, link);
  forgetGmailDraftLink(OPEN_COMPOSE);
}

/** Recipients a reply push would use, shared so adopt hashes match push hashes. */
function replyAddressing(conversation: Conversation) {
  const state = getState();
  const messages = (state.messages[conversation.id] ?? []).filter((message) => !message.isDraft);
  const customized = Object.hasOwn(state.replyToEmailsByThread, conversation.id);
  const { to, cc } = recipientsForSend({
    participantEmails: conversation.participantEmails,
    selfEmail: state.account?.email ?? "",
    replyToEmails: customized ? state.replyToEmailsByThread[conversation.id] : undefined,
    replyCcEmails: customized ? state.replyCcByThread[conversation.id] : undefined,
    replyMode: "replyAll",
    anchorMessage: customized ? null : anchorMessageForReply(messages, state.account?.email ?? ""),
  });
  return { to, cc, bcc: state.replyBccByThread[conversation.id] ?? [] };
}

function adoptRemoteReplyDrafts(onlyId?: string) {
  if (!isLeader) return;
  const state = getState();
  if (!showsMail(state)) return;
  // Pull the latest keystrokes into the local draft before Gmail can replace it.
  flushComposers();
  const only = onlyId ? state.conversations.find((item) => item.id === onlyId) : undefined;
  const conversations = onlyId ? (only ? [only] : []) : state.conversations;
  for (const conversation of conversations) {
    if (gmailDraftPaused(conversation.id)) continue;
    const messages = state.messages[conversation.id] ?? [];
    const draft = [...messages].reverse().find((message) => message.isDraft && !message.scheduledAt && !message.scheduleId);
    if (!draft?.gmailMessageID) continue;
    const remoteAt = Date.parse(draft.sentAt) || undefined;
    if (
      draftTombstoned(conversation.id, { gmailMessageID: draft.gmailMessageID, remoteAt }) ||
      (emptiedReplies.has(conversation.id) &&
        (!emptiedReplies.get(conversation.id) || emptiedReplies.get(conversation.id) === draft.gmailMessageID))
    ) {
      continue;
    }
    const html = draftEditorHtml(draft);
    const link = peekGmailDraftLink(conversation.id);
    if (!replyBodyShouldSync(html, draft.attachments?.length ?? 0)) {
      // A blank remote draft is clutter, unless it is partial: a snippet
      // body that reads blank must not get the real draft deleted.
      if (remoteDraftIsPartial(draft)) continue;
      destroyDraftIntent({
        key: conversation.id,
        reason: "cleared",
        messages: [draft],
        clearReplyText: false,
      });
      continue;
    }
    const localHtml = replyDrafts.get(conversation.id);
    const localFiles = replyFiles(conversation.id);
    const localEmpty = !replyBodyShouldSync(localHtml, localFiles.length);
    const { to, cc, bcc } = replyAddressing(conversation);
    const parent = state.conversations.find((item) => item.id === conversation.forkParentID);
    const threadId = conversation.gmailThreadID ?? parent?.gmailThreadID ?? "";
    const remoteParts = {
      html,
      to: draft.toEmails?.length ? draft.toEmails : to,
      cc: draft.ccEmails ?? cc,
      bcc,
      subject: conversation.subject,
      files: (draft.attachments ?? []).map((file) => file.filename),
    };
    const localParts = {
      html: localHtml,
      to,
      cc,
      bcc,
      subject: conversation.subject,
      files: localFiles.map((file) => file.filename),
    };
    const remoteHash = draftContentHash(remoteParts);
    const localHash = draftContentHash(localParts);
    const localFingerprint = gmailDraftFingerprint({ ...localParts, threadId });
    const decision = decideDraftMerge({
      baseHash: link?.baseHash ?? "",
      localHash,
      remoteHash,
      localEmpty,
      remotePartial: remoteDraftIsPartial(draft),
      tombstoned: false,
      localUnchangedSincePush: Boolean(link?.fingerprint) && link!.fingerprint === localFingerprint,
    });
    if (decision === "skip-partial" || decision === "skip-tombstone") continue;
    if (decision === "none") {
      // Already in agreement: record the base so the next divergence merges.
      if (link && link.gmailMessageID === draft.gmailMessageID && link.baseHash !== remoteHash) {
        putGmailDraftLink(conversation.id, { ...link, baseHash: remoteHash });
      }
      continue;
    }
    if (decision === "push") {
      schedule(conversation.id, false);
      continue;
    }
    if (decision === "conflict") {
      preserveConflictCopy(conversation, draft, html, remoteHash);
      // Base moves to the remote version we just preserved; the next push
      // writes local over the linked draft with nothing silently lost.
      putGmailDraftLink(conversation.id, {
        draftId: link?.draftId ?? "",
        gmailMessageID: draft.gmailMessageID,
        fingerprint: link?.fingerprint ?? "",
        baseHash: remoteHash,
      });
      schedule(conversation.id, false);
      continue;
    }
    // Adopt: real fingerprint and base, so the next push is a no-op and the
    // next phone edit merges instead of being overwritten.
    putGmailDraftLink(conversation.id, {
      draftId: link?.gmailMessageID === draft.gmailMessageID ? link.draftId : "",
      gmailMessageID: draft.gmailMessageID,
      fingerprint: gmailDraftFingerprint({ ...remoteParts, html, threadId }),
      baseHash: remoteHash,
    });
    setReplyDraft(conversation.id, html);
  }
}

/** Both sides edited: the remote (phone/Gmail) text survives as its own
 *  parked draft, deterministically id'd so repeated adopts don't duplicate. */
function preserveConflictCopy(conversation: Conversation, draft: Message, html: string, remoteHash: string) {
  const id = `local-draft:conflict-${draft.gmailMessageID}-${remoteHash.split(":")[0]}`;
  if (composeDraftById(id)) return;
  const to = draft.toEmails?.length ? draft.toEmails : draft.recipientEmails;
  saveComposeDraft(id, {
    to: to[0] ?? "",
    toEmails: to,
    cc: draft.ccEmails ?? [],
    bcc: [],
    subject: conversation.subject,
    body: html,
    attachments: [],
  });
}

/** The composer stores HTML. A metadata draft is often plain text. */
function draftEditorHtml(draft: Message): string {
  const html = draft.htmlBody?.trim();
  if (html) return html;
  return emailHtmlFromEditor(draft.body || "");
}

async function push(key: string) {
  if (!isLeader) return;
  if (running.has(key)) {
    queued.add(key);
    return;
  }
  if (gmailDraftPaused(key)) return;
  const state = getState();
  const api = desktopAPI();
  if (!api?.upsertGmailDraft || !showsMail(state) || state.uiPreview) {
    noteDraftSaved(key);
    return;
  }
  running.add(key);
  const token = gmailDraftEpoch(key);
  try {
    if (key === OPEN_COMPOSE) await pushOpenCompose(token);
    else if (key.startsWith("compose:")) await pushParkedCompose(key, token);
    else await pushReply(key, token);
  } catch (error) {
    console.warn("[z8l] gmail draft sync", error);
    if (isBlankGmailDraftError(error)) {
      noteDraftSaveIdle(key);
      return;
    }
    noteDraftSaveFailed(key);
    if (!gmailDraftPaused(key) && gmailDraftEpoch(key) === token) {
      const retry = timers.get(key);
      if (retry) clearTimeout(retry);
      timers.set(
        key,
        setTimeout(() => {
          timers.delete(key);
          void push(key);
        }, 20_000),
      );
    }
  } finally {
    running.delete(key);
    if (queued.delete(key) && !gmailDraftPaused(key)) void push(key);
  }
}

async function pushReply(key: string, token: number) {
  const state = getState();
  const html = replyDrafts.get(key);
  const link = peekGmailDraftLink(key);
  const files = state.draftAttachmentsByThread[key] ?? [];
  if (!replyBodyShouldSync(html, files.length)) {
    destroyDraftIntent({ key, reason: "cleared", messages: openReplyDrafts(key) });
    return;
  }
  const conversation = state.conversations.find((item) => item.id === key);
  if (!conversation || !state.account) return;
  const parent = state.conversations.find((item) => item.id === conversation.forkParentID);
  const threadId = conversation.gmailThreadID ?? parent?.gmailThreadID;
  if (!threadId) return;
  const messages = (state.messages[key] ?? []).filter((message) => !message.isDraft);
  const threading = threadingHeaders(messages);
  const { to, cc, bcc } = replyAddressing(conversation);
  const parts = {
    html,
    to,
    cc,
    bcc,
    subject: conversation.subject,
    files: files.map((file) => file.filename),
  };
  const fingerprint = gmailDraftFingerprint({ ...parts, threadId });
  if (link?.remoteGone) {
    const disposition = remoteGoneDisposition({
      remoteGoneFingerprint: link.fingerprint,
      fingerprintNow: fingerprint,
      localEmptyNow: false,
    });
    if (disposition === "stay-gone") {
      noteDraftSaveIdle(key);
      return;
    }
    // New typing after the remote delete: a fresh draft is earned.
    putGmailDraftLink(key, { draftId: "", gmailMessageID: "", fingerprint: "", baseHash: "" });
  } else if (link?.draftId && link.fingerprint === fingerprint) {
    return;
  }
  const draftId = await resolvedDraftId(link);
  const saved = await saveDraft(token, key, {
    draftId,
    threadId,
    kind: "reply",
    to,
    cc,
    bcc,
    subject: conversation.subject,
    text: outgoingPlainText(html),
    html: emailHtmlFromEditor(html) || undefined,
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    attachments: outgoing(files),
    fingerprint,
    baseHash: draftContentHash(parts),
    localEmptyNow: () => !replyBodyShouldSync(replyDrafts.get(key), replyFiles(key).length),
    fingerprintNow: () => {
      const nowParts = { ...parts, html: replyDrafts.get(key) };
      return gmailDraftFingerprint({ ...nowParts, threadId });
    },
  });
  if (!saved) return;
  putGmailDraftLink(key, saved.link);
  noteDraftSaved(key);
  if (saved.resave) schedule(key);
}

async function pushOpenCompose(token: number) {
  const state = getState();
  if (!state.composing || !state.account || !composeHasContent(state.compose)) {
    if (gmailDraftPaused(OPEN_COMPOSE)) return;
    rebindOpenCompose();
    const link = peekGmailDraftLink(OPEN_COMPOSE);
    if (link?.draftId && !listComposeDrafts().some((item) => item.gmailDraftId === link.draftId)) {
      destroyDraftIntent({ key: OPEN_COMPOSE, reason: "cleared" });
    }
    return;
  }
  await saveComposeBody(OPEN_COMPOSE, token, state.compose, undefined);
}

async function pushParkedCompose(key: string, token: number) {
  const id = key.slice("compose:".length);
  const stored = listComposeDrafts().find((item) => item.id === id);
  const state = getState();
  if (!stored || !state.account) {
    destroyDraftIntent({
      key,
      reason: "deleted",
      draftIds: [stored?.gmailDraftId],
      messageIDs: [stored?.gmailMessageID],
    });
    return;
  }
  if (!composeHasContent(stored.compose)) {
    destroyDraftIntent({
      key,
      reason: "cleared",
      draftIds: [stored.gmailDraftId],
      messageIDs: [stored.gmailMessageID],
      forgetComposeId: id,
    });
    dropOpenDraftLocally(id);
    return;
  }
  await saveComposeBody(key, token, stored.compose, stored.gmailDraftId);
}

async function saveComposeBody(key: string, token: number, compose: ComposeDraft, knownDraftId: string | undefined) {
  const state = getState();
  if (!state.account) return;
  const to = uniqueEmails(compose.toEmails?.length ? compose.toEmails : compose.to.trim() ? [compose.to] : []);
  const cc = uniqueEmails(compose.cc ?? []);
  const bcc = uniqueEmails(compose.bcc ?? []);
  const files = compose.attachments ?? [];
  const html = compose.body;
  const parts = {
    html,
    to,
    cc,
    bcc,
    subject: compose.subject.trim(),
    files: files.map((file) => file.filename),
  };
  const fingerprint = composeFingerprint(compose);
  const link = peekGmailDraftLink(key);
  if (link?.remoteGone) {
    if (
      remoteGoneDisposition({
        remoteGoneFingerprint: link.fingerprint,
        fingerprintNow: fingerprint,
        localEmptyNow: false,
      }) === "stay-gone"
    ) {
      noteDraftSaveIdle(key);
      return;
    }
    putGmailDraftLink(key, { draftId: "", gmailMessageID: "", fingerprint: "", baseHash: "" });
  } else if ((knownDraftId || link?.draftId) && link?.fingerprint === fingerprint) {
    return;
  }
  const saved = await saveDraft(token, key, {
    draftId: knownDraftId || link?.draftId || undefined,
    kind: "new",
    to,
    cc,
    bcc,
    subject: compose.subject.trim(),
    text: outgoingPlainText(html),
    html: emailHtmlFromEditor(html) || undefined,
    attachments: outgoing(files),
    fingerprint,
    baseHash: draftContentHash(parts),
    localEmptyNow: () => {
      const now = getState();
      if (key === OPEN_COMPOSE) return !now.composing || !composeHasContent(now.compose);
      const row = listComposeDrafts().find((item) => item.id === key.slice("compose:".length));
      return !row || !composeHasContent(row.compose);
    },
    fingerprintNow: () => {
      const now = getState();
      if (key === OPEN_COMPOSE) return composeFingerprint(now.compose);
      const row = listComposeDrafts().find((item) => item.id === key.slice("compose:".length));
      return row ? composeFingerprint(row.compose) : "";
    },
  });
  if (!saved) return;
  putGmailDraftLink(key, saved.link);
  noteDraftSaved(key);
  if (key.startsWith("compose:") && key !== OPEN_COMPOSE) {
    noteComposeGmailDraft(key.slice("compose:".length), saved.link.draftId, saved.link.gmailMessageID);
  }
  if (saved.resave) schedule(key);
}

async function saveDraft(
  token: number,
  key: string,
  input: {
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
    fingerprint: string;
    baseHash: string;
    localEmptyNow: () => boolean;
    fingerprintNow: () => string;
  },
): Promise<{ link: GmailDraftLink; resave: boolean } | null> {
  const api = desktopAPI();
  if (!api?.upsertGmailDraft) return null;
  let draftId = input.draftId;
  if (!draftId) {
    const messageId = peekGmailDraftLink(key)?.gmailMessageID;
    if (messageId && api.lookupGmailDraftId) draftId = (await api.lookupGmailDraftId(messageId)) ?? undefined;
  }
  if (!gmailPayloadHasUserBody({ text: input.text, html: input.html, attachments: input.attachments })) {
    destroyDraftIntent({ key, reason: "cleared", draftIds: [draftId] });
    return null;
  }
  noteDraftSaving(key);
  let result: { draftId: string; gmailMessageID: string };
  try {
    result = await api.upsertGmailDraft({
      draftId,
      threadId: input.threadId,
      kind: input.kind,
      to: input.to,
      cc: input.cc,
      bcc: input.bcc,
      subject: input.subject,
      text: input.text,
      html: input.html,
      inReplyTo: input.inReplyTo,
      references: input.references,
      attachments: input.attachments,
      signatureTexts: configuredSignatureTexts(),
      fromEmail: preferredFromEmail(),
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("GMAIL_DRAFT_GONE")) {
      // Remote deleted: mark the link gone, keep the local text, and never
      // recreate for this content. New typing earns a fresh draft.
      putGmailDraftLink(key, {
        draftId: "",
        gmailMessageID: "",
        fingerprint: input.fingerprint,
        baseHash: "",
        remoteGone: true,
      });
      noteDraftSaveIdle(key);
      return null;
    }
    throw error;
  }
  const disposition = savedDraftDisposition({
    epochAtStart: token,
    epochNow: gmailDraftEpoch(key),
    paused: gmailDraftPaused(key),
    fingerprintSaved: input.fingerprint,
    fingerprintNow: input.fingerprintNow(),
    localEmptyNow: input.localEmptyNow(),
  });
  if (disposition === "discard") {
    // Sent/cleared/deleted/emptied while this save was in flight. The id
    // Gmail just returned is tombstoned and durably deleted, never linked.
    addDraftTombstone({
      key,
      draftId: result.draftId,
      gmailMessageID: result.gmailMessageID,
      reason: "cleared",
    });
    enqueueDraftDeletes(
      { draftIds: [result.draftId], messageIDs: result.gmailMessageID ? [result.gmailMessageID] : [] },
      "cleared",
    );
    noteDraftSaveIdle(key);
    return null;
  }
  return {
    link: {
      draftId: result.draftId,
      gmailMessageID: result.gmailMessageID,
      fingerprint: input.fingerprint,
      baseHash: input.baseHash,
    },
    resave: disposition === "keep-and-resave",
  };
}

async function resolvedDraftId(link: GmailDraftLink | undefined): Promise<string | undefined> {
  if (link?.draftId) return link.draftId;
  const messageId = link?.gmailMessageID;
  const api = desktopAPI();
  if (!messageId || !api?.lookupGmailDraftId) return undefined;
  return (await api.lookupGmailDraftId(messageId)) ?? undefined;
}

function composeFingerprint(compose: ComposeDraft): string {
  const to = uniqueEmails(compose.toEmails?.length ? compose.toEmails : compose.to.trim() ? [compose.to] : []);
  return gmailDraftFingerprint({
    html: compose.body,
    to,
    cc: uniqueEmails(compose.cc ?? []),
    bcc: uniqueEmails(compose.bcc ?? []),
    subject: compose.subject.trim(),
    threadId: "",
    files: (compose.attachments ?? []).map((file) => file.filename),
  });
}

function composeHasContent(draft: ComposeDraft): boolean {
  return composeBodyShouldSync(draft);
}

function outgoing(files: { filename: string; dataURL?: string; fileURL?: string }[]): SendMailAttachment[] {
  return files
    .filter((file) => file.dataURL || file.fileURL)
    .map((file) => ({ filename: file.filename, dataURL: file.dataURL, fileURL: file.fileURL }));
}

function uniqueEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const email of emails) {
    const key = email.trim().toLowerCase();
    if (!key.includes("@") || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function threadingHeaders(messages: Message[]): { inReplyTo?: string; references?: string } {
  return threadingHeadersFromMessages(messages);
}
