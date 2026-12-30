/**
 * Keep unsent mail on Gmail.
 * A reply stays in that thread's composer and is a Gmail draft on the same thread.
 * A new message is a Gmail draft too. The Drafts list shows it once Gmail sends it back.
 */

import { forgetComposeDraft, noteComposeGmailDraft, listComposeDrafts } from "./composeDrafts";
import { desktopAPI, type SendMailAttachment } from "./desktopApi";
import { configuredSignatureTexts } from "./draftSignatures";
import { composeBodyShouldSync, gmailPayloadHasUserBody, isBlankGmailDraftError, replyBodyShouldSync } from "./draftUserContent";
import { emailHtmlFromEditor, outgoingPlainText } from "./editorSettings";
import {
  bumpGmailDraftEpoch,
  forgetGmailDraftLink,
  gmailDraftEpoch,
  gmailDraftFingerprint,
  gmailDraftPaused,
  pauseGmailDraft,
  peekGmailDraftLink,
  putGmailDraftLink,
  resumeGmailDraft,
  type GmailDraftLink,
} from "./gmailDraftLinks";
import { clearReplyDraftText, replyDrafts, setReplyDraft } from "./replyDrafts";
import { preferredFromEmail } from "./sendAs";
import { threadingHeadersFromMessages } from "./sendFixes";
import { showsMail } from "./signedOut";
import { anchorMessageForReply, recipientsForSend } from "./replyRecipients";
import { noteDraftSaveFailed, noteDraftSaveIdle, noteDraftSaved, noteDraftSaving } from "./draftSaveStatus";
import { flushComposers } from "./composerFlush";
import { dropOpenDraftLocally, getState, subscribe } from "./store";
import { draftSyncSlicesOf, draftSyncWork } from "./draftSyncGate.ts";
import type { ComposeDraft, Message } from "./types";

const OPEN_COMPOSE = "compose:open";
const SAVE_DELAY_MS = 1500;

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const running = new Set<string>();
const queued = new Set<string>();
/** Thread ids the user cleared. The value is the Gmail message id when we know it. */
const emptiedReplies = new Map<string, string>();
/** Gmail message ids we are deleting, so a sync cannot put the text back. */
const droppingReplies = new Map<string, string>();
let droppingReply = false;
let started = false;
let adoptTimer: ReturnType<typeof setTimeout> | null = null;
let previousSelectedID: string | null = null;

export function startGmailDraftSync() {
  if (started || typeof window === "undefined") return;
  started = true;
  previousSelectedID = getState().selectedID;
  replyDrafts.subscribeChange((id) => {
    noteReplyEmptied(id);
    schedule(id);
  });
  // Gate each pass on the slices it reads. This used to run the
  // O(conversations) reply scans on every store emit, including every
  // keystroke in the new-message composer.
  let previousSlices = draftSyncSlicesOf(getState());
  subscribe(() => {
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
}

export function flushGmailDraftSync() {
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
    emptiedReplies.delete(id);
    return;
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
  pauseGmailDraft(id);
  bumpGmailDraftEpoch(id);
  cancelScheduled(id);
  forgetGmailDraftLink(id);
  droppingReply = true;
  try {
    clearReplyDraftText(id);
  } finally {
    droppingReply = false;
  }
  const api = desktopAPI();
  if (open.length === 0 && !link?.draftId) {
    resumeGmailDraft(id);
    return;
  }
  if (messageId) droppingReplies.set(id, messageId);
  const draftId = link?.draftId || "";
  if (draftId) void api?.deleteGmailDraft?.(draftId).catch(() => undefined);
  for (const message of open) void api?.deleteMessage?.(id, message.id);
  resumeGmailDraft(id);
}

function schedule(key: string, reset = true) {
  if (gmailDraftPaused(key)) return;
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
    if (composeHasContent(state.compose)) {
      const fingerprint = composeFingerprint(state.compose);
      if (peekGmailDraftLink(OPEN_COMPOSE)?.fingerprint !== fingerprint) schedule(OPEN_COMPOSE, false);
    } else if (peekGmailDraftLink(OPEN_COMPOSE)?.draftId) {
      schedule(OPEN_COMPOSE, false);
    }
    return;
  }
  if (gmailDraftPaused(OPEN_COMPOSE)) return;
  const open = peekGmailDraftLink(OPEN_COMPOSE);
  rebindOpenCompose();
  if (open?.draftId && peekGmailDraftLink(OPEN_COMPOSE)) schedule(OPEN_COMPOSE, false);
  for (const draft of listComposeDrafts()) {
    const key = `compose:${draft.id}`;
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

function adoptRemoteReplyDrafts(onlyId?: string) {
  const state = getState();
  if (!showsMail(state)) return;
  // Pull the latest keystrokes into the local draft before Gmail can replace it.
  flushComposers();
  const only = onlyId ? state.conversations.find((item) => item.id === onlyId) : undefined;
  const conversations = onlyId ? (only ? [only] : []) : state.conversations;
  for (const conversation of conversations) {
    if (gmailDraftPaused(conversation.id) || replyBodyShouldSync(replyDrafts.get(conversation.id), replyFiles(conversation.id).length)) continue;
    const messages = state.messages[conversation.id] ?? [];
    const blocked = droppingReplies.get(conversation.id);
    if (blocked && !messages.some((message) => message.gmailMessageID === blocked && message.isDraft)) {
      droppingReplies.delete(conversation.id);
    }
    const draft = [...messages].reverse().find((message) => message.isDraft && !message.scheduledAt && !message.scheduleId);
    const cleared = emptiedReplies.get(conversation.id);
    if (draft && (blocked === draft.gmailMessageID || (cleared !== undefined && (!cleared || cleared === draft.gmailMessageID)))) {
      continue;
    }
    if (!draft?.gmailMessageID) continue;
    const html = draftEditorHtml(draft);
    if (!replyBodyShouldSync(html, draft.attachments?.length ?? 0)) {
      const remoteId = peekGmailDraftLink(conversation.id)?.draftId;
      if (remoteId) void desktopAPI()?.deleteGmailDraft?.(remoteId).catch(() => undefined);
      else if (draft.gmailMessageID) {
        void desktopAPI()
          ?.lookupGmailDraftId?.(draft.gmailMessageID)
          .then((draftId) => {
            if (draftId) return desktopAPI()?.deleteGmailDraft?.(draftId);
          })
          .catch(() => undefined);
      }
      continue;
    }
    const link = peekGmailDraftLink(conversation.id);
    if (link?.gmailMessageID === draft.gmailMessageID && link.draftId) continue;
    putGmailDraftLink(conversation.id, {
      draftId: link?.draftId ?? "",
      gmailMessageID: draft.gmailMessageID,
      fingerprint: "",
    });
    setReplyDraft(conversation.id, html);
  }
}

/** The composer stores HTML. A metadata draft is often plain text. */
function draftEditorHtml(draft: Message): string {
  const html = draft.htmlBody?.trim();
  if (html) return html;
  return emailHtmlFromEditor(draft.body || "");
}

async function push(key: string) {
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
        },         20_000),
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
    await discard(link?.draftId);
    if (gmailDraftEpoch(key) === token) forgetGmailDraftLink(key);
    return;
  }
  const conversation = state.conversations.find((item) => item.id === key);
  if (!conversation || !state.account) return;
  const parent = state.conversations.find((item) => item.id === conversation.forkParentID);
  const threadId = conversation.gmailThreadID ?? parent?.gmailThreadID;
  if (!threadId) return;
  const messages = (state.messages[key] ?? []).filter((message) => !message.isDraft);
  const threading = threadingHeaders(messages);
  const customized = Object.hasOwn(state.replyToEmailsByThread, key);
  const { to, cc } = recipientsForSend({
    participantEmails: conversation.participantEmails,
    selfEmail: state.account.email,
    replyToEmails: customized ? state.replyToEmailsByThread[key] : undefined,
    replyCcEmails: customized ? state.replyCcByThread[key] : undefined,
    replyMode: "replyAll",
    anchorMessage: customized ? null : anchorMessageForReply(messages, state.account.email),
  });
  const bcc = state.replyBccByThread[key] ?? [];
  const fingerprint = gmailDraftFingerprint({
    html,
    to,
    cc,
    bcc,
    subject: conversation.subject,
    threadId,
    files: files.map((file) => file.filename),
  });
  if (link?.draftId && link.fingerprint === fingerprint) return;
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
  });
  if (!saved) return;
  putGmailDraftLink(key, saved);
  noteDraftSaved(key);
}

async function pushOpenCompose(token: number) {
  const state = getState();
  if (!state.composing || !state.account || !composeHasContent(state.compose)) {
    if (gmailDraftPaused(OPEN_COMPOSE)) return;
    rebindOpenCompose();
    const link = peekGmailDraftLink(OPEN_COMPOSE);
    if (link?.draftId && !listComposeDrafts().some((item) => item.gmailDraftId === link.draftId)) {
      await discard(link.draftId);
      if (gmailDraftEpoch(OPEN_COMPOSE) === token) forgetGmailDraftLink(OPEN_COMPOSE);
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
    const link = peekGmailDraftLink(key);
    await discard(link?.draftId ?? stored?.gmailDraftId);
    if (gmailDraftEpoch(key) === token) forgetGmailDraftLink(key);
    return;
  }
  if (!composeHasContent(stored.compose)) {
    await discard(stored.gmailDraftId ?? peekGmailDraftLink(key)?.draftId);
    forgetComposeDraft(id);
    dropOpenDraftLocally(id);
    if (gmailDraftEpoch(key) === token) forgetGmailDraftLink(key);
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
  const fingerprint = composeFingerprint(compose);
  const link = peekGmailDraftLink(key);
  if ((knownDraftId || link?.draftId) && link?.fingerprint === fingerprint) return;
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
  });
  if (!saved) return;
  putGmailDraftLink(key, saved);
  noteDraftSaved(key);
  if (key.startsWith("compose:") && key !== OPEN_COMPOSE) {
    noteComposeGmailDraft(key.slice("compose:".length), saved.draftId, saved.gmailMessageID);
  }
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
  },
): Promise<GmailDraftLink | null> {
  const api = desktopAPI();
  if (!api?.upsertGmailDraft) return null;
  let draftId = input.draftId;
  if (!draftId) {
    const messageId = peekGmailDraftLink(key)?.gmailMessageID;
    if (messageId && api.lookupGmailDraftId) draftId = (await api.lookupGmailDraftId(messageId)) ?? undefined;
  }
  if (!gmailPayloadHasUserBody({ text: input.text, html: input.html, attachments: input.attachments })) {
    await discard(draftId);
    return null;
  }
  noteDraftSaving(key);
  const result = await api.upsertGmailDraft({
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
  if (gmailDraftPaused(key) || gmailDraftEpoch(key) !== token) {
    await discard(result.draftId);
    noteDraftSaveIdle(key);
    return null;
  }
  return { draftId: result.draftId, gmailMessageID: result.gmailMessageID, fingerprint: input.fingerprint };
}

async function resolvedDraftId(link: GmailDraftLink | undefined): Promise<string | undefined> {
  if (link?.draftId) return link.draftId;
  const messageId = link?.gmailMessageID;
  const api = desktopAPI();
  if (!messageId || !api?.lookupGmailDraftId) return undefined;
  return (await api.lookupGmailDraftId(messageId)) ?? undefined;
}

async function discard(draftId: string | undefined) {
  const id = draftId?.trim();
  if (!id) return;
  await desktopAPI()?.deleteGmailDraft?.(id).catch(() => undefined);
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
