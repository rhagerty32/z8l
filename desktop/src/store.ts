import { startTransition, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { startupMark, startupMeasure } from "./startupMarks.ts";
import { authErrorAfterCancel } from "./syncError";
import { forwardChildrenByParent } from "./forwardChildren.ts";
import { forwardSendAttachments } from "./forwardAttachments";
import { forwardChildSortTimes } from "./forwardUnreadSort.ts";
import { retainForwardNav } from "./forwardOpenRequest";
import { createKeyedMemo, createLastValueMemo, sameInputs, type MemoInputs } from "./memoInputs.ts";
import { createSelectorReader, holdShellPickEqual, shallowEqual } from "./selectorSnapshot.ts";
import { flushSync } from "react-dom";
import { isSignedOut, showsMail } from "./signedOut";
import { localInboxFromSnapshot } from "./coldStart";
import { preferredFromEmail } from "./sendAs";
import {
  attachmentsExceedGmailLimit,
  attachmentsFromSendPayload,
  claimSendOnce,
  queuedSendRecovery,
  reviewedRecipientLanes,
  sameAttachmentSnapshot,
  stampPreferredFrom,
  threadingHeadersFromMessages,
} from "./sendFixes";
import { SEND_CHECK_MS, SEND_UNDO_MS } from "./sendMotion";
import { sendLog } from "./sendLog";
import { buildThreadEml, buildThreadPrintHtml, exportFilename } from "./threadExport";
import { clearReplyReminder, setReplyReminder, takeDueReplyReminders } from "./remindIfNoReply";
import { desktopAPI, type Bootstrap, type DesktopAPI, type BootstrapFlags, type GoogleProfile, type MailDelta, type ScheduleMailPayload, type SearchMailResult, type QueuedSendRecord, type SendMailPayload, type SendResultEvent, type SyncHealth, type SyncPart, type WriteFailure, type WriteFailureOp } from "./desktopApi";
import { profileEnabled, profileGmailSwitch, profileNote } from "./profile";
import { track } from "./analytics";
import { applyDockBadge, beginSearchResultsLayout, endSearchResultsLayout, getAppPrefs, isThreadMuted, patchAppPrefs, setThreadMuted, subscribeAppPrefs } from "./appPrefs";
import { readLayoutMode } from "./verticalLayout";
import { noteThreadOpened } from "./replyFocus";
import { OtpAutoArchiveScheduler } from "./otpAutoArchive.ts";
import { noteOpenedThread } from "./viewHistory";
import { requestSettingsTarget, resolveSettingsTarget, settingsFindId } from "./settingsKeyboard";
import { messagesForList } from "./conversationFace";
import { conversationTitle, snippet } from "./format";
import {
  absorbPreviewReplies,
  activeReviewedSends,
  beginReviewEdit,
  cancelledNote,
  composerReview,
  computeSendAt,
  concernMailto,
  defaultGroup,
  finishReviewEdit,
  groupsFor,
  LAST_REVIEWER_NOTICE,
  listReviewedSends,
  openReviewEditPrompt,
  patchReviewedSend,
  previewSubject,
  quietMoveOffer,
  removeReviewedSend,
  resolveReviewers,
  reviewIdempotencyKey,
  reviewSession,
  saveReviewGroup,
  settingsFor,
  setComposerReview,
  setReviewNotice,
  updatedNote,
  upsertReviewedSend,
  type ReviewedSend,
  isPreviewReplySubject,
  locateReviewedDraft,
  repointReviewedSends,
  reviewBusy,
  setReviewBusy,
} from "./reviewWindow";
import { createReviewActions } from "./reviewActions";
import { missingGoogleClientMessage } from "./oauthSetupCopy";
import { popThreadQuery } from "./popThread";
import { onPinnedThreadsChanged, pinnedListFor, reconcilePins, recordPinChange, seedPinnedList } from "./pinnedThreads";
import { NotificationOpenQueue } from "./notificationOpen";
import { mailMatches, uuidSearchConversationIDs, uuidSearchQuery } from "./mailSearch";
import { bubblesPreview, filesPreview, invitesPreview, isUiPreviewEnv, mailSearchPreview, smartCardsPreview, spacesPreview } from "./uiPreview";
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
  ACCOUNT_SCOPED_LABEL_KEYS,
  colorsEqual,
  gmailLabelCatalogsEqual,
  loadConversationLabels,
  loadGmailLabels,
  loadLabelHotkeys,
  mergeRemoteUserLabels,
  newLocalLabelID,
  normalizeLabelColor,
  normalizeLabelName,
  pruneLabelHotkeys,
  pruneLabelOrder,
  prunePendingLabelEdits,
  type PendingLabelEdit,
  overlayConversationLabels,
  remapLabelIDs,
  remapStoredConversationLabels,
  saveConversationLabels,
  saveGmailLabels,
  cacheLabelHotkeys,
  saveLabelHotkeys,
  sortLabels,
} from "./labelStorage";
import { forkBranchState, forkNavDirection, isForkNavigation, unforkState } from "./fork";
import { loadLockedNames, saveLockedName } from "./lockedNames";
import { ingestMailDelta, ingestMailSnapshot, resetMailNotifications } from "./mailNotifications";
import {
  ejectPane,
  isMultiLayout,
  layoutHasID,
  placePane,
  replaceFocused,
  retainLayout,
  type PlaceZone,
  type ThreadLayout,
} from "./threadLayout";
import type { BranchRun } from "./timeline";
import { bindingsEqual, type ShortcutBinding } from "./shortcuts";
import { initialsFrom, selfEmailSet } from "./person";
import { belongsInSentBox } from "./sentList.ts";
import { applyContactOverrides, subscribeContactOverrides, syncContactOverridesWithDisk } from "./contactOverrides";
import { syncContactNotesWithDisk } from "./contactNotes";
import { cutAtQuote } from "./signatureQuote";
import { applyingProfile, parseProfile } from "./personProfile";
import { signForSend } from "./signatureStore";
import { hubspotSendBcc } from "./hubspotStore";
import { getGoHighLevel } from "./gohighlevelStore";
import { partitionRecipientLanes, visibleHubSpotLogRecipients } from "./sendRecipients";
import { takeHubSpotAssociations, setHubSpotAssociations } from "./hubspotAssociations";
import { noteComposerSendFailure } from "./composerNotice";
import { composeBodyShouldSync } from "./draftUserContent";
import { editorCanSend, editorPlainText, outgoingPlainText } from "./editorSettings";
import {
  composeDraftById,
  composeDraftRecord,
  forgetComposeDraft,
  isComposeDraftId,
  noteComposeGmailDraft,
  OPEN_COMPOSE_LOCAL_ID,
  overlayComposeDrafts,
  saveComposeDraft,
  setComposeDraftAccount,
} from "./composeDrafts";
import { looksLikeHtml } from "./emailHtml";
import { outgoingReplyBodies } from "./replyQuote";
import { pendingLabelIDs, type SlashLabel } from "./slashCommands";
import { anchorMessageForReply, recipientsForSend, replyAllFromMessage, replyFromMessage } from "./replyRecipients";
import {
  clearWaitingDismiss,
  dismissWaiting,
  subscribeWaitingDismiss,
  waitingStatus,
  type WaitingContext,
  type WaitingStatus,
} from "./waiting";
import { defaultInboxNav, resolveNav, z8lBucketFor } from "./inboxSort";
import { compareImportantInbox, usesImportantInboxSort } from "./inboxImportant";
import { canonicalLabelName, missingAncestorNames, renameCascade } from "./labelTree";
import { foldedInboxTabs, inboxHoldsConversation, inboxHoldsTab, inboxPrefixKey, isInboxPrefixKey } from "./hiddenNotice.ts";
import { listPrefixKey } from "./olderMail";
import { readClearOnSelect, readClearsOnNav } from "./unreadAdvance";
import { applyRemoteUnreadCount, dismissThreadAcrossDevices } from "./notificationDismiss";
import { followSyncFocus, selectedIdAfterSync, syncMovedOpenThreadOffList } from "./syncSelection";
import { deltaNeedsFullApply as deltaNeedsFullApplyRule } from "./deltaApply";
import {
  collectSelfEmails,
  dropCoveredLocalSend,
  overlayPendingSends as overlayPendingSendMail,
  queuedIDForMessage,
} from "./pendingSendOverlay";
import { remoteInboxUnread, remoteNavCount, type LabelCounts } from "./sidebarCounts";
import {
  findTodoLabel,
  inTodoList,
  isSystemLabel,
  resolveTodoLabelId,
  TODO_GMAIL_LABEL_NAME,
  applyHeldLabelRemoves,
  todoOpenCount,
  todoRemoteCount,
} from "./todo";
import { applyModifiedSend, nextUnreadThreadId, type ModifiedSendFollowUp } from "./modifiedSend";
import { autoRemoveTodoOnSend, restoreTodoAfterUnsend } from "./todoStore";
import {
  clearSnoozeUntil,
  dismissSnoozeUnread,
  getResurfacedAt,
  getSnoozedUntil,
  holdsResurfaceUnread,
  isSnoozed,
  listActiveSnoozes,
  setSnoozeUntil,
  startSnoozeWatch,
  subscribeSnoozes,
  takeDueSnoozes,
} from "./snooze";
import {
  clearPendingScheduleKey,
  conversationHasScheduled,
  conversationIsOnlyScheduled,
  listScheduledSends,
  patchScheduledSend,
  pendingScheduleKey,
  removeScheduledSend,
  scheduleSnippet,
  scheduledFailureFromRecord,
  scheduledSendForMessage,
  soonestScheduledAt,
  upsertScheduledSend,
} from "./scheduledSends";
import { dismissActionToast, pushActionToast, updateActionToast } from "./actionToast";
import { recordSuccessfulSend } from "./githubStarPrompt.ts";
import { mergeMailDelta, type RawMailbox } from "./mailDelta";
import { createHoverPrefetcher, createPrefetcher, createVisiblePrefetcher } from "./prefetch";
import { blocksThreadPane, threadNeedsWarm } from "./threadWarm";
import {
  ingestThreadBodies,
  messagesForOpenThread,
  protectThreadBodies,
  rememberThreadBody,
  threadBodyCached,
  threadBodyReady,
} from "./threadBodyCache";
import { writeFailureToast } from "./writeFailure";
import {
  focusListRow,
  focusedListConversationId,
  getThreadMultiSelect,
  listPaneHasFocus,
  setThreadMultiSelect,
  type ThreadMultiSelect,
} from "./threadMultiSelect";
import {
  clearDraftTombstones,
  forgetGmailDraftLink,
  peekGmailDraftLink,
  putGmailDraftLink,
  resumeGmailDraft,
  setDraftLinkAccount,
} from "./gmailDraftLinks";
import { beginDraftSend, destroyDraftIntent, finishDraftSend } from "./destroyDraftIntent";
import { captureDraftCandidates } from "./draftMerge";
import {
  clearReplyDraftText,
  getReplyDraft,
  setReplyDraft,
  setReplyDraftAccount,
  setReplyDraftIfUnchanged,
} from "./replyDrafts";
import { driveReaders } from "./driveDrop";
import { scheduleDriveShareSync } from "./driveUpload";
import { createUndoStack, mergeUndoEntries, type UndoEntry } from "./undoStack";
import { localFirstIds, mergeAfter } from "./localSearch/remoteMerge.ts";
import { claimLegacyStorage, localStateAccount, scopedStorageKey, setLocalStateAccount } from "./localStateAccount.ts";

export type SettingsSection =
  | "general"
  | "compose"
  | "accounts"
  | "stats"
  | "theme"
  | "shortcuts"
  | "filters"
  | "integrations"
  | "review"
  | "sidebar"
  | "threadlist"
  | "reading"
  | "devices"
  | "labs";

/** Pre-reorganization section ids (deep links, view history) land on their new home. */
const LEGACY_SETTINGS_SECTIONS: Record<string, SettingsSection> = {
  team: "reading",
  threads: "reading",
  signature: "compose",
  slash: "compose",
  appearance: "theme",
  plugins: "integrations",
  labels: "sidebar",
};

const SETTINGS_SECTIONS = new Set<string>([
  "general",
  "compose",
  "accounts",
  "stats",
  "theme",
  "shortcuts",
  "filters",
  "integrations",
  "review",
  "sidebar",
  "threadlist",
  "reading",
  "devices",
  "labs",
]);

export function resolveSettingsSection(section: string): SettingsSection {
  if (SETTINGS_SECTIONS.has(section)) return section as SettingsSection;
  return LEGACY_SETTINGS_SECTIONS[section] ?? "general";
}

/**
 * The drill-in page inside a Settings section (a plugin detail, a Labs
 * experiment, …), encoded with its section so a stale value from another
 * section reads as that section's root. View history records it, so mouse
 * back from a plugin detail returns to the Plugins list, not the section
 * visited before Plugins.
 */
export function encodeSettingsSubpage(section: SettingsSection, page: string | null): string | null {
  return page ? `${section}\t${page}` : null;
}

export function decodeSettingsSubpage(value: string | null, section: SettingsSection): string | null {
  const prefix = `${section}\t`;
  return value?.startsWith(prefix) ? value.slice(prefix.length) || null : null;
}

export type AppState = {
  account: Account | null;
  people: Record<string, Person>;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  nav: Nav;
  selectedID: string | null;
  threadLayout: ThreadLayout | null;
  search: string;
  /** Threads Gmail returned for `search`. Local matching cannot see the rest of the mailbox. */
  remoteSearch: RemoteSearch | null;
  composing: boolean;
  /** Thread to restore when the new-message composer closes. */
  composeReturnId: string | null;
  compose: ComposeDraft;
  draftAttachmentsByThread: Record<string, Attachment[]>;
  pendingLabelsByThread: Record<string, SlashLabel[]>;
  replyToEmailsByThread: Record<string, string[]>;
  replyCcByThread: Record<string, string[]>;
  replyBccByThread: Record<string, string[]>;
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  /** Drill-in page within the section, encoded by encodeSettingsSubpage. */
  settingsSubpage: string | null;
  /** A Space is open: it replaces the thread list and reader. The spaces themselves are a sidebar folder. */
  spacesOpen: boolean;
  /** HubSpot page open: it replaces the thread list and reader, like Spaces. */
  hubspotOpen: boolean;
  /** GoHighLevel page open: replaces thread list and reader, like HubSpot. */
  gohighlevelOpen: boolean;
  /** Contact page open for this address: it replaces the thread pane, list stays. Null when closed. */
  contactPageEmail: string | null;
  uiPreview: boolean;
  oauthConfigured: boolean;
  scheduleConfigured: boolean;
  electron: boolean;
  google: GoogleProfile | null;
  signingIn: boolean;
  authError: string | null;
  syncFraction: number;
  syncLabel: string;
  /** Last completed sync's outcome, for the stale/offline pulse segment. */
  syncHealth: SyncHealth;
  lastSyncedAt: number | null;
  /** A mail sync is running, including a silent background poll. */
  mailSyncing: boolean;
  firstSync: boolean;
  /** Unread threads in the whole account, excluding spam and trash. Null before Gmail has answered. */
  accountUnread: number | null;
  /** Gmail's thread counts for sidebar labels. Null before the first fetch. */
  labelCounts: LabelCounts | null;
  /** Gmail thread ids already walked, newest first. A list with a prefix hides anything past it. */
  listPrefixes: Record<string, string[]>;
  /** Background fill of the list on screen. Null when it is not running. */
  listFill: {
    have: number;
    goal: number;
    saved?: number;
    list?: string;
    cap?: number | null;
    until?: number | null;
    oldest?: number | null;
  } | null;
  draftReplyAvailable: boolean;
  draftReplyHelp: string;
  gmailLabels: GmailLabel[];
  labelHotkeys: Record<string, ShortcutBinding>;
  queuedSendIDs: string[];
  /** Sends still inside the undo window. Unsend stays available for these. */
  undoSendIDs: string[];
  /** Sends whose undo window ended and whose Gmail request is in flight. */
  sendingSendIDs: string[];
  /** Deadline for each in-flight send, keyed by optimistic message id. */
  queuedSendUntil: Record<string, number>;
  /** Sends that just reached Gmail. The bubble shows a short check. */
  justSentSendIDs: string[];
  /** Composer keys whose send is still being written to the durable queue. */
  queueingSendKeys: string[];
  /** Offline/undo send queue status for the sidebar indicator. */
  sendQueue: { queued: number; sending: number; failed: number };
  /** Conversation ids whose schedule request is still in flight. `"new"` is compose. */
  schedulingIDs: string[];
  /** Bumps when a scheduled send fails so the thread can relabel the bubble. */
  scheduleEpoch: number;
  /** Thread that stays in To do until selection moves on after auto-remove on reply. */
  todoLingerId: string | null;
};

/** What the sidebar counts and unread badges are computed from. */
export type CountState = Pick<AppState, "conversations" | "messages" | "account" | "google">;

/** Everything `listedConversations` reads. */
export type RemoteSearch = {
  query: string;
  ids: string[];
  loading: boolean;
  exhausted: boolean;
  error: string | null;
};

export type ListState = CountState & Pick<AppState, "people" | "gmailLabels" | "nav" | "search" | "remoteSearch" | "listPrefixes">;

function composeHasContent(draft: ComposeDraft): boolean {
  return composeBodyShouldSync(draft);
}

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
  nav: defaultInboxNav(getAppPrefs().inboxSortMode),
  selectedID: null,
  threadLayout: null,
  search: "",
  remoteSearch: null,
  composing: false,
  composeReturnId: null,
  compose: emptyCompose,
  draftAttachmentsByThread: {},
  pendingLabelsByThread: {},
  replyToEmailsByThread: {},
  replyCcByThread: {},
  replyBccByThread: {},
  settingsOpen: false,
  settingsSection: "general",
  settingsSubpage: null,
  spacesOpen: false,
  hubspotOpen: false,
  gohighlevelOpen: false,
  contactPageEmail: null,
  uiPreview: false,
  oauthConfigured: false,
  scheduleConfigured: false,
  electron: false,
  google: null,
  signingIn: false,
  authError: null,
  syncFraction: 0,
  syncLabel: "",
  syncHealth: { status: "unknown", consecutiveFailures: 0, lastFailureAt: null },
  lastSyncedAt: null,
  mailSyncing: false,
  firstSync: false,
  accountUnread: null,
  labelCounts: null,
  listPrefixes: {},
  listFill: null,
  draftReplyAvailable: false,
  draftReplyHelp: "Draft a reply with Apple Intelligence",
  gmailLabels: loadGmailLabels(),
  labelHotkeys: loadLabelHotkeys(),
  queuedSendIDs: [],
  undoSendIDs: [],
  sendingSendIDs: [],
  queuedSendUntil: {},
  justSentSendIDs: [],
  queueingSendKeys: [],
  sendQueue: { queued: 0, sending: 0, failed: 0 },
  schedulingIDs: [],
  scheduleEpoch: 0,
  todoLingerId: null,
};

const listeners = new Set<() => void>();
const pendingSends = new Map<string, { kind: "reply" | "new"; messageID: string }>();
const queuedSends = new Map<string, QueuedSend>();
/** Drafts whose send is being persisted; a second send press must not queue a duplicate. */
const queueingSends = new Set<string>();
const mailboxUndo = createUndoStack();
const justSentSends = new Set<string>();
const justSentTimers = new Map<string, ReturnType<typeof setTimeout>>();
let undoPhaseTimer: ReturnType<typeof setTimeout> | null = null;
let skipMailboxUndo = false;
let actionSeq = 0;
let batchDepth = 0;

type SelectionSnap = {
  selectedID: string | null;
  multi: ThreadMultiSelect;
  listFocused: boolean;
  focusedId: string | null;
};

let batch: { snap: SelectionSnap; entries: UndoEntry[] } | null = null;

function captureSelection(): SelectionSnap {
  const multi = getThreadMultiSelect();
  return {
    selectedID: state.selectedID,
    multi: { ids: [...multi.ids], anchor: multi.anchor },
    listFocused: listPaneHasFocus(),
    focusedId: focusedListConversationId(state.selectedID),
  };
}

function restoreSelection(snap: SelectionSnap) {
  const known = new Set(state.conversations.map((conversation) => conversation.id));
  const ids = snap.multi.ids.filter((id) => known.has(id));
  const anchor = snap.multi.anchor && ids.includes(snap.multi.anchor) ? snap.multi.anchor : (ids.at(-1) ?? null);
  setThreadMultiSelect(ids.length === 0 ? { ids: [], anchor: null } : { ids, anchor });
  if (snap.selectedID && known.has(snap.selectedID) && snap.selectedID !== state.selectedID) {
    actions().selectConversation(snap.selectedID);
  }
  if (!snap.listFocused) return;
  const focusId = snap.focusedId && known.has(snap.focusedId) ? snap.focusedId : snap.selectedID;
  focusListRow(focusId);
}

function commitUndo(entry: UndoEntry, snap: SelectionSnap | null): string {
  const toastId = `action-${++actionSeq}`;
  const count = entry.count ?? 1;
  const wrapped: UndoEntry = {
    ...entry,
    toastId,
    count,
    undo: () => {
      entry.undo();
      if (snap) restoreSelection(snap);
    },
  };
  mailboxUndo.push(wrapped);
  if (!entry.silent) {
    pushActionToast({
      id: toastId,
      verb: entry.label,
      count,
      undoable: true,
      ttlMs: entry.ttlMs,
      progress: entry.toastProgress,
      progressMs: entry.toastProgressMs,
    });
  }
  return toastId;
}

function recordMailboxUndo(entry: UndoEntry, snap: SelectionSnap | null): string | undefined {
  if (skipMailboxUndo) return undefined;
  if (batchDepth > 0 && batch) {
    batch.entries.push(entry);
    return undefined;
  }
  return commitUndo(entry, snap);
}

/** Group the undo entries recorded inside `fn` into one toast and one ⌘Z step. */
export function beginMailboxAction() {
  if (batchDepth === 0) batch = { snap: captureSelection(), entries: [] };
  batchDepth += 1;
}

export function endMailboxAction() {
  if (batchDepth === 0) return;
  batchDepth -= 1;
  if (batchDepth > 0) return;
  const current = batch;
  batch = null;
  if (!current || current.entries.length === 0) return;
  const merged = mergeUndoEntries(current.entries);
  if (!merged) return;
  commitUndo(merged, current.snap);
}

function forgetMailboxUndo(key: string) {
  if (skipMailboxUndo) return;
  for (const entry of mailboxUndo.drop(key)) {
    if (entry.toastId) dismissActionToast(entry.toastId);
  }
}

type QueuedSend = {
  messageID: string;
  conversationID: string;
  createdConversation: boolean;
  /** Legacy renderer timer; null when the main process owns the deadline. */
  timer: ReturnType<typeof setTimeout> | null;
  /** Epoch ms when Unsend expires and the Gmail request starts. */
  undoUntil: number;
  /** Durable in the main-process outbox (survives quit/crash). */
  durable: boolean;
  offlineToasted?: boolean;
  flush: () => void;
  restore: () => void;
  onSuccess?: (conversationID: string) => void;
  onFail?: () => void;
};

let failedSendCount = 0;

function sameIDs(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function syncQueueingSendKeys() {
  const queueingSendKeys = [...queueingSends];
  if (sameIDs(queueingSendKeys, state.queueingSendKeys)) return;
  set({ queueingSendKeys });
}

function beginQueueing(key: string) {
  queueingSends.add(key);
  syncQueueingSendKeys();
}

function endQueueing(key: string) {
  queueingSends.delete(key);
  syncQueueingSendKeys();
}

function noteJustSent(messageID: string) {
  justSentSends.add(messageID);
  const previous = justSentTimers.get(messageID);
  if (previous) clearTimeout(previous);
  justSentTimers.set(
    messageID,
    setTimeout(() => {
      justSentTimers.delete(messageID);
      justSentSends.delete(messageID);
      syncQueuedSendIDs();
    }, SEND_CHECK_MS),
  );
  syncQueuedSendIDs();
}

function armUndoPhaseTimer() {
  if (undoPhaseTimer) {
    clearTimeout(undoPhaseTimer);
    undoPhaseTimer = null;
  }
  const now = Date.now();
  let next = Infinity;
  for (const job of queuedSends.values()) {
    if (job.undoUntil > now) next = Math.min(next, job.undoUntil);
  }
  if (!Number.isFinite(next)) return;
  undoPhaseTimer = setTimeout(() => {
    undoPhaseTimer = null;
    syncQueuedSendIDs();
  }, Math.max(0, next - Date.now()) + 16);
}

function syncSendQueue() {
  const now = Date.now();
  let queued = 0;
  let sending = pendingSends.size;
  for (const job of queuedSends.values()) {
    if (now < job.undoUntil) queued += 1;
    else sending += 1;
  }
  const next = { queued, sending, failed: failedSendCount };
  const prev = state.sendQueue;
  if (prev.queued === next.queued && prev.sending === next.sending && prev.failed === next.failed) return;
  set({ sendQueue: next });
}

function syncQueuedSendIDs() {
  const now = Date.now();
  const queuedSendIDs = [...queuedSends.keys()];
  const undoSendIDs: string[] = [];
  const sendingSendIDs: string[] = [];
  const queuedSendUntil: Record<string, number> = {};
  for (const job of queuedSends.values()) {
    queuedSendUntil[job.messageID] = job.undoUntil;
    if (now < job.undoUntil) undoSendIDs.push(job.messageID);
    else sendingSendIDs.push(job.messageID);
  }
  for (const pending of pendingSends.values()) {
    if (!sendingSendIDs.includes(pending.messageID)) sendingSendIDs.push(pending.messageID);
  }
  const justSentSendIDs = [...justSentSends];
  const sameUntil =
    Object.keys(queuedSendUntil).length === Object.keys(state.queuedSendUntil).length &&
    Object.entries(queuedSendUntil).every(([id, until]) => state.queuedSendUntil[id] === until);
  if (
    sameIDs(queuedSendIDs, state.queuedSendIDs) &&
    sameIDs(undoSendIDs, state.undoSendIDs) &&
    sameIDs(sendingSendIDs, state.sendingSendIDs) &&
    sameIDs(justSentSendIDs, state.justSentSendIDs) &&
    sameUntil
  ) {
    armUndoPhaseTimer();
    syncSendQueue();
    return;
  }
  set({ queuedSendIDs, undoSendIDs, sendingSendIDs, queuedSendUntil, justSentSendIDs });
  armUndoPhaseTimer();
  syncSendQueue();
}

/**
 * Queue an undo-send. With the desktop API the payload is persisted in the
 * main process first and this resolves true only once durable — callers
 * clear the draft and show the optimistic message after that, never before,
 * so quit/crash in the undo window cannot lose both. Without it (web /
 * preview) the old renderer timer runs. False means nothing was queued and
 * the draft must stay exactly as it is.
 */
async function enqueueSend(
  job: Omit<QueuedSend, "timer" | "durable" | "undoUntil"> & { payload: SendMailPayload },
): Promise<boolean> {
  // A second enqueue for the same message must not replace the live job
  // (legacy path: the first timer would flush the replacement early;
  // durable path: the main process rejects it, but only after an IPC hop).
  if (queuedSends.has(job.messageID)) return false;
  const api = desktopAPI();
  if (showsMail(state) && api?.queueSend) {
    sendLog("renderer.enqueue.start", { id: job.messageID });
    let deadline: number;
    try {
      ({ deadline } = await api.queueSend(stampSend(job.payload), SEND_UNDO_MS));
    } catch (error) {
      console.warn("[z8l] could not queue send durably", error);
      sendLog("renderer.enqueue.failed", { id: job.messageID });
      pushActionToast({
        verb: "Couldn't queue that send — your draft is untouched",
        undoable: false,
        tone: "error",
      });
      return false;
    }
    // The main process owns the deadline, counted from when it persisted
    // the record. Using Date.now() + SEND_UNDO_MS here would show the
    // undo affordance (hairline, Unsend) for the IPC+persist
    // latency longer than unsend actually works.
    queuedSends.set(job.messageID, { ...job, timer: null, durable: true, undoUntil: deadline });
    syncQueuedSendIDs();
    sendLog("renderer.enqueue.durable", { id: job.messageID, deadline });
    return true;
  }
  const timer = setTimeout(() => {
    const current = queuedSends.get(job.messageID);
    if (!current) return;
    queuedSends.delete(job.messageID);
    syncQueuedSendIDs();
    forgetMailboxUndo(`send:${job.messageID}`);
    current.flush();
  }, SEND_UNDO_MS);
  queuedSends.set(job.messageID, { ...job, timer, durable: false, undoUntil: Date.now() + SEND_UNDO_MS });
  syncQueuedSendIDs();
  return true;
}

/**
 * Terminal results that arrived before their job was (re-)adopted — e.g. a
 * recovered send that landed while recoverQueuedSends was listing the
 * queue. Without this, recovery would adopt a job from the stale list and
 * it would sit in the sending phase forever. Capped; ids are uuids.
 */
const terminalSendResults = new Map<string, SendResultEvent>();
/** Failed records whose draft was already restored this session. */
const restoredFailedSendIDs = new Set<string>();

/** Main-process outcome of a durable queued send. */
function handleSendResult(event: SendResultEvent) {
  sendLog("renderer.result", { id: event.id, status: event.status, deadline: event.deadline });
  const job = queuedSends.get(event.id);
  if (event.status === "offline") {
    if (job) {
      // Still queued in the main process and still unsendable until the
      // retry fires: move undoUntil to the retry deadline so the UI goes
      // back to the blue Unsend/Send now bar instead of spinning on Sending
      // for the whole outage.
      if (event.deadline) job.undoUntil = event.deadline;
      syncQueuedSendIDs();
      if (!job.offlineToasted) {
        job.offlineToasted = true;
        pushActionToast({
          verb: "You're offline — this will send when you reconnect",
          undoable: false,
        });
      }
    }
    return;
  }
  if (!job) {
    // Queued before a reload, or recovery has not adopted it yet; remember
    // the outcome so recovery does not adopt a settled send.
    terminalSendResults.set(event.id, event);
    if (terminalSendResults.size > 50) {
      const oldest = terminalSendResults.keys().next().value;
      if (oldest) terminalSendResults.delete(oldest);
    }
    return;
  }
  queuedSends.delete(event.id);
  if (event.status === "failed") {
    // Persistent sidebar notice, not just the toast: an ambiguous failure
    // restores a draft the reader must find and check against Sent.
    failedSendCount += 1;
  }
  syncQueuedSendIDs();
  forgetMailboxUndo(`send:${event.id}`);
  if (event.status === "sent") {
    noteSendSent();
    const conversationID = event.conversationID ?? job.conversationID;
    dropReplacedOptimistic(job.conversationID, conversationID);
    dropCoveredOptimisticSend(job.conversationID, job.messageID, job.createdConversation);
    noteJustSent(job.messageID);
    try {
      job.onSuccess?.(conversationID);
    } catch (error) {
      console.warn("[z8l] send success handler failed", error);
    }
    if (!getState().uiPreview) void recordSuccessfulSend();
    sendLog("renderer.settled", { id: event.id, status: "sent" });
    return;
  }
  // No toast here: the sidebar restored-draft banner is the one surface
  // for this event (it carries View draft / Dismiss and stays until read).
  try {
    job.onFail?.();
  } catch (error) {
    console.warn("[z8l] send failure handler failed", error);
  } finally {
    // Ack even if restoring the draft threw, or the failed record
    // resurfaces next launch and restores a second copy.
    void desktopAPI()?.ackFailedSend?.(event.id).catch(() => undefined);
  }
  sendLog("renderer.settled", { id: event.id, status: "failed" });
}

/** Put a failed queued send's text back where the reader can retry it. */
function restoreDraftFromPayload(payload: SendMailPayload) {
  const body = payload.html ?? payload.text;
  const attachments = attachmentsFromSendPayload(payload.attachments ?? []);
  if (payload.kind === "reply") {
    const conversation = state.conversations.find((item) => item.id === payload.optimisticConversationID);
    if (conversation && !getReplyDraft(payload.optimisticConversationID)) {
      clearDraftTombstones(payload.optimisticConversationID);
      setReplyDraft(payload.optimisticConversationID, body);
      if (attachments.length) {
        set({
          draftAttachmentsByThread: {
            ...state.draftAttachmentsByThread,
            [payload.optimisticConversationID]: attachments,
          },
        });
      }
      return;
    }
  }
  saveComposeDraft(`local-draft:${crypto.randomUUID()}`, {
    to: payload.to[0] ?? "",
    toEmails: payload.to,
    cc: payload.cc,
    bcc: payload.bcc,
    subject: payload.subject,
    body,
    pendingLabels: [],
    attachments,
  });
}

/**
 * After a reload/relaunch, re-adopt sends the main process still holds:
 * queued ones get their undo/failure handling back, failed ones restore
 * their draft and are acked so they do not resurface every launch.
 */
async function recoverQueuedSends() {
  const api = desktopAPI();
  if (!api?.listQueuedSends || !showsMail(state)) return;
  let records: QueuedSendRecord[] = [];
  try {
    records = (await api.listQueuedSends()) as QueuedSendRecord[];
  } catch {
    return;
  }
  sendLog("renderer.recover", { records: records.length });
  for (const record of records) {
    if (!record?.payload || queuedSends.has(record.id)) continue;
    // Settled while the list was in flight; adopting it would strand the
    // job in the sending phase with no result left to settle it. A sent
    // result is simply skipped, but a failed one still needs its draft
    // restore, banner, and ack below — nothing else will surface it.
    const recovery = queuedSendRecovery(record.state, terminalSendResults.get(record.id)?.status);
    if (recovery === "skip") continue;
    if (recovery === "restore-failed") {
      if (restoredFailedSendIDs.has(record.id)) continue;
      restoredFailedSendIDs.add(record.id);
      failedSendCount += 1;
      restoreDraftFromPayload(record.payload);
      // Banner only — a toast with the same copy overlapped it.
      void api.ackFailedSend?.(record.id).catch(() => undefined);
      continue;
    }
    queuedSends.set(record.id, {
      messageID: record.id,
      conversationID: record.payload.optimisticConversationID,
      createdConversation: record.payload.kind === "new",
      timer: null,
      undoUntil: record.state === "sending" ? 0 : record.deadline,
      durable: true,
      flush: () => undefined,
      restore: () => restoreDraftFromPayload(record.payload),
      onFail: () => restoreDraftFromPayload(record.payload),
      onSuccess: () => {
        if (record.payload.kind === "reply") {
          finishDraftSend([record.payload.optimisticConversationID], true);
        } else {
          finishComposeSend(null, true);
        }
      },
    });
  }
  syncQueuedSendIDs();
}

function recordSendUndo(messageID: string) {
  // Silent: the blue sidebar Unsend / Send now bar is the one surface for
  // the undo window — no duplicate "Queued to send" toast above it. The
  // undo entry itself stays so ⌘Z still unsends, and "Sent" only appears
  // once Gmail actually accepts (noteSendSent).
  recordMailboxUndo(
    {
      key: `send:${messageID}`,
      label: "Queued to send",
      silent: true,
      undo: () => actions().unsend(messageID),
      redo: () => {},
    },
    null,
  );
}

/** Gmail accepted: only now does a toast get to say Sent. */
function noteSendSent() {
  pushActionToast({ verb: "Sent", undoable: false });
}

function markScheduling(id: string, on: boolean) {
  const has = state.schedulingIDs.includes(id);
  if (on === has) return;
  set({
    schedulingIDs: on ? [...state.schedulingIDs, id] : state.schedulingIDs.filter((item) => item !== id),
  });
}

function recordScheduleUndo(messageID: string) {
  recordMailboxUndo(
    {
      key: `schedule:${messageID}`,
      label: "Scheduled",
      undo: () => actions().cancelScheduled(messageID),
      redo: () => {},
    },
    null,
  );
}

function modifiedSendEffects() {
  return {
    archive: (id: string) => {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || conversation.mailbox === "trash" || conversation.mailbox === "archive" || conversation.mailbox === "spam") return false;
      actions().archive(id);
      return true;
    },
    unarchive: (id: string) => actions().unarchive(id),
    markUnread: (id: string) => {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || conversation.unread) return false;
      actions().markUnread(id);
      return true;
    },
    markRead: (id: string) => actions().markRead(id),
    addTodo: (id: string) => {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation) return false;
      const label = findTodoLabel(state.gmailLabels);
      if (label && (conversation.userLabelIDs ?? []).includes(label.id)) return false;
      void actions().toggleTodo(id);
      return true;
    },
    removeTodo: (id: string) => {
      void actions().toggleTodo(id);
    },
    mute: (id: string) => {
      if (isThreadMuted(id)) return false;
      setThreadMuted(id, true);
      void desktopAPI()?.syncThreadTag?.(id, "muted", true);
      return true;
    },
    unmute: (id: string) => {
      setThreadMuted(id, false);
      void desktopAPI()?.syncThreadTag?.(id, "muted", false);
    },
    pin: (id: string) => {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || conversation.pinnedAt) return false;
      actions().togglePin(id);
      return true;
    },
    unpin: (id: string) => actions().togglePin(id),
    markDone: (id: string) => {
      if (!getAppPrefs().waitingEnabled) return false;
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || waitingStatus(conversation, waitingCtx(state)) !== "waiting") return false;
      actions().toggleWaitingDismiss(id);
      return true;
    },
    clearDone: (id: string) => {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || waitingStatus(conversation, waitingCtx(state)) !== "dismissed") return;
      actions().toggleWaitingDismiss(id);
    },
    openNext: () => {
      const previous = state.selectedID;
      const nextId = nextUnreadThreadId(listedConversations(), previous);
      if (!nextId) return null;
      actions().selectConversation(nextId);
      return previous;
    },
    select: (id: string) => actions().selectConversation(id),
  };
}

function followModifiedSend(id: string, action: ModifiedSendFollowUp | undefined): (() => void) | null {
  if (!action) return null;
  return applyModifiedSend(action, id, modifiedSendEffects());
}

function applyArchiveMove(id: string) {
  if (showsMail(state)) void desktopAPI()?.archive(id);
  moveMailbox(id, "archive");
}

function applyUnarchiveMove(id: string) {
  if (showsMail(state)) void desktopAPI()?.unarchive?.(id);
  const conversation = state.conversations.find((c) => c.id === id);
  if (!conversation || conversation.mailbox !== "archive") return;
  moveMailbox(id, "inbox");
}

const OTP_AUTO_ARCHIVE_HANDLED_KEY = "z8l.otpAutoArchiveHandled";
let otpAutoArchive: OtpAutoArchiveScheduler | null = null;

/**
 * Sign-in code threads archive themselves about 30 seconds after they land
 * (Settings › General), recent and unread only. The archive is announced
 * with a toast whose Undo brings the thread back; it deliberately does not
 * enter the ⌘Z stack, where it would bury the reader's own last action.
 * See otpAutoArchive.ts.
 */
function observeOtpAutoArchive() {
  if (!showsMail(state)) return;
  otpAutoArchive ??= new OtpAutoArchiveScheduler({
    isEnabled: () => getAppPrefs().otpAutoArchive,
    // moveMailbox closes the composer, so composing anywhere defers the archive.
    isInteracting: (id) =>
      state.composing ||
      state.selectedID === id ||
      layoutHasID(state.threadLayout, id) ||
      getThreadMultiSelect().ids.includes(id),
    current: (id) => {
      const conversation = state.conversations.find((item) => item.id === id);
      return conversation ? { conversation, messages: state.messages[id] } : undefined;
    },
    archive: (id) => {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || conversation.mailbox !== "inbox") return;
      applyArchiveMove(id);
      pushActionToast({
        verb: "Archived sign-in code",
        undoable: false,
        action: { label: "Undo", run: () => applyUnarchiveMove(id) },
      });
    },
    loadHandled: () => {
      try {
        const parsed: unknown = JSON.parse(localStorage.getItem(scopedStorageKey(OTP_AUTO_ARCHIVE_HANDLED_KEY)) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string") : [];
      } catch {
        return [];
      }
    },
    saveHandled: (keys) => {
      try {
        localStorage.setItem(scopedStorageKey(OTP_AUTO_ARCHIVE_HANDLED_KEY), JSON.stringify(keys));
      } catch {
        // Storage full or unavailable: worst case a restored code thread re-archives.
      }
    },
  });
  otpAutoArchive.observe(state.conversations, state.messages);
}

function applySetSpamMove(id: string, spam: boolean) {
  if (showsMail(state)) void desktopAPI()?.setSpam?.(id, spam);
  moveMailbox(id, spam ? "spam" : "inbox");
}

function dropQueuedMessage(conversationID: string, messageID: string, createdConversation: boolean) {
  if (createdConversation) {
    const messages = { ...state.messages };
    delete messages[conversationID];
    set({
      conversations: state.conversations.filter((item) => item.id !== conversationID),
      messages,
      selectedID:
        state.selectedID === conversationID
          ? (state.threadLayout?.ids.find((id) => id !== conversationID) ?? null)
          : state.selectedID,
      threadLayout: ejectPane(state.threadLayout, conversationID),
    });
    persistConversationLabels(conversationID, []);
    return;
  }
  const remaining = (state.messages[conversationID] ?? []).filter((item) => item.id !== messageID);
  const last = remaining.at(-1);
  set({
    messages: { ...state.messages, [conversationID]: remaining },
    conversations: state.conversations.map((c) =>
      c.id === conversationID && last ? { ...c, lastMessageAt: last.sentAt } : c,
    ),
  });
}

function emit() {
  for (const listener of listeners) listener();
}

/** False until the first snapshot is applied. The window shows the mark instead of the empty inbox. */
let shellReady = false;

export function isShellReady(): boolean {
  return shellReady;
}

function markShellReady() {
  if (shellReady) return;
  shellReady = true;
  startupMark("shell-ready");
  startupMeasure("boot-to-shell", "boot-start", "shell-ready");
  emit();
}

/** User closed the reading pane with ⌘W. Snapshots must not open the first thread again. */
let readingClosed = false;

/** Drops a mailbox switch that a newer click already replaced. */
let navApplyGen = 0;

function singlePaneLayout(): boolean {
  return readLayoutMode(getAppPrefs().layoutMode) === "single";
}

/** Selected id stored on state. In split layout, closing reading clears it; single pane keeps the list row. */
function storedSelectedID(selectedID: string | null): string | null {
  if (readingClosed && !singlePaneLayout()) return null;
  return selectedID;
}

/** Thread pane hydration and message retention ignore this when single pane is on the list. */
function openThreadID(selectedID: string | null): string | null {
  if (readingClosed) return null;
  return selectedID;
}

export function isMailboxListOnly(): boolean {
  return singlePaneLayout() && readingClosed;
}

/** The parked new-message draft currently open in the composer, if it was reopened. */
let openComposeDraftId: string | null = null;
/** Send clears the composer on purpose. Do not treat that as an empty draft to delete early. */
let keepingComposeDraft = false;

function cloneCompose(draft: ComposeDraft): ComposeDraft {
  return {
    ...emptyCompose,
    ...draft,
    toEmails: draft.toEmails ? [...draft.toEmails] : [],
    cc: draft.cc ? [...draft.cc] : [],
    bcc: draft.bcc ? [...draft.bcc] : [],
    pendingLabels: draft.pendingLabels ? [...draft.pendingLabels] : [],
    attachments: (draft.attachments ?? []).map(copyAttachment),
  };
}

function dropComposeDraftFromState(current: AppState, id: string): AppState {
  if (!current.conversations.some((item) => item.id === id) && !current.messages[id]) return current;
  const messages = { ...current.messages };
  delete messages[id];
  return {
    ...current,
    conversations: current.conversations.filter((item) => item.id !== id),
    messages,
  };
}

/** Write the open new message to local storage on every edit. */
function persistOpenCompose() {
  if (!state.composing) return;
  const id = openComposeDraftId ?? OPEN_COMPOSE_LOCAL_ID;
  if (!composeHasContent(state.compose)) {
    if (composeDraftById(id)) forgetComposeDraft(id);
    return;
  }
  if (!openComposeDraftId) openComposeDraftId = id;
  saveComposeDraft(id, cloneCompose(state.compose));
}

/** Reopen the in-progress new message after a crash or a hard reload. */
function restoreLiveOpenCompose() {
  if (state.composing || !showsMail(state)) return;
  const stored = composeDraftById(OPEN_COMPOSE_LOCAL_ID);
  if (!stored || !composeHasContent(stored.compose)) return;
  openStoredComposeDraft(OPEN_COMPOSE_LOCAL_ID);
}

/** File the open new message into Drafts and clear the composer buffer. */
function parkOpenCompose() {
  if (!composeHasContent(state.compose)) {
    discardEmptyCompose();
    return;
  }
  let id = openComposeDraftId ?? `local-draft:${crypto.randomUUID()}`;
  const compose = cloneCompose(state.compose);
  const savedAt = new Date().toISOString();
  if (id === OPEN_COMPOSE_LOCAL_ID) {
    forgetComposeDraft(OPEN_COMPOSE_LOCAL_ID);
    id = `local-draft:${crypto.randomUUID()}`;
  }
  saveComposeDraft(id, compose, savedAt);
  const openLink = peekGmailDraftLink("compose:open");
  if (openLink?.draftId) {
    noteComposeGmailDraft(id, openLink.draftId, openLink.gmailMessageID);
    putGmailDraftLink(`compose:${id}`, { ...openLink, fingerprint: "" });
    forgetGmailDraftLink("compose:open");
  }
  openComposeDraftId = null;
  const accountEmail = state.account?.email ?? "";
  const record = composeDraftRecord(id, compose, accountEmail, savedAt);
  const people = { ...state.people };
  for (const email of record.message.recipientEmails) {
    if (people[email]) continue;
    const name = email.split("@")[0] || email;
    people[email] = { name, email, initials: initialsFrom(name), color: "gray" };
  }
  state = {
    ...state,
    compose: emptyCompose,
    people,
    conversations: [record.conversation, ...state.conversations.filter((item) => item.id !== id)],
    messages: { ...state.messages, [id]: [record.message] },
  };
}

/**
 * Delete a parked new-message draft: forget it in storage (so the snapshot overlay can't bring it
 * back), drop it from the list, and close it if it's open in the composer. Undo puts it back.
 */
function deleteLocalComposeDraft(id: string) {
  const stored = composeDraftById(id);
  const listed = state.conversations.some((item) => item.id === id);
  if (!stored && !listed) return;
  const snap = captureSelection();
  const wasOpen = openComposeDraftId === id;
  if (wasOpen) openComposeDraftId = null;
  releaseGmailComposeDraft(id, wasOpen);
  forgetComposeDraft(id);
  const next = dropComposeDraftFromState(state, id);
  set({
    ...next,
    ...(wasOpen && state.composing ? { compose: emptyCompose, composing: false } : {}),
    selectedID: state.selectedID === id ? null : state.selectedID,
  });
  if (!stored) return;
  const restore = () => {
    clearDraftTombstones(`compose:${id}`);
    clearDraftTombstones("compose:open");
    saveComposeDraft(id, stored.compose, stored.savedAt);
    const record = composeDraftRecord(id, stored.compose, state.account?.email ?? "", stored.savedAt);
    set({
      conversations: [record.conversation, ...state.conversations.filter((item) => item.id !== id)],
      messages: { ...state.messages, [id]: [record.message] },
    });
  };
  recordMailboxUndo(
    {
      label: "Deleted",
      undo: restore,
      redo: () => deleteLocalComposeDraft(id),
    },
    snap,
  );
}

/**
 * Deleting a Drafts thread that holds scheduled sends cancels those through the schedule path
 * (which deletes their Gmail draft once) instead of deleting the draft out from under the schedule.
 * Any other Gmail drafts in the thread are deleted one by one. Returns false when nothing was scheduled.
 */
function cancelScheduledInDraftThread(id: string): boolean {
  const list = state.messages[id] ?? [];
  const scheduled = list.filter((message) => message.scheduledAt || scheduledSendForMessage(message.id));
  if (scheduled.length === 0) return false;
  const skip = new Set(scheduled.map((message) => message.id));
  const others = list.filter((message) => message.isDraft && message.gmailMessageID && !skip.has(message.id));
  for (const message of scheduled) actions().cancelScheduled(message.id, { discard: true });
  for (const message of others) void desktopAPI()?.deleteMessage?.(id, message.id);
  return true;
}

/** Retry a failed Gmail draft delete. Only drafts are retried, never the real messages in the thread. */
function retryDeleteDrafts(id: string) {
  const conversation = state.conversations.find((item) => item.id === id);
  if (!conversation) return;
  if (conversation.mailbox === "drafts") {
    actions().trash(id);
    return;
  }
  for (const message of state.messages[id] ?? []) {
    if (message.isDraft && message.gmailMessageID && !message.scheduledAt && !scheduledSendForMessage(message.id)) {
      void desktopAPI()?.deleteMessage?.(id, message.id);
    }
  }
}

function finishComposeSend(parkedKey: string | null, sent: boolean) {
  finishDraftSend(parkedKey ? ["compose:open", parkedKey] : ["compose:open"], sent);
}

function releaseGmailComposeDraft(id: string, includeOpen: boolean) {
  const key = `compose:${id}`;
  destroyDraftIntent({
    key,
    reason: "deleted",
    draftIds: [composeDraftById(id)?.gmailDraftId],
    messageIDs: [composeDraftById(id)?.gmailMessageID],
  });
  if (includeOpen) {
    destroyDraftIntent({ key: "compose:open", reason: "deleted" });
  }
}

function releaseOpenComposeLink() {
  destroyDraftIntent({ key: "compose:open", reason: "cleared" });
}

function releaseOpenComposeDraft() {
  const id = openComposeDraftId;
  if (!id) return;
  openComposeDraftId = null;
  forgetComposeDraft(id);
  state = dropComposeDraftFromState(state, id);
}

/**
 * Remove an emptied draft from this window immediately.
 * The Gmail delete follows. A later sync confirms the same row.
 */
export function dropOpenDraftLocally(id: string): void {
  const conversation = state.conversations.find((item) => item.id === id);
  if (!conversation) return;
  const list = state.messages[id] ?? [];
  const drop = new Set(
    list.filter((message) => message.isDraft && !message.scheduledAt && !message.scheduleId).map((message) => message.id),
  );
  if (drop.size === 0 && !conversation.hasDraft) return;
  const remaining = list.filter((message) => !drop.has(message.id));
  const threadID = conversation.gmailThreadID;
  const listed = state.listPrefixes["box:drafts"];
  const listPrefixes =
    threadID && listed?.includes(threadID)
      ? { ...state.listPrefixes, "box:drafts": listed.filter((item) => item !== threadID) }
      : state.listPrefixes;

  let conversations = state.conversations;
  let messages = state.messages;
  if (list.length > 0 && remaining.length === 0) {
    conversations = conversations.filter((item) => item.id !== id);
    messages = { ...messages };
    delete messages[id];
  } else if (drop.size > 0) {
    const last = remaining.at(-1);
    const patch: Partial<Conversation> = {
      lastMessageAt: last?.sentAt ?? conversation.lastMessageAt,
      hasDraft: remaining.some((message) => message.isDraft) || undefined,
    };
    if (conversation.mailbox === "drafts" && remaining.every((message) => !message.isDraft)) {
      patch.mailbox = "archive";
      patch.inboxTab = null;
    }
    conversations = conversations.map((item) => (item.id === id ? { ...item, ...patch } : item));
    messages = { ...messages, [id]: remaining };
  } else {
    conversations = conversations.map((item) => (item.id === id ? { ...item, hasDraft: undefined } : item));
  }

  set({ conversations, messages, listPrefixes });
}

/** The composer is empty and the user left it. Drop the local row and the Gmail draft. */
function discardEmptyCompose() {
  const id = openComposeDraftId;
  if (id) {
    openComposeDraftId = null;
    releaseGmailComposeDraft(id, true);
    forgetComposeDraft(id);
    state = dropComposeDraftFromState(state, id);
    return;
  }
  releaseOpenComposeLink();
  forgetComposeDraft(OPEN_COMPOSE_LOCAL_ID);
}

function openStoredComposeDraft(id: string): boolean {
  if (!isComposeDraftId(id) || !composeDraftById(id)) return false;
  if (state.composing && openComposeDraftId === id) return true;
  if (composeHasContent(state.compose) || openComposeDraftId) parkOpenCompose();
  const stored = composeDraftById(id);
  if (!stored) return false;
  openComposeDraftId = id;
  const link = peekGmailDraftLink(`compose:${id}`);
  const draftId = link?.draftId || stored.gmailDraftId;
  if (draftId) {
    putGmailDraftLink("compose:open", {
      draftId,
      gmailMessageID: link?.gmailMessageID || stored.gmailMessageID || "",
      fingerprint: "",
      baseHash: link?.baseHash ?? "",
    });
  }
  set({
    composing: true,
    selectedID: null,
    threadLayout: null,
    settingsOpen: false,
    composeReturnId: state.selectedID ?? state.composeReturnId,
    compose: cloneCompose(stored.compose),
  });
  return true;
}

/** The contact as z8l detected it (synced headers, Google contacts, signatures), without popover edits. */
export function detectedPerson(email: string): Person | undefined {
  const key = email.trim().toLowerCase();
  const base = detectedPeople ?? state.people;
  return base[key] ?? base[email];
}

/**
 * Fold a people write into the detected map. Callers often build the new map from `state.people`,
 * which already has edits laid on top; an entry that is the same object as before is unchanged, and
 * an entry that merely repeats the edited version is not a new detection either.
 */
function absorbDetectedPeople(
  detected: Record<string, Person> | null,
  prevDisplayed: Record<string, Person>,
  incoming: Record<string, Person>,
): Record<string, Person> {
  if (!detected) return incoming;
  const next = { ...detected };
  for (const [key, person] of Object.entries(incoming)) {
    if (prevDisplayed[key] === person && detected[key]) continue;
    const before = detected[key];
    if (before && prevDisplayed[key] && prevDisplayed[key] !== before && sameDetectedFields(person, prevDisplayed[key]!)) continue;
    next[key] = person;
  }
  for (const key of Object.keys(next)) {
    if (!(key in incoming)) delete next[key];
  }
  return next;
}

const DETECTED_FIELDS = ["name", "title", "company", "phone", "website", "address", "signatureText", "signatureLocked", "nameSource", "nameLocked"] as const;

function sameDetectedFields(a: Person, b: Person): boolean {
  if ((a.signaturePhones ?? []).join("\n") !== (b.signaturePhones ?? []).join("\n")) return false;
  return DETECTED_FIELDS.every((field) => (a[field] ?? undefined) === (b[field] ?? undefined));
}

/** People as synced and parsed, before contact popover edits. Reset rebuilds from this. */
let detectedPeople: Record<string, Person> | null = null;

let applyingOverrides = false;
subscribeContactOverrides(() => {
  const base = detectedPeople ?? state.people;
  const edited = applyContactOverrides(base);
  if (edited === state.people) return;
  applyingOverrides = true;
  try {
    set({ people: edited });
  } finally {
    applyingOverrides = false;
  }
});

let labelSyncReady = false;

function sameAccount(a: Account | null | undefined, b: Account | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const aSelf = a.selfEmails ?? [];
  const bSelf = b.selfEmails ?? [];
  if (a.email !== b.email || a.displayName !== b.displayName || a.color !== b.color || aSelf.length !== bSelf.length) return false;
  for (let i = 0; i < aSelf.length; i += 1) if (aSelf[i] !== bSelf[i]) return false;
  return true;
}

function sameGoogle(a: AppState["google"], b: AppState["google"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.email === b.email && a.displayName === b.displayName && (a.pictureURL ?? "") === (b.pictureURL ?? "");
}

function set(patch: Partial<AppState> | ((prev: AppState) => AppState)) {
  const prev = state;
  // No-op patches (identical sync-progress ticks, flags-only deltas) must not
  // emit: every listener re-renders, which flickers open modals.
  if (typeof patch !== "function") {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof AppState)[]) {
      if (!Object.is(prev[key], patch[key])) { changed = true; break; }
    }
    if (!changed) return;
  }
  state = typeof patch === "function" ? patch(state) : { ...state, ...patch };
  // A sync clones the account on every push. Keep the object the rows already hold.
  if (state.account !== prev.account && sameAccount(prev.account, state.account)) state = { ...state, account: prev.account };
  if (state.google !== prev.google && sameGoogle(prev.google, state.google)) state = { ...state, google: prev.google };
  // Contact popover edits are laid on top of whatever people a sync, boot or rename just wrote.
  if (state.people !== prev.people && !applyingOverrides) {
    detectedPeople = absorbDetectedPeople(detectedPeople, prev.people, state.people);
    const edited = applyContactOverrides(detectedPeople);
    if (edited !== state.people) state = { ...state, people: edited };
  }
  if (prev.composing && !state.composing && !keepingComposeDraft) {
    if (composeHasContent(state.compose)) parkOpenCompose();
    else if (!composeHasContent(prev.compose)) discardEmptyCompose();
  }
  // Single pane keeps the selected row while the list fills the window.
  // A caller that opens a thread sets `readingClosed` to false before `set`.
  if (state.selectedID && !(singlePaneLayout() && readingClosed)) readingClosed = false;
  if (
    showsMail(state) &&
    state.account?.email &&
    !state.composing &&
    (prev.selectedID !== state.selectedID || prev.account?.email !== state.account.email)
  ) {
    writeOpenThread(state.account.email, readingClosed ? null : state.selectedID);
  }
  emit();
  if (state.conversations !== prev.conversations || state.messages !== prev.messages) {
    observeOtpAutoArchive();
  }
  if (
    labelSyncReady &&
    (state.gmailLabels !== prev.gmailLabels || Boolean(state.google) !== Boolean(prev.google))
  ) {
    queueLocalLabelSync();
  }
}

function applyPaneRemoval(prev: AppState, id: string): AppState {
  if (!layoutHasID(prev.threadLayout, id) && prev.selectedID !== id) return prev;
  const nextLayout = ejectPane(prev.threadLayout, id);
  const selectedID =
    prev.selectedID === id
      ? (nextLayout?.ids[0] ?? prev.threadLayout?.ids.find((item) => item !== id) ?? null)
      : prev.selectedID;
  return { ...prev, threadLayout: nextLayout, selectedID };
}

function currentUnreadBadge(): number {
  return unreadCount(state, { kind: "unread" });
}

function dismissConversationNotification(id: string) {
  const conversation = state.conversations.find((item) => item.id === id);
  if (!conversation) return;
  dismissThreadAcrossDevices(conversation, currentUnreadBadge());
}

function markThreadOpened(id: string, options?: { auto?: boolean }) {
  const list = messagesForOpenThread(state.messages[id], id);
  if (!showsMail(state)) return;
  if (!threadBodyReady(list)) {
    const hydrate = desktopAPI()?.hydrateThread(id);
    // An auto-selected neighbour (archive/trash/snooze moved selection) was
    // not opened by the user: warm it, never mark it read.
    if (!options?.auto) {
      void hydrate
        ?.then(() => {
          if (state.selectedID !== id && !layoutHasID(state.threadLayout, id)) return;
          if (!threadBodyReady(state.messages[id]) && (state.messages[id]?.length ?? 0) > 0) return;
          dismissSnoozeUnread(id);
          dismissConversationNotification(id);
          set({ conversations: conversationsMarkingRead(state.conversations, [id]) });
          void desktopAPI()?.markRead(id);
        })
        .catch(() => undefined);
    }
    return;
  }
  if (options?.auto) return;
  dismissSnoozeUnread(id);
  dismissConversationNotification(id);
  void desktopAPI()?.markRead(id);
}

function navIsUnread(nav: Nav = state.nav): boolean {
  return resolveNav(nav, getAppPrefs().inboxSortMode).kind === "unread";
}

function conversationsMarkingRead(conversations: Conversation[], ids: readonly string[]): Conversation[] {
  if (ids.length === 0) return conversations;
  const drop = new Set(ids);
  return conversations.map((conversation) =>
    drop.has(conversation.id) && conversation.unread ? { ...conversation, unread: false } : conversation,
  );
}

function markReadNow(ids: readonly string[]) {
  if (!showsMail(state) || ids.length === 0) return;
  const api = desktopAPI();
  if (!api) return;
  for (const id of ids) {
    dismissConversationNotification(id);
    void api.markRead(id);
  }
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
    !isMultiLayout(state.threadLayout) &&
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

/** Re-read label hotkeys after a remote settings apply. */
export function reloadLabelHotkeysFromStorage(): void {
  set({ labelHotkeys: loadLabelHotkeys() });
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The whole store. Re-renders on every change; prefer `useAppSelector` or `useAppPick`. */
export function useAppState() {
  return useSyncExternalStore(subscribe, getState, getState);
}

export { shallowEqual };

/**
 * Subscribe to a slice. The component re-renders only when `isEqual(previous, next)` is false.
 * The selector may return a new object each call as long as `isEqual` says it is the same.
 */
export function useAppSelector<T>(
  selector: (s: AppState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
  // When the selector's meaning changes (the pane switched threads), the cached
  // snapshot was kept equal for the old meaning and may be stale for the new one.
  selectorKey?: string,
): T {
  const selectorRef = useRef(selector);
  const equalRef = useRef(isEqual);
  selectorRef.current = selector;
  equalRef.current = isEqual;
  const reader = useRef<ReturnType<typeof createSelectorReader<AppState, T>> | null>(null);
  const readerKey = useRef(selectorKey);
  if (reader.current && readerKey.current !== selectorKey) {
    readerKey.current = selectorKey;
    reader.current.reset();
  }
  if (!reader.current) {
    reader.current = createSelectorReader<AppState, T>(
      () => state,
      () => selectorRef.current,
      () => equalRef.current,
    );
  }
  const getSnapshot = useCallback(() => reader.current!.read(), []);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** A typed shallow slice of the store: `useAppPick(SIDEBAR_KEYS)` with a module-level `as const` key list. */
export function useAppPick<K extends keyof AppState>(keys: readonly K[]): Pick<AppState, K> {
  return useAppSelector(
    (s) => {
      const out = {} as Pick<AppState, K>;
      for (const key of keys) out[key] = s[key];
      return out;
    },
    (prev, next) => holdShellPickEqual(prev, next, state.settingsOpen),
  );
}

function readPick<K extends keyof AppState>(keys: readonly K[]): Pick<AppState, K> {
  const s = getState();
  const out = {} as Pick<AppState, K>;
  for (const key of keys) out[key] = s[key];
  return out;
}

const deferredFlushes = new Set<() => void>();
let deferredFrame = 0;

/** One frame, one transition, after the thread has painted. */
function scheduleDeferredFlush(flush: () => void) {
  deferredFlushes.add(flush);
  if (deferredFrame) return;
  deferredFrame = window.setTimeout(() => {
    deferredFrame = 0;
    const runs = [...deferredFlushes];
    deferredFlushes.clear();
    startTransition(() => {
      for (const run of runs) run();
    });
  }, 0);
}

/**
 * Same slice as `useAppPick`, applied after the urgent paint.
 * The list and the sidebar use this so a thread open is not blocked by their recount.
 */
export function useDeferredAppPick<K extends keyof AppState>(keys: readonly K[]): Pick<AppState, K> {
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const [value, setValue] = useState(() => readPick(keys));
  useEffect(() => {
    let waiting = false;
    const flush = () => {
      waiting = false;
      deferredFlushes.delete(flush);
      const next = readPick(keysRef.current);
      setValue((prev) => (holdShellPickEqual(prev, next, state.settingsOpen) ? prev : next));
    };
    flush();
    const stop = subscribe(() => {
      if (waiting) return;
      waiting = true;
      scheduleDeferredFlush(flush);
    });
    return () => {
      waiting = false;
      deferredFlushes.delete(flush);
      stop();
    };
  }, []);
  return value;
}

let externalListVersion = 0;

/** Bumps when snoozes, waiting dismissals or app prefs change: inputs to list and count results that live outside `state`. */
export function useListInputsVersion(): number {
  return useSyncExternalStore(subscribe, () => externalListVersion, () => externalListVersion);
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

function waitingCtx(s: Pick<AppState, "account" | "google" | "messages">): WaitingContext {
  return {
    accountEmail: s.account?.email,
    googleEmail: s.google?.email,
    selfEmails: s.account?.selfEmails ?? [],
    messages: s.messages,
  };
}

/**
 * Prefixes a thread was optimistically moved into in this window. The main
 * process snapshot replaces listPrefixes wholesale and its own optimistic
 * moves do not admit to the destination prefix, so without this a thread
 * moved to Inbox/a category/a label stays hidden there until a rebuild.
 * Membership logic (mailbox/tab/label) still gates every list, so a stale
 * admit cannot resurrect a thread that has since moved elsewhere.
 */
const localAdmittedPrefixes = new Map<string, Set<string>>();

function admitToPrefixes(gmailThreadID: string | undefined, keys: readonly string[]) {
  if (!gmailThreadID || keys.length === 0) return;
  let set = localAdmittedPrefixes.get(gmailThreadID);
  if (!set) {
    set = new Set();
    localAdmittedPrefixes.set(gmailThreadID, set);
  }
  for (const key of keys) set.add(key);
}

function admitConversationToMailbox(id: string, mailbox: Mailbox, inboxTab?: InboxTab | null) {
  const conversation = state.conversations.find((c) => c.id === id);
  if (!conversation?.gmailThreadID) return;
  const keys = [`box:${mailbox}`];
  if (mailbox === "inbox") {
    keys.push("box:inbox", `box:tab:${inboxTab ?? conversation.inboxTab ?? "primary"}`);
  }
  if (mailbox !== "spam" && mailbox !== "trash") {
    if (mailbox !== "archive") keys.push("q:all");
    if (conversation.unread) keys.push("q:unread");
  }
  admitToPrefixes(conversation.gmailThreadID, keys);
}

function admitConversationToLabel(id: string, labelId: string) {
  const conversation = state.conversations.find((c) => c.id === id);
  admitToPrefixes(conversation?.gmailThreadID, [`label:${labelId}`]);
}

/** Account changed under us: drop per-account renderer state that must not leak. */
/** Bumped on account switch; label mutations capture it and bail instead of writing into the next account. */
let labelAccountGen = 0;

function noteAccountForLocalState(email: string | null | undefined) {
  const previous = localStateAccount();
  // Draft storage is account-scoped: links, tombstones, reply text, and
  // parked compose drafts all switch with the account.
  setDraftLinkAccount(email);
  setReplyDraftAccount(email);
  setComposeDraftAccount(email);
  if (!setLocalStateAccount(email)) return;
  labelAccountGen += 1;
  if (!previous && email) {
    claimLegacyStorage(OTP_AUTO_ARCHIVE_HANDLED_KEY);
    for (const key of ACCOUNT_SCOPED_LABEL_KEYS) claimLegacyStorage(key);
  }
  mailboxUndo.clear();
  localAdmittedPrefixes.clear();
  trashOrigin.clear();
  removedLabelIDs.clear();
  pendingLabelRenames.clear();
  pendingLabelColors.clear();
  heldLocalLabelIDs.clear();
  labelSyncRetryAt.clear();
  labelSyncToasted.clear();
  // Swap in this account's label catalog/hotkeys (or none) so the previous
  // account's labels never overlay or get pushed under the new account.
  const labelHotkeys = loadLabelHotkeys();
  set({ gmailLabels: loadGmailLabels(), labelHotkeys });
  saveLabelHotkeys(labelHotkeys);
}

function conversationSortTime(c: Conversation, messages?: Message[]): number {
  const at = new Date(c.lastMessageAt).getTime();
  let base = Number.isFinite(at) ? at : 0;
  // Draft autosave bumps lastMessageAt; a thread must not pin itself to the
  // top of the list because a reply draft is being typed in it.
  if (messages && messages.length > 0) {
    let newestReal = 0;
    for (const message of messages) {
      if (message.isDraft || message.scheduledAt || message.scheduleId) continue;
      const sent = Date.parse(message.sentAt);
      if (Number.isFinite(sent) && sent > newestReal) newestReal = sent;
    }
    if (newestReal > 0) base = newestReal;
  }
  const resurfaced = getResurfacedAt(c.id);
  const withResurface = resurfaced ? Math.max(base, new Date(resurfaced).getTime()) : base;
  if (c.forwardParentID) return withResurface;
  return Math.max(withResurface, forwardBumpFor(c.id));
}

let bumpConversations: Conversation[] | null = null;
let bumpMap = new Map<string, number>();

function forwardBumpFor(parentId: string): number {
  if (bumpConversations !== state.conversations) {
    bumpConversations = state.conversations;
    bumpMap = forwardChildSortTimes(state.conversations);
  }
  return bumpMap.get(parentId) ?? 0;
}

function listInputs(s: CountState & Partial<Pick<AppState, "people" | "gmailLabels">>): MemoInputs {
  return [
    s.conversations,
    s.messages,
    s.people,
    s.gmailLabels,
    s.account,
    s.google,
    getAppPrefs(),
    listScheduledSends(),
    externalListVersion,
    // Waiting and snooze results depend on the clock; refresh at most once a minute.
    Math.floor(Date.now() / 60_000),
  ];
}

const listedMemo = createLastValueMemo<Conversation[]>();
const EMPTY_LIST: Conversation[] = [];
const EMPTY_FORWARDS: Map<string, Conversation[]> = new Map();
/** More edits than this, and a full rebuild is cheaper than patching each thread. */
const LIST_PATCH_LIMIT = 40;

type ListCache = {
  structure: MemoInputs;
  conversations: Conversation[];
  messages: ListState["messages"];
  prefixes: ListState["listPrefixes"] | undefined;
  minute: number;
  bulk: boolean;
  lists: Map<string, Conversation[]>;
  memberOf: Map<string, string[]>;
  byId: Map<string, Conversation>;
  gmailToId: Map<string, string>;
  gmailToIds: Map<string, string[]>;
  prefixSets: Map<string, Set<string> | null>;
  forwardChildren: Conversation[];
  forwards: Map<string, Conversation[]>;
};

let navCache: ListCache | null = null;

type TodoListCache = { inputs: MemoInputs; linger: string | null; selected: string | null; list: Conversation[] };
let todoListCache: TodoListCache | null = null;

/** Stable id for a sidebar list. z8l buckets share the Gmail tab they open. */
function navListKey(nav: Nav): string {
  const resolved = resolveNav(nav, getAppPrefs().inboxSortMode);
  if (resolved.kind === "mailbox") return `mailbox:${resolved.mailbox}`;
  if (resolved.kind === "tab") return `tab:${resolved.tab}`;
  if (resolved.kind === "label") return `label:${resolved.id}`;
  return resolved.kind;
}

/** Counts for one set of list inputs, keyed by what is counted. */
const countMemo = createKeyedMemo<number>();

function memoCount(s: CountState, key: string, compute: () => number): number {
  const inputs = listInputs({ conversations: s.conversations, messages: s.messages, account: s.account, google: s.google });
  return countMemo.get(inputs, key, compute);
}

/** Test hook: how many times the list was recomputed or reused. */
export const listedStats = listedMemo.stats;

export function listedConversations(s: ListState = state): Conversation[] {
  const query = s.search.trim();
  if (query) {
    const remote = s.remoteSearch;
    return listedMemo.get(
      [...listInputs(s), s.nav, s.search, remote?.query ?? "", remote?.ids.join("\n") ?? ""],
      () => computeListedConversations(s),
    );
  }
  return cachedNavList(s);
}

/**
 * One walk places every thread into each mailbox, tab, and label it belongs to.
 * A later change moves only the threads that actually changed. A sidebar click reads the saved array.
 * People, label colors, and the minute do not rebuild Sent, Primary, or All mail.
 */
function cachedNavList(s: ListState): Conversation[] {
  const timing = profileEnabled();
  const started = timing ? performance.now() : 0;
  const rebuilt = ensureNavLists(s);
  if (rebuilt) listedStats.computed += 1;
  else listedStats.reused += 1;
  if (timing) {
    profileNote("list", rebuilt ? "rebuild" : "patch", performance.now() - started, `${s.conversations.length} threads`);
  }
  if (navListKey(s.nav) === "todo") {
    return cachedTodoList(s, [...listStructureInputs(s), s.conversations, s.messages, s.listPrefixes]);
  }
  return navCache?.lists.get(navListKey(s.nav)) ?? EMPTY_LIST;
}

/** Forwarded rows for the list on screen. Reuses the index from the last list build. */
export function listedForwardIndex(conversations: Conversation[]): Map<string, Conversation[]> {
  if (navCache && navCache.conversations === conversations) return navCache.forwards;
  const started = profileEnabled() ? performance.now() : 0;
  const index = forwardChildrenByParent(conversations);
  if (started) profileNote("forward", "scan", performance.now() - started, `${conversations.length} threads`);
  return index;
}

function cachedTodoList(s: ListState, inputs: MemoInputs): Conversation[] {
  const linger = state.todoLingerId;
  const selected = state.selectedID;
  if (
    todoListCache &&
    sameInputs(todoListCache.inputs, inputs) &&
    todoListCache.linger === linger &&
    todoListCache.selected === selected
  ) {
    return todoListCache.list;
  }
  const list = computeListedConversations({ ...s, nav: { kind: "todo" }, search: "" });
  todoListCache = { inputs, linger, selected, list };
  return list;
}

function hasOpenDraft(c: Conversation, s: CountState): boolean {
  return messagesForList(c, s.messages[c.id]).some(
    (message) => message.isDraft && !message.scheduledAt && !message.scheduleId,
  );
}

function onPrefixList(c: Conversation, prefix: Set<string> | null, key: string | null, s: CountState): boolean {
  if (!prefix) return true;
  if (!c.gmailThreadID) return true;
  if (prefix.has(c.gmailThreadID)) return true;
  if (key && localAdmittedPrefixes.get(c.gmailThreadID)?.has(key)) return true;
  // Sent is folded into Inbox. Those threads are not pages of Gmail's inbox list.
  if (isInboxPrefixKey(key) && c.mailbox === "sent") return true;
  // A send stores the thread before the Sent page names it. A reply still in the inbox belongs here too.
  if (key === "box:sent" && belongsInSentBox(c, messagesForList(c, s.messages[c.id]), selfEmailSet(s.account, s.google?.email))) return true;
  // A draft this mailbox already has stays on the Drafts list when this page of Gmail does not name it.
  return key === "box:drafts" && (c.mailbox === "drafts" || hasOpenDraft(c, s));
}

function onDraftsPrefix(c: Conversation, s: CountState, prefix: Set<string> | null): boolean {
  if (!c.gmailThreadID || !prefix?.has(c.gmailThreadID)) return false;
  if (c.mailbox === "trash" || c.mailbox === "spam") return false;
  if (conversationIsOnlyScheduled(messagesForList(c, s.messages[c.id]))) return false;
  // A loaded thread with no draft left the Drafts list. A stale Gmail page must not keep it at the bottom.
  const stored = s.messages[c.id];
  if (stored && stored.length > 0) return c.mailbox === "drafts" || hasOpenDraft(c, s);
  return true;
}

/** The same threads the Drafts list shows. The sidebar badge uses this, so the two cannot disagree. */
function listedInDrafts(c: Conversation, s: CountState & { listPrefixes?: Record<string, string[]> }, onPrefix: Set<string> | null): boolean {
  if (onDraftsPrefix(c, s, onPrefix)) return true;
  return inNav(c, { kind: "mailbox", mailbox: "drafts" }, s) && onPrefixList(c, onPrefix, "box:drafts", s);
}

function listStructureInputs(s: ListState): MemoInputs {
  // Email strings, not the account objects. A sync sends a new object for the same account,
  // and that used to rebuild every mailbox list on each thread open.
  const account = s.account;
  const selves = account ? [account.email, ...(account.selfEmails ?? [])].join("\n") : "";
  return [selves, s.google?.email ?? "", getAppPrefs(), listScheduledSends(), externalListVersion];
}

function prefixSetOf(cache: ListCache, key: string): Set<string> | null {
  if (cache.prefixSets.has(key)) return cache.prefixSets.get(key) ?? null;
  const ids = cache.prefixes?.[key];
  const set = ids ? new Set(ids) : null;
  cache.prefixSets.set(key, set);
  return set;
}

function sortList(key: string, list: Conversation[], s: ListState) {
  if (key === "snoozed") {
    list.sort((a, b) => (getSnoozedUntil(a.id) ?? "").localeCompare(getSnoozedUntil(b.id) ?? ""));
    return;
  }
  if (key === "scheduled") {
    list.sort((a, b) =>
      (soonestScheduledAt(a.id, messagesForList(a, s.messages[a.id])) ?? "").localeCompare(
        soonestScheduledAt(b.id, messagesForList(b, s.messages[b.id])) ?? "",
      ),
    );
    return;
  }
  const times = new Map<Conversation, number>();
  bumpConversations = null;
  const timeOf = (conversation: Conversation) => {
    const known = times.get(conversation);
    if (known !== undefined) return known;
    const value = conversationSortTime(conversation, s.messages[conversation.id]);
    times.set(conversation, value);
    return value;
  };
  const importantSort = key === "tab:primary";
  list.sort((a, b) => {
    if (importantSort) {
      return compareImportantInbox(a, b, timeOf);
    }
    if (Boolean(a.pinnedAt) !== Boolean(b.pinnedAt)) return a.pinnedAt ? -1 : 1;
    return timeOf(b) - timeOf(a) || a.id.localeCompare(b.id);
  });
}

function comesBefore(key: string, a: Conversation, b: Conversation, s: ListState): boolean {
  if (key === "snoozed") return (getSnoozedUntil(a.id) ?? "").localeCompare(getSnoozedUntil(b.id) ?? "") < 0;
  if (key === "scheduled") {
    const am = soonestScheduledAt(a.id, messagesForList(a, s.messages[a.id])) ?? "";
    const bm = soonestScheduledAt(b.id, messagesForList(b, s.messages[b.id])) ?? "";
    return am < bm;
  }
  if (key === "tab:primary") {
    return compareImportantInbox(a, b, (c) => conversationSortTime(c, s.messages[c.id])) < 0;
  }
  const aPinned = Boolean(a.pinnedAt);
  const bPinned = Boolean(b.pinnedAt);
  if (aPinned !== bPinned) return aPinned;
  const at = conversationSortTime(a, s.messages[a.id]);
  const bt = conversationSortTime(b, s.messages[b.id]);
  if (at !== bt) return at > bt;
  return a.id.localeCompare(b.id) < 0;
}

function insertSorted(key: string, list: Conversation[], conversation: Conversation, s: ListState) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (comesBefore(key, list[mid]!, conversation, s)) lo = mid + 1;
    else hi = mid;
  }
  list.splice(lo, 0, conversation);
}

function rebuildForwardIndex(cache: ListCache) {
  cache.forwards = forwardChildrenByParent(cache.forwardChildren);
}

/**
 * List keys this thread belongs on. A forward child is nested under its
 * parent where the parent is listed, and stands on its own in every list
 * the parent is not in — archiving the parent must not make an unread
 * forward reply invisible in Inbox/Unread/search.
 */
function placeConversation(cache: ListCache, conversation: Conversation, s: ListState): string[] {
  const parentId = conversation.forwardParentID;
  if (parentId) cache.forwardChildren.push(conversation);
  const parentKeys = parentId ? new Set(cache.memberOf.get(parentId) ?? []) : null;
  const prefs = getAppPrefs();
  const foldSent = !prefs.legacySentMailbox;
  const foldTabs = foldedInboxTabs(prefs);
  const waitingOn = prefs.waitingEnabled;
  const keys: string[] = [];
  const add = (key: string) => {
    if (parentKeys?.has(key)) return;
    keys.push(key);
    let list = cache.lists.get(key);
    if (!list) {
      list = [];
      cache.lists.set(key, list);
    }
    if (cache.bulk) list.push(conversation);
    else insertSorted(key, list, conversation, s);
  };
  const messages = messagesForList(conversation, s.messages[conversation.id]);
  if (conversationHasScheduled(conversation.id, messages)) add("scheduled");
  const snoozed = isSnoozed(conversation.id);
  if (snoozed) add("snoozed");
  if (conversationIsOnlyScheduled(messages)) return keys;

  const mailbox = conversation.mailbox;
  // Snooze hides a thread from inbox-derived lists only. All Mail, labels,
  // Sent/Drafts and search still hold it, like Gmail.
  if (mailbox !== "spam" && mailbox !== "trash") {
    if (mailbox !== "archive" && onPrefixList(conversation, prefixSetOf(cache, "q:all"), "q:all", s)) add("all");
    if (!snoozed && conversation.unread && onPrefixList(conversation, prefixSetOf(cache, "q:unread"), "q:unread", s)) {
      add("unread");
    }
  }
  if (
    mailbox !== "drafts" &&
    !(snoozed && mailbox === "inbox") &&
    onPrefixList(conversation, prefixSetOf(cache, `box:${mailbox}`), `box:${mailbox}`, s)
  ) {
    add(`mailbox:${mailbox}`);
  }
  const sentPrefix = prefixSetOf(cache, "box:sent");
  const onSentPrefix = Boolean(conversation.gmailThreadID && sentPrefix?.has(conversation.gmailThreadID));
  if (
    mailbox !== "sent" &&
    mailbox !== "trash" &&
    mailbox !== "spam" &&
    (onSentPrefix || belongsInSentBox(conversation, messages, selfEmailSet(s.account, s.google?.email)))
  ) {
    add("mailbox:sent");
  }
  if (listedInDrafts(conversation, s, prefixSetOf(cache, "box:drafts"))) add("mailbox:drafts");
  if (mailbox === "inbox" && !snoozed) {
    const tab = conversation.inboxTab || "primary";
    // The derived tab comes from the latest message, so a sent reply can
    // re-tab a Promotions thread as Primary. Category prefix membership is
    // independent evidence: show the thread in every tab it provably sits in
    // rather than in none of them.
    const effectiveTabs = new Set<string>([tab]);
    if (conversation.gmailThreadID) {
      for (const other of ["primary", "social", "promotions", "updates", "forums"]) {
        if (prefixSetOf(cache, `box:tab:${other}`)?.has(conversation.gmailThreadID)) effectiveTabs.add(other);
      }
    }
    for (const effective of effectiveTabs) {
      if (effective === "primary") continue;
      const tabKey = `box:tab:${effective}`;
      if (onPrefixList(conversation, prefixSetOf(cache, tabKey), tabKey, s)) add(`tab:${effective}`);
    }
    const holdsPrimary = [...effectiveTabs].some((effective) => inboxHoldsTab(effective, foldTabs));
    if (holdsPrimary) {
      // Primary = inbox minus other categories: gate on the inbox page (or
      // the personal page), never on CATEGORY_PERSONAL alone.
      const onInbox = onPrefixList(conversation, prefixSetOf(cache, "box:inbox"), "box:inbox", s);
      const onPersonal = onPrefixList(conversation, prefixSetOf(cache, "box:tab:primary"), "box:tab:primary", s);
      if (onInbox || onPersonal) add("tab:primary");
    }
  }
  if (foldSent && mailbox === "sent" && !snoozed) {
    const inboxKey = inboxPrefixKey(foldTabs);
    if (onPrefixList(conversation, prefixSetOf(cache, inboxKey), inboxKey, s)) add("tab:primary");
  }
  const seenLabels = new Set<string>();
  for (const label of conversation.userLabelIDs ?? []) {
    if (seenLabels.has(label)) continue;
    seenLabels.add(label);
    const key = `label:${label}`;
    if (onPrefixList(conversation, prefixSetOf(cache, key), key, s)) add(key);
  }
  if (waitingOn && !snoozed && isWaiting(conversation, s)) add("waiting");
  return keys;
}

function rememberPlaced(cache: ListCache, conversation: Conversation, keys: string[]) {
  cache.byId.set(conversation.id, conversation);
  cache.memberOf.set(conversation.id, keys);
  if (conversation.gmailThreadID) {
    cache.gmailToId.set(conversation.gmailThreadID, conversation.id);
    const ids = cache.gmailToIds.get(conversation.gmailThreadID) ?? [];
    if (!ids.includes(conversation.id)) ids.push(conversation.id);
    cache.gmailToIds.set(conversation.gmailThreadID, ids);
  }
}

function unplace(cache: ListCache, id: string) {
  const keys = cache.memberOf.get(id);
  if (keys) {
    for (const key of keys) {
      const list = cache.lists.get(key);
      if (!list) continue;
      const index = list.findIndex((item) => item.id === id);
      if (index >= 0) list.splice(index, 1);
    }
    cache.memberOf.delete(id);
  }
  const prev = cache.byId.get(id);
  if (prev?.gmailThreadID && cache.gmailToId.get(prev.gmailThreadID) === id) cache.gmailToId.delete(prev.gmailThreadID);
  if (prev?.gmailThreadID) {
    const ids = (cache.gmailToIds.get(prev.gmailThreadID) ?? []).filter((item) => item !== id);
    if (ids.length) cache.gmailToIds.set(prev.gmailThreadID, ids);
    else cache.gmailToIds.delete(prev.gmailThreadID);
  }
  cache.byId.delete(id);
  if (prev?.forwardParentID) {
    const index = cache.forwardChildren.findIndex((item) => item.id === id);
    if (index >= 0) cache.forwardChildren.splice(index, 1);
    rebuildForwardIndex(cache);
  }
}

function relocate(cache: ListCache, conversation: Conversation, s: ListState, seen = new Set<string>()) {
  if (seen.has(conversation.id)) return;
  seen.add(conversation.id);
  const parentId = conversation.forwardParentID;
  unplace(cache, conversation.id);
  const keys = placeConversation(cache, conversation, s);
  rememberPlaced(cache, conversation, keys);
  if (conversation.forwardParentID) rebuildForwardIndex(cache);
  if (parentId) resortConversation(cache, parentId, s);
  // Forward children stand alone exactly where this thread is not listed,
  // so moving the parent re-places its children too.
  const children = cache.forwardChildren.filter(
    (child) => child.forwardParentID === conversation.id && child.id !== conversation.id,
  );
  for (const child of children) relocate(cache, cache.byId.get(child.id) ?? child, s, seen);
}

function resortConversation(cache: ListCache, id: string, s: ListState) {
  bumpConversations = null;
  const conversation = cache.byId.get(id);
  const keys = cache.memberOf.get(id);
  if (!conversation || !keys) return;
  for (const key of keys) {
    const list = cache.lists.get(key);
    if (!list) continue;
    const index = list.findIndex((item) => item.id === id);
    if (index >= 0) list.splice(index, 1);
    insertSorted(key, list, conversation, s);
  }
}

function rebuildNavCache(s: ListState, structure: MemoInputs) {
  const cache: ListCache = {
    structure,
    conversations: s.conversations,
    messages: s.messages,
    prefixes: s.listPrefixes,
    minute: Math.floor(Date.now() / 60_000),
    bulk: true,
    lists: new Map(),
    memberOf: new Map(),
    byId: new Map(),
    gmailToId: new Map(),
    gmailToIds: new Map(),
    prefixSets: new Map(),
    forwardChildren: [],
    forwards: EMPTY_FORWARDS,
  };
  // Parents first: a forward child's own lists depend on where its parent landed.
  const byIdAll = new Map(s.conversations.map((c) => [c.id, c]));
  const depthOf = (c: Conversation, seen = new Set<string>()): number => {
    if (!c.forwardParentID || seen.has(c.id)) return 0;
    seen.add(c.id);
    const parent = byIdAll.get(c.forwardParentID);
    return parent ? depthOf(parent, seen) + 1 : 1;
  };
  const ordered = [...s.conversations].sort((a, b) => depthOf(a) - depthOf(b));
  for (const conversation of ordered) {
    const keys = placeConversation(cache, conversation, s);
    rememberPlaced(cache, conversation, keys);
  }
  for (const [key, list] of cache.lists) sortList(key, list, s);
  rebuildForwardIndex(cache);
  cache.bulk = false;
  navCache = cache;
  todoListCache = null;
}

/** True when the whole index was rebuilt. */
function ensureNavLists(s: ListState): boolean {
  const structure = listStructureInputs(s);
  if (!navCache || !sameInputs(navCache.structure, structure)) {
    rebuildNavCache(s, structure);
    return true;
  }
  const cache = navCache;
  if (cache.conversations !== s.conversations && !patchConversations(cache, s)) {
    rebuildNavCache(s, structure);
    return true;
  }
  if (cache.messages !== s.messages && !patchMessages(cache, s)) {
    rebuildNavCache(s, structure);
    return true;
  }
  if (cache.prefixes !== s.listPrefixes && !patchPrefixes(cache, s)) {
    rebuildNavCache(s, structure);
    return true;
  }
  refreshWaiting(cache, s);
  return false;
}

function patchConversations(cache: ListCache, s: ListState): boolean {
  const seen = new Set<string>();
  const changed: Conversation[] = [];
  for (const conversation of s.conversations) {
    seen.add(conversation.id);
    if (cache.byId.get(conversation.id) !== conversation) changed.push(conversation);
    if (changed.length > LIST_PATCH_LIMIT) return false;
  }
  const removeIds: string[] = [];
  for (const id of cache.byId.keys()) {
    if (seen.has(id)) continue;
    removeIds.push(id);
    if (changed.length + removeIds.length > LIST_PATCH_LIMIT) return false;
  }
  for (const id of removeIds) unplace(cache, id);
  for (const conversation of changed) relocate(cache, conversation, s);
  cache.conversations = s.conversations;
  return true;
}

function patchMessages(cache: ListCache, s: ListState): boolean {
  const prev = cache.messages;
  const next = s.messages;
  const ids: string[] = [];
  const seen = new Set<string>();
  const consider = (id: string) => {
    if (seen.has(id) || prev[id] === next[id]) return;
    seen.add(id);
    ids.push(id);
  };
  for (const id of Object.keys(next)) {
    consider(id);
    if (ids.length > LIST_PATCH_LIMIT) return false;
  }
  for (const id of Object.keys(prev)) {
    consider(id);
    if (ids.length > LIST_PATCH_LIMIT) return false;
  }
  for (const id of ids) {
    const conversation = cache.byId.get(id);
    if (conversation) relocate(cache, conversation, s);
  }
  cache.messages = next;
  return true;
}

function prefixExtends(prev: readonly string[], next: readonly string[]): boolean {
  if (next.length < prev.length) return false;
  for (let i = 0; i < prev.length; i += 1) if (prev[i] !== next[i]) return false;
  return true;
}

function listKeysForPrefixKey(key: string): string[] {
  if (key === "box:inbox") return ["mailbox:inbox", "tab:primary"];
  if (key.startsWith("box:tab:")) return [`tab:${key.slice("box:tab:".length)}`, "tab:primary"];
  if (key.startsWith("box:")) return [`mailbox:${key.slice("box:".length)}`];
  if (key.startsWith("label:")) return [key];
  if (key === "q:all") return ["all"];
  if (key === "q:unread") return ["unread"];
  return [];
}

function patchPrefixes(cache: ListCache, s: ListState): boolean {
  const prev = cache.prefixes ?? {};
  const next = s.listPrefixes ?? {};
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const gmailIds: string[] = [];
  const memberIds: string[] = [];
  for (const key of keys) {
    const before = prev[key];
    const after = next[key];
    if (before === after) continue;
    // A prefix disappearing means admit-everything again for that list;
    // only a rebuild knows every thread that now belongs.
    if (before !== undefined && after === undefined) return false;
    const beforeList = before ?? [];
    const afterList = after ?? [];
    if (prefixExtends(beforeList, afterList)) {
      for (let i = beforeList.length; i < afterList.length; i += 1) gmailIds.push(afterList[i]!);
    } else {
      const beforeSet = new Set(beforeList);
      const afterSet = new Set(afterList);
      for (const id of afterList) if (!beforeSet.has(id)) gmailIds.push(id);
      for (const id of beforeList) if (!afterSet.has(id)) gmailIds.push(id);
    }
    if (before === undefined && after !== undefined) {
      // First establishment flips the list from admit-everything to
      // admit-listed. Current members not named by the new prefix must be
      // evicted; the added/removed diff alone never touches them, so small
      // prefixes (labels, Drafts, Trash…) kept showing non-members.
      for (const listKey of listKeysForPrefixKey(key)) {
        for (const member of cache.lists.get(listKey) ?? []) memberIds.push(member.id);
      }
    }
    if (gmailIds.length + memberIds.length > LIST_PATCH_LIMIT) return false;
  }
  cache.prefixes = s.listPrefixes;
  cache.prefixSets = new Map();
  const seen = new Set<string>();
  const relocateId = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const conversation = cache.byId.get(id);
    if (conversation) relocate(cache, conversation, s);
  };
  for (const gmailId of gmailIds) {
    // A fork/forward child can share the parent's gmailThreadID; relocate all.
    for (const id of cache.gmailToIds.get(gmailId) ?? []) relocateId(id);
  }
  for (const id of memberIds) relocateId(id);
  return true;
}

/** Waiting membership follows the clock. The other lists do not. */
function refreshWaiting(cache: ListCache, s: ListState) {
  const minute = Math.floor(Date.now() / 60_000);
  if (cache.minute === minute) return;
  cache.minute = minute;
  // Snooze wake follows the clock too: if the timer was missed (sleep), a
  // due thread re-places into its mailbox lists within the minute.
  for (const conversation of s.conversations) {
    const keys = cache.memberOf.get(conversation.id) ?? [];
    if (keys.includes("snoozed") !== isSnoozed(conversation.id)) {
      relocate(cache, cache.byId.get(conversation.id) ?? conversation, s);
    }
  }
  const waitingOn = getAppPrefs().waitingEnabled;
  const next: Conversation[] = [];
  for (const conversation of s.conversations) {
    if (isSnoozed(conversation.id)) continue;
    const messages = messagesForList(conversation, s.messages[conversation.id]);
    if (conversationIsOnlyScheduled(messages)) continue;
    const keys = cache.memberOf.get(conversation.id) ?? [];
    const was = keys.includes("waiting");
    const now = waitingOn && isWaiting(conversation, s);
    if (now === was) {
      if (now) next.push(conversation);
      continue;
    }
    if (now) {
      keys.push("waiting");
      cache.memberOf.set(conversation.id, keys);
      next.push(conversation);
    } else {
      cache.memberOf.set(
        conversation.id,
        keys.filter((key) => key !== "waiting"),
      );
    }
  }
  sortList("waiting", next, s);
  cache.lists.set("waiting", next);
}

function computeListedConversations(s: ListState): Conversation[] {
  const query = s.search.trim();
  if (query) {
    const remote = s.remoteSearch && s.remoteSearch.query === query ? s.remoteSearch : null;
    if (remote) {
      const byId = new Map(s.conversations.map((conversation) => [conversation.id, conversation]));
      const ordered: Conversation[] = [];
      const orderedIds = new Set(remote.ids);
      for (const id of remote.ids) {
        const conversation = byId.get(id);
        if (!conversation) continue;
        // A forward child nests under its parent when both match; on its
        // own it is a normal search result.
        if (conversation.forwardParentID && orderedIds.has(conversation.forwardParentID)) continue;
        ordered.push(conversation);
      }
      return ordered;
    }
    const selfEmails = [
      s.account?.email,
      s.google?.email,
      ...(s.account?.selfEmails ?? []),
    ].filter((email): email is string => Boolean(email));
    const entries = s.conversations
      .map((conversation) => {
        const hit = mailMatches(conversation, messagesForList(conversation, s.messages[conversation.id]), {
          people: s.people,
          labels: s.gmailLabels,
          selfEmails,
          snoozed: isSnoozed(conversation.id),
        }, query);
        return hit ? { conversation, score: hit.score } : null;
      })
      .filter((entry): entry is { conversation: Conversation; score: number } => entry !== null);
    const matchedIds = new Set(entries.map((entry) => entry.conversation.id));
    return entries
      .filter(
        (entry) =>
          !entry.conversation.forwardParentID || !matchedIds.has(entry.conversation.forwardParentID),
      )
      .sort(
        (a, b) =>
          b.score - a.score ||
          conversationSortTime(b.conversation, s.messages[b.conversation.id]) -
            conversationSortTime(a.conversation, s.messages[a.conversation.id]) ||
          a.conversation.id.localeCompare(b.conversation.id),
      )
      .map((entry) => entry.conversation);
  }
  const prefixKey = listPrefixKey(s.nav, foldedInboxTabs(getAppPrefs()));
  const prefix = prefixKey ? s.listPrefixes?.[prefixKey] : undefined;
  const onPrefix = prefix ? new Set(prefix) : null;
  const matched = s.conversations.filter((c) => {
    if (prefixKey === "box:drafts") return listedInDrafts(c, s, onPrefix);
    return inNav(c, s.nav, s) && onPrefixList(c, onPrefix, prefixKey, s);
  });
  const matchedIds = new Set(matched.map((c) => c.id));
  const matches = matched.filter((c) => !c.forwardParentID || !matchedIds.has(c.forwardParentID));
  const snoozedNav = s.nav.kind === "snoozed";
  const scheduledNav = s.nav.kind === "scheduled";
  // Parse each thread's sort time once instead of on every comparison.
  const sortTimes = new Map<Conversation, number>();
  if (!snoozedNav && !scheduledNav) {
    for (const c of matches) sortTimes.set(c, conversationSortTime(c, s.messages[c.id]));
  }
  const importantSort = usesImportantInboxSort(resolveNav(s.nav, getAppPrefs().inboxSortMode));
  return matches.sort((a, b) => {
    if (importantSort && !snoozedNav && !scheduledNav) {
      return compareImportantInbox(a, b, (row) => sortTimes.get(row) ?? conversationSortTime(row));
    }
    if (!snoozedNav && !scheduledNav && Boolean(a.pinnedAt) !== Boolean(b.pinnedAt)) {
      return a.pinnedAt ? -1 : 1;
    }
    if (snoozedNav) {
      return (getSnoozedUntil(a.id) ?? "").localeCompare(getSnoozedUntil(b.id) ?? "");
    }
    if (scheduledNav) {
      return (soonestScheduledAt(a.id, messagesForList(a, s.messages[a.id])) ?? "").localeCompare(
        soonestScheduledAt(b.id, messagesForList(b, s.messages[b.id])) ?? "",
      );
    }
    return (
      (sortTimes.get(b) ?? conversationSortTime(b, s.messages[b.id])) -
        (sortTimes.get(a) ?? conversationSortTime(a, s.messages[a.id])) ||
      a.id.localeCompare(b.id)
    );
  });
}

export function navForConversation(c: Conversation): Nav {
  if (conversationIsOnlyScheduled(messagesForList(c, state.messages[c.id]))) return { kind: "scheduled" };
  if (isSnoozed(c.id)) return { kind: "snoozed" };
  const prefs = getAppPrefs();
  const foldSent = !prefs.legacySentMailbox;
  if (c.mailbox === "inbox") {
    const tab = c.inboxTab ?? "primary";
    if (tab !== "primary" && inboxHoldsTab(tab, foldedInboxTabs(prefs))) {
      return { kind: "tab", tab: "primary" };
    }
    return { kind: "tab", tab };
  }
  if (c.mailbox === "sent" && foldSent) return defaultInboxNav(prefs.inboxSortMode);
  return { kind: "mailbox", mailbox: c.mailbox };
}

function inNav(
  c: Conversation,
  nav: Nav,
  s: CountState & { listPrefixes?: Record<string, string[]> },
): boolean {
  const prefs = getAppPrefs();
  const foldSent = !prefs.legacySentMailbox;
  const resolved = resolveNav(nav, prefs.inboxSortMode);
  if (resolved.kind === "scheduled") return conversationHasScheduled(c.id, messagesForList(c, s.messages[c.id]));
  if (resolved.kind === "snoozed") return isSnoozed(c.id);
  if (isSnoozed(c.id)) {
    // Snooze hides inbox-derived lists only; All Mail, labels and the other
    // mailboxes still hold the thread, like Gmail.
    const snoozeVisible =
      resolved.kind === "all" ||
      resolved.kind === "label" ||
      (resolved.kind === "mailbox" && resolved.mailbox !== "inbox");
    if (!snoozeVisible) return false;
  }
  if (conversationIsOnlyScheduled(messagesForList(c, s.messages[c.id]))) return false;
  if (resolved.kind === "unread") {
    // The whole account, same set as `is:unread -in:spam -in:trash`. Older pages fill in as you scroll.
    return c.unread && c.mailbox !== "spam" && c.mailbox !== "trash";
  }
  if (resolved.kind === "all") {
    // All Mail holds inbox, sent, and drafts. Archive, Spam, and Trash stay on their own rows.
    return c.mailbox !== "spam" && c.mailbox !== "trash" && c.mailbox !== "archive";
  }
  if (resolved.kind === "waiting") {
    if (!getAppPrefs().waitingEnabled) return false;
    return isWaiting(c, s);
  }
  if (resolved.kind === "todo") {
    const todoLabelId = resolveTodoLabelId(state.gmailLabels);
    return inTodoList(c, {
      todoLabelId,
      lingerId: state.todoLingerId,
      selectedId: state.selectedID,
    });
  }
  if (resolved.kind === "z8l") {
    if (foldSent && resolved.bucket === "imbox" && c.mailbox === "sent") return true;
    return c.mailbox === "inbox" && z8lBucketFor(c, s.messages[c.id] ?? []) === resolved.bucket;
  }
  if (resolved.kind === "tab") {
    if (foldSent && resolved.tab === "primary" && c.mailbox === "sent") return true;
    if (c.mailbox !== "inbox") return false;
    // Category prefix membership is evidence independent of the derived tab
    // (a sent reply can re-tab the thread); either one places it.
    const prefixes = s.listPrefixes ?? state.listPrefixes;
    const onTabPrefix = Boolean(
      c.gmailThreadID && prefixes?.[`box:tab:${resolved.tab}`]?.includes(c.gmailThreadID),
    );
    if (resolved.tab === "primary") {
      return inboxHoldsConversation(c, foldedInboxTabs(prefs)) || onTabPrefix;
    }
    return c.inboxTab === resolved.tab || onTabPrefix;
  }
  if (resolved.kind === "label") return (c.userLabelIDs ?? []).includes(resolved.id);
  if (resolved.kind === "mailbox" && resolved.mailbox === "sent") {
    if (c.mailbox === "trash" || c.mailbox === "spam") return false;
    const onSentPrefix = Boolean(c.gmailThreadID && state.listPrefixes["box:sent"]?.includes(c.gmailThreadID));
    return onSentPrefix || belongsInSentBox(c, messagesForList(c, s.messages[c.id]), selfEmailSet(s.account, s.google?.email));
  }
  if (resolved.kind === "mailbox" && resolved.mailbox === "drafts") {
    if (c.mailbox === "trash" || c.mailbox === "spam") return false;
    if (c.mailbox === "drafts") return true;
    return hasOpenDraft(c, s);
  }
  return c.mailbox === resolved.mailbox;
}

export function unreadCount(s: CountState & { accountUnread?: number | null; labelCounts?: LabelCounts | null }, nav: Nav): number {
  const resolved = resolveNav(nav, getAppPrefs().inboxSortMode);
  // Gmail's total, including threads this window has not downloaded yet.
  const remote =
    resolved.kind === "tab" && resolved.tab === "primary"
      ? remoteInboxUnread(s.labelCounts, foldedInboxTabs(getAppPrefs()))
      : remoteNavCount(s.labelCounts, resolved);
  // Gmail label counts include snoozed inbox threads (snooze does not remove
  // INBOX in Gmail); the lists hide them, so the badge subtracts the snoozed
  // unread threads this window knows about.
  const snoozedHidden = s.conversations.filter((c) => {
    if (!c.unread || !isSnoozed(c.id)) return false;
    if (resolved.kind === "unread") return c.mailbox !== "spam" && c.mailbox !== "trash";
    if (resolved.kind === "tab" && resolved.tab === "primary") {
      return c.mailbox === "inbox" && inboxHoldsTab(c.inboxTab, foldedInboxTabs(getAppPrefs()));
    }
    if (resolved.kind === "tab") return c.mailbox === "inbox" && c.inboxTab === resolved.tab;
    if (resolved.kind === "mailbox" && resolved.mailbox === "inbox") return c.mailbox === "inbox";
    return false;
  }).length;
  if (remote !== null) return Math.max(0, remote - snoozedHidden);
  if (resolved.kind === "unread" && typeof s.accountUnread === "number") {
    return Math.max(0, s.accountUnread - snoozedHidden);
  }
  return memoCount(s, `unread|${JSON.stringify(nav)}`, () => s.conversations.filter((c) => c.unread && inNav(c, nav, s)).length);
}

type CountFast = {
  conversations: Conversation[];
  messages: AppState["messages"];
  key: string;
  count: number;
};

/**
 * Keep a mailbox total when only a few threads changed.
 * Returns null when the change is too wide and the caller must count again.
 */
function patchedCount(
  cache: CountFast | null,
  s: CountState,
  key: string,
  member: (conversation: Conversation, messages: AppState["messages"]) => boolean,
): CountFast | null {
  if (!cache || cache.key !== key) return null;
  const indexes = changedThreadIndexes(cache.conversations, s.conversations);
  if (!indexes) return null;
  let count = cache.count;
  const seen = new Set<number>();
  const adjust = (index: number) => {
    if (seen.has(index)) return;
    seen.add(index);
    const before = cache.conversations[index]!;
    const after = s.conversations[index]!;
    const was = member(before, cache.messages);
    const now = member(after, s.messages);
    if (was !== now) count += now ? 1 : -1;
  };
  for (const index of indexes) adjust(index);
  if (s.messages !== cache.messages) {
    let extra = 0;
    const seenIds = new Set(indexes.map((index) => s.conversations[index]!.id));
    const consider = (id: string) => {
      if (seenIds.has(id)) return;
      extra += 1;
      if (extra > 8) return;
      const index = s.conversations.findIndex((conversation) => conversation.id === id);
      if (index >= 0) adjust(index);
    };
    for (const id of Object.keys(s.messages)) {
      if (cache.messages[id] === s.messages[id]) continue;
      consider(id);
      if (extra > 8) return null;
    }
    for (const id of Object.keys(cache.messages)) {
      if (id in s.messages) continue;
      consider(id);
      if (extra > 8) return null;
    }
  }
  return { conversations: s.conversations, messages: s.messages, key, count: Math.max(0, count) };
}

let draftFast: CountFast | null = null;

/** Every draft the Drafts list shows. Gmail's label total can lag a local delete or a sync, so the badge does not use it. */
export function draftCount(s: CountState & { listPrefixes?: Record<string, string[]> }): number {
  const ids = s.listPrefixes?.["box:drafts"] ?? [];
  const onPrefix = ids.length > 0 ? new Set(ids) : null;
  const key = `drafts|${ids.join("\n")}|${s.account?.email ?? ""}|${s.google?.email ?? ""}`;
  const patched = patchedCount(draftFast, s, key, (conversation, messages) =>
    listedInDrafts(conversation, { ...s, messages }, onPrefix),
  );
  if (patched) {
    draftFast = patched;
    return patched.count;
  }
  const count = memoCount(s, key, () => s.conversations.filter((c) => listedInDrafts(c, s, onPrefix)).length);
  draftFast = { conversations: s.conversations, messages: s.messages, key, count };
  return count;
}

/** Unread threads currently shown in a sidebar list. */
export function unreadConversationIds(nav: Nav, s: CountState = state): string[] {
  return s.conversations.filter((c) => c.unread && inNav(c, nav, s)).map((c) => c.id);
}

/** One walk for every pulse row. Each stop used to scan the mailbox on its own. */
export function unreadIdsByNav(s: CountState, navs: readonly Nav[]): string[][] {
  const ids = navs.map(() => [] as string[]);
  for (const conversation of s.conversations) {
    if (!conversation.unread) continue;
    for (let i = 0; i < navs.length; i += 1) {
      if (inNav(conversation, navs[i]!, s)) ids[i]!.push(conversation.id);
    }
  }
  return ids;
}

let waitingFast: {
  conversations: Conversation[];
  messages: AppState["messages"];
  selves: string;
  count: number;
} | null = null;

function waitingSelves(s: CountState): string {
  return `${s.account?.email ?? ""}|${s.google?.email ?? ""}|${(s.account?.selfEmails ?? []).join(",")}`;
}

/** A few replaced threads. Null means the mailbox moved enough to count again from scratch. */
function changedThreadIndexes(prev: readonly Conversation[], next: readonly Conversation[]): number[] | null {
  if (prev.length !== next.length) return null;
  const changed: number[] = [];
  for (let i = 0; i < next.length; i += 1) {
    const before = prev[i]!;
    const after = next[i]!;
    if (before === after) continue;
    if (before.id !== after.id) return null;
    changed.push(i);
    if (changed.length > 8) return null;
  }
  return changed;
}

export function waitingCount(s: CountState): number {
  if (!getAppPrefs().waitingEnabled) return 0;
  const selves = waitingSelves(s);
  const prev = waitingFast;
  if (prev && prev.selves === selves && prev.conversations === s.conversations && prev.messages === s.messages) return prev.count;
  const indexes = prev && prev.selves === selves ? changedThreadIndexes(prev.conversations, s.conversations) : null;
  if (prev && indexes) {
    let count = prev.count;
    const seen = new Set<number>();
    const adjust = (index: number) => {
      if (seen.has(index)) return;
      seen.add(index);
      const before = prev.conversations[index]!;
      const after = s.conversations[index]!;
      const was = !isSnoozed(before.id) && isWaiting(before, { ...s, messages: prev.messages });
      const now = !isSnoozed(after.id) && isWaiting(after, s);
      if (was !== now) count += now ? 1 : -1;
    };
    for (const index of indexes) adjust(index);
    if (s.messages !== prev.messages) {
      let extra = 0;
      let tooMany = false;
      const seenIds = new Set(indexes.map((index) => s.conversations[index]!.id));
      for (const id of Object.keys(s.messages)) {
        if (prev.messages[id] === s.messages[id] || seenIds.has(id)) continue;
        extra += 1;
        if (extra > 8) {
          tooMany = true;
          break;
        }
        const index = s.conversations.findIndex((conversation) => conversation.id === id);
        if (index >= 0) adjust(index);
      }
      if (tooMany) {
        waitingFast = null;
      } else {
        waitingFast = { conversations: s.conversations, messages: s.messages, selves, count: Math.max(0, count) };
        return Math.max(0, count);
      }
    } else {
      waitingFast = { conversations: s.conversations, messages: s.messages, selves, count: Math.max(0, count) };
      return Math.max(0, count);
    }
  }
  const count = memoCount(s, "waiting", () => s.conversations.filter((c) => !isSnoozed(c.id) && isWaiting(c, s)).length);
  waitingFast = { conversations: s.conversations, messages: s.messages, selves, count };
  return count;
}

export function todoCount(
  s: CountState & { labelCounts?: LabelCounts | null; gmailLabels?: GmailLabel[]; todoLingerId?: string | null; selectedID?: string | null },
): number {
  const labels = s.gmailLabels ?? state.gmailLabels;
  const todoLabelId = resolveTodoLabelId(labels);
  const remote = todoRemoteCount(s.labelCounts ?? state.labelCounts, todoLabelId);
  const lingerId = s.todoLingerId ?? state.todoLingerId;
  const selectedId = s.selectedID ?? state.selectedID;
  return memoCount(s, `todo|${todoLabelId ?? ""}|${remote ?? ""}|${lingerId ?? ""}|${selectedId ?? ""}`, () =>
    todoOpenCount(s.conversations, { todoLabelId, remote, lingerId, selectedId, isSnoozed }),
  );
}

let scheduledFast: CountFast | null = null;

export function scheduledCount(s: CountState = state): number {
  const key = "scheduled";
  const patched = patchedCount(scheduledFast, s, key, (conversation, messages) =>
    conversationHasScheduled(conversation.id, messagesForList(conversation, messages[conversation.id])),
  );
  if (patched) {
    scheduledFast = patched;
    return patched.count;
  }
  const count = memoCount(s, key, () =>
    s.conversations.filter((c) => conversationHasScheduled(c.id, messagesForList(c, s.messages[c.id]))).length,
  );
  scheduledFast = { conversations: s.conversations, messages: s.messages, key, count };
  return count;
}

type WaitingMemo = {
  messages: Message[] | undefined;
  selves: string;
  prefs: unknown;
  ext: number;
  minute: number;
  status: WaitingStatus | null;
};

/** Waiting status per thread, remembered until that thread's messages, the self addresses, prefs, dismissals or the minute change. */
const waitingMemo = new WeakMap<Conversation, WaitingMemo>();

function waitingStatusFor(c: Conversation, s: Pick<AppState, "account" | "google" | "messages">): WaitingStatus | null {
  const messages = s.messages[c.id];
  const selves = `${s.account?.email ?? ""}|${s.google?.email ?? ""}|${(s.account?.selfEmails ?? []).join(",")}`;
  const prefs = getAppPrefs();
  const minute = Math.floor(Date.now() / 60_000);
  const hit = waitingMemo.get(c);
  if (
    hit &&
    hit.messages === messages &&
    hit.selves === selves &&
    hit.prefs === prefs &&
    hit.ext === externalListVersion &&
    hit.minute === minute
  ) {
    return hit.status;
  }
  const status = waitingStatus(c, waitingCtx(s));
  waitingMemo.set(c, { messages, selves, prefs, ext: externalListVersion, minute, status });
  return status;
}

function isWaiting(c: Conversation, s: CountState): boolean {
  return waitingStatusFor(c, s) === "waiting";
}

export function conversationWaitingStatus(c: Conversation, s: CountState = state): WaitingStatus | null {
  if (!getAppPrefs().waitingEnabled) return null;
  return waitingStatusFor(c, s);
}

function overlaySnoozeUnread(conversations: Conversation[]): Conversation[] {
  return conversations.map((c) => (holdsResurfaceUnread(c.id) && !c.unread ? { ...c, unread: true } : c));
}

export function userLabelsOn(conversation: Conversation, labels: GmailLabel[] = state.gmailLabels): GmailLabel[] {
  const todoId = resolveTodoLabelId(labels);
  return (conversation.userLabelIDs ?? [])
    .filter((id) => id !== todoId)
    .map((id) => {
      const byID = labels.find((label) => label.id === id);
      if (byID) return byID;
      const needle = id.toLowerCase();
      const byName = labels.find((label) => label.name.toLowerCase() === needle);
      return byName ?? { id, name: id, type: "user" };
    })
    .filter((label) => !isSystemLabel(label));
}

function withLockedNames(people: Record<string, Person>): Record<string, Person> {
  const locked = loadLockedNames();
  const entries = Object.entries(locked);
  if (entries.length === 0) return people;
  let next = people;
  for (const [email, name] of entries) {
    const prev = next[email];
    if (prev?.nameLocked && prev.name === name) continue;
    if (next === people) next = { ...people };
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
      signaturePhones: prev?.signaturePhones,
      signatureLocked: prev?.signatureLocked,
      nameLocked: true,
      pictureURL: prev?.pictureURL,
      lastEmailedAt: prev?.lastEmailedAt,
    };
  }
  return next;
}

function samePersonProfile(a: Person, b: Person): boolean {
  return (
    a.name === b.name &&
    a.initials === b.initials &&
    a.title === b.title &&
    a.company === b.company &&
    a.phone === b.phone &&
    a.website === b.website &&
    a.address === b.address &&
    a.signatureText === b.signatureText &&
    a.nameSource === b.nameSource &&
    a.nameLocked === b.nameLocked
  );
}

function enrichPeopleFromMessages(
  people: Record<string, Person>,
  messages: Record<string, Message[]>,
  account?: { email: string; selfEmails?: string[] } | null,
): Record<string, Person> {
  let next = people;
  const selfEmails = selfEmailSet(account);
  for (const list of Object.values(messages)) {
    for (const message of list) {
      // Older builds copied signatures out of the quoted history into `signatureBody`. Cut there.
      const signature = cutAtQuote(message.signatureBody ?? "");
      if (!signature) continue;
      const key = message.from.toLowerCase();
      const prev = next[key] ?? next[message.from];
      if (!prev) continue;
      const applied = applyingProfile(prev, parseProfile(signature, prev.name, key), signature, {
        isSelf: selfEmails.has(key),
      });
      if (samePersonProfile(prev, applied)) continue;
      if (next === people) next = { ...people };
      next[key] = applied;
    }
  }
  return next;
}

function emptyMailbox(): Pick<AppState, "account" | "people" | "conversations" | "messages" | "selectedID"> {
  return {
    account: null,
    people: {},
    conversations: [],
    messages: {},
    selectedID: null,
  };
}

function pickSelected(conversations: Conversation[], nav: Nav, current: string | null): string | null {
  const listed = listedConversations({ ...state, conversations, nav });
  if (current && listed.some((c) => c.id === current)) return current;
  return listed[0]?.id ?? null;
}

/** After a sync mailbox move, pick the neighbour the local archive path would open. */
function syncMailboxMovePick(
  conversations: Conversation[],
  messages: AppState["messages"],
  selectedBeforeSwap: string | null,
  listPrefixes: AppState["listPrefixes"],
): { movedOff: boolean; listedPick: string | null } {
  const current = selectedBeforeSwap ? conversations.find((item) => item.id === selectedBeforeSwap) : undefined;
  const previous = selectedBeforeSwap
    ? state.conversations.find((item) => item.id === selectedBeforeSwap)
    : undefined;
  const next = { ...state, conversations, messages, listPrefixes };
  const listed = listedConversations(next);
  const stillListed = Boolean(current && listed.some((item) => item.id === current.id));
  const movedOff = syncMovedOpenThreadOffList({
    stillPresent: Boolean(current),
    mailboxChanged: Boolean(previous && current && previous.mailbox !== current.mailbox),
    stillListed,
    modalOpen: state.settingsOpen || Boolean(state.contactPageEmail),
    spacesOpen: state.spacesOpen,
  });
  if (!movedOff || !selectedBeforeSwap) return { movedOff, listedPick: null };
  const neighbor = neighborAfter(listedConversations(state), selectedBeforeSwap);
  const listedPick =
    neighbor && listed.some((item) => item.id === neighbor) ? neighbor : (listed[0]?.id ?? null);
  return { movedOff, listedPick };
}

const OPEN_THREAD_KEY = "z8l.openThread";

/** Last thread this account had open. `id: null` means the reading pane was closed. */
function readOpenThread(account: string): { known: boolean; id: string | null } {
  if (!account || typeof localStorage === "undefined") return { known: false, id: null };
  try {
    const raw = localStorage.getItem(OPEN_THREAD_KEY);
    if (!raw) return { known: false, id: null };
    const parsed = JSON.parse(raw) as { account?: string; id?: string | null };
    if (parsed.account !== account) return { known: false, id: null };
    if (parsed.id === null) return { known: true, id: null };
    if (typeof parsed.id === "string" && parsed.id) return { known: true, id: parsed.id };
    return { known: false, id: null };
  } catch {
    return { known: false, id: null };
  }
}

function writeOpenThread(account: string, id: string | null) {
  if (!account || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(OPEN_THREAD_KEY, JSON.stringify({ account, id }));
  } catch {
    /* storage unavailable */
  }
}


function snapshotFlags(boot: BootstrapFlags): Partial<AppState> {
  return {
    uiPreview: Boolean(boot.uiPreview),
    oauthConfigured: boot.oauthConfigured,
    scheduleConfigured: boot.scheduleConfigured,
    electron: boot.electron,
    google: boot.google,
    signingIn: boot.signingIn,
    authError: boot.authError,
    syncFraction: boot.syncFraction,
    syncLabel: boot.syncLabel,
    syncHealth: boot.syncHealth ?? { status: "unknown", consecutiveFailures: 0, lastFailureAt: null },
    lastSyncedAt: boot.lastSyncedAt ?? null,
    mailSyncing: Boolean(boot.mailSyncing),
    firstSync: boot.firstSync,
    accountUnread: boot.accountUnread ?? null,
    labelCounts: boot.labelCounts ?? null,
    listPrefixes: boot.listPrefixes ?? {},
    listFill: boot.listFill ?? null,
  };
}

function threadNeedsBody(id: string): boolean {
  if (!showsMail(state) || id === state.selectedID) return false;
  if (threadBodyReady(state.messages[id]) || threadBodyCached(id)) return false;
  return threadNeedsWarm(state.messages[id]);
}

/** Live mode: after j/k settles, warm the next few threads in the direction of travel. */
const threadPrefetcher = createPrefetcher({
  listed: () => listedConversations().map((c) => c.id),
  fetch: (ids) => void desktopAPI()?.prefetchThreads?.(ids, { lane: "nudge" }),
});

const hoverPrefetcher = createHoverPrefetcher({
  needsBody: (id) => threadNeedsBody(id),
  fetch: (ids) => void desktopAPI()?.prefetchThreads?.(ids, { lane: "nudge" }),
});

/** Rows in the viewport. Background priority, and only after the list has sat still. */
const visiblePrefetcher = createVisiblePrefetcher({
  needs: (id) => threadNeedsBody(id),
  want: (ids) => void desktopAPI()?.prefetchThreads?.([...ids], { lane: "visible", enqueue: false }),
  fetch: (ids) => void desktopAPI()?.prefetchThreads?.(ids, { lane: "visible" }),
});

/** Pointer rested on a list row: warm that thread's full body before the click. */
export function warmThreadOnHover(id: string) {
  hoverPrefetcher.enter(id);
}

/**
 * Pointer went down on a row. A press is a real open, so the fetch starts now,
 * at interactive priority, and does not wait for the hover dwell.
 */
export function warmThreadNow(id: string) {
  hoverPrefetcher.leave(id);
  if (!showsMail(state) || !threadNeedsBody(id)) return;
  void desktopAPI()?.hydrateThread(id);
}

/** Warm the threads currently on screen. The open row is left to the click. */
export function warmVisibleThreads(ids: readonly string[]) {
  protectThreadBodies(ids);
  visiblePrefetcher.schedule(ids);
}

export function leaveThreadHover(id: string) {
  hoverPrefetcher.leave(id);
}

/** What main last sent (before this window's overlays) and where it sits in the push stream. */
let rawMail: RawMailbox | null = null;
let mailSeq = 0;
/** Bumped on every Connect / Cancel so a late snapshot cannot revive a canceled sign-in. */
let googleSignInAttempt = 0;
let suppressCanceledSignIn = false;
let authErrorBeforeSignIn: string | null = null;

function isCanceledSignInMessage(message: string | null | undefined): boolean {
  return Boolean(message && /canceled|cancelled/i.test(message));
}
/** Banner click that arrived before the thread was in this window. */
const notifiedOpen = new NotificationOpenQueue();

function requestOpenNotifiedConversation(id: string) {
  notifiedOpen.request(id);
  revealNotifiedConversation();
}

/** Another device read or dismissed this thread. Update local unread state, then let the next delta confirm. */
function applyRemoteNotificationDismiss(payload: { threadId?: string; unreadCount?: number; conversationID?: string }) {
  const threadId = typeof payload.threadId === "string" ? payload.threadId.trim() : "";
  const conversationID = typeof payload.conversationID === "string" ? payload.conversationID.trim() : "";
  const conversation =
    (conversationID ? state.conversations.find((item) => item.id === conversationID) : undefined) ??
    (threadId ? state.conversations.find((item) => item.gmailThreadID === threadId) : undefined);
  if (conversation?.unread) {
    const list = state.messages[conversation.id] ?? [];
    set({
      conversations: state.conversations.map((item) => (item.id === conversation.id ? { ...item, unread: false } : item)),
      messages: {
        ...state.messages,
        [conversation.id]: list.map((message) => (message.unread ? { ...message, unread: false } : message)),
      },
    });
  }
  applyDockBadge(applyRemoteUnreadCount(payload.unreadCount, unreadCount(state, { kind: "unread" })));
}

/**
 * Open the banner's thread wherever it lives: switch to its mailbox, label, tab or bucket,
 * and leave a search or split that would keep it off screen. Then tell main it opened.
 */
function revealNotifiedConversation() {
  if (!notifiedOpen.pending()) return;
  const plan = notifiedOpen.take({
    conversationIDs: state.conversations.map((item) => item.id),
    search: state.search,
    remoteSearch: state.remoteSearch,
    threadLayout: state.threadLayout,
  });
  if (!plan) return;
  readingClosed = false;
  if (plan.clearSearch) {
    cancelRemoteSearch();
    set({ search: "", remoteSearch: null });
  }
  if (plan.dropLayout) set({ threadLayout: null });
  actions().openConversation(plan.conversationID);
  desktopAPI()?.openedConversation?.(plan.conversationID);
}

function residentMessageIds(
  messages: Record<string, Message[]>,
  selectedID: string | null,
  layout: ThreadLayout | null,
  conversations: Conversation[] = [],
): Set<string> {
  const keep = new Set<string>();
  if (selectedID) keep.add(selectedID);
  for (const id of layout?.ids ?? []) keep.add(id);
  for (const conversation of conversations) {
    if (selectedID && conversation.forwardParentID === selectedID) keep.add(conversation.id);
    if (layout?.ids.some((id) => conversation.forwardParentID === id)) keep.add(conversation.id);
  }
  for (const [id, list] of Object.entries(messages)) {
    if (list.some((message) => message.isDraft || message.scheduledAt || message.scheduleId)) keep.add(id);
  }
  return keep;
}

/** The window keeps the open thread, a split, and drafts. Prefetched bodies live in threadBodyCache. */
function pruneMessages(
  messages: Record<string, Message[]>,
  selectedID: string | null,
  layout: ThreadLayout | null,
  conversations: Conversation[] = [],
): Record<string, Message[]> {
  const keep = residentMessageIds(messages, selectedID, layout, conversations);
  let dropped = false;
  const next: Record<string, Message[]> = {};
  for (const [id, list] of Object.entries(messages)) {
    if (!keep.has(id)) {
      dropped = true;
      continue;
    }
    next[id] = list;
  }
  return dropped ? next : messages;
}

let mailDbRecoveryToasted = false;
let scheduledFailureCheckAt = 0;

/**
 * A scheduled send the worker gave up on stays as a failed record server-side
 * (and the sender is mailed). Mirror that here: once a due schedule reads
 * back failed, toast it and keep the local record so the draft stays visible
 * as failed instead of quietly disappearing at its send time.
 */
function checkScheduledSendFailures() {
  const api = desktopAPI();
  if (!api?.getScheduledMail || !showsMail(state)) return;
  const now = Date.now();
  if (now - scheduledFailureCheckAt < 60_000) return;
  const due = listScheduledSends().filter(
    (record) => record.scheduleId && !record.failure && Date.parse(record.sendAt) <= now,
  );
  if (due.length === 0) return;
  scheduledFailureCheckAt = now;
  for (const record of due) {
    void api
      .getScheduledMail(record.scheduleId!)
      .then((worker) => {
        const failure = scheduledFailureFromRecord(worker as Record<string, unknown> | null);
        if (!failure) return;
        patchScheduledSend(record.messageID, { failure });
        set({ scheduleEpoch: state.scheduleEpoch + 1 });
        pushActionToast({
          verb: "A scheduled email did not send",
          detail: "The draft is still in Gmail Drafts.",
          undoable: false,
          tone: "error",
        });
      })
      .catch(() => undefined);
  }
}

let pinnedSyncSubscribed = false;
function reconcilePinnedConversations<T extends { id: string; pinnedAt: string | null }>(conversations: T[], email: string): T[] {
  if (!email) return conversations;
  const result = reconcilePins(conversations, pinnedListFor(email));
  if (result.seed) seedPinnedList(email, result.seed);
  for (const write of result.mainWrites) void desktopAPI()?.pin(write.id, write.pinned);
  return result.conversations;
}
function subscribePinnedSync() {
  if (pinnedSyncSubscribed) return;
  pinnedSyncSubscribed = true;
  onPinnedThreadsChanged(() => {
    const email = state.account?.email ?? state.google?.email ?? "";
    if (!email || state.conversations.length === 0) return;
    const next = reconcilePinnedConversations(state.conversations, email);
    if (next.some((c, i) => c !== state.conversations[i])) set({ conversations: next });
  });
}

function applySnapshot(boot: Bootstrap, resetSelection = false) {
  if (!resetSelection && typeof boot.seq === "number" && boot.seq < mailSeq) return;
  if (boot.account || !boot.signingIn) noteAccountForLocalState(boot.account?.email ?? null);
  if (resetSelection) mailboxUndo.clear();
  checkScheduledSendFailures();
  if (boot.mailDbRecovered && !mailDbRecoveryToasted) {
    mailDbRecoveryToasted = true;
    pushActionToast({
      verb: "Local mailbox was corrupt and is rebuilding from Gmail",
      detail: "The damaged file was kept aside, not deleted.",
      undoable: false,
      tone: "error",
    });
  }
  mailSeq = boot.seq ?? 0;
  const local = localInboxFromSnapshot(boot, { conversations: [], messages: {}, people: {} });
  rawMail = local.showMail
    ? { conversations: local.conversations, messages: local.messages, people: local.people, gmailLabels: boot.gmailLabels }
    : null;
  const flags = snapshotFlags(boot);
  if (suppressCanceledSignIn && !boot.google) {
    flags.signingIn = false;
    if (isCanceledSignInMessage(boot.authError)) flags.authError = null;
  } else if (suppressCanceledSignIn && boot.google && !boot.signingIn) {
    flags.signingIn = false;
    if (!boot.authError || isCanceledSignInMessage(boot.authError)) {
      flags.authError = authErrorAfterCancel(authErrorBeforeSignIn, true);
    }
    suppressCanceledSignIn = false;
  } else if (!boot.signingIn) {
    suppressCanceledSignIn = false;
  }

  if (!showsMail(boot)) {
    resetMailNotifications();
    cancelRemoteSearch();
    set({
      ...flags,
      ...emptyMailbox(),
      nav: defaultInboxNav(getAppPrefs().inboxSortMode),
      search: "",
      remoteSearch: null,
      composing: false,
      compose: emptyCompose,
      settingsOpen: false,
      spacesOpen: false,
      contactPageEmail: null,
    });
    return;
  }

  const pendingMail = overlayPendingSends(boot);
  const mail = overlayScheduledSends(pendingMail);
  const conversationSwap = new Map(pendingMail.conversationSwaps.map((swap) => [swap.localID, swap.gmailID]));
  const remoteLabels = applyRemoteGmailLabels(boot.gmailLabels);
  const conversations = reconcilePinnedConversations(applyHeldLabelRemoves(
    overlaySnoozeUnread(
      overlayConversationLabels(
        mail.conversations.map((conversation) => ({
          ...conversation,
          userLabelIDs: remapLabelIDs(conversation.userLabelIDs, remoteLabels.renamedIDs),
        })),
      ),
    ),
    pendingThreadLabelRemoves,
  ), boot.account?.email ?? boot.google?.email ?? "");
  const popped = popThreadQuery();
  const locked = popped && conversations.some((item) => item.id === popped) ? popped : null;
  // A reload used to select the first listed row (pinned threads sort first) and only
  // afterwards restore the saved thread, so the pinned row flashed open on every start.
  const cold =
    !boot.focusConversationID &&
    !locked &&
    (resetSelection || (state.conversations.length === 0 && !state.selectedID));
  const focusId =
    boot.focusConversationID && conversations.some((item) => item.id === boot.focusConversationID)
      ? boot.focusConversationID
      : null;
  const selectedBeforeSwap = state.selectedID ? (conversationSwap.get(state.selectedID) ?? state.selectedID) : state.selectedID;
  const openStillPresent = Boolean(selectedBeforeSwap && conversations.some((item) => item.id === selectedBeforeSwap));
  const followFocus = followSyncFocus({
    focusId,
    openId: selectedBeforeSwap,
    readingClosed,
    composing: state.composing,
    openStillPresent,
    modalOpen: state.settingsOpen || state.spacesOpen || Boolean(state.contactPageEmail),
  });
  let selectedID: string | null;
  if (locked) {
    selectedID = locked;
  } else if (followFocus && focusId) {
    selectedID = focusId;
  } else if (cold) {
    const saved = readOpenThread(boot.account?.email ?? "");
    if (saved.known && saved.id && conversations.some((item) => item.id === saved.id)) {
      selectedID = saved.id;
      readingClosed = singlePaneLayout();
    } else {
      selectedID = null;
      readingClosed = true;
    }
  } else if (state.spacesOpen && selectedBeforeSwap && conversations.some((item) => item.id === selectedBeforeSwap)) {
    selectedID = selectedBeforeSwap;
  } else {
    const mailboxMove = syncMailboxMovePick(
      conversations,
      mail.messages,
      selectedBeforeSwap,
      boot.listPrefixes ?? state.listPrefixes,
    );
    selectedID = selectedIdAfterSync({
      openId: selectedBeforeSwap,
      readingClosed,
      stillPresent:
        Boolean(selectedBeforeSwap && conversations.some((item) => item.id === selectedBeforeSwap)) &&
        !mailboxMove.movedOff,
      listedPick: mailboxMove.movedOff
        ? mailboxMove.listedPick
        : pickSelected(conversations, state.nav, selectedBeforeSwap),
      modalOpen: state.settingsOpen || state.spacesOpen || Boolean(state.contactPageEmail),
    });
  }
  if (followFocus || locked) readingClosed = false;
  const focused = followFocus && focusId ? conversations.find((item) => item.id === focusId) : undefined;
  const openedPop = Boolean(locked && locked !== state.selectedID);
  const liveOpen = composeDraftById(OPEN_COMPOSE_LOCAL_ID);
  const skipComposeId =
    openComposeDraftId ??
    (liveOpen && composeHasContent(liveOpen.compose) ? OPEN_COMPOSE_LOCAL_ID : null);
  const drafted = overlayComposeDrafts(
    conversations,
    mail.messages,
    boot.account?.email ?? state.account?.email ?? "",
    skipComposeId,
  );
  const shownID = locked ?? openThreadID(selectedID);
  const keptLayout = locked
    ? null
    : !resetSelection
      ? retainLayout(state.threadLayout, (id) => drafted.conversations.some((item) => item.id === id))
      : null;
  const oldestFirst = [...drafted.conversations]
    .sort((a, b) => (Date.parse(a.lastMessageAt) || 0) - (Date.parse(b.lastMessageAt) || 0))
    .map((conversation) => conversation.id);
  ingestThreadBodies(drafted.messages, oldestFirst);
  const messages = pruneMessages(drafted.messages, shownID, keptLayout, drafted.conversations);
  if (rawMail) rawMail = { ...rawMail, messages };
  set({
    ...flags,
    ...(focused ? { nav: navForConversation(focused), composing: false } : {}),
    account: boot.account,
    people: withLockedNames(enrichPeopleFromMessages(boot.people, messages, boot.account)),
    conversations: drafted.conversations,
    messages,
    selectedID: locked ?? storedSelectedID(selectedID),
    threadLayout: keptLayout,
    gmailLabels: remoteLabels.labels,
  });
  if (!focused && !locked) restoreLiveOpenCompose();
  if (openedPop && locked && showsMail(boot)) {
    void desktopAPI()?.markRead(locked);
    void desktopAPI()?.hydrateThread(locked);
  } else if (cold && selectedID && !readingClosed && showsMail(boot)) {
    void desktopAPI()?.hydrateThread(selectedID);
  }
  hydrateOpenPartials();
  revealNotifiedConversation();
  ingestMailSnapshot({
    signedIn: showsMail(boot),
    accountEmail: boot.account?.email ?? null,
    people: state.people,
    conversations: state.conversations,
    messages: state.messages,
  });
  applyDueSnoozes();
  queueLocalLabelSync();
}

const hydratedPartialKeys = new Map<string, number>();
/** A fetch that came back with the message still a snippet (offline, a failed call) tries again after these waits. */
const PARTIAL_RETRY_MS = [1500, 5000, 15000];

/**
 * A live sync only carries Gmail's snippet. Fetch the full body of every open thread right away,
 * at interactive priority. Runs after a full snapshot and after every live delta: a new message
 * that lands in the thread you are reading used to sit on "Loading the rest" until you clicked away.
 */
function hydrateOpenPartials() {
  if (!showsMail(state)) return;
  const api = desktopAPI();
  if (!api) return;
  const ids = new Set<string>();
  if (state.selectedID) ids.add(state.selectedID);
  for (const id of state.threadLayout?.ids ?? []) ids.add(id);
  for (const id of ids) {
    const partials = (state.messages[id] ?? []).filter(blocksThreadPane).map((message) => message.id);
    if (!partials.length) continue;
    const key = `${id}:${partials.join(",")}`;
    if (hydratedPartialKeys.has(key)) continue;
    hydratedPartialKeys.set(key, 0);
    void hydrateUntilFull(api, id, key);
  }
}

async function hydrateUntilFull(api: DesktopAPI, id: string, key: string) {
  for (let attempt = 0; ; attempt += 1) {
    await api.hydrateThread(id).catch(() => undefined);
    const stillPartial = (state.messages[id] ?? []).some(blocksThreadPane);
    const stillOpen = state.selectedID === id || Boolean(state.threadLayout?.ids.includes(id));
    if (!stillPartial || !stillOpen) return;
    const wait = PARTIAL_RETRY_MS[attempt];
    if (wait === undefined) {
      // Out of retries. Forget the key so the next open or push tries again.
      hydratedPartialKeys.delete(key);
      return;
    }
    hydratedPartialKeys.set(key, attempt + 1);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

let resyncing = false;
const REFRESH_TOAST_ID = "mail-refresh";
/** Long enough to read the spinner when Gmail answers immediately. */
const REFRESH_TOAST_MIN_MS = 280;
let refreshGeneration = 0;
let refreshToastLive = false;

const SYNC_START: Record<SyncPart, string> = {
  all: "Checking for mail…",
  mail: "Checking for mail…",
  labels: "Syncing labels…",
  drafts: "Syncing drafts…",
  counts: "Updating label counts…",
};

/** `check` asks Gmail what changed. `full` rebuilds the recent mailbox and is the slow one. */
async function refreshFromGmail(kind: "full" | "check", part: SyncPart = "all") {
  const api = desktopAPI();
  const run =
    kind === "full"
      ? api?.resync
      : part === "all"
        ? (api?.syncPart ? () => api.syncPart!("all") : api?.checkMail ?? api?.resync)
        : api?.syncPart
          ? () => api.syncPart!(part)
          : api?.checkMail ?? api?.resync;
  if (!run) {
    set({ syncLabel: "", syncFraction: 0, authError: null });
    return;
  }
  const generation = ++refreshGeneration;
  const started = Date.now();
  refreshToastLive = true;
  const verb = kind === "full" ? "Syncing labels…" : SYNC_START[part];
  pushActionToast({ id: REFRESH_TOAST_ID, verb, undoable: false, tone: "busy" });
  set({
    syncLabel: verb,
    syncFraction: Math.max(state.syncFraction, 0.02),
    authError: null,
  });
  try {
    await run();
    const hold = REFRESH_TOAST_MIN_MS - (Date.now() - started);
    if (hold > 0) await new Promise((resolve) => setTimeout(resolve, hold));
  } catch (error) {
    if (generation !== refreshGeneration) return;
    set({
      syncLabel: "",
      syncFraction: 0,
      authError: error instanceof Error ? error.message : String(error),
    });
    pushActionToast({ id: REFRESH_TOAST_ID, verb: "Couldn’t sync", undoable: false, tone: "error" });
    return;
  } finally {
    if (generation === refreshGeneration) refreshToastLive = false;
  }
  if (generation !== refreshGeneration) return;
  dismissActionToast(REFRESH_TOAST_ID);
}

export function followRefreshToast(label: string) {
  if (!refreshToastLive || !label) return;
  updateActionToast(REFRESH_TOAST_ID, label);
}

/** A push was missed or does not fit: fetch a full snapshot and carry on from there. */
function resyncFromMain() {
  const api = desktopAPI();
  if (resyncing || !api) return;
  resyncing = true;
  void api
    .bootstrap()
    .then((snapshot) => applySnapshot(snapshot))
    .catch(() => undefined)
    .finally(() => {
      resyncing = false;
    });
}

function deltaTouchesMailbox(delta: MailDelta): boolean {
  return (
    delta.upsertedConversations.length > 0 ||
    delta.removedConversationIDs.length > 0 ||
    delta.people.length > 0 ||
    delta.gmailLabels !== undefined ||
    Object.keys(delta.messages).length > 0
  );
}

/**
 * Full rebuild only when the signed-in surface changes, a sync asks to focus a
 * thread, or a label rename remaps ids on every conversation. Pending sends and
 * routine label updates apply to the named threads.
 */
function deltaNeedsFullApply(delta: MailDelta, renamedLabelIDs: Record<string, string> = {}): boolean {
  return deltaNeedsFullApplyRule({
    stateShowsMail: showsMail(state),
    deltaShowsMail: showsMail(delta),
    focusConversationID: delta.focusConversationID,
    renamedLabelIDs,
  });
}

function applyDelta(delta: MailDelta) {
  if (delta.seq <= mailSeq) return;
  if (delta.account || !delta.signingIn) noteAccountForLocalState(delta.account?.email ?? null);
  if (!showsMail(delta)) {
    applySnapshot({ ...delta, people: {}, conversations: [], messages: {}, seq: delta.seq });
    return;
  }
  const merged = rawMail && delta.baseSeq === mailSeq ? mergeMailDelta(rawMail, delta) : null;
  if (!rawMail || !merged) {
    resyncFromMain();
    return;
  }
  if (!deltaTouchesMailbox(delta) && !delta.focusConversationID) {
    rawMail = merged;
    mailSeq = delta.seq;
    set(snapshotFlags(delta));
    return;
  }
  let renamedLabelIDs: Record<string, string> = {};
  if (delta.gmailLabels) {
    const remote = overlayPendingLabelEdits(delta.gmailLabels);
    if (remote?.length) renamedLabelIDs = mergeRemoteUserLabels(state.gmailLabels, remote, new Set(removedLabelIDs.keys())).renamedIDs;
  }
  if (deltaNeedsFullApply(delta, renamedLabelIDs)) {
    applySnapshot({
      ...delta,
      people: merged.people,
      conversations: merged.conversations,
      messages: merged.messages,
      gmailLabels: merged.gmailLabels,
      seq: delta.seq,
    });
    return;
  }
  rawMail = merged;
  mailSeq = delta.seq;

  const removed = new Set(delta.removedConversationIDs);
  const changed = applyHeldLabelRemoves(
    overlaySnoozeUnread(
      overlayConversationLabels(
        delta.upsertedConversations.map((conversation) => ({
          ...conversation,
          userLabelIDs: remapLabelIDs(conversation.userLabelIDs, renamedLabelIDs),
        })),
      ),
    ),
    pendingThreadLabelRemoves,
  );
  const replacements = new Map(changed.map((c) => [c.id, c]));
  const present = new Set<string>();
  let conversations: Conversation[] = [];
  for (const conversation of state.conversations) {
    if (removed.has(conversation.id)) continue;
    present.add(conversation.id);
    conversations.push(replacements.get(conversation.id) ?? conversation);
  }
  for (const conversation of changed) {
    if (!present.has(conversation.id) && !removed.has(conversation.id)) conversations.push(conversation);
  }
  let incomingMessages = { ...state.messages, ...delta.messages };
  for (const id of removed) delete incomingMessages[id];
  const pendingMail = overlayPendingSendMail({
    conversations,
    messages: incomingMessages,
    localConversations: state.conversations,
    localMessages: state.messages,
    pending: localOutgoingSends(),
    selfEmails: collectSelfEmails(delta.account ?? state.account),
  });
  const scheduled = overlayScheduledSends(pendingMail);
  conversations = scheduled.conversations;
  incomingMessages = scheduled.messages;
  const conversationSwap = new Map(pendingMail.conversationSwaps.map((swap) => [swap.localID, swap.gmailID]));

  let people = state.people;
  if (delta.people.length > 0) {
    people = { ...people };
    for (const person of delta.people) people[person.email] = person;
  }
  people = withLockedNames(enrichPeopleFromMessages(people, delta.messages, state.account));

  const next = { ...state, conversations, messages: incomingMessages };
  const selectedBeforeSwap = state.selectedID ? (conversationSwap.get(state.selectedID) ?? state.selectedID) : state.selectedID;
  const current = selectedBeforeSwap ? conversations.find((c) => c.id === selectedBeforeSwap) : undefined;
  // A Space thread often lives outside the mailbox the sidebar last had open. Keep it open
  // while Spaces is showing, or the next sync snaps the reader back to that mailbox.
  const keepSelected =
    Boolean(current) && !state.search.trim() && (state.spacesOpen || inNav(current!, state.nav, next));
  const popped = popThreadQuery();
  const locked = popped && conversations.some((item) => item.id === popped) ? popped : null;
  const mailboxMove = syncMailboxMovePick(
    conversations,
    incomingMessages,
    selectedBeforeSwap,
    delta.listPrefixes ?? state.listPrefixes,
  );
  // A sync used to treat "left this list" as "open the first row". That replaced the email
  // on screen while a reply was in progress (Unread after mark-read, a category change, a label).
  // Archive, trash, and spam are mailbox moves: leave the thread, as a local archive does.
  const picked = selectedIdAfterSync({
    openId: selectedBeforeSwap,
    readingClosed,
    stillPresent: Boolean(current) && !mailboxMove.movedOff,
    listedPick: mailboxMove.movedOff
      ? mailboxMove.listedPick
      : keepSelected
        ? selectedBeforeSwap
        : pickSelected(conversations, state.nav, selectedBeforeSwap),
    modalOpen: state.settingsOpen || state.spacesOpen || Boolean(state.contactPageEmail),
  });
  const selectedID = locked ? locked : storedSelectedID(picked);
  const layoutIDs = (id: string) =>
    (present.has(id) || replacements.has(id)) && !(mailboxMove.movedOff && id === selectedBeforeSwap);
  const threadLayout = readingClosed
    ? null
    : state.threadLayout
      ? retainLayout(state.threadLayout, layoutIDs)
      : state.threadLayout;
  ingestThreadBodies(delta.messages);
  const messages = pruneMessages(incomingMessages, openThreadID(locked ?? picked), threadLayout, conversations);
  if (rawMail) rawMail = { ...rawMail, messages };
  const shownThread = locked ?? picked;
  if (shownThread) rememberThreadBody(shownThread, messages[shownThread]);
  const gmailLabels = delta.gmailLabels ? applyRemoteGmailLabels(delta.gmailLabels).labels : state.gmailLabels;
  set({
    ...snapshotFlags(delta),
    account: delta.account,
    people,
    conversations,
    messages,
    selectedID,
    threadLayout,
    gmailLabels,
  });
  ingestMailDelta({
    accountEmail: delta.account?.email ?? null,
    people: state.people,
    conversations: changed,
    messages: delta.messages,
  });
  hydrateOpenPartials();
  revealNotifiedConversation();
  applyDueSnoozes();
  queueLocalLabelSync();
}

function retryWrite(op: WriteFailureOp, id: string) {
  const act = actions();
  const api = desktopAPI();
  switch (op) {
    case "archive":
      act.archive(id);
      break;
    case "unarchive":
      act.unarchive(id);
      break;
    case "trash":
      act.trash(id);
      break;
    case "untrash":
      restoreTrashed(id);
      break;
    case "deleteDraft":
      retryDeleteDrafts(id);
      break;
    case "setSpam":
      act.setSpam(id, true);
      break;
    case "unspam":
      act.setSpam(id, false);
      break;
    case "markRead":
      void api?.markRead(id);
      break;
    case "markUnread":
      void api?.markUnread(id);
      break;
    case "star":
      void api?.setStarred?.(id, true);
      break;
    case "unstar":
      void api?.setStarred?.(id, false);
      break;
    case "important":
      void api?.setImportant?.(id, true);
      break;
    case "unimportant":
      void api?.setImportant?.(id, false);
      break;
    case "category":
    case "labels":
      // The label delta is not carried on the failure; reopening the label
      // picker is the retry. Nothing to re-run blindly.
      break;
  }
}

/** Main already rolled the change back and pushed it; this explains why and offers Retry. */
function showWriteFailure(failure: WriteFailure) {
  console.warn("[z8l] gmail write failed", failure.op, failure.message);
  pushActionToast(writeFailureToast(failure, retryWrite));
}

/**
 * Label ids deleted in this window, with when. A sync that started earlier
 * must not put them back; entries expire so a later catalog is trusted.
 */
const removedLabelIDs = new Map<string, number>();
/** New names Gmail has not listed yet. Expire so external renames win eventually. */
const pendingLabelRenames = new Map<string, PendingLabelEdit<string>>();
/** New colors Gmail has not listed yet. Same expiry rule. */
const pendingLabelColors = new Map<string, PendingLabelEdit<GmailLabelColor | null>>();

function pruneRemovedLabelIDs(now: number) {
  for (const [id, at] of removedLabelIDs) {
    if (now - at > 2 * 60 * 1000) removedLabelIDs.delete(id);
  }
}
/** Local labels still being named. Publishing would swap the id under the inline field. */
const heldLocalLabelIDs = new Set<string>();
const publishJobs = new Map<string, Promise<GmailLabel | null>>();
const labelSyncRetryAt = new Map<string, number>();
const labelSyncToasted = new Set<string>();

export function holdLocalLabel(id: string) {
  heldLocalLabelIDs.add(id);
}

export function dropHeldLocalLabel(id: string) {
  heldLocalLabelIDs.delete(id);
}

function overlayPendingLabelEdits(remote?: GmailLabel[]): GmailLabel[] | undefined {
  if (!remote) return remote;
  const now = Date.now();
  prunePendingLabelEdits(pendingLabelRenames, now);
  prunePendingLabelEdits(pendingLabelColors, now);
  pruneRemovedLabelIDs(now);
  if (pendingLabelRenames.size === 0 && pendingLabelColors.size === 0) return remote;
  return remote.map((label) => {
    let next = label;
    const rename = pendingLabelRenames.get(label.id);
    if (rename) {
      if (label.name === rename.value) pendingLabelRenames.delete(label.id);
      else next = { ...next, name: rename.value };
    }
    const color = pendingLabelColors.get(label.id);
    if (color) {
      if (colorsEqual(label.color, color.value)) pendingLabelColors.delete(label.id);
      else next = { ...next, color: color.value ?? undefined };
    }
    return next;
  });
}

function applyRemoteGmailLabels(remote?: GmailLabel[]): {
  labels: GmailLabel[];
  renamedIDs: Record<string, string>;
} {
  remote = overlayPendingLabelEdits(remote);
  if (!remote?.length) {
    // An empty catalog from main is not proof every label was deleted
    // (main validates labels.list); only local deletes are applied here.
    if (removedLabelIDs.size === 0) return { labels: state.gmailLabels, renamedIDs: {} };
    const labels = state.gmailLabels.filter((label) => !removedLabelIDs.has(label.id));
    if (gmailLabelCatalogsEqual(state.gmailLabels, labels)) {
      return { labels: state.gmailLabels, renamedIDs: {} };
    }
    saveGmailLabels(labels);
    return { labels, renamedIDs: {} };
  }
  const merged = mergeRemoteUserLabels(state.gmailLabels, remote, new Set(removedLabelIDs.keys()));
  remapLabelHotkeys(merged.renamedIDs);
  remapOpenLabelNav(merged.renamedIDs);
  // External deletes: prune every local trace (stored thread labels,
  // hotkeys, sidebar order, counts, open nav) instead of leaving ghosts.
  const mergedIDs = new Set(merged.labels.map((label) => label.id));
  const externallyDeleted = state.gmailLabels
    .filter((label) => label.id.startsWith("Label_") && !mergedIDs.has(label.id))
    .map((label) => label.id);
  if (externallyDeleted.length) {
    const gone = new Set(externallyDeleted);
    const map = loadConversationLabels();
    let mapChanged = false;
    for (const [conversationID, ids] of Object.entries(map)) {
      const next = ids.filter((id) => !gone.has(id));
      if (next.length !== ids.length) {
        mapChanged = true;
        if (next.length) map[conversationID] = next;
        else delete map[conversationID];
      }
    }
    if (mapChanged) saveConversationLabels(map);
    if (state.labelCounts && externallyDeleted.some((id) => id in state.labelCounts!)) {
      const labelCounts = { ...state.labelCounts };
      for (const id of externallyDeleted) delete labelCounts[id];
      set({ labelCounts });
    }
    if (state.nav.kind === "label" && gone.has(state.nav.id)) {
      set({ nav: defaultInboxNav(getAppPrefs().inboxSortMode) });
    }
  }
  const prunedHotkeys = pruneLabelHotkeys(state.labelHotkeys, merged.labels);
  if (Object.keys(prunedHotkeys).length !== Object.keys(state.labelHotkeys).length) {
    saveLabelHotkeys(prunedHotkeys);
    set({ labelHotkeys: prunedHotkeys });
  }
  const order = getAppPrefs().sidebarLabelOrder;
  const prunedOrder = pruneLabelOrder(order, merged.labels);
  if (prunedOrder.length !== order.length) patchAppPrefs({ sidebarLabelOrder: prunedOrder });
  const collapsed = getAppPrefs().collapsedLabelIds;
  const prunedCollapsed = pruneLabelOrder(collapsed, merged.labels);
  if (prunedCollapsed.length !== collapsed.length) {
    patchAppPrefs({ collapsedLabelIds: prunedCollapsed });
  }
  if (gmailLabelCatalogsEqual(state.gmailLabels, merged.labels)) {
    return { labels: state.gmailLabels, renamedIDs: merged.renamedIDs };
  }
  saveGmailLabels(merged.labels);
  remapStoredConversationLabels(merged.renamedIDs);
  return merged;
}

/** Gmail rejected the delete. Put the label back without dropping edits made while the request was out. */
function restoreRemovedUserLabel(
  id: string,
  removed: GmailLabel,
  previousMap: Record<string, string[]>,
  previousHotkeys: AppState["labelHotkeys"],
) {
  const map = loadConversationLabels();
  for (const [conversationID, ids] of Object.entries(previousMap)) {
    if (!ids.includes(id)) continue;
    const current = map[conversationID] ?? [];
    if (!current.includes(id)) map[conversationID] = [...current, id];
  }
  saveConversationLabels(map);
  const gmailLabels = state.gmailLabels.some((label) => label.id === id)
    ? state.gmailLabels
    : sortLabels([...state.gmailLabels, removed]);
  saveGmailLabels(gmailLabels);
  const labelHotkeys = previousHotkeys[id]
    ? { ...state.labelHotkeys, [id]: previousHotkeys[id] }
    : state.labelHotkeys;
  if (previousHotkeys[id]) saveLabelHotkeys(labelHotkeys);
  set({
    gmailLabels,
    labelHotkeys,
    conversations: overlayConversationLabels(state.conversations),
  });
}

function queueLocalLabelSync() {
  if (!state.google || !desktopAPI()?.createUserLabel) return;
  const now = Date.now();
  for (const label of state.gmailLabels) {
    if (!label.id.startsWith("local-")) continue;
    if (heldLocalLabelIDs.has(label.id) || removedLabelIDs.has(label.id)) continue;
    if ((labelSyncRetryAt.get(label.id) ?? 0) > now) continue;
    if (publishJobs.has(label.id)) continue;
    void publishUserLabel(label.id, { quiet: false }).catch(() => {});
  }
}

function remapLabelHotkeys(renamedIDs: Record<string, string>) {
  const entries = Object.entries(renamedIDs).filter(([from, to]) => from !== to);
  if (entries.length === 0) return;
  let changed = false;
  const next = { ...state.labelHotkeys };
  for (const [from, to] of entries) {
    if (!next[from]) continue;
    if (!next[to]) next[to] = next[from]!;
    delete next[from];
    changed = true;
  }
  if (!changed) return;
  saveLabelHotkeys(next);
  set({ labelHotkeys: next });
}

function remapOpenLabelNav(renamedIDs: Record<string, string>) {
  if (state.nav.kind !== "label") return;
  const next = renamedIDs[state.nav.id];
  if (!next || next === state.nav.id) return;
  set({ nav: { kind: "label", id: next } });
}

/** Replace a device-only id with the label Gmail created, including threads that already wear it. */
function adoptRemoteLabel(localID: string, remote: GmailLabel) {
  const current = state.gmailLabels.find((label) => label.id === localID);
  const name = current?.name ?? remote.name;
  const adopted: GmailLabel = {
    ...remote,
    name,
    type: remote.type || "user",
    // Gmail's color until the patch below lands; never fake a local color
    // over a conflict-adopted label whose Gmail color differs.
    color: remote.color,
  };
  const renamedIDs = { [localID]: remote.id };
  const gmailLabels = sortLabels(
    state.gmailLabels.filter((label) => label.id !== remote.id).map((label) => (label.id === localID ? adopted : label)),
  );
  saveGmailLabels(gmailLabels);
  remapStoredConversationLabels(renamedIDs);
  const touched = state.conversations
    .filter((conversation) => (conversation.userLabelIDs ?? []).includes(localID))
    .map((conversation) => conversation.id);
  remapLabelHotkeys(renamedIDs);
  remapOpenLabelNav(renamedIDs);
  set({
    gmailLabels,
    conversations: overlayConversationLabels(
      state.conversations.map((conversation) => ({
        ...conversation,
        userLabelIDs: remapLabelIDs(conversation.userLabelIDs, renamedIDs),
      })),
    ),
  });
  if (name !== remote.name) {
    pendingLabelRenames.set(remote.id, { value: name, at: Date.now() });
    void actions().renameUserLabel(remote.id, name).catch(() => {});
  }
  if (current?.color && !colorsEqual(current.color, remote.color)) {
    void actions().setUserLabelColor(remote.id, current.color);
  }
  const api = desktopAPI();
  if (!api?.setThreadUserLabels || !state.google) return;
  for (const conversationID of touched) {
    void api.setThreadUserLabels(conversationID, [remote.id], []).catch(() => {
      pushActionToast({
        verb: `Couldn’t add “${name}” on Gmail`,
        undoable: false,
        tone: "error",
      });
    });
  }
}

function publishUserLabel(id: string, opts: { quiet: boolean }): Promise<GmailLabel | null> {
  const existing = publishJobs.get(id);
  if (existing) return existing;
  const job = runPublishUserLabel(id, opts).finally(() => {
    if (publishJobs.get(id) === job) publishJobs.delete(id);
  });
  publishJobs.set(id, job);
  return job;
}

async function runPublishUserLabel(id: string, opts: { quiet: boolean }): Promise<GmailLabel | null> {
  const label = state.gmailLabels.find((item) => item.id === id);
  if (!label) return null;
  if (!label.id.startsWith("local-")) return label;
  if (removedLabelIDs.has(id)) return null;
  const api = desktopAPI();
  if (!api?.createUserLabel || !state.google) return label;
  const gen = labelAccountGen;
  let created: GmailLabel;
  try {
    created = await api.createUserLabel({ name: label.name, color: label.color ?? null });
  } catch (error) {
    labelSyncRetryAt.set(id, Date.now() + 30_000);
    if (!opts.quiet && !labelSyncToasted.has(id)) {
      labelSyncToasted.add(id);
      pushActionToast({
        verb: error instanceof Error ? error.message : "Couldn’t save the label to Gmail",
        undoable: false,
        tone: "error",
      });
    }
    throw error;
  }
  labelSyncRetryAt.delete(id);
  labelSyncToasted.delete(id);
  if (gen !== labelAccountGen) return created;
  if (removedLabelIDs.has(id)) {
    void api.deleteUserLabel?.(created.id);
    return null;
  }
  const still = state.gmailLabels.find((item) => item.id === id);
  if (!still) {
    const already = state.gmailLabels.find((item) => item.id === created.id);
    if (already) return already;
    void api.deleteUserLabel?.(created.id);
    return null;
  }
  adoptRemoteLabel(id, created);
  return state.gmailLabels.find((item) => item.id === created.id) ?? created;
}

/** Label ids removed locally. A sync that started earlier must not put them back. */
const pendingThreadLabelRemoves = new Map<string, Set<string>>();

function holdThreadLabelRemoves(conversationID: string, ids: string[]) {
  if (ids.length === 0) return;
  const pending = pendingThreadLabelRemoves.get(conversationID) ?? new Set<string>();
  for (const id of ids) pending.add(id);
  pendingThreadLabelRemoves.set(conversationID, pending);
}

function forgetThreadLabelRemoves(conversationID: string, ids: string[]) {
  const pending = pendingThreadLabelRemoves.get(conversationID);
  if (!pending) return;
  for (const id of ids) pending.delete(id);
  if (pending.size === 0) pendingThreadLabelRemoves.delete(conversationID);
}

function pushThreadLabelDiff(conversationID: string, before: string[], after: string[]) {
  const api = desktopAPI();
  if (!api?.setThreadUserLabels || !state.google) return;
  const add = after.filter((id) => id.startsWith("Label_") && !before.includes(id));
  const remove = before.filter((id) => id.startsWith("Label_") && !after.includes(id));
  if (add.length === 0 && remove.length === 0) return;
  holdThreadLabelRemoves(conversationID, remove);
  forgetThreadLabelRemoves(conversationID, add);
  void api.setThreadUserLabels(conversationID, add, remove).then(
    () => {
      forgetThreadLabelRemoves(conversationID, remove);
    },
    (error: unknown) => {
      const now = state.conversations.find((conversation) => conversation.id === conversationID)?.userLabelIDs ?? [];
      const stillThatEdit = now.length === after.length && now.every((id, index) => id === after[index]);
      if (!stillThatEdit) {
        forgetThreadLabelRemoves(
          conversationID,
          remove.filter((id) => now.includes(id)),
        );
        return;
      }
      forgetThreadLabelRemoves(conversationID, remove);
      persistConversationLabels(conversationID, before);
      set({
        conversations: state.conversations.map((conversation) =>
          conversation.id === conversationID ? { ...conversation, userLabelIDs: before } : conversation,
        ),
      });
      pushActionToast({
        verb: error instanceof Error ? error.message : "Couldn’t update the label on Gmail",
        undoable: false,
        tone: "error",
      });
    },
  );
}

function applyDueSnoozes() {
  const ids = takeDueSnoozes();
  for (const id of ids) void desktopAPI()?.syncThreadTag?.(id, "snoozed", false);
  if (ids.length) actions().resurfaceSnoozed(ids);
  // Remind-if-no-reply: due + still unanswered resurfaces like a snooze.
  const inbound = new Map<string, string[]>();
  for (const [id, list] of Object.entries(state.messages)) {
    inbound.set(
      id,
      list
        .filter((m) => !m.fromSelf && !m.isDraft && m.gmailMessageID)
        .map((m) => m.gmailMessageID as string),
    );
  }
  const due = takeDueReplyReminders(inbound);
  if (due.length) actions().resurfaceSnoozed(due.map((r) => r.conversationID));
}

function snoozeNotificationCopy(id: string): { title: string; body: string } {
  const conversation = state.conversations.find((item) => item.id === id);
  const self = new Set(state.account ? [state.account.email.toLowerCase()] : []);
  const title = conversation ? conversationTitle(conversation, state.people, self) : "Remind me later";
  const preview = snippet(state.messages[id] ?? []).slice(0, 140);
  return { title, body: preview || "This conversation is ready for you." };
}

function pushSnoozeNotification(id: string) {
  const api = desktopAPI();
  if (!api?.scheduleSnoozeNotification) return;
  if (!getAppPrefs().desktopNotificationsEnabled) {
    void api.cancelSnoozeNotification?.(id);
    return;
  }
  const until = getSnoozedUntil(id);
  if (!until || new Date(until).getTime() <= Date.now()) {
    void api.cancelSnoozeNotification?.(id);
    return;
  }
  const { title, body } = snoozeNotificationCopy(id);
  void api.scheduleSnoozeNotification({
    conversationID: id,
    fireAt: until,
    title,
    subtitle: "Remind me later",
    body,
  });
}

function syncAllSnoozeNotifications() {
  const api = desktopAPI();
  if (!api?.scheduleSnoozeNotification) return;
  if (!getAppPrefs().desktopNotificationsEnabled) {
    void api.cancelAllSnoozeNotifications?.();
    return;
  }
  for (const { id } of listActiveSnoozes()) pushSnoozeNotification(id);
}

function startSnoozeClock() {
  startSnoozeWatch((ids) => {
    actions().resurfaceSnoozed(ids);
  });
}

export async function boot() {
  subscribePinnedSync();
  const api = desktopAPI();
  if (!api || typeof api.bootstrap !== "function") {
    const previewSearch = mailSearchPreview();
    set({
      electron: false,
      uiPreview: isUiPreviewEnv(),
      ...emptyMailbox(),
      ...(previewSearch ? { search: previewSearch } : {}),
    });
    applyDueSnoozes();
    startSnoozeClock();
    syncAllSnoozeNotifications();
    markShellReady();
    void syncContactOverridesWithDisk();
    void syncContactNotesWithDisk();
    return;
  }
  api.onSnapshot((next) => applySnapshot(next));
  api.onSendResult?.((result) => handleSendResult(result));
  api.onDelta?.((delta) => applyDelta(delta));
  api.onWriteFailed?.((failure) => showWriteFailure(failure));
  api.onSyncProgress((progress) => {
    set({ syncFraction: progress.fraction, syncLabel: progress.label, firstSync: progress.firstSync });
    followRefreshToast(progress.label);
  });
  api.onOpenConversation?.((id) => requestOpenNotifiedConversation(id));
  api.onNotificationDismiss?.((payload) => applyRemoteNotificationDismiss(payload));
  // Independent of the mailbox snapshot: fetch in parallel, apply after it.
  const draftStatusReady = api.draftStatus?.().catch(() => null);
  try {
    const snapshot = await api.bootstrap();
    startupMark("bootstrap");
    applySnapshot(snapshot, true);
    markShellReady();
    void syncContactOverridesWithDisk();
    void syncContactNotesWithDisk();
    void recoverQueuedSends();
    // UI preview only: a mailbox with files, for the command bar and Files view screens.
    if (filesPreview().seed) {
      const { filesPreviewSnapshot } = await import("./uiPreviewFiles");
      applySnapshot(filesPreviewSnapshot(), true);
      if (filesPreview().rail) actions().openConversation("pv-c1");
    }
    // UI preview only: calendar invites shaped like Brynn's mockups.
    const invitesSeed = invitesPreview();
    if (invitesSeed) {
      const fixtures = await import("./uiPreviewInvites");
      const access = await import("./invites/inviteAccess");
      access.setInviteAccessForPreview(invitesSeed.access);
      if (invitesSeed.access !== "none") access.setInvitePreviewDays(fixtures.invitesPreviewDays());
      if (invitesSeed.mode !== "spaces") {
        const snapshot = fixtures.invitesPreviewSnapshot(invitesSeed.mode);
        applySnapshot(snapshot, true);
        set({ messages: snapshot.messages });
        const open = fixtures.invitesPreviewOpen(invitesSeed.mode);
        if (open) actions().openConversation(open);
      }
    }
    const smartCardsSeed = smartCardsPreview();
    if (smartCardsSeed && smartCardsSeed.mode !== "gallery") {
      const fixtures = await import("./uiPreviewSmartCards");
      const snapshot = fixtures.smartCardsPreviewSnapshot(smartCardsSeed.mode);
      if (snapshot) {
        applySnapshot(snapshot, true);
        set({ messages: snapshot.messages });
        const open = fixtures.smartCardsPreviewOpen(smartCardsSeed.mode);
        if (open) actions().openConversation(open);
      }
    }
    // UI preview only: short Dean/Ryan exchange for message-thread shots.
    if (bubblesPreview()) {
      const fixtures = await import("./uiPreviewBubbles");
      const snapshot = fixtures.bubblesPreviewSnapshot();
      applySnapshot(snapshot, true);
      set({ messages: snapshot.messages });
      actions().openConversation(fixtures.BUBBLES_PREVIEW_THREAD_ID);
    }
    // UI preview only: Spaces shaped like the Figma frames.
    const spacesSeed = spacesPreview();
    if (spacesSeed) {
      const fixtures = await import("./uiPreviewSpaces");
      const { seedSpacesPreview } = await import("./spaces/spacesStore");
      const snapshot = fixtures.spacesPreviewSnapshot();
      if (invitesSeed) (await import("./uiPreviewInvites")).stampSpacesInvites(snapshot);
      applySnapshot(snapshot, true);
      // No main-process thread fetch in preview: keep every fixture thread loaded so the reader opens.
      set({ messages: snapshot.messages });
      seedSpacesPreview({
        spaces: fixtures.previewSpaces(),
        domainIcons: fixtures.PREVIEW_DOMAIN_ICONS,
        // The mail store prunes to the open thread; the preview stands in for the main-process header read.
        meta: snapshot.messages,
        ...fixtures.previewSelection(spacesSeed.mode),
      });
      // Keep a seeded settings modal open over Spaces.
      const settingsWasOpen = state.settingsOpen;
      actions().openSpaces();
      if (settingsWasOpen) set({ settingsOpen: true });
    }
    void draftStatusReady?.then((status) => {
      if (status) set({ draftReplyAvailable: status.available, draftReplyHelp: status.help });
    });
  } catch (error) {
    set({
      electron: true,
      ...emptyMailbox(),
      authError: error instanceof Error ? error.message : String(error),
    });
    applyDueSnoozes();
  }
  // Subscribed and holding the first snapshot: banner opens can come now (see notificationOpenRouter.ts).
  api.rendererReady?.();
  startSnoozeClock();
  syncAllSnoozeNotifications();
  let notifyPref = getAppPrefs().desktopNotificationsEnabled;
  subscribeAppPrefs(() => {
    const on = getAppPrefs().desktopNotificationsEnabled;
    if (on === notifyPref) return;
    notifyPref = on;
    syncAllSnoozeNotifications();
  });
  markShellReady();
}

let remoteSearchGen = 0;

function beginRemoteSearch(): number {
  remoteSearchGen += 1;
  return remoteSearchGen;
}

function cancelRemoteSearch() {
  remoteSearchGen += 1;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return "Couldn’t search Gmail";
}

function mergeSearchIds(current: string[], incoming: string[]): string[] {
  if (incoming.length === 0) return current;
  const seen = new Set(current);
  const next = current.slice();
  for (const id of incoming) {
    if (seen.has(id)) continue;
    seen.add(id);
    next.push(id);
  }
  return next;
}

function finishRemoteSearch(gen: number, query: string, result: SearchMailResult, append: boolean) {
  if (gen !== remoteSearchGen) return;
  const prev = state.remoteSearch;
  if (!prev || prev.query !== query) return;
  if (result.stale) {
    set({ remoteSearch: { ...prev, loading: false } });
    return;
  }
  set({
    remoteSearch: {
      query,
      ids: append ? mergeSearchIds(prev.ids, result.conversationIDs) : result.conversationIDs,
      loading: false,
      exhausted: result.exhausted,
      error: result.error ?? null,
    },
  });
}

function setTodoLinger(conversationID: string | null) {
  if (state.todoLingerId === conversationID) return;
  set({ todoLingerId: conversationID });
}

function addTodoLabel(conversationID: string, labelID: string) {
  const conversation = state.conversations.find((c) => c.id === conversationID);
  if (!conversation) return;
  const current = conversation.userLabelIDs ?? [];
  if (current.includes(labelID)) return;
  const userLabelIDs = [...current, labelID];
  admitConversationToLabel(conversationID, labelID);
  persistConversationLabels(conversationID, userLabelIDs);
  set({
    conversations: state.conversations.map((c) => (c.id === conversationID ? { ...c, userLabelIDs } : c)),
    todoLingerId: state.todoLingerId === conversationID ? null : state.todoLingerId,
  });
  pushThreadLabelDiff(conversationID, current, userLabelIDs);
}

function removeTodoLabel(conversationID: string, labelID: string) {
  const conversation = state.conversations.find((c) => c.id === conversationID);
  if (!conversation) return;
  const current = conversation.userLabelIDs ?? [];
  if (!current.includes(labelID)) return;
  const userLabelIDs = current.filter((id) => id !== labelID);
  persistConversationLabels(conversationID, userLabelIDs);
  set({
    conversations: state.conversations.map((c) => (c.id === conversationID ? { ...c, userLabelIDs } : c)),
  });
  pushThreadLabelDiff(conversationID, current, userLabelIDs);
}

function maybeAutoRemoveTodoOnOutgoing(conversation: Conversation, messageID: string) {
  autoRemoveTodoOnSend({
    conversation,
    messageID,
    gmailLabels: state.gmailLabels,
    navKind: state.nav.kind,
    selectedID: state.selectedID,
    removeLabel: removeTodoLabel,
    restoreLabel: addTodoLabel,
    setLinger: setTodoLinger,
    recordUndo: (undo, redo) => {
      // autoRemoveTodoOnSend already shows the toast. This entry keeps ⌘Z.
      recordMailboxUndo(
        {
          label: "Removed from To do",
          silent: true,
          undo,
          redo,
        },
        captureSelection(),
      );
    },
  });
}

export function actions() {
  return {
    async connectGoogle() {
      // From the signed-out screen the status and any error show right there; elsewhere they show in Settings > Accounts.
      const inSettings = isSignedOut(state) ? {} : { settingsOpen: true, settingsSection: "accounts" as const };
      if (state.uiPreview) {
        set({
          authError: "UI preview mode — Google sign-in is disabled.",
          ...inSettings,
        });
        return;
      }
      const api = desktopAPI();
      if (!api || typeof api.googleSignIn !== "function") {
        set({
          authError: "Google sign-in needs the Electron app (`npm run dev`).",
          ...inSettings,
        });
        return;
      }
      if (state.electron && !state.oauthConfigured) {
        set({
          authError: missingGoogleClientMessage(),
          ...inSettings,
          signingIn: false,
        });
        return;
      }
      const attempt = ++googleSignInAttempt;
      suppressCanceledSignIn = false;
      authErrorBeforeSignIn = state.authError;
      set({ ...inSettings, signingIn: true, authError: null });
      try {
        const snapshot = await api.googleSignIn();
        if (attempt !== googleSignInAttempt) {
          if (snapshot.signingIn && !snapshot.google) void api.googleCancel();
          return;
        }
        if (snapshot.google && !snapshot.signingIn) authErrorBeforeSignIn = null;
        applySnapshot(snapshot);
        if (snapshot.google) track("feature_used", { feature: "onboarding", result: "google_sign_in_completed" });
      } catch (error) {
        if (attempt !== googleSignInAttempt) return;
        const message = error instanceof Error ? error.message : String(error);
        set({
          signingIn: false,
          authError: isCanceledSignInMessage(message) ? null : message,
        });
      }
    },

    cancelGoogle() {
      googleSignInAttempt += 1;
      suppressCanceledSignIn = true;
      set({
        signingIn: false,
        authError: authErrorAfterCancel(authErrorBeforeSignIn, Boolean(state.google)),
      });
      void desktopAPI()?.googleCancel();
    },

    async disconnectGoogle() {
      const api = desktopAPI();
      if (!api) return;
      set({ settingsOpen: false, spacesOpen: false, contactPageEmail: null });
      const snapshot = await api.googleSignOut();
      applySnapshot(snapshot, true);
    },

    async resync() {
      await refreshFromGmail("full");
    },

    async checkMail(part: SyncPart = "all") {
      await refreshFromGmail("check", part);
    },

    /** Quiet Gmail check used before the pulse shows Stale. No toast. */
    async retryStaleMail() {
      const api = desktopAPI();
      const run =
        api?.syncPart ? () => api.syncPart!("all") : api?.checkMail ?? api?.resync;
      if (!run) return;
      set({
        syncLabel: state.syncLabel || "Checking for mail…",
        syncFraction: Math.max(state.syncFraction, 0.02),
        mailSyncing: true,
      });
      try {
        await run();
      } catch (error) {
        set({
          authError: error instanceof Error ? error.message : String(error),
        });
      } finally {
        set({
          syncLabel: "",
          syncFraction: 0,
          mailSyncing: false,
        });
      }
    },

    selectNav(nav: Nav, options?: { landOnFirst?: boolean }) {
      endSearchResultsLayout();
      noteOpenedThread(null);
      if (nav.kind === "waiting" && !getAppPrefs().waitingEnabled) {
        nav = defaultInboxNav(getAppPrefs().inboxSortMode);
      }
      // Kind + fixed mailbox/tab/bucket enums only; a label nav sends
      // neither the label id nor its name.
      track("screen_viewed", {
        screen:
          nav.kind === "mailbox"
            ? `mailbox_${nav.mailbox}`
            : nav.kind === "tab"
              ? `tab_${nav.tab}`
              : nav.kind === "z8l"
                ? `bucket_${nav.bucket}`
                : nav.kind,
      });
      const fromUnread = navIsUnread();
      const fromID = state.selectedID;
      const landOnFirst = Boolean(options?.landOnFirst);
      const multi = isMultiLayout(state.threadLayout);
      if (singlePaneLayout()) readingClosed = true;
      const profileNav = profileEnabled();
      const profileStarted = profileNav ? performance.now() : 0;
      const profileName =
        nav.kind === "mailbox" ? nav.mailbox : nav.kind === "tab" ? nav.tab : nav.kind === "label" ? nav.id : nav.kind;
      set({
        nav,
        composing: false,
        spacesOpen: false,
        hubspotOpen: false,
        gohighlevelOpen: false,
        contactPageEmail: null,
        todoLingerId: nav.kind === "todo" ? state.todoLingerId : null,
      });
      if (profileNav) {
        requestAnimationFrame(() => {
          profileNote("nav", profileName, performance.now() - profileStarted, "until paint");
        });
        profileGmailSwitch(profileName);
      }
      const gen = ++navApplyGen;
      // The sidebar updates on this turn. The row scan and the open thread follow after paint.
      setTimeout(() => {
        if (gen !== navApplyGen) return;
        const listed = listedConversations(state);
        const preserveSelection = !landOnFirst && listed.some((c) => c.id === fromID);
        const selectedID = multi ? state.selectedID : preserveSelection ? fromID : (listed[0]?.id ?? null);
        if (selectedID) dismissSnoozeUnread(selectedID);
        const clearIDs = readClearsOnNav({
          fromUnread,
          toUnread: navIsUnread(nav),
          fromID,
          toID: selectedID,
          // Landing on a folder's first row (or a closed reading pane) is
          // not opening that thread; it must not mark it read.
          autoLanded: selectedID !== fromID || readingClosed,
        });
        set({
          selectedID,
          conversations: conversationsMarkingRead(state.conversations, clearIDs),
          messages: state.messages,
        });
        markReadNow(clearIDs);
      }, 0);
    },

    selectConversation(id: string, options?: { immediate?: boolean }) {
      track("thread_opened", { source: "list" }); // count only, never the id
      retainForwardNav(id);
      if (openStoredComposeDraft(id)) return;
      endSearchResultsLayout();
      noteOpenedThread(id);
      const previousID = state.selectedID;
      rememberThreadBody(previousID, previousID ? state.messages[previousID] : undefined);
      const openedMessages = messagesForOpenThread(state.messages[id], id);
      if (isMultiLayout(state.threadLayout)) {
        actions().focusPane(id);
        return;
      }
      readingClosed = false;
      if (id !== previousID || state.composing) noteThreadOpened();
      dismissSnoozeUnread(id);
      const from = state.conversations.find((c) => c.id === previousID);
      const to = state.conversations.find((c) => c.id === id);
      const clearID = readClearOnSelect({
        inUnread: navIsUnread(),
        fromID: state.selectedID,
        toID: id,
      });
      const applySelection = () => {
        set((prev) => ({
          ...prev,
          selectedID: id,
          composing: false,
          contactPageEmail: null,
          todoLingerId:
            prev.todoLingerId && prev.todoLingerId === prev.selectedID && id !== prev.selectedID ? null : prev.todoLingerId,
          conversations: conversationsMarkingRead(
            prev.conversations,
            clearID && (clearID !== id || threadBodyReady(openedMessages) || !showsMail(state)) ? [clearID] : [],
          ),
          messages:
            openedMessages && openedMessages !== prev.messages[id]
              ? { ...prev.messages, [id]: openedMessages }
              : prev.messages,
        }));
      };
      // The fork animation snapshots the page after this click returns. A Space tab change in
      // the same click mutates the page first, and the browser then drops the update callback,
      // so the thread never becomes selected. Apply it now while Spaces is open.
      // A mouse swipe is not a click. The fork animation can drop that update, so history applies now.
      if (state.spacesOpen || options?.immediate) applySelection();
      else runWithForkTransition(from, to, applySelection);
      if (clearID) {
        // Opening a thread whose body has not loaded yet must not mark it
        // read unseen (offline/failed hydrate). The previous thread in
        // Unread was already read on screen, so it clears at once.
        const clearingPrevious = clearID !== id;
        if (clearingPrevious || threadBodyReady(openedMessages) || !showsMail(state)) {
          markReadNow([clearID]);
        } else {
          void desktopAPI()
            ?.hydrateThread(id)
            .then(() => {
              if (state.selectedID !== id) return;
              if (!threadBodyReady(state.messages[id]) && (state.messages[id]?.length ?? 0) > 0) return;
              set({ conversations: conversationsMarkingRead(state.conversations, [id]) });
              markReadNow([id]);
            })
            .catch(() => undefined);
        }
      }
      if (to?.unread) dismissConversationNotification(id);
      if (showsMail(state) && !threadBodyReady(openedMessages)) void desktopAPI()?.hydrateThread(id);
      threadPrefetcher.schedule(id, from?.id ?? null);
    },

    placeThread(id: string, zone: PlaceZone) {
      if (openStoredComposeDraft(id)) return;
      if (!state.conversations.some((c) => c.id === id)) return;
      const result = placePane(state.threadLayout, state.selectedID, id, zone);
      if (!result) return;
      rememberThreadBody(state.selectedID, state.selectedID ? state.messages[state.selectedID] : undefined);
      const openedMessages = messagesForOpenThread(state.messages[id], id);
      const messages =
        openedMessages && openedMessages !== state.messages[id]
          ? { ...state.messages, [id]: openedMessages }
          : state.messages;
      readingClosed = false;
      set({
        threadLayout: result.layout,
        selectedID: result.selectedID,
        composing: false,
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: false } : c)),
        messages,
      });
      markThreadOpened(id);
    },

    focusPane(id: string) {
      if (openStoredComposeDraft(id)) return;
      if (!state.conversations.some((c) => c.id === id)) return;
      rememberThreadBody(state.selectedID, state.selectedID ? state.messages[state.selectedID] : undefined);
      const openedMessages = messagesForOpenThread(state.messages[id], id);
      const messages =
        openedMessages && openedMessages !== state.messages[id]
          ? { ...state.messages, [id]: openedMessages }
          : state.messages;
      noteOpenedThread(id);
      if (id !== state.selectedID || state.composing) noteThreadOpened();
      const reopenList = readingClosed;
      readingClosed = false;
      if (layoutHasID(state.threadLayout, id)) {
        if (id === state.selectedID) {
          markThreadOpened(id);
          if (reopenList) emit();
          return;
        }
        set({
          selectedID: id,
          composing: false,
          conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: false } : c)),
          messages,
        });
        markThreadOpened(id);
        return;
      }
      if (isMultiLayout(state.threadLayout) && state.selectedID) {
        const threadLayout = replaceFocused(state.threadLayout, state.selectedID, id);
        set({
          threadLayout,
          selectedID: id,
          composing: false,
          conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: false } : c)),
          messages,
        });
        markThreadOpened(id);
        return;
      }
      set({
        selectedID: id,
        composing: false,
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: false } : c)),
        messages,
      });
      markThreadOpened(id);
    },

    unsplit() {
      if (!state.threadLayout) return;
      set({ threadLayout: null });
    },

    /** Leave the reading pane with nothing selected. A later sync must not reopen a thread. */
    closeReading() {
      noteOpenedThread(null);
      readingClosed = true;
      if (singlePaneLayout()) {
        set({ composing: false, threadLayout: null });
        return;
      }
      set({ selectedID: null, threadLayout: null, composing: false });
    },

    /** Single pane: return to the full-width list while keeping the selected row. */
    backToMailboxList() {
      noteOpenedThread(null);
      if (!singlePaneLayout()) return;
      readingClosed = true;
      set({ composing: false, threadLayout: null });
    },

    removeFromSplit(id: string) {
      if (!layoutHasID(state.threadLayout, id) && state.selectedID !== id) return;
      set((prev) => applyPaneRemoval(prev, id));
    },

    openConversation(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      set({
        nav: navForConversation(conversation),
        composing: false,
        settingsOpen: false,
        spacesOpen: false,
        contactPageEmail: null,
      });
      actions().selectConversation(id);
    },

    /** Show Spaces in place of the thread list and reader. The mail view comes back on the next nav. */
    openSpaces() {
      set({ spacesOpen: true, hubspotOpen: false, gohighlevelOpen: false, composing: false, settingsOpen: false, contactPageEmail: null });
    },

    /** HubSpot page in place of the thread list and reader. Mail returns on the next nav. */
    openHubSpotEmails() {
      set({ hubspotOpen: true, gohighlevelOpen: false, spacesOpen: false, composing: false, settingsOpen: false, contactPageEmail: null });
    },

    closeHubSpotEmails() {
      if (state.hubspotOpen) set({ hubspotOpen: false });
    },

    /** GoHighLevel page in place of the thread list and reader. */
    openGoHighLevel() {
      set({ gohighlevelOpen: true, hubspotOpen: false, spacesOpen: false, composing: false, settingsOpen: false, contactPageEmail: null });
    },

    closeGoHighLevel() {
      if (state.gohighlevelOpen) set({ gohighlevelOpen: false });
    },

    closeSpaces() {
      if (state.spacesOpen) set({ spacesOpen: false });
    },

    /** Contact page in place of the thread pane. The selected thread stays selected underneath. */
    openContactPage(email: string) {
      const key = email.trim().toLowerCase();
      if (!key) return;
      set({ contactPageEmail: key, composing: false, settingsOpen: false, spacesOpen: false, hubspotOpen: false, gohighlevelOpen: false });
    },

    closeContactPage() {
      if (state.contactPageEmail) set({ contactPageEmail: null });
    },

    setSearch(search: string) {
      cancelRemoteSearch();
      if (!search.trim()) endSearchResultsLayout();
      set({ search, remoteSearch: null });
    },

    /** Full-width result list. The previous layout returns when a result opens. */
    showSearchResultsList() {
      beginSearchResultsLayout();
      readingClosed = true;
      set({ composing: false, threadLayout: null, spacesOpen: false });
    },

    /** Filter the list and search the whole mailbox through Gmail. */
    searchGmail(query: string) {
      const trimmed = query.trim();
      if (!trimmed) return;
      // A pasted local DB UUID resolves against the local store only;
      // Gmail and the text index have nothing to add and would empty the list.
      if (uuidSearchQuery(trimmed)) {
        cancelRemoteSearch();
        const ids = uuidSearchConversationIDs(state.conversations, state.messages, trimmed);
        track("search_performed", { source: "local_id", result: "ok", result_count: ids.length });
        set({
          search: trimmed,
          remoteSearch: {
            query: trimmed,
            ids,
            loading: false,
            exhausted: true,
            error: null,
          },
        });
        return;
      }
      const gen = beginRemoteSearch();
      set({
        search: trimmed,
        remoteSearch: { query: trimmed, ids: [], loading: true, exhausted: false, error: null },
      });
      const api = desktopAPI();
      if (!api?.searchMail || !showsMail(state)) {
        cancelRemoteSearch();
        track("search_performed", { source: "local", result: "ok" });
        set({ search: trimmed, remoteSearch: null });
        return;
      }
      // Local index first (when ready): its hits show at once, and Gmail's ids merge in after them.
      const local = localFirstIds(trimmed, () => state.conversations, (id) => isSnoozed(id), {
        messages: state.messages,
        people: state.people,
        labels: state.gmailLabels,
        selfEmails: [state.account?.email, state.google?.email, ...(state.account?.selfEmails ?? [])].filter(
          (email): email is string => Boolean(email),
        ),
      }).catch(() => [] as string[]);
      void local.then((ids) => {
        const prev = state.remoteSearch;
        if (gen !== remoteSearchGen || !ids.length || !prev || prev.query !== trimmed) return;
        set({ remoteSearch: { ...prev, ids: mergeAfter(ids, prev.ids) } });
      });
      const searchStartedAt = performance.now();
      void api
        .searchMail({ query: trimmed, more: false })
        .then(async (result) => {
          const conversationIDs = mergeAfter(result.conversationIDs, await local);
          // Count + duration only; the query itself is never sent.
          if (gen === remoteSearchGen) {
            track("search_performed", {
              source: "gmail",
              result: result.error ? "error" : "ok",
              result_count: conversationIDs.length,
              duration_ms: Math.round(performance.now() - searchStartedAt),
            });
          }
          finishRemoteSearch(gen, trimmed, { ...result, conversationIDs }, false);
        })
        .catch((error) => {
          if (gen === remoteSearchGen) {
            track("search_performed", {
              source: "gmail",
              result: "error",
              result_count: 0,
              duration_ms: Math.round(performance.now() - searchStartedAt),
            });
          }
          finishRemoteSearch(gen, trimmed, { conversationIDs: [], exhausted: false, added: 0, error: errorText(error) }, false);
        });
    },

    /** Next page of the Gmail search already on screen. */
    loadMoreSearch(): Promise<{ added: number; exhausted: boolean }> {
      const remote = state.remoteSearch;
      const query = state.search.trim();
      if (!remote || remote.query !== query || remote.loading || remote.exhausted) {
        return Promise.resolve({ added: 0, exhausted: Boolean(remote?.exhausted) });
      }
      const gen = remoteSearchGen;
      set({ remoteSearch: { ...remote, loading: true, error: null } });
      const api = desktopAPI();
      if (!api?.searchMail) return Promise.resolve({ added: 0, exhausted: true });
      return api
        .searchMail({ query, more: true })
        .then((result) => {
          finishRemoteSearch(gen, query, result, true);
          return { added: result.stale ? 0 : result.conversationIDs.length, exhausted: result.exhausted };
        })
        .catch((error) => {
          finishRemoteSearch(gen, query, { conversationIDs: [], exhausted: false, added: 0, error: errorText(error) }, true);
          return { added: 0, exhausted: false };
        });
    },

    /** Replace a reply draft from outside the editor. Typing never comes through here; see replyDrafts.ts. */
    setThreadDraft(id: string, body: string) {
      setReplyDraft(id, body);
    },

    sendReply(conversationID: string, followUp?: ModifiedSendFollowUp) {
      const editing = reviewSession().editingSendId;
      if (editing) {
        openReviewEditPrompt(editing);
        return;
      }
      if (queueingSends.has(`reply:${conversationID}`)) return;
      const html = getReplyDraft(conversationID);
      const attachmentCount = state.draftAttachmentsByThread[conversationID]?.length ?? 0;
      if (!editorCanSend(html, attachmentCount) || !state.account) return;
      if (attachmentsExceedGmailLimit(state.draftAttachmentsByThread[conversationID])) return;
      const conversation = state.conversations.find((c) => c.id === conversationID);
      if (!conversation) return;
      const now = new Date().toISOString();
      const signed = signForSend(state.account.email, html, true);
      const { to, cc } = replyAddressingForSend(conversation, conversationID);
      const lanes = partitionRecipientLanes(
        {
          to,
          cc,
          bcc: state.replyBccByThread[conversationID] ?? [],
        },
        hubspotSendBcc(),
      );
      const toEmails = lanes.to;
      const ccEmails = lanes.cc;
      const composerBcc = state.replyBccByThread[conversationID] ?? [];
      const recipientEmails = uniqueMailAddresses([...toEmails, ...ccEmails, ...composerBcc]);
      const bccEmails = lanes.bcc;
      const existingMessages = state.messages[conversationID] ?? [];
      const threading = threadingHeaders(existingMessages);
      const attachments = (state.draftAttachmentsByThread[conversationID] ?? []).map(copyAttachment);
      const pendingLabels = state.pendingLabelsByThread[conversationID] ?? [];
      const extraLabels = pendingLabelIDs(pendingLabels);
      const userLabelIDs = mergeLabelIDs(conversation.userLabelIDs, extraLabels);
      persistConversationLabels(conversationID, userLabelIDs);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID,
        from: state.account.email,
        sentAt: now,
        body: signed,
        htmlBody: looksLikeHtml(signed) ? signed : undefined,
        recipientEmails,
        toEmails,
        ccEmails,
        bccEmails: bccEmails.length ? bccEmails : undefined,
        attachments,
        ...(threading.inReplyTo ? { rfcInReplyTo: threading.inReplyTo } : {}),
      };
      // Capture every candidate draft (linked, adopted message-id-only, and
      // any open draft copy in the thread) before anything is forgotten;
      // main deletes them all through the durable outbox after the send.
      const draftCandidates = captureDraftCandidates({
        links: [peekGmailDraftLink(conversationID)],
        messages: existingMessages,
      });
      beginDraftSend([conversationID], draftCandidates, "sent");
      const gmailDraftId = draftCandidates.draftIds[0];
      const hubSpot = {
        draftId: conversationID,
        subject: conversation.subject,
        html: signed,
        from: state.account.email,
        ...visibleHubSpotLogRecipients(lanes),
        associations: [] as ReturnType<typeof takeHubSpotAssociations>,
      };
      let undoModifiedSend: (() => void) | null = null;
      // Runs only after the send is durably queued: clearing the draft before
      // that is what lost mail on quit/crash inside the undo window.
      const commitSend = () => {
        if (getReplyDraft(conversationID) === html) clearReplyDraftText(conversationID);
        const restAttach = { ...state.draftAttachmentsByThread };
        if (sameAttachmentSnapshot(state.draftAttachmentsByThread[conversationID], attachments)) {
          delete restAttach[conversationID];
        }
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
          draftAttachmentsByThread: restAttach,
          pendingLabelsByThread: restLabels,
          replyToEmailsByThread: restReply,
          replyCcByThread: restCc,
          replyBccByThread: restBcc,
        });
        hubSpot.associations = takeHubSpotAssociations(conversationID);
        if (followUp !== "todo") maybeAutoRemoveTodoOnOutgoing(conversation, message.id);
        undoModifiedSend = followModifiedSend(conversationID, followUp);
        recordSendUndo(message.id);
      };
      const restoreReply = () => {
        undoModifiedSend?.();
        if (hubSpot.associations.length) {
          setHubSpotAssociations(conversationID, hubSpot.associations);
        }
        dropQueuedMessage(conversationID, message.id, false);
        // CAS: text typed after the send is newer than the sent text and
        // must not be clobbered by the undo restore.
        if (!setReplyDraftIfUnchanged(conversationID, "", html) && !getReplyDraft(conversationID)) {
          setReplyDraft(conversationID, html);
        }
        clearDraftTombstones(conversationID);
        set((prev) => ({
          ...prev,
          draftAttachmentsByThread: attachments.length
            ? { ...prev.draftAttachmentsByThread, [conversationID]: attachments }
            : prev.draftAttachmentsByThread,
          pendingLabelsByThread: pendingLabels.length
            ? { ...prev.pendingLabelsByThread, [conversationID]: pendingLabels }
            : prev.pendingLabelsByThread,
          replyToEmailsByThread: toEmails.length
            ? { ...prev.replyToEmailsByThread, [conversationID]: toEmails }
            : prev.replyToEmailsByThread,
          replyCcByThread: ccEmails.length
            ? { ...prev.replyCcByThread, [conversationID]: ccEmails }
            : prev.replyCcByThread,
          replyBccByThread: composerBcc.length
            ? { ...prev.replyBccByThread, [conversationID]: composerBcc }
            : prev.replyBccByThread,
        }));
      };
      const parent = state.conversations.find((c) => c.id === conversation.forkParentID);
      const outgoing = quotedReplyBodies(signed, existingMessages);
      const payload: SendMailPayload = stampSend({
        kind: "reply",
        optimisticConversationID: conversationID,
        optimisticMessage: slimOutgoingMessage(message),
        gmailDraftId,
        gmailDraftIds: draftCandidates.draftIds,
        gmailDraftMessageIDs: draftCandidates.messageIDs,
        to: toEmails,
        cc: ccEmails,
        bcc: bccEmails,
        subject: conversation.subject,
        text: outgoing.text,
        html: outgoing.html,
        threadId: conversation.gmailThreadID ?? parent?.gmailThreadID,
        inReplyTo: threading.inReplyTo,
        references: threading.references,
        attachments: outgoingAttachments(attachments),
      });
      const onSuccess = () => {
        finishDraftSend([conversationID], true);
        logHubSpotSend(hubSpot);
        logGoHighLevelSend(hubSpot);
        // Sending on a To do thread completes it: removing the label flips
        // TodoToggle on→off, which plays its green success state.
        const todoLabel = findTodoLabel(state.gmailLabels);
        const current = state.conversations.find((c) => c.id === conversationID);
        if (todoLabel && current?.userLabelIDs?.includes(todoLabel.id)) {
          void actions().toggleTodo(conversationID);
        }
      };
      const onFail = () => {
        finishDraftSend([conversationID], false);
        restoreReply();
        noteComposerSendFailure(conversationID);
      };
      beginQueueing(`reply:${conversationID}`);
      void enqueueSend({
        messageID: message.id,
        conversationID,
        createdConversation: false,
        payload,
        restore: restoreReply,
        onSuccess,
        onFail,
        flush: () => {
          if (!showsMail(getState())) {
            onSuccess();
            return;
          }
          fireGmailSend(payload, { onSuccess, onFail });
        },
      }).then((queued) => {
        endQueueing(`reply:${conversationID}`);
        if (queued) commitSend();
        else finishDraftSend([conversationID], false);
      });
    },

    /** Send a review vote in this thread. The composer stays as it is. */
    sendReviewKeyword(conversationID: string, to: string, keyword: string) {
      const account = state.account;
      const conversation = state.conversations.find((item) => item.id === conversationID);
      const toEmail = to.trim().toLowerCase();
      if (!account || !conversation || !toEmail.includes("@")) return;
      const safe = keyword.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
      const html = `<div>${safe}</div>`;
      const signed = signForSend(account.email, html, true);
      const now = new Date().toISOString();
      const existingMessages = state.messages[conversationID] ?? [];
      const threading = threadingHeaders(existingMessages);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID,
        from: account.email,
        sentAt: now,
        body: signed,
        htmlBody: looksLikeHtml(signed) ? signed : undefined,
        recipientEmails: [toEmail],
        toEmails: [toEmail],
        attachments: [],
      };
      const parent = state.conversations.find((item) => item.id === conversation.forkParentID);
      const payload: SendMailPayload = stampSend({
        kind: "reply",
        optimisticConversationID: conversationID,
        optimisticMessage: slimOutgoingMessage(message),
        to: [toEmail],
        cc: [],
        bcc: [],
        subject: conversation.subject,
        text: outgoingPlainText(signed),
        html: looksLikeHtml(signed) ? signed : undefined,
        threadId: conversation.gmailThreadID ?? parent?.gmailThreadID,
        inReplyTo: threading.inReplyTo,
        references: threading.references,
        attachments: [],
      });
      const onFail = () => {
        dropQueuedMessage(conversationID, message.id, false);
        pushActionToast({ verb: "Couldn't send that review reply", undoable: false, tone: "error" });
      };
      void enqueueSend({
        messageID: message.id,
        conversationID,
        createdConversation: false,
        payload,
        restore: () => dropQueuedMessage(conversationID, message.id, false),
        onFail,
        flush: () => {
          if (!showsMail(getState())) return;
          fireGmailSend(payload, { onFail });
        },
      }).then((queued) => {
        if (!queued) return;
        set({
          messages: {
            ...state.messages,
            [conversationID]: [...(state.messages[conversationID] ?? []), message],
          },
          conversations: state.conversations.map((item) =>
            item.id === conversationID ? { ...item, lastMessageAt: now, unread: false } : item,
          ),
        });
        recordSendUndo(message.id);
      });
    },

    setDraftAttachments(threadID: string, files: Attachment[]) {
      const next = { ...state.draftAttachmentsByThread };
      if (files.length === 0) delete next[threadID];
      else next[threadID] = files;
      const list = state.messages[threadID];
      const hasDraft = list?.some((message) => message.isDraft && !message.scheduledAt);
      const patched = hasDraft
        ? list.map((message) =>
            message.isDraft && !message.scheduledAt ? { ...message, attachments: files.map(copyAttachment) } : message,
          )
        : list;
      set({
        draftAttachmentsByThread: next,
        ...(patched && patched !== list ? { messages: { ...state.messages, [threadID]: patched } } : {}),
      });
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
      if (showsMail(state) && !state.account) {
        set({ settingsOpen: true, settingsSection: "accounts" });
        return;
      }
      if (composeHasContent(state.compose) || openComposeDraftId) parkOpenCompose();
      set({
        composing: true,
        contactPageEmail: null,
        selectedID: null,
        threadLayout: null,
        composeReturnId: state.selectedID ?? state.composeReturnId,
        compose: seed
          ? {
              ...emptyCompose,
              ...seed,
              attachments: (seed.attachments ?? []).map(copyAttachment),
              pendingLabels: seed.pendingLabels ?? [],
            }
          : { ...emptyCompose },
        settingsOpen: false,
      });
      persistOpenCompose();
    },

    /** Leave the new-message surface. Anything typed is filed in Drafts. */
    minimizeCompose() {
      set({
        composing: false,
        selectedID: state.composeReturnId ?? state.selectedID,
        composeReturnId: null,
      });
    },

    cancelCompose() {
      discardEmptyCompose();
      set({
        composing: false,
        compose: emptyCompose,
        selectedID: state.composeReturnId ?? state.selectedID,
        composeReturnId: null,
      });
    },

    clearReplyDraft(threadID: string) {
      destroyDraftIntent({
        key: threadID,
        reason: "cleared",
        messages: state.messages[threadID] ?? [],
        clearReplyText: true,
      });
      const draftAttachmentsByThread = { ...state.draftAttachmentsByThread };
      delete draftAttachmentsByThread[threadID];
      const pendingLabelsByThread = { ...state.pendingLabelsByThread };
      delete pendingLabelsByThread[threadID];
      const replyToEmailsByThread = { ...state.replyToEmailsByThread };
      delete replyToEmailsByThread[threadID];
      const replyCcByThread = { ...state.replyCcByThread };
      delete replyCcByThread[threadID];
      const replyBccByThread = { ...state.replyBccByThread };
      delete replyBccByThread[threadID];
      set({
        draftAttachmentsByThread,
        pendingLabelsByThread,
        replyToEmailsByThread,
        replyCcByThread,
        replyBccByThread,
      });
    },

    patchCompose(patch: Partial<ComposeDraft>) {
      set({ compose: { ...state.compose, ...patch } });
      persistOpenCompose();
    },

    sendNew(followUp?: ModifiedSendFollowUp) {
      const editing = reviewSession().editingSendId;
      if (editing) {
        openReviewEditPrompt(editing);
        return;
      }
      if (queueingSends.has("new")) return;
      const lanes = composeOutgoingLanes(state);
      const toList = lanes.to;
      const cc = lanes.cc;
      const bcc = uniqueMailAddresses(state.compose.bcc ?? []);
      const to = toList[0] ?? "";
      const html = state.compose.body;
      if (!state.account || !to || !editorCanSend(html, state.compose.attachments?.length ?? 0)) return;
      if (attachmentsExceedGmailLimit(state.compose.attachments)) return;
      const parkedComposeKey = openComposeDraftId ? `compose:${openComposeDraftId}` : null;
      // Open + parked copies both captured: whichever Gmail draft exists,
      // it is deleted after the send instead of resurrecting in Drafts.
      const draftCandidates = captureDraftCandidates({
        links: [
          peekGmailDraftLink("compose:open"),
          parkedComposeKey ? peekGmailDraftLink(parkedComposeKey) : undefined,
        ],
        storedDraftIds: [openComposeDraftId ? composeDraftById(openComposeDraftId)?.gmailDraftId : undefined],
      });
      const storedMessageID = openComposeDraftId
        ? composeDraftById(openComposeDraftId)?.gmailMessageID
        : undefined;
      if (storedMessageID && !draftCandidates.messageIDs.includes(storedMessageID)) {
        draftCandidates.messageIDs.push(storedMessageID);
      }
      beginDraftSend(
        parkedComposeKey ? ["compose:open", parkedComposeKey] : ["compose:open"],
        draftCandidates,
        "sent",
      );
      const gmailDraftId = draftCandidates.draftIds[0];
      const composeSnapshot = {
        ...state.compose,
        attachments: (state.compose.attachments ?? []).map(copyAttachment),
        pendingLabels: state.compose.pendingLabels ?? [],
      };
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
      const signed = signForSend(state.account.email, html, false);
      const bccEmails = lanes.bcc;
      const attachments = (state.compose.attachments ?? []).map(copyAttachment);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID: id,
        from: state.account.email,
        sentAt: now,
        body: signed,
        htmlBody: looksLikeHtml(signed) ? signed : undefined,
        recipientEmails: uniqueMailAddresses([...toList, ...cc, ...bcc]),
        bccEmails: bccEmails.length ? bccEmails : undefined,
        attachments,
      };
      const peoplePatch = Object.fromEntries(
        toList.filter((email) => !state.people[email]).map((email) => [email, nextPeople[email]!]),
      );
      const hubSpot = {
        draftId: "new",
        subject: state.compose.subject.trim(),
        html: signed,
        from: state.account.email,
        ...visibleHubSpotLogRecipients(lanes),
        associations: [] as ReturnType<typeof takeHubSpotAssociations>,
      };
      let undoModifiedSend: (() => void) | null = null;
      // Runs only after the send is durably queued (see sendReply).
      const commitSend = () => {
        hubSpot.associations = takeHubSpotAssociations("new");
        releaseOpenComposeDraft();
        keepingComposeDraft = true;
        readingClosed = false;
        try {
          set({
            people: { ...state.people, ...nextPeople, [to]: person },
            conversations: [conversation, ...state.conversations],
            messages: { ...state.messages, [id]: [message] },
            composing: false,
            compose:
              state.compose.body === html && sameAttachmentSnapshot(state.compose.attachments, attachments)
                ? emptyCompose
                : state.compose,
            selectedID: id,
            nav: defaultInboxNav(getAppPrefs().inboxSortMode),
          });
        } finally {
          keepingComposeDraft = false;
        }
        undoModifiedSend = followModifiedSend(id, followUp);
        recordSendUndo(message.id);
      };
      const restoreNew = () => {
        undoModifiedSend?.();
        persistConversationLabels(id, []);
        if (hubSpot.associations.length) {
          setHubSpotAssociations("new", hubSpot.associations);
        }
        dropQueuedMessage(id, message.id, true);
        set((prev) => ({
          ...prev,
          composing: true,
          // CAS: a new message started after the send wins over the restore.
          compose: composeHasContent(prev.compose) ? prev.compose : composeSnapshot,
          selectedID: null,
        }));
      };
      const payload: SendMailPayload = stampSend({
        kind: "new",
        optimisticConversationID: id,
        optimisticMessage: slimOutgoingMessage(message),
        gmailDraftId,
        gmailDraftIds: draftCandidates.draftIds,
        gmailDraftMessageIDs: draftCandidates.messageIDs,
        conversation,
        people: Object.values(peoplePatch),
        to: toList,
        cc,
        bcc: bccEmails,
        subject: conversation.subject,
        text: outgoingPlainText(signed),
        html: looksLikeHtml(signed) ? signed : undefined,
        attachments: outgoingAttachments(attachments),
      });
      const onSuccess = (conversationID: string) => {
        finishComposeSend(parkedComposeKey, true);
        if (conversationID !== id) {
          persistConversationLabels(conversationID, userLabelIDs);
          persistConversationLabels(id, []);
        }
        logHubSpotSend(hubSpot);
        logGoHighLevelSend(hubSpot);
      };
      const onFail = () => {
        finishComposeSend(parkedComposeKey, false);
        restoreNew();
        noteComposerSendFailure("compose");
      };
      beginQueueing("new");
      void enqueueSend({
        messageID: message.id,
        conversationID: id,
        createdConversation: true,
        payload,
        restore: restoreNew,
        onSuccess,
        onFail,
        flush: () => {
          if (!showsMail(getState())) {
            onSuccess(id);
            return;
          }
          fireGmailSend(payload, { onSuccess, onFail });
        },
      }).then((queued) => {
        endQueueing("new");
        if (queued) commitSend();
        else finishComposeSend(parkedComposeKey, false);
      });
    },

    sendForward(input: {
      parentID: string;
      sourceIDs: string[];
      to: string[];
      cc?: string[];
      bcc?: string[];
      note: string;
      draftID?: string;
      followUp?: ModifiedSendFollowUp;
    }) {
      const account = state.account;
      if (!account) return;
      const parent = state.conversations.find((item) => item.id === input.parentID);
      if (!parent) return;
      const toList = uniqueMailAddresses(input.to).filter((email) => email !== account.email.toLowerCase());
      const ccList = uniqueMailAddresses(input.cc ?? []).filter((email) => email !== account.email.toLowerCase() && !toList.includes(email));
      const bccList = uniqueMailAddresses(input.bcc ?? []).filter((email) => email !== account.email.toLowerCase());
      if (toList.length === 0) return;
      const source = (state.messages[input.parentID] ?? []).filter((message) => input.sourceIDs.includes(message.id));
      if (source.length === 0) return;
      const note = input.note;
      const html = forwardThreadMail(note, parent, source, state.people);
      if (!editorCanSend(html, 0)) return;
      // Double-click guard: each call mints fresh ids, so without a claim
      // two clicks before the first enqueue lands send the forward twice
      // (the note may be empty, so clearing it does not stop click two).
      const forwardKey = `forward:${input.draftID ?? `${input.parentID}:${input.sourceIDs.join(",")}`}`;
      if (!claimSendOnce(queueingSends, forwardKey)) return;
      syncQueueingSendKeys();
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const nextPeople = { ...state.people };
      for (const email of [...toList, ...ccList, ...bccList]) {
        if (nextPeople[email]) continue;
        const name = email.split("@")[0] ?? email;
        nextPeople[email] = { name, email, initials: initialsFrom(name), color: "gray" };
      }
      const subject = forwardMailSubject(parent.subject);
      const conversation: Conversation = {
        id,
        accountID: account.email,
        mailbox: "sent",
        inboxTab: null,
        subject,
        participantEmails: uniqueMailAddresses([...toList, ...ccList, account.email]),
        lastMessageAt: now,
        unread: false,
        localTitle: null,
        pinnedAt: null,
        forwardParentID: parent.id,
        forwardSourceIDs: source.map((message) => message.id),
      };
      const signed = signForSend(account.email, html, false);
      const noteHtml = note ? `<p>${escapeMail(note).replaceAll("\n", "<br>")}</p>` : "<p>Forwarded</p>";
      const extraFiles = input.draftID ? (state.draftAttachmentsByThread[input.draftID] ?? []) : [];
      // Source letters keep their own files. The send includes only files added to this forward.
      const attachments = forwardSendAttachments(extraFiles);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID: id,
        from: account.email,
        sentAt: now,
        body: note,
        htmlBody: note ? noteHtml : undefined,
        recipientEmails: uniqueMailAddresses([...toList, ...ccList]),
        toEmails: toList,
        ccEmails: ccList,
        attachments,
      };
      const peoplePatch = Object.fromEntries(
        [...toList, ...ccList, ...bccList]
          .filter((email) => !state.people[email])
          .map((email) => [email, nextPeople[email]!]),
      );
      const lanes = partitionRecipientLanes({ to: toList, cc: ccList, bcc: bccList }, hubspotSendBcc());
      let undoModifiedSend: (() => void) | null = null;
      const restore = () => {
        undoModifiedSend?.();
        dropQueuedMessage(id, message.id, true);
      };
      // The forward composer's autosave draft (and any open draft copy in
      // the parent thread) is captured like any other send, so it cannot
      // linger in Drafts after the forward goes out.
      const forwardDraftKeys = input.draftID ? [input.draftID] : [];
      const draftCandidates = captureDraftCandidates({
        links: forwardDraftKeys.map((key) => peekGmailDraftLink(key)),
        messages: input.draftID ? (state.messages[input.draftID] ?? []) : [],
      });
      if (forwardDraftKeys.length) beginDraftSend(forwardDraftKeys, draftCandidates, "sent");
      const payload: SendMailPayload = stampSend({
        kind: "new",
        optimisticConversationID: id,
        optimisticMessage: slimOutgoingMessage({ ...message, body: signed, htmlBody: signed }),
        gmailDraftId: draftCandidates.draftIds[0],
        gmailDraftIds: draftCandidates.draftIds,
        gmailDraftMessageIDs: draftCandidates.messageIDs,
        conversation,
        people: Object.values(peoplePatch),
        to: lanes.to,
        cc: lanes.cc,
        bcc: lanes.bcc,
        subject,
        text: outgoingPlainText(signed),
        html: signed,
        attachments: outgoingAttachments(attachments),
      });
      const onFail = () => {
        if (forwardDraftKeys.length) finishDraftSend(forwardDraftKeys, false);
        restore();
        noteComposerSendFailure(parent.id);
      };
      void enqueueSend({
        messageID: message.id,
        conversationID: id,
        createdConversation: true,
        payload,
        restore,
        onFail,
        onSuccess: () => {
          if (forwardDraftKeys.length) finishDraftSend(forwardDraftKeys, true);
        },
        flush: () => {
          if (!showsMail(getState())) return;
          fireGmailSend(payload, {
            onFail,
            onSuccess: () => {
              if (forwardDraftKeys.length) finishDraftSend(forwardDraftKeys, true);
            },
          });
        },
      }).then(
        (queued) => {
          endQueueing(forwardKey);
          if (!queued) {
            if (forwardDraftKeys.length) finishDraftSend(forwardDraftKeys, false);
            return;
          }
          readingClosed = false;
          const draftAttachmentsByThread = { ...state.draftAttachmentsByThread };
          if (input.draftID) delete draftAttachmentsByThread[input.draftID];
          set({
            people: { ...state.people, ...nextPeople },
            conversations: [conversation, ...state.conversations],
            messages: { ...state.messages, [id]: [message] },
            draftAttachmentsByThread,
          });
          undoModifiedSend = followModifiedSend(id, input.followUp);
          recordSendUndo(message.id);
        },
        () => endQueueing(forwardKey),
      );
    },

    scheduleReply(conversationID: string, sendAt: string) {
      if (queueingSends.has(`schedule:${conversationID}`)) return;
      const html = getReplyDraft(conversationID);
      const attachmentCount = state.draftAttachmentsByThread[conversationID]?.length ?? 0;
      if (!editorCanSend(html, attachmentCount) || !state.account) return;
      if (attachmentsExceedGmailLimit(state.draftAttachmentsByThread[conversationID])) return;
      const conversation = state.conversations.find((c) => c.id === conversationID);
      if (!conversation) return;
      const now = new Date().toISOString();
      const signed = signForSend(state.account.email, html, true);
      const { to, cc } = replyAddressingForSend(conversation, conversationID);
      const lanes = partitionRecipientLanes(
        {
          to,
          cc,
          bcc: state.replyBccByThread[conversationID] ?? [],
        },
        hubspotSendBcc(),
      );
      const toEmails = lanes.to;
      const ccEmails = lanes.cc;
      const composerBcc = state.replyBccByThread[conversationID] ?? [];
      const recipientEmails = uniqueMailAddresses([...toEmails, ...ccEmails, ...composerBcc]);
      const bccEmails = lanes.bcc;
      const existingMessages = state.messages[conversationID] ?? [];
      const threading = threadingHeaders(existingMessages);
      const attachments = (state.draftAttachmentsByThread[conversationID] ?? []).map(copyAttachment);
      const pendingLabels = state.pendingLabelsByThread[conversationID] ?? [];
      const extraLabels = pendingLabelIDs(pendingLabels);
      const userLabelIDs = mergeLabelIDs(conversation.userLabelIDs, extraLabels);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID,
        from: preferredFromEmail() ?? state.account.email,
        sentAt: now,
        body: signed,
        htmlBody: looksLikeHtml(signed) ? signed : undefined,
        recipientEmails,
        toEmails,
        ccEmails,
        bccEmails: bccEmails.length ? bccEmails : undefined,
        attachments,
        isDraft: true,
        scheduledAt: sendAt,
      };
      const commitSchedule = (result?: { scheduleId: string; sendAt: string; draftId?: string }) => {
        persistConversationLabels(conversationID, userLabelIDs);
        clearReplyDraftText(conversationID);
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
            [conversationID]: [...(state.messages[conversationID] ?? existingMessages), message],
          },
          conversations: state.conversations.map((c) =>
            c.id === conversationID
              ? { ...c, lastMessageAt: now, unread: false, userLabelIDs }
              : c,
          ),
          draftAttachmentsByThread: restAttach,
          pendingLabelsByThread: restLabels,
          replyToEmailsByThread: restReply,
          replyCcByThread: restCc,
          replyBccByThread: restBcc,
        });
        upsertScheduledSend({
          messageID: message.id,
          conversationID,
          sendAt: result?.sendAt ?? sendAt,
          snippet: scheduleSnippet(signed),
          createdConversation: false,
          scheduleId: result?.scheduleId,
          draftId: result?.draftId,
        });
        const afterSchedule = getState().conversations.find((c) => c.id === conversationID);
        if (afterSchedule) maybeAutoRemoveTodoOnOutgoing(afterSchedule, message.id);
        recordScheduleUndo(message.id);
        if (result) {
          patchLocalMessage(conversationID, message.id, {
            scheduleId: result.scheduleId,
            scheduledAt: result.sendAt,
          });
        }
      };
      if (!showsMail(state)) {
        commitSchedule();
        return;
      }
      const parent = conversation.forkParentID
        ? state.conversations.find((c) => c.id === conversation.forkParentID)
        : undefined;
      // Schedule joins the send protocol: pause autosave, capture every
      // candidate draft; main updates the primary into the scheduled draft
      // and durably deletes the extras. No second draft beside it.
      const draftCandidates = captureDraftCandidates({
        links: [peekGmailDraftLink(conversationID)],
        messages: existingMessages,
      });
      beginDraftSend([conversationID], draftCandidates, "scheduled");
      const scheduleFingerprint = `reply:${conversationID}:${sendAt}:${scheduleSnippet(signed)}`;
      const outgoing = quotedReplyBodies(signed, existingMessages);
      beginQueueing(`schedule:${conversationID}`);
      markScheduling(conversationID, true);
      fireGmailSchedule(
        stampSend({
          kind: "reply",
          optimisticConversationID: conversationID,
          optimisticMessage: slimOutgoingMessage(message),
          gmailDraftId: draftCandidates.draftIds[0],
          gmailDraftIds: draftCandidates.draftIds,
          gmailDraftMessageIDs: draftCandidates.messageIDs,
          to: toEmails,
          cc: ccEmails,
          bcc: bccEmails,
          subject: conversation.subject,
          text: outgoing.text,
          html: outgoing.html,
          threadId: conversation.gmailThreadID ?? parent?.gmailThreadID,
          inReplyTo: threading.inReplyTo,
          references: threading.references,
          attachments: outgoingAttachments(attachments),
          sendAt,
          idempotencyKey: pendingScheduleKey(scheduleFingerprint),
        }),
        {
          onSuccess: (result) => {
            endQueueing(`schedule:${conversationID}`);
            markScheduling(conversationID, false);
            clearPendingScheduleKey(scheduleFingerprint);
            finishDraftSend([conversationID], true);
            commitSchedule(result);
          },
          onFail: () => {
            endQueueing(`schedule:${conversationID}`);
            markScheduling(conversationID, false);
            finishDraftSend([conversationID], false);
            noteComposerSendFailure(conversationID);
          },
        },
      );
    },

    scheduleNew(sendAt: string) {
      if (queueingSends.has("schedule:new")) return;
      const lanes = composeOutgoingLanes(state);
      const toList = lanes.to;
      const cc = lanes.cc;
      const bcc = uniqueMailAddresses(state.compose.bcc ?? []);
      const to = toList[0] ?? "";
      const html = state.compose.body;
      if (!state.account || !to || !editorCanSend(html, state.compose.attachments?.length ?? 0)) return;
      if (attachmentsExceedGmailLimit(state.compose.attachments)) return;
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
      const signed = signForSend(state.account.email, html, false);
      const bccEmails = lanes.bcc;
      const attachments = (state.compose.attachments ?? []).map(copyAttachment);
      const message: Message = {
        id: crypto.randomUUID(),
        conversationID: id,
        from: preferredFromEmail() ?? state.account.email,
        sentAt: now,
        body: signed,
        htmlBody: looksLikeHtml(signed) ? signed : undefined,
        recipientEmails: uniqueMailAddresses([...toList, ...cc, ...bcc]),
        bccEmails: bccEmails.length ? bccEmails : undefined,
        attachments,
        isDraft: true,
        scheduledAt: sendAt,
      };
      const peoplePatch = Object.fromEntries(
        toList.filter((email) => !state.people[email]).map((email) => [email, nextPeople[email]!]),
      );
      const commitSchedule = (result?: { scheduleId: string; sendAt: string; draftId?: string }) => {
        persistConversationLabels(id, userLabelIDs);
        releaseOpenComposeDraft();
        keepingComposeDraft = true;
        readingClosed = false;
        try {
          set({
            people: { ...nextPeople, [to]: person },
            conversations: [conversation, ...state.conversations],
            messages: { ...state.messages, [id]: [message] },
            composing: false,
            compose: emptyCompose,
            selectedID: id,
            nav: { kind: "scheduled" },
          });
        } finally {
          keepingComposeDraft = false;
        }
        upsertScheduledSend({
          messageID: message.id,
          conversationID: id,
          sendAt: result?.sendAt ?? sendAt,
          snippet: scheduleSnippet(signed),
          createdConversation: true,
          scheduleId: result?.scheduleId,
          draftId: result?.draftId,
        });
        recordScheduleUndo(message.id);
        if (result) {
          patchLocalMessage(id, message.id, {
            scheduleId: result.scheduleId,
            scheduledAt: result.sendAt,
          });
        }
      };
      if (!showsMail(state)) {
        commitSchedule();
        return;
      }
      const parkedComposeKey = openComposeDraftId ? `compose:${openComposeDraftId}` : null;
      const draftCandidates = captureDraftCandidates({
        links: [
          peekGmailDraftLink("compose:open"),
          parkedComposeKey ? peekGmailDraftLink(parkedComposeKey) : undefined,
        ],
        storedDraftIds: [openComposeDraftId ? composeDraftById(openComposeDraftId)?.gmailDraftId : undefined],
      });
      const storedMessageID = openComposeDraftId
        ? composeDraftById(openComposeDraftId)?.gmailMessageID
        : undefined;
      if (storedMessageID && !draftCandidates.messageIDs.includes(storedMessageID)) {
        draftCandidates.messageIDs.push(storedMessageID);
      }
      const scheduleKeys = parkedComposeKey ? ["compose:open", parkedComposeKey] : ["compose:open"];
      beginDraftSend(scheduleKeys, draftCandidates, "scheduled");
      const scheduleFingerprint = `new:${toList.join(",")}:${sendAt}:${conversation.subject}:${scheduleSnippet(signed)}`;
      beginQueueing("schedule:new");
      markScheduling("new", true);
      fireGmailSchedule(
        stampSend({
          kind: "new",
          optimisticConversationID: id,
          optimisticMessage: slimOutgoingMessage(message),
          gmailDraftId: draftCandidates.draftIds[0],
          gmailDraftIds: draftCandidates.draftIds,
          gmailDraftMessageIDs: draftCandidates.messageIDs,
          conversation,
          people: Object.values(peoplePatch),
          to: toList,
          cc,
          bcc: bccEmails,
          subject: conversation.subject,
          text: outgoingPlainText(signed),
          html: looksLikeHtml(signed) ? signed : undefined,
          attachments: outgoingAttachments(attachments),
          sendAt,
          idempotencyKey: pendingScheduleKey(scheduleFingerprint),
        }),
        {
          onSuccess: (result) => {
            endQueueing("schedule:new");
            markScheduling("new", false);
            clearPendingScheduleKey(scheduleFingerprint);
            finishDraftSend(scheduleKeys, true);
            commitSchedule(result);
          },
          onFail: () => {
            endQueueing("schedule:new");
            markScheduling("new", false);
            finishDraftSend(scheduleKeys, false);
            noteComposerSendFailure("compose");
          },
        },
      );
    },

    undoMailbox() {
      if (!mailboxUndo.peekUndo()) return;
      skipMailboxUndo = true;
      try {
        const entry = mailboxUndo.undo();
        if (entry?.toastId) dismissActionToast(entry.toastId);
      } finally {
        skipMailboxUndo = false;
      }
    },

    undoToast(toastId: string) {
      skipMailboxUndo = true;
      try {
        const entry = mailboxUndo.undoByToast(toastId);
        dismissActionToast(entry?.toastId ?? toastId);
      } finally {
        skipMailboxUndo = false;
      }
    },

    redoMailbox() {
      if (!mailboxUndo.peekRedo()) return;
      skipMailboxUndo = true;
      try {
        const entry = mailboxUndo.redo();
        if (!entry || entry.silent) return;
        pushActionToast({
          id: entry.toastId,
          verb: entry.label,
          count: entry.count ?? 1,
          undoable: Boolean(entry.toastId),
        });
      } finally {
        skipMailboxUndo = false;
      }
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
      const snap = captureSelection();
      applyArchiveMove(id);
      dismissConversationNotification(id);
      recordMailboxUndo(
        {
          label: "Archived",
          undo: () => applyUnarchiveMove(id),
          redo: () => applyArchiveMove(id),
        },
        snap,
      );
    },

    unarchive(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation || conversation.mailbox !== "archive") return;
      const snap = captureSelection();
      applyUnarchiveMove(id);
      recordMailboxUndo(
        {
          label: "Restored",
          undo: () => applyArchiveMove(id),
          redo: () => applyUnarchiveMove(id),
        },
        snap,
      );
    },

    trash(id: string) {
      if (isComposeDraftId(id)) {
        // Parked new messages live only in this renderer. Main has never heard of them.
        deleteLocalComposeDraft(id);
        return;
      }
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const prevMailbox = conversation.mailbox;
      const prevTab = conversation.inboxTab;
      clearSnoozeUntil(id);
      if (prevMailbox === "drafts" && showsMail(state) && cancelScheduledInDraftThread(id)) return;
      // Draft discard and delete-forever stay permanent. Move-to-Trash can come back with ⌘Z.
      if (prevMailbox === "drafts" || prevMailbox === "trash") {
        destroyDraftIntent({
          key: id,
          reason: "deleted",
          messages: state.messages[id] ?? [],
          clearReplyText: true,
        });
        if (showsMail(state)) void desktopAPI()?.trash(id);
        else if (prevMailbox === "trash") removeConversation(id);
        return;
      }
      const snap = captureSelection();
      trashOrigin.set(id, { mailbox: prevMailbox, inboxTab: prevTab });
      if (showsMail(state)) void desktopAPI()?.trash(id);
      moveMailbox(id, "trash");
      dismissConversationNotification(id);
      recordMailboxUndo(
        {
          label: "Trashed",
          undo: () => restoreTrashed(id),
          redo: () => actions().trash(id),
        },
        snap,
      );
    },

    moveToMailbox(id: string, mailbox: Mailbox) {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || conversation.mailbox === mailbox) return;
      if (mailbox === "drafts" || mailbox === "sent") return;
      const prev = conversation.mailbox;
      if (mailbox === "trash") {
        actions().trash(id);
        return;
      }
      // Leave Trash with threads.untrash. unarchive only adds INBOX, and it
      // refuses a thread that is still in Trash, so Gmail never moves it.
      if (prev === "trash") {
        const snap = captureSelection();
        const inboxTab = mailbox === "inbox" ? (conversation.inboxTab ?? "primary") : null;
        moveMailbox(id, mailbox, mailbox === "inbox" ? inboxTab : null);
        if (showsMail(state)) void desktopAPI()?.untrash?.(id, { mailbox, inboxTab });
        const label =
          mailbox === "inbox"
            ? "Moved to Inbox"
            : mailbox === "archive"
              ? "Archived"
              : mailbox === "spam"
                ? "Marked as spam"
                : "Moved";
        recordMailboxUndo(
          {
            label,
            undo: () => actions().trash(id),
            redo: () => actions().moveToMailbox(id, mailbox),
          },
          snap,
        );
        return;
      }
      if (mailbox === "spam") {
        actions().setSpam(id, true);
        return;
      }
      if (mailbox === "inbox" && prev === "spam") {
        actions().setSpam(id, false);
        return;
      }
      if (mailbox === "inbox" && prev === "archive") {
        actions().unarchive(id);
        return;
      }
      if (mailbox === "archive" && prev !== "spam") {
        actions().archive(id);
        return;
      }
      const snap = captureSelection();
      if (showsMail(state)) {
        if (prev === "spam") void desktopAPI()?.setSpam?.(id, false);
        if (mailbox === "archive") void desktopAPI()?.archive?.(id);
        if (mailbox === "inbox") void desktopAPI()?.unarchive?.(id);
      }
      moveMailbox(id, mailbox);
      const label =
        mailbox === "inbox" ? "Moved to Inbox" : mailbox === "archive" ? "Archived" : mailbox === "spam" ? "Marked as spam" : "Moved";
      recordMailboxUndo(
        {
          label,
          undo: () => moveMailbox(id, prev),
          redo: () => moveMailbox(id, mailbox),
        },
        snap,
      );
    },

    setSpam(id: string, spam: boolean) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      if (spam ? conversation.mailbox === "spam" : conversation.mailbox !== "spam") return;
      const snap = captureSelection();
      applySetSpamMove(id, spam);
      recordMailboxUndo(
        {
          label: spam ? "Marked as spam" : "Marked not spam",
          undo: () => applySetSpamMove(id, !spam),
          redo: () => applySetSpamMove(id, spam),
        },
        snap,
      );
    },

    renameConversation(id: string, title: string | null) {
      const trimmed = title?.trim() ?? "";
      const localTitle = trimmed ? trimmed : null;
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, localTitle } : c)),
      });
      if (showsMail(state)) void desktopAPI()?.renameConversation?.(id, localTitle);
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
          threadLayout: null,
          composing: state.selectedID === id ? false : state.composing,
        });
      });
      if (showsMail(state)) {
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

    unsend(messageID: string) {
      const queuedID = queuedIDForMessage(messageID, [...queuedSends.keys()]) ?? messageID;
      const job = queuedSends.get(queuedID);
      if (!job) return;
      if (job.durable) {
        // The main process owns the deadline; only restore once it confirms
        // the send was cancelled before leaving.
        sendLog("renderer.unsend.start", { id: queuedID });
        void desktopAPI()
          ?.cancelQueuedSend?.(queuedID)
          .then((cancelled) => {
            sendLog("renderer.unsend.result", { id: queuedID, cancelled });
            if (!cancelled) {
              pushActionToast({ verb: "Already sending — too late to unsend", undoable: false });
              return;
            }
            if (queuedSends.get(queuedID) !== job) return;
            queuedSends.delete(queuedID);
            syncQueuedSendIDs();
            job.restore();
            restoreTodoAfterUnsend(queuedID, addTodoLabel);
            forgetMailboxUndo(`send:${queuedID}`);
          })
          .catch((error: unknown) => {
            // The cancel never reached the main process; the send is still
            // queued. Say so instead of letting the click look successful.
            console.warn("[z8l] unsend failed", error);
            pushActionToast({
              verb: "Couldn't unsend — that message may still send",
              undoable: false,
              tone: "error",
            });
          });
        return;
      }
      if (job.timer) clearTimeout(job.timer);
      queuedSends.delete(queuedID);
      syncQueuedSendIDs();
      job.restore();
      restoreTodoAfterUnsend(queuedID, addTodoLabel);
      forgetMailboxUndo(`send:${queuedID}`);
    },

    cancelScheduled(messageID: string, options?: { discard?: boolean }) {
      const record = scheduledSendForMessage(messageID);
      const found = findLocalMessage(messageID);
      if (!found && !record) return;
      const conversationID = record?.conversationID ?? found?.conversationID;
      if (!conversationID) return;
      const created = record?.createdConversation ?? false;
      const scheduleId = record?.scheduleId ?? found?.message.scheduleId;
      const draftId = record?.draftId;
      const conversation = state.conversations.find((item) => item.id === conversationID);
      const messages = state.messages[conversationID] ?? [];
      removeScheduledSend(messageID);
      dropQueuedMessage(conversationID, messageID, created);
      forgetMailboxUndo(`schedule:${messageID}`);
      if (!showsMail(state)) return;
      const discard = options?.discard === true;
      // Undoing a schedule returns the message to Drafts: the Gmail draft
      // is kept, tombstones clear, sync resumes, and the text goes back in
      // the composer (CAS, so newer typing is never clobbered). Explicit
      // delete/trash passes discard and deletes the draft instead.
      let restoredReplyHtml = "";
      let restoredComposeId = "";
      if (!discard && found) {
        const html = found.message.htmlBody ?? found.message.body;
        if (created) {
          restoredComposeId = `local-draft:${crypto.randomUUID()}`;
          saveComposeDraft(restoredComposeId, {
            to: found.message.toEmails?.[0] ?? found.message.recipientEmails[0] ?? "",
            toEmails: found.message.toEmails ?? found.message.recipientEmails,
            cc: found.message.ccEmails ?? [],
            bcc: found.message.bccEmails ?? [],
            subject: conversation?.subject ?? "",
            body: html,
            attachments: found.message.attachments ?? [],
          });
          if (draftId) noteComposeGmailDraft(restoredComposeId, draftId, found.message.gmailMessageID ?? "");
        } else if (html && setReplyDraftIfUnchanged(conversationID, "", html)) {
          restoredReplyHtml = html;
        }
        clearDraftTombstones(conversationID);
        clearDraftTombstones("compose:open");
        resumeGmailDraft(conversationID);
        resumeGmailDraft("compose:open");
      }
      const restoreCancelled = () => {
        if (record) upsertScheduledSend(record);
        if (restoredReplyHtml) setReplyDraftIfUnchanged(conversationID, restoredReplyHtml, "");
        if (restoredComposeId) forgetComposeDraft(restoredComposeId);
        if (found) {
          const current = getState();
          if (created && conversation) {
            set({
              conversations: [conversation, ...current.conversations.filter((item) => item.id !== conversationID)],
              messages: { ...current.messages, [conversationID]: messages },
            });
          } else {
            set({
              messages: { ...current.messages, [conversationID]: messages },
            });
          }
        }
        pushActionToast({
          verb: "Couldn't cancel that scheduled send",
          undoable: false,
          tone: "error",
        });
      };
      if (scheduleId) {
        void desktopAPI()
          ?.cancelScheduledMail?.({ scheduleId, draftId, keepDraft: !discard })
          .catch(() => {
            restoreCancelled();
          });
        return;
      }
      if (discard && found?.message.gmailMessageID) {
        void desktopAPI()?.deleteMessage?.(conversationID, found.message.id);
      }
    },

    deleteMessage(message: Message) {
      if (isComposeDraftId(message.conversationID)) {
        deleteLocalComposeDraft(message.conversationID);
        return;
      }
      if (queuedSends.has(message.id) || queuedIDForMessage(message.id, [...queuedSends.keys()])) {
        actions().unsend(message.id);
        return;
      }
      if (message.scheduledAt || message.isDraft || scheduledSendForMessage(message.id)) {
        destroyDraftIntent({
          key: message.conversationID,
          reason: "deleted",
          messages: [message],
          clearReplyText: true,
        });
        actions().cancelScheduled(message.id, { discard: true });
        return;
      }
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
      if (showsMail(state)) void desktopAPI()?.deleteMessage?.(threadID, message.id);
    },

    markUnread(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation || conversation.unread) return;
      const snap = captureSelection();
      const self = state.account?.email.trim().toLowerCase() ?? "";
      const list = (state.messages[id] ?? []).map((message) => {
        if (message.isDraft || (self && message.from.trim().toLowerCase() === self)) {
          return message.unread ? { ...message, unread: false } : message;
        }
        return { ...message, unread: true };
      });
      const messages = { ...state.messages, [id]: list };
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: true } : c)),
        messages,
      });
      if (showsMail(state)) void desktopAPI()?.markUnread(id);
      recordMailboxUndo(
        {
          label: "Marked unread",
          undo: () => actions().markRead(id),
          redo: () => actions().markUnread(id),
        },
        snap,
      );
    },

    markRead(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation || !conversation.unread) return;
      const snap = captureSelection();
      dismissSnoozeUnread(id);
      const list = state.messages[id] ?? [];
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, unread: false } : c)),
        messages: {
          ...state.messages,
          [id]: list.map((message) => (message.unread ? { ...message, unread: false } : message)),
        },
      });
      if (showsMail(state)) void desktopAPI()?.markRead(id);
      dismissConversationNotification(id);
      recordMailboxUndo(
        {
          label: "Marked read",
          undo: () => actions().markUnread(id),
          redo: () => actions().markRead(id),
        },
        snap,
      );
    },

    snooze(id: string, until: Date) {
      if (until.getTime() <= Date.now()) return;
      const previous = getSnoozedUntil(id);
      const snap = captureSelection();
      setSnoozeUntil(id, until);
      track("feature_used", {
        feature: "snooze",
        result:
          until.getTime() - Date.now() < 3_600_000
            ? "lt_1h"
            : until.getTime() - Date.now() < 86_400_000
              ? "1_24h"
              : until.getTime() - Date.now() < 604_800_000
                ? "1_7d"
                : "gt_7d",
        source: previous ? "resnooze" : "new",
      });
      void desktopAPI()?.syncThreadTag?.(id, "snoozed", true);
      pushSnoozeNotification(id);
      if (state.selectedID === id || layoutHasID(state.threadLayout, id)) {
        set((prev) => {
          const next = applyPaneRemoval({ ...prev, composing: false }, id);
          if (next.selectedID) return next;
          return { ...next, selectedID: listedConversations(next)[0]?.id ?? null };
        });
      }
      recordMailboxUndo(
        {
          label: "Snoozed",
          undo: () => {
            if (previous && new Date(previous).getTime() > Date.now()) {
              actions().snooze(id, new Date(previous));
            } else {
              actions().unsnooze(id);
            }
          },
          redo: () => actions().snooze(id, until),
        },
        snap,
      );
    },

    unsnooze(id: string) {
      const previous = getSnoozedUntil(id);
      if (!isSnoozed(id) || !previous) return;
      const snap = captureSelection();
      const conversation = state.conversations.find((c) => c.id === id);
      if (conversation) admitConversationToMailbox(id, conversation.mailbox, conversation.inboxTab);
      clearSnoozeUntil(id);
      track("feature_used", { feature: "snooze", result: "unsnoozed" });
      void desktopAPI()?.syncThreadTag?.(id, "snoozed", false);
      void desktopAPI()?.cancelSnoozeNotification?.(id);
      if (state.selectedID === id) {
        const listed = listedConversations();
        if (!listed.some((c) => c.id === id)) {
          set({ selectedID: listed[0]?.id ?? null, composing: false });
        }
      }
      recordMailboxUndo(
        {
          label: "Unsnoozed",
          undo: () => actions().snooze(id, new Date(previous)),
          redo: () => actions().unsnooze(id),
        },
        snap,
      );
    },

    toggleWaitingDismiss(id: string) {
      if (!getAppPrefs().waitingEnabled) return;
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const status = waitingStatus(conversation, waitingCtx(state));
      if (!status) return;
      const last = state.messages[id]?.at(-1);
      const snap = captureSelection();
      if (status === "dismissed") {
        clearWaitingDismiss(id);
        recordMailboxUndo(
          {
            label: "Marked waiting",
            undo: () => dismissWaiting(id, last?.sentAt),
            redo: () => clearWaitingDismiss(id),
          },
          snap,
        );
        return;
      }
      dismissWaiting(id, last?.sentAt);
      if (state.nav.kind === "waiting" && (state.selectedID === id || layoutHasID(state.threadLayout, id))) {
        set((prev) => {
          const next = applyPaneRemoval({ ...prev, composing: false }, id);
          if (next.selectedID && (isMultiLayout(next.threadLayout) || next.selectedID !== id)) return next;
          return { ...next, selectedID: listedConversations(next)[0]?.id ?? null };
        });
      }
      recordMailboxUndo(
        {
          label: "Marked done",
          undo: () => clearWaitingDismiss(id),
          redo: () => dismissWaiting(id, last?.sentAt),
        },
        snap,
      );
    },

    resurfaceSnoozed(ids: string[]) {
      if (ids.length === 0) return;
      for (const id of ids) {
        const conversation = state.conversations.find((c) => c.id === id);
        if (conversation) admitConversationToMailbox(id, conversation.mailbox, conversation.inboxTab);
      }
      const idSet = new Set(ids);
      const conversations = state.conversations.map((c) => (idSet.has(c.id) ? { ...c, unread: true } : c));
      const listed = listedConversations({ ...state, conversations });
      const leftSnoozed = state.nav.kind === "snoozed" && state.selectedID && idSet.has(state.selectedID);
      const selectedID = selectedIdAfterSync({
        openId: state.selectedID,
        readingClosed,
        stillPresent: Boolean(state.selectedID && conversations.some((item) => item.id === state.selectedID)),
        listedPick: leftSnoozed ? (listed[0]?.id ?? null) : state.selectedID,
      });
      set({ conversations, selectedID });
      if (showsMail(state)) {
        for (const id of ids) void desktopAPI()?.markUnread(id);
      }
    },

    forkBranch(run: BranchRun, parentID: string) {
      const parent = state.conversations.find((c) => c.id === parentID);
      if (!parent || parent.forkParentID) return;
      const next = forkBranchState(run, parent, state.conversations, state.messages);
      if (!next) return;
      const fork = next.conversations.find((c) => c.id === next.forkID);
      readingClosed = false;
      runWithForkTransition(parent, fork, () => {
        set({
          conversations: next.conversations,
          messages: next.messages,
          selectedID: next.forkID,
          threadLayout: null,
          composing: false,
        });
      });
      if (showsMail(state)) {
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
      if (!conversation) return;
      const wasPinned = Boolean(conversation.pinnedAt);
      const nextPinned = wasPinned ? null : new Date().toISOString();
      const snap = captureSelection();
      set({
        conversations: state.conversations.map((c) =>
          c.id === id ? { ...c, pinnedAt: nextPinned } : c,
        ),
      });
      recordPinChange(state.account?.email ?? state.google?.email ?? "", id, nextPinned);
      if (showsMail(state)) void desktopAPI()?.pin(id, Boolean(nextPinned));
      recordMailboxUndo(
        {
          label: wasPinned ? "Unpinned" : "Pinned",
          undo: () => actions().togglePin(id),
          redo: () => actions().togglePin(id),
        },
        snap,
      );
    },

    toggleStar(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const next = !conversation.starred;
      const snap = captureSelection();
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, starred: next } : c)),
      });
      if (showsMail(state)) void desktopAPI()?.setStarred?.(id, next);
      recordMailboxUndo(
        {
          label: next ? "Starred" : "Unstarred",
          undo: () => actions().toggleStar(id),
          redo: () => actions().toggleStar(id),
        },
        snap,
      );
    },

    setImportant(id: string, important: boolean) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      if (Boolean(conversation.important) === important) return;
      const snap = captureSelection();
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, important } : c)),
      });
      if (showsMail(state)) void desktopAPI()?.setImportant?.(id, important);
      recordMailboxUndo(
        {
          label: important ? "Marked as important" : "Marked as not important",
          undo: () => actions().setImportant(id, !important),
          redo: () => actions().setImportant(id, important),
        },
        snap,
      );
    },

    setInboxCategory(id: string, tab: InboxTab) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation || conversation.mailbox !== "inbox") return;
      if ((conversation.inboxTab || "primary") === tab) return;
      admitToPrefixes(conversation.gmailThreadID, ["box:inbox", `box:tab:${tab}`]);
      const previous = conversation.inboxTab;
      const snap = captureSelection();
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, inboxTab: tab } : c)),
      });
      if (showsMail(state)) void desktopAPI()?.setInboxCategory?.(id, tab);
      recordMailboxUndo(
        {
          label: "Moved to category",
          undo: () => actions().setInboxCategory(id, previous || "primary"),
          redo: () => actions().setInboxCategory(id, tab),
        },
        snap,
      );
    },

    async blockSender(id: string) {
      const conversation = state.conversations.find((c) => c.id === id);
      const sender = [...(state.messages[id] ?? [])].reverse().find((m) => !m.fromSelf)?.from;
      if (!conversation || !sender) return;
      const result = await desktopAPI()?.blockSender?.(sender);
      pushActionToast({
        verb: result?.ok ? `Blocked ${sender}` : (result?.error ?? "Couldn't block that sender"),
        undoable: false,
        tone: result?.ok ? undefined : "error",
      });
      if (result?.ok) actions().setSpam(id, true);
    },

    async categorizeSender(email: string, tab: InboxTab) {
      await actions().routeSender(email, { kind: "category", tab });
    },

    async routeSender(
      email: string,
      route:
        | { kind: "mailbox"; mailbox: "inbox" | "archive" | "spam" | "trash" }
        | { kind: "category"; tab: InboxTab },
      conversationID?: string,
    ) {
      if (conversationID) {
        if (route.kind === "category") actions().setInboxCategory(conversationID, route.tab);
        else actions().moveToMailbox(conversationID, route.mailbox);
      }
      const result = desktopAPI()?.routeSender
        ? await desktopAPI()?.routeSender?.(email, route)
        : route.kind === "category"
          ? await desktopAPI()?.categorizeSender?.(email, route.tab)
          : undefined;
      const dest =
        route.kind === "category" ? route.tab[0]!.toUpperCase() + route.tab.slice(1) : route.mailbox[0]!.toUpperCase() + route.mailbox.slice(1);
      pushActionToast({
        verb: result?.ok
          ? `All mail from ${email} goes to ${dest}`
          : (result?.error ?? "Couldn’t save that sender filter"),
        undoable: false,
        tone: result?.ok ? undefined : "error",
      });
    },

    async exportThread(id: string, format: "eml" | "pdf" | "print") {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const messages = state.messages[id] ?? [];
      const saved = await desktopAPI()?.exportThread?.({
        format,
        filename: exportFilename(conversation, format === "pdf" ? "pdf" : "eml"),
        eml: buildThreadEml(conversation, messages, state.people),
        html: buildThreadPrintHtml(conversation, messages, state.people),
      });
      if (saved) {
        pushActionToast({ verb: `Saved ${saved.split("/").at(-1)}`, undoable: false });
      }
    },

    remindIfNoReply(id: string, days = 3) {
      const known = (state.messages[id] ?? [])
        .map((m) => m.gmailMessageID)
        .filter((value): value is string => Boolean(value));
      setReplyReminder({
        conversationID: id,
        at: Date.now() + days * 24 * 60 * 60_000,
        knownMessageIDs: known,
      });
      pushActionToast({ verb: `Will remind in ${days} days if no reply`, undoable: false });
    },

    cancelReplyReminder(id: string) {
      clearReplyReminder(id);
    },

    /** Send everything in the undo window now (offline-queue "Send now"). */
    flushSendQueue() {
      sendLog("renderer.flush-send-queue", { queued: queuedSends.size });
      let flushDurable = false;
      for (const job of [...queuedSends.values()]) {
        if (job.durable) {
          // The main-process outbox still owns this payload. Flushing it
          // there sends once; calling job.flush() would send a second copy.
          flushDurable = true;
          continue;
        }
        if (job.timer) clearTimeout(job.timer);
        queuedSends.delete(job.messageID);
        forgetMailboxUndo(`send:${job.messageID}`);
        job.flush();
      }
      if (flushDurable) {
        for (const job of queuedSends.values()) job.undoUntil = 0;
        void desktopAPI()?.flushQueuedSends?.();
      }
      syncQueuedSendIDs();
    },

    /** Acknowledge the restored-draft notice in the sidebar. */
    dismissFailedSends() {
      failedSendCount = 0;
      syncSendQueue();
    },

    renamePerson(email: string, name: string) {
      const trimmed = name.trim();
      const key = email.trim().toLowerCase();
      if (!trimmed || !key) return;
      if (state.account?.email.toLowerCase() === key) return;
      const prev = detectedPerson(key) ?? state.people[key];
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
        signaturePhones: prev?.signaturePhones,
        signatureLocked: prev?.signatureLocked,
        nameLocked: true,
        pictureURL: prev?.pictureURL,
      };
      set({ people: { ...state.people, [key]: person } });
      saveLockedName(key, trimmed);
      if (showsMail(state)) void desktopAPI()?.renamePerson?.(key, trimmed);
    },

    lockSignature(email: string, signature: string, conversationID: string, messageID: string) {
      const text = signature.trim();
      const key = email.trim().toLowerCase();
      if (!key) return;
      const prev = detectedPerson(key) ?? state.people[key];
      if (!prev) return;
      if (!text) {
        const cleared: Person = { ...prev, signatureLocked: true };
        delete cleared.signatureText;
        set({ people: { ...state.people, [key]: cleared } });
        if (showsMail(state)) void desktopAPI()?.lockSignature?.({ email: key, signature: "", conversationID, messageID });
        return;
      }
      const profile = parseProfile(text, prev.name, key);
      const extra = profile.phones.filter((phone) => phone && phone !== profile.phone);
      const person: Person = {
        ...prev,
        title: profile.title || undefined,
        company: profile.company || undefined,
        phone: profile.phone || undefined,
        website: profile.website || undefined,
        address: profile.address || undefined,
        signatureText: text,
        signatureLocked: true,
      };
      if (extra.length) person.signaturePhones = extra;
      else delete person.signaturePhones;
      const list = conversationID ? state.messages[conversationID] : undefined;
      set({
        people: { ...state.people, [key]: person },
        ...(list
          ? {
              messages: {
                ...state.messages,
                [conversationID]: list.map((message) => (message.id === messageID ? { ...message, signatureBody: text } : message)),
              },
            }
          : {}),
      });
      if (showsMail(state)) {
        void desktopAPI()?.lockSignature?.({ email: key, signature: text, conversationID, messageID });
      }
    },

    selectRelative(delta: number) {
      const listed = listedConversations();
      if (listed.length === 0) return;
      const index = listed.findIndex((c) => c.id === state.selectedID);
      const next = listed[Math.min(listed.length - 1, Math.max(0, (index < 0 ? 0 : index) + delta))];
      if (next) actions().selectConversation(next.id);
    },

    setConversationLabels(id: string, userLabelIDs: string[]) {
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const previous = conversation.userLabelIDs ?? [];
      // Counts only; label ids/names are never sent.
      const addedCount = userLabelIDs.filter((labelID) => !previous.includes(labelID)).length;
      const removedCount = previous.filter((labelID) => !userLabelIDs.includes(labelID)).length;
      if (addedCount > 0 || removedCount > 0) {
        track("feature_used", {
          feature: "label_applied",
          result: addedCount > 0 && removedCount > 0 ? "mixed" : addedCount > 0 ? "added" : "removed",
          count: addedCount + removedCount,
        });
      }
      const snap = captureSelection();
      for (const labelId of userLabelIDs) {
        if (!previous.includes(labelId)) admitConversationToLabel(id, labelId);
      }
      persistConversationLabels(id, userLabelIDs);
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, userLabelIDs } : c)),
      });
      pushThreadLabelDiff(id, previous, userLabelIDs);
      recordMailboxUndo(
        {
          label: "Labeled",
          undo: () => actions().setConversationLabels(id, previous),
          redo: () => actions().setConversationLabels(id, userLabelIDs),
        },
        snap,
      );
    },

    openSettings(section: SettingsSection | string = "general", subpage: string | null = null) {
      const find = resolveSettingsTarget(section);
      requestSettingsTarget(find ? settingsFindId(find.label) : null, Boolean(find));
      const resolvedSection = find?.section ?? resolveSettingsSection(section);
      track("settings_opened", { screen: resolvedSection });
      set({
        settingsOpen: true,
        composing: false,
        settingsSection: resolvedSection,
        settingsSubpage: encodeSettingsSubpage(resolvedSection, subpage),
      });
    },

    selectSettingsSection(section: SettingsSection | string, subpage: string | null = null) {
      const resolvedSection = resolveSettingsSection(section);
      set({
        settingsSection: resolvedSection,
        settingsSubpage: encodeSettingsSubpage(resolvedSection, subpage),
      });
    },

    setSettingsSubpage(section: SettingsSection, page: string | null) {
      if (state.settingsSection !== section) return;
      const next = encodeSettingsSubpage(section, page);
      if (state.settingsSubpage !== next) set({ settingsSubpage: next });
    },

    closeSettings() {
      set({ settingsOpen: false, settingsSubpage: null });
    },

    async createUserLabel(name: string, options?: { sync?: boolean }) {
      const gen = labelAccountGen;
      const trimmed = canonicalLabelName(normalizeLabelName(name), state.gmailLabels);
      for (const ancestor of missingAncestorNames(
        trimmed,
        state.gmailLabels.map((label) => label.name),
      )) {
        if (state.gmailLabels.some((label) => label.name.toLowerCase() === ancestor.toLowerCase())) continue;
        await actions().createUserLabel(ancestor, options);
        if (gen !== labelAccountGen) throw new Error("Account changed while creating the label.");
      }
      if (state.gmailLabels.some((label) => label.name.toLowerCase() === trimmed.toLowerCase())) {
        throw new Error(`A label named “${trimmed}” already exists.`);
      }
      const label: GmailLabel = {
        id: newLocalLabelID(),
        name: trimmed,
        type: "user",
        labelListVisibility: "labelShow",
        messageListVisibility: "show",
      };
      const gmailLabels = sortLabels([...state.gmailLabels, label]);
      saveGmailLabels(gmailLabels);
      holdLocalLabel(label.id);
      set({ gmailLabels });
      const shouldSync = options?.sync !== false && Boolean(state.google && desktopAPI()?.createUserLabel);
      if (!shouldSync) return label;
      dropHeldLocalLabel(label.id);
      try {
        const remote = await publishUserLabel(label.id, { quiet: true });
        if (!remote || remote.id.startsWith("local-")) throw new Error("Couldn’t create the label on Gmail.");
        return remote;
      } catch (error) {
        if (gen === labelAccountGen && state.gmailLabels.some((item) => item.id === label.id)) {
          await actions().deleteUserLabel(label.id).catch(() => {});
        }
        throw error;
      }
    },

    /** Send a device-only label to Gmail and swap in the id Gmail returns. */
    syncUserLabel(id: string) {
      return publishUserLabel(id, { quiet: false });
    },

    async renameUserLabel(id: string, name: string) {
      const gen = labelAccountGen;
      const previous = state.gmailLabels.find((label) => label.id === id);
      if (!previous) return;
      const trimmed = canonicalLabelName(normalizeLabelName(name), state.gmailLabels);
      const cascade = renameCascade(previous.name, trimmed, state.gmailLabels);
      const cascadeIDs = new Set(cascade.map((item) => item.id));
      for (const change of cascade) {
        if (
          state.gmailLabels.some(
            (label) => !cascadeIDs.has(label.id) && label.name.toLowerCase() === change.name.toLowerCase(),
          )
        ) {
          throw new Error(`A label named “${change.name}” already exists.`);
        }
      }
      const previousNames = new Map(state.gmailLabels.map((label) => [label.id, label.name]));
      const renamed = new Map(cascade.map((item) => [item.id, item.name]));
      const gmailLabels = sortLabels(
        state.gmailLabels.map((label) => {
          const next = renamed.get(label.id);
          return next ? { ...label, name: next } : label;
        }),
      );
      saveGmailLabels(gmailLabels);
      set({ gmailLabels });
      const syncToGmail = Boolean(desktopAPI()?.renameUserLabel && state.google);
      if (!syncToGmail) return;
      for (const change of cascade) {
        if (!change.id.startsWith("local-")) {
          pendingLabelRenames.set(change.id, { value: change.name, at: Date.now() });
        }
      }
      const succeeded: string[] = [];
      try {
        for (const change of cascade) {
          if (change.id.startsWith("local-")) continue;
          if (gen !== labelAccountGen) return;
          await desktopAPI()?.renameUserLabel?.(change.id, change.name);
          succeeded.push(change.id);
        }
      } catch (error) {
        if (gen !== labelAccountGen) throw error;
        // Restore only the failed and not-yet-renamed labels; the ones Gmail
        // already renamed keep their new names instead of diverging.
        const keep = new Set(succeeded);
        for (const change of cascade) {
          if (!keep.has(change.id)) pendingLabelRenames.delete(change.id);
        }
        const restored = sortLabels(
          state.gmailLabels.map((label) => {
            if (!renamed.has(label.id) || keep.has(label.id)) return label;
            const before = previousNames.get(label.id);
            return before ? { ...label, name: before } : label;
          }),
        );
        saveGmailLabels(restored);
        set({ gmailLabels: restored });
        if (succeeded.length) {
          const detail = error instanceof Error ? error.message : "Gmail rejected a rename.";
          throw new Error(
            `Renamed ${succeeded.length} of ${cascade.filter((c) => !c.id.startsWith("local-")).length} labels. ${detail}`,
          );
        }
        throw error;
      }
    },

    async nestUserLabel(id: string, nextName: string) {
      await actions().renameUserLabel(id, nextName);
    },

    async setUserLabelColor(id: string, color: GmailLabelColor | null) {
      const gen = labelAccountGen;
      const previous = state.gmailLabels.find((label) => label.id === id);
      if (!previous) return;
      const next = normalizeLabelColor(color);
      const apply = (value: GmailLabelColor | null, extra?: Partial<GmailLabel>) => {
        const gmailLabels = state.gmailLabels.map((label) =>
          label.id === id ? { ...label, ...extra, color: value ?? undefined } : label,
        );
        saveGmailLabels(gmailLabels);
        set({ gmailLabels });
      };
      apply(next);
      const api = desktopAPI();
      if (id.startsWith("local-") || !state.google || !api?.setUserLabelColor) return;
      pendingLabelColors.set(id, { value: next, at: Date.now() });
      try {
        const updated = await api.setUserLabelColor(id, next);
        if (gen !== labelAccountGen) return;
        if (updated && state.gmailLabels.some((label) => label.id === id)) {
          apply(updated.color ?? null, {
            labelListVisibility: updated.labelListVisibility,
            messageListVisibility: updated.messageListVisibility,
          });
        }
      } catch (error) {
        if (gen !== labelAccountGen) return;
        if (pendingLabelColors.get(id)?.value === next) pendingLabelColors.delete(id);
        // Roll back only if this edit is still what's shown and the label
        // still exists (a 404 forget must not resurrect it).
        const current = state.gmailLabels.find((label) => label.id === id);
        if (current && colorsEqual(current.color, next)) {
          apply(previous.color ?? null);
        }
        pushActionToast({
          verb: error instanceof Error ? error.message : "Couldn’t save the label color to Gmail",
          undoable: false,
          tone: "error",
        });
      }
    },

    async deleteUserLabel(id: string) {
      const gen = labelAccountGen;
      const removed = state.gmailLabels.find((label) => label.id === id);
      if (!removed) return;
      const previousMap = loadConversationLabels();
      const previousHotkeys = state.labelHotkeys;
      const syncToGmail = Boolean(desktopAPI()?.deleteUserLabel && state.google && !id.startsWith("local-"));
      // Hold the id out of later snapshots. A signed-out Gmail label is only hidden here, so sign-in may bring it back.
      if (syncToGmail || id.startsWith("local-")) removedLabelIDs.set(id, Date.now());
      pendingLabelRenames.delete(id);
      pendingLabelColors.delete(id);
      const gmailLabels = state.gmailLabels.filter((label) => label.id !== id);
      saveGmailLabels(gmailLabels);
      const nextMap: Record<string, string[]> = {};
      for (const [conversationID, ids] of Object.entries(previousMap)) {
        const next = ids.filter((labelID) => labelID !== id);
        if (next.length) nextMap[conversationID] = next;
      }
      saveConversationLabels(nextMap);
      const { [id]: _removedHotkey, ...labelHotkeys } = state.labelHotkeys;
      saveLabelHotkeys(labelHotkeys);
      const order = getAppPrefs().sidebarLabelOrder;
      if (order.includes(id)) patchAppPrefs({ sidebarLabelOrder: order.filter((item) => item !== id) });
      const collapsed = getAppPrefs().collapsedLabelIds;
      if (collapsed.includes(id)) {
        patchAppPrefs({ collapsedLabelIds: collapsed.filter((item) => item !== id) });
      }
      const nav =
        state.nav.kind === "label" && state.nav.id === id ? defaultInboxNav(getAppPrefs().inboxSortMode) : state.nav;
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
      if (!syncToGmail) return;
      try {
        await desktopAPI()?.deleteUserLabel?.(id);
      } catch (error) {
        if (gen !== labelAccountGen) throw error;
        removedLabelIDs.delete(id);
        restoreRemovedUserLabel(id, removed, previousMap, previousHotkeys);
        throw error;
      }
    },

    async ensureTodoLabel(): Promise<GmailLabel | null> {
      const existing = findTodoLabel(state.gmailLabels);
      if (existing) return existing;
      if (!state.google || !desktopAPI()?.createUserLabel) return null;
      try {
        return await actions().createUserLabel(TODO_GMAIL_LABEL_NAME, { sync: true });
      } catch {
        return findTodoLabel(getState().gmailLabels);
      }
    },

    async toggleTodo(conversationID?: string | null) {
      const label = await actions().ensureTodoLabel();
      if (!label) return;
      const id = conversationID ?? state.selectedID;
      if (!id) return;
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const current = conversation.userLabelIDs ?? [];
      const adding = !current.includes(label.id);
      const userLabelIDs = adding ? [...current, label.id] : current.filter((existing) => existing !== label.id);
      const snap = captureSelection();
      if (adding) admitConversationToLabel(id, label.id);
      persistConversationLabels(id, userLabelIDs);
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, userLabelIDs } : c)),
        todoLingerId: !adding && state.todoLingerId === id ? null : state.todoLingerId,
      });
      track("feature_used", { feature: "todo", result: adding ? "added" : "removed" });
      pushThreadLabelDiff(id, current, userLabelIDs);
      recordMailboxUndo(
        {
          label: adding ? "Marked To do" : "Removed from To do",
          undo: () => actions().toggleTodo(id),
          redo: () => actions().toggleTodo(id),
        },
        snap,
      );
    },

    toggleUserLabel(labelID: string, conversationID?: string | null) {
      const id = conversationID ?? state.selectedID;
      if (!id) return;
      const conversation = state.conversations.find((c) => c.id === id);
      if (!conversation) return;
      const current = conversation.userLabelIDs ?? [];
      const adding = !current.includes(labelID);
      const userLabelIDs = adding
        ? [...current, labelID]
        : current.filter((existing) => existing !== labelID);
      const snap = captureSelection();
      persistConversationLabels(id, userLabelIDs);
      set({
        conversations: state.conversations.map((c) => (c.id === id ? { ...c, userLabelIDs } : c)),
      });
      const name = state.gmailLabels.find((label) => label.id === labelID)?.name ?? "label";
      // The label name/id stays local; only the direction is sent.
      track("feature_used", { feature: "label_toggled", result: adding ? "added" : "removed" });
      pushThreadLabelDiff(id, current, userLabelIDs);
      recordMailboxUndo(
        {
          label: adding ? `Labeled ${name}` : `Removed ${name}`,
          undo: () => actions().toggleUserLabel(labelID, id),
          redo: () => actions().toggleUserLabel(labelID, id),
        },
        snap,
      );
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

    /** Replace every label hotkey at once, when prefs.json hands over its copy. */
    replaceLabelHotkeys(labelHotkeys: Record<string, ShortcutBinding>) {
      cacheLabelHotkeys(labelHotkeys);
      set({ labelHotkeys });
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
      scheduleDriveShareSync(threadID, driveReaders(to, cc));
    },

    applyReplyMode(threadID: string, mode: "reply" | "replyAll") {
      const conversation = state.conversations.find((item) => item.id === threadID);
      if (!conversation) return;
      const self = state.account?.email;
      const anchor = anchorMessageForReply(state.messages[threadID] ?? [], self);
      const { to, cc } = anchor
        ? mode === "reply"
          ? replyFromMessage(anchor, self)
          : replyAllFromMessage(anchor, self)
        : recipientsForSend({
            participantEmails: conversation.participantEmails,
            selfEmail: self,
            replyMode: mode,
          });
      const replyTo = { ...state.replyToEmailsByThread };
      const replyCc = { ...state.replyCcByThread };
      const replyBcc = { ...state.replyBccByThread };
      if (to.length === 0) delete replyTo[threadID];
      else replyTo[threadID] = to;
      if (cc.length === 0) delete replyCc[threadID];
      else replyCc[threadID] = cc;
      delete replyBcc[threadID];
      set({ replyToEmailsByThread: replyTo, replyCcByThread: replyCc, replyBccByThread: replyBcc });
      scheduleDriveShareSync(threadID, driveReaders(to, cc));
    },

    sendReviewedNew() {
      const editing = reviewSession().editingSendId;
      if (editing) {
        openReviewEditPrompt(editing);
        return;
      }
      // Double-submit guard, held until publishing settles.
      if (!claimSendOnce(queueingSends, "review:new")) return;
      syncQueueingSendKeys();
      const publishing = commitReviewedNew();
      if (publishing) void publishing.finally(() => endQueueing("review:new"));
      else endQueueing("review:new");
    },

    sendReviewedReply(conversationID: string) {
      const editing = reviewSession().editingSendId;
      if (editing) {
        openReviewEditPrompt(editing);
        return;
      }
      const key = `review:reply:${conversationID}`;
      if (!claimSendOnce(queueingSends, key)) return;
      syncQueueingSendKeys();
      const publishing = commitReviewedReply(conversationID);
      if (publishing) void publishing.finally(() => endQueueing(key));
      else endQueueing(key);
    },

    reviewSendNow(id: string) {
      void sendReviewedNow(id);
    },

    reviewCancel(id: string) {
      void cancelReviewed(id);
    },

    reviewToggleHold(id: string) {
      void toggleReviewedHold(id);
    },

    reviewBeginEdit(id: string) {
      startReviewedEdit(id);
    },

    reviewCommitEdit(id: string, mode: "restart" | "keep") {
      void commitReviewedEdit(id, mode);
    },

    reviewRemoveReviewer(id: string, email: string) {
      void changeReviewedReviewers(id, email);
    },

    dismissReviewBanner(id: string) {
      patchReviewedSend(id, { dismissedBanner: true });
    },

    dismissReviewNotice() {
      setReviewNotice(null);
    },

    reviewRetry(id: string) {
      void retryReviewed(id);
    },

    syncReviewedSends() {
      void syncReviewedFromWorker();
    },

    absorbReviewedMailbox() {
      absorbReviewedReplies();
    },

    installReviewPreview(mode: "compose" | "bar" | "banner" | "scheduled" | "settings" | "detail") {
      if (!isUiPreviewEnv()) return;
      const accountId = state.account?.email ?? "local";
      // Seed once, so a rename in the preview survives a reload like it does for real.
      if (!groupsFor(accountId).some((group) => group.id === "preview-review-group")) {
        saveReviewGroup({
          id: "preview-review-group",
          accountId,
          name: "Founders",
          memberEmails: ["maya@northline.co", "jordan@northline.co"],
          isDefault: true,
        });
      }
      if (mode === "settings") {
        set({ settingsOpen: true, settingsSection: "review", composing: false });
        return;
      }
      if (mode === "compose" || mode === "bar") {
        setComposerReview("compose", accountId, {
          enabled: mode === "bar",
          groupId: "preview-review-group",
          delay: 60,
          extraEmails: [],
          quietAccepted: false,
        });
        actions().beginCompose({
          to: "client@acme.com",
          toEmails: ["client@acme.com"],
          subject: "Q3 pricing update",
          body: "Sharing the Q3 pricing update for review before it goes to the client.",
        });
        return;
      }
      const id = "review-preview-conversation";
      const messageId = "review-preview-message";
      const sendAt = new Date(Date.now() + 42 * 60 * 1000).toISOString();
      const conversation: Conversation = {
        id,
        accountID: accountId,
        mailbox: "inbox",
        inboxTab: "primary",
        subject: "Q3 pricing update",
        participantEmails: [accountId, "client@acme.com"],
        lastMessageAt: new Date().toISOString(),
        unread: false,
        localTitle: null,
        pinnedAt: null,
      };
      const message: Message = {
        id: messageId,
        conversationID: id,
        from: accountId,
        sentAt: new Date().toISOString(),
        body: "Sharing the Q3 pricing update.",
        recipientEmails: ["client@acme.com"],
        attachments: [{ id: "pricing", filename: "pricing.pdf", byteCount: 12000, kind: "file" }],
        isDraft: true,
        scheduledAt: sendAt,
      };
      const events =
        mode === "banner"
          ? [{ type: "send_early_vote" as const, by: "maya@northline.co", at: new Date().toISOString() }]
          : [
              { type: "send_early_vote" as const, by: "maya@northline.co", at: new Date().toISOString() },
              { type: "concern" as const, by: "jordan@northline.co", at: new Date().toISOString(), messageId: "concern-1" },
            ];
      upsertReviewedSend({
        id: "preview-reviewed-send",
        accountId,
        conversationId: id,
        scheduledMessageId: messageId,
        subject: "Q3 pricing update",
        reviewerEmails: ["maya@northline.co", "jordan@northline.co"],
        previewMessageIds: [],
        previewThreadIds: [],
        version: 1,
        sendAt,
        delay: 60,
        state: "pending_review",
        createdAt: new Date().toISOString(),
        events,
      });
      upsertScheduledSend({
        messageID: messageId,
        conversationID: id,
        sendAt,
        snippet: "sharing the q3 pricing update.",
        createdConversation: true,
      });
      const rest = state.conversations.filter((item) => item.id !== id);
      if (mode !== "banner") readingClosed = false;
      set({
        conversations: [conversation, ...rest],
        messages: { ...state.messages, [id]: [message] },
        composing: false,
        selectedID: mode === "banner" ? state.selectedID : id,
        nav: mode === "scheduled" ? { kind: "scheduled" } : state.nav,
        settingsOpen: false,
      });
    },
  };
}

function reviewAccountId(): string {
  return getState().account?.email ?? "local";
}

function plannedReviewSendAt(key: string): { sendAt: string | null; delay: ReviewedSend["delay"]; reviewers: string[] } | null {
  const accountId = reviewAccountId();
  const review = composerReview(key, accountId);
  const settings = settingsFor(accountId);
  const group = groupsOrDefault(review.groupId, accountId);
  const reviewers = resolveReviewers(group, review.extraEmails);
  const now = new Date();
  let sendAt = computeSendAt(review.delay, now, settings.timeZone);
  if (review.quietAccepted && sendAt) {
    const offer = quietMoveOffer(sendAt, settings.quietHours, settings.timeZone);
    if (offer) sendAt = offer.moveTo;
  }
  return { sendAt: sendAt ? sendAt.toISOString() : null, delay: review.delay, reviewers };
}

function groupsOrDefault(groupId: string | null, accountId: string) {
  const groups = groupsFor(accountId);
  return groups.find((group) => group.id === groupId) ?? defaultGroup(accountId);
}

function commitReviewedNew() {
  const plan = plannedReviewSendAt("compose");
  if (!plan) return;
  if (plan.reviewers.length === 0) {
    if (!plan.sendAt) {
      setReviewNotice("Add at least one reviewer, or pick a delay other than Until approved.");
      return;
    }
    setReviewNotice("No reviewers, so this is a normal scheduled send.");
    setComposerReview("compose", reviewAccountId(), { enabled: false });
    actions().scheduleNew(plan.sendAt);
    return;
  }
  const stateNow = getState();
  if (!stateNow.account) return;
  const lanes = composeOutgoingLanes(stateNow);
  const toList = lanes.to;
  const cc = lanes.cc;
  const bcc = uniqueMailAddresses(stateNow.compose.bcc ?? []);
  const to = toList[0] ?? "";
  const html = stateNow.compose.body;
  if (!to || !editorCanSend(html, stateNow.compose.attachments?.length ?? 0)) return;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const signed = signForSend(stateNow.account.email, html, false);
  const bccEmails = lanes.bcc;
  const attachments = (stateNow.compose.attachments ?? []).map(copyAttachment);
  const message: Message = {
    id: crypto.randomUUID(),
    conversationID: id,
    from: stateNow.account.email,
    sentAt: now,
    body: signed,
    htmlBody: looksLikeHtml(signed) ? signed : undefined,
    recipientEmails: uniqueMailAddresses([...toList, ...cc, ...bcc]),
    bccEmails: bccEmails.length ? bccEmails : undefined,
    attachments,
    isDraft: true,
    scheduledAt: plan.sendAt ?? undefined,
  };
  const conversation: Conversation = {
    id,
    accountID: stateNow.account.email,
    mailbox: "inbox",
    inboxTab: "primary",
    subject: stateNow.compose.subject.trim(),
    participantEmails: uniqueMailAddresses([...toList, ...cc, stateNow.account.email]),
    lastMessageAt: now,
    unread: false,
    localTitle: null,
    pinnedAt: null,
  };
  const sendId = crypto.randomUUID();
  const send: ReviewedSend = {
    id: sendId,
    accountId: stateNow.account.email,
    conversationId: id,
    scheduledMessageId: message.id,
    subject: conversation.subject,
    reviewerEmails: plan.reviewers,
    previewMessageIds: [],
    previewThreadIds: [],
    version: 1,
    sendAt: plan.sendAt,
    delay: plan.delay,
    state: "pending_review",
    createdAt: now,
    events: [],
    idempotencyKey: reviewIdempotencyKey(sendId, 1),
  };
  const parkedComposeKey = openComposeDraftId ? `compose:${openComposeDraftId}` : null;
  const draftCandidates = captureDraftCandidates({
    links: [
      peekGmailDraftLink("compose:open"),
      parkedComposeKey ? peekGmailDraftLink(parkedComposeKey) : undefined,
    ],
    storedDraftIds: [openComposeDraftId ? composeDraftById(openComposeDraftId)?.gmailDraftId : undefined],
  });
  const reviewKeys = parkedComposeKey ? ["compose:open", parkedComposeKey] : ["compose:open"];
  beginDraftSend(reviewKeys, draftCandidates, "scheduled");
  releaseOpenComposeDraft();
  const live = getState();
  keepingComposeDraft = true;
  readingClosed = false;
  try {
    set({
      conversations: [conversation, ...live.conversations],
      messages: { ...live.messages, [id]: [message] },
      composing: false,
      compose: emptyCompose,
      selectedID: id,
    });
  } finally {
    keepingComposeDraft = false;
  }
  upsertScheduledSend({
    messageID: message.id,
    conversationID: id,
    sendAt: plan.sendAt ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    snippet: scheduleSnippet(signed),
    createdConversation: true,
  });
  upsertReviewedSend(send);
  setComposerReview("compose", stateNow.account.email, { enabled: false, extraEmails: [], quietAccepted: false });
  if (!showsMail(getState())) return;
  return publishReviewed(send, {
    kind: "new",
    optimisticConversationID: id,
    optimisticMessage: slimOutgoingMessage(message),
    gmailDraftId: draftCandidates.draftIds[0],
    gmailDraftIds: draftCandidates.draftIds,
    gmailDraftMessageIDs: draftCandidates.messageIDs,
    conversation,
    to: toList,
    cc,
    bcc: bccEmails,
    subject: conversation.subject,
    text: outgoingPlainText(signed),
    html: looksLikeHtml(signed) ? signed : undefined,
    attachments: outgoingAttachments(attachments),
    sendAt: plan.sendAt,
  }).finally(() => finishDraftSend(reviewKeys, true));
}

function commitReviewedReply(conversationID: string) {
  const plan = plannedReviewSendAt(conversationID);
  if (!plan) return;
  const stateNow = getState();
  if (!stateNow.account) return;
  if (plan.reviewers.length === 0) {
    if (!plan.sendAt) {
      setReviewNotice("Add at least one reviewer, or pick a delay other than Until approved.");
      return;
    }
    setReviewNotice("No reviewers, so this is a normal scheduled send.");
    setComposerReview(conversationID, stateNow.account.email, { enabled: false });
    actions().scheduleReply(conversationID, plan.sendAt);
    return;
  }
  const html = getReplyDraft(conversationID);
  if (!editorCanSend(html, stateNow.draftAttachmentsByThread[conversationID]?.length ?? 0)) return;
  const conversation = stateNow.conversations.find((item) => item.id === conversationID);
  if (!conversation) return;
  const now = new Date().toISOString();
  const signed = signForSend(stateNow.account.email, html, true);
  const { to, cc } = replyAddressingForSend(conversation, conversationID);
  const lanes = partitionRecipientLanes(
    {
      to,
      cc,
      bcc: stateNow.replyBccByThread[conversationID] ?? [],
    },
    hubspotSendBcc(),
  );
  const toEmails = lanes.to;
  const ccEmails = lanes.cc;
  const composerBcc = stateNow.replyBccByThread[conversationID] ?? [];
  const bccEmails = lanes.bcc;
  const attachments = (stateNow.draftAttachmentsByThread[conversationID] ?? []).map(copyAttachment);
  const message: Message = {
    id: crypto.randomUUID(),
    conversationID,
    from: stateNow.account.email,
    sentAt: now,
    body: signed,
    htmlBody: looksLikeHtml(signed) ? signed : undefined,
    recipientEmails: uniqueMailAddresses([...toEmails, ...ccEmails, ...composerBcc]),
    toEmails,
    ccEmails,
    bccEmails: bccEmails.length ? bccEmails : undefined,
    attachments,
    isDraft: true,
    scheduledAt: plan.sendAt ?? undefined,
  };
  const draftCandidates = captureDraftCandidates({
    links: [peekGmailDraftLink(conversationID)],
    messages: stateNow.messages[conversationID] ?? [],
  });
  beginDraftSend([conversationID], draftCandidates, "scheduled");
  clearReplyDraftText(conversationID);
  set({
    messages: { ...stateNow.messages, [conversationID]: [...(stateNow.messages[conversationID] ?? []), message] },
  });
  maybeAutoRemoveTodoOnOutgoing(conversation, message.id);
  upsertScheduledSend({
    messageID: message.id,
    conversationID,
    sendAt: plan.sendAt ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    snippet: scheduleSnippet(signed),
    createdConversation: false,
  });
  const sendId = crypto.randomUUID();
  const send: ReviewedSend = {
    id: sendId,
    accountId: stateNow.account.email,
    conversationId: conversationID,
    scheduledMessageId: message.id,
    subject: conversation.subject,
    reviewerEmails: plan.reviewers,
    previewMessageIds: [],
    previewThreadIds: [],
    version: 1,
    sendAt: plan.sendAt,
    delay: plan.delay,
    state: "pending_review",
    createdAt: now,
    events: [],
    idempotencyKey: reviewIdempotencyKey(sendId, 1),
  };
  upsertReviewedSend(send);
  setComposerReview(conversationID, stateNow.account.email, { enabled: false, extraEmails: [], quietAccepted: false });
  if (!showsMail(getState())) return;
  const parent = conversation.forkParentID ? stateNow.conversations.find((item) => item.id === conversation.forkParentID) : undefined;
  const priorMessages = stateNow.messages[conversationID] ?? [];
  const threading = threadingHeaders(priorMessages);
  const outgoing = quotedReplyBodies(signed, priorMessages);
  return publishReviewed(send, {
    kind: "reply",
    optimisticConversationID: conversationID,
    optimisticMessage: slimOutgoingMessage(message),
    gmailDraftId: draftCandidates.draftIds[0],
    gmailDraftIds: draftCandidates.draftIds,
    gmailDraftMessageIDs: draftCandidates.messageIDs,
    to: toEmails,
    cc: ccEmails,
    bcc: bccEmails,
    subject: conversation.subject,
    text: outgoing.text,
    html: outgoing.html,
    threadId: conversation.gmailThreadID ?? parent?.gmailThreadID,
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    attachments: outgoingAttachments(attachments),
    sendAt: plan.sendAt,
  }).finally(() => finishDraftSend([conversationID], true));
}

async function sendReviewerNote(send: ReviewedSend, note: { subject: string; text: string }) {
  const api = desktopAPI();
  if (!showsMail(getState()) || !api?.sendReviewPreview || send.reviewerEmails.length === 0) return;
  await Promise.all(
    send.reviewerEmails.map((email) =>
      api
        .sendReviewPreview?.({
          to: [email],
          subject: note.subject,
          text: note.text,
          replyTo: send.accountId,
          attachments: [],
        })
        .catch(() => undefined),
    ),
  );
}

async function publishReviewed(send: ReviewedSend, payload: ScheduleMailPayload) {
  const api = desktopAPI();
  const settings = settingsFor(send.accountId);
  if (!api?.scheduleMail || !api.sendReviewPreview || !api.patchScheduledMail) {
    patchReviewedSend(send.id, { state: "failed", error: "Scheduled send is not configured." });
    return;
  }
  const idempotencyKey = send.idempotencyKey || reviewIdempotencyKey(send.id, send.version);
  try {
    let scheduleId = send.scheduleId;
    let draftId = send.draftId;
    let sendAt = send.sendAt;
    let actionLinks = undefined as { email: string; sendEarly: string; hold: string }[] | undefined;
    if (!scheduleId) {
      const scheduled = await api.scheduleMail(stampSend({
        ...payload,
        review: {
          kind: "review",
          reviewerEmails: send.reviewerEmails,
          version: send.version,
          senderEmail: send.accountId,
          label: send.subject,
          untilApproved: send.sendAt == null,
          quietHours: { ...settings.quietHours, timeZone: settings.timeZone },
          previewThreadIds: send.previewThreadIds,
          idempotencyKey,
        },
      }));
      scheduleId = scheduled.scheduleId;
      draftId = scheduled.draftId;
      sendAt = scheduled.sendAt ?? sendAt;
      actionLinks = scheduled.actionLinks;
      patchReviewedSend(send.id, { scheduleId, draftId, sendAt, idempotencyKey });
      patchScheduledSend(send.scheduledMessageId, {
        scheduleId,
        draftId,
        sendAt: sendAt ?? "",
      });
      if (sendAt) patchLocalMessage(send.conversationId, send.scheduledMessageId, { scheduleId, scheduledAt: sendAt });
    }
    const threadIds = [...send.previewThreadIds];
    const messageIds = [...send.previewMessageIds];
    const pending = send.reviewerEmails.slice(threadIds.length);
    if (pending.length > 0 && !actionLinks) {
      const patched = await api.patchScheduledMail({ scheduleId, patch: { label: send.subject } });
      actionLinks = patched.actionLinks;
    }
    // The HTML builder only runs when a notice goes out, so it stays out of the startup bundle.
    const { buildReviewEmail } = pending.length ? await import("./reviewEmail") : { buildReviewEmail: null };
    for (const email of pending) {
      const links = actionLinks?.find((link) => link.email === email);
      const notice = buildReviewEmail!({
        sender: send.accountId,
        senderName: getState().account?.displayName,
        sendAt: sendAt ? new Date(sendAt) : null,
        timeZone: settings.timeZone,
        now: new Date(),
        to: payload.to,
        cc: payload.cc,
        bcc: payload.bcc,
        subject: payload.subject,
        attachments: payload.attachments.map((file) => ({ name: file.filename, size: "attached" })),
        body: payload.text,
        version: send.version,
        links,
        concernMailto: concernMailto(send.accountId, payload.subject, send.version),
      });
      const sent = await api.sendReviewPreview({
        to: [email],
        subject: previewSubject(payload.subject, send.version),
        text: notice.text,
        html: notice.html,
        replyTo: send.accountId,
        attachments: payload.attachments,
        fromEmail: preferredFromEmail(),
      });
      threadIds.push(sent.threadId);
      messageIds.push(sent.messageId);
      patchReviewedSend(send.id, { previewThreadIds: threadIds, previewMessageIds: messageIds, scheduleId, draftId, idempotencyKey });
    }
    await api.patchScheduledMail({ scheduleId, patch: { previewThreadIds: threadIds } });
    patchReviewedSend(send.id, {
      previewThreadIds: threadIds,
      previewMessageIds: messageIds,
      scheduleId,
      draftId,
      idempotencyKey,
      state: "pending_review",
      error: undefined,
    });
  } catch (error) {
    const current = listReviewedSends().find((item) => item.id === send.id);
    if (current?.scheduleId && current.previewThreadIds.length) {
      await api.patchScheduledMail({
        scheduleId: current.scheduleId,
        patch: { previewThreadIds: current.previewThreadIds },
      }).catch(() => undefined);
    }
    patchReviewedSend(send.id, {
      state: "failed",
      error: error instanceof Error ? error.message : "Could not send the review.",
    });
  }
}

const reviewActions = createReviewActions({
  real: () => showsMail(getState()),
  patchScheduledMail: (payload) => {
    const api = desktopAPI();
    if (!api?.patchScheduledMail) return Promise.reject(new Error("Scheduled send is not configured."));
    return api.patchScheduledMail(payload as Parameters<NonNullable<DesktopAPI["patchScheduledMail"]>>[0]);
  },
  cancelScheduledMail: (payload) => {
    const api = desktopAPI();
    if (!api?.cancelScheduledMail) return Promise.resolve();
    return api.cancelScheduledMail(payload);
  },
  getScheduledMail: async (scheduleId) => {
    const api = desktopAPI();
    if (!api?.getScheduledMail) return null;
    return (await api.getScheduledMail(scheduleId)) as Record<string, unknown> | null;
  },
  showNotification: (payload) => {
    void desktopAPI()?.showNotification?.(payload);
  },
  sendReviewerNote,
  removeScheduledSend,
});

function sendReviewedNow(id: string) {
  return reviewActions.sendNow(id);
}

function cancelReviewed(id: string) {
  return reviewActions.cancel(id);
}

function toggleReviewedHold(id: string) {
  return reviewActions.toggleHold(id);
}

/** The reviewed draft, even after Gmail sync replaced the local copy. Repoints the send when it moved. */
function reviewedDraft(send: ReviewedSend): { conversation: Conversation | undefined; message: Message } | null {
  const stateNow = getState();
  const found = locateReviewedDraft(send, stateNow.messages, listScheduledSends());
  if (!found) return null;
  if (found.conversationId !== send.conversationId || found.message.id !== send.scheduledMessageId) {
    repointReviewedSends(send.scheduledMessageId, found.message.id, found.conversationId);
  }
  return {
    conversation: stateNow.conversations.find((item) => item.id === found.conversationId),
    message: found.message,
  };
}

function startReviewedEdit(id: string) {
  const original = listReviewedSends().find((item) => item.id === id);
  if (!original) return;
  const found = reviewedDraft(original);
  if (!found) {
    setReviewNotice("Could not find this draft to edit. Open it from Scheduled.");
    return;
  }
  const send = listReviewedSends().find((item) => item.id === id) ?? original;
  if (found.conversation) {
    // CAS: an unsent reply already in this composer is not clobbered by
    // opening the reviewed draft for editing.
    const existing = getReplyDraft(send.conversationId);
    const reviewedHtml = found.message.htmlBody ?? found.message.body;
    if (existing && existing !== reviewedHtml) {
      setReviewNotice("Finish or clear the reply already in this thread before editing the reviewed draft.");
      actions().selectConversation(send.conversationId);
      return;
    }
    beginReviewEdit(id);
    actions().setThreadDraft(send.conversationId, reviewedHtml);
    actions().selectConversation(send.conversationId);
  }
}

async function commitReviewedEdit(id: string, mode: "restart" | "keep") {
  const original = listReviewedSends().find((item) => item.id === id);
  if (!original) return;
  reviewedDraft(original);
  const send = listReviewedSends().find((item) => item.id === id) ?? original;
  const stateNow = getState();
  const html = getReplyDraft(send.conversationId);
  const text = outgoingPlainText(html);
  if (!text.trim()) return;
  const message = (stateNow.messages[send.conversationId] ?? []).find((item) => item.id === send.scheduledMessageId);
  if (message) {
    patchLocalMessage(send.conversationId, message.id, {
      body: html,
      htmlBody: looksLikeHtml(html) ? html : undefined,
    });
  }
  finishReviewEdit();
  const settings = settingsFor(send.accountId);
  if (mode === "keep") {
    patchReviewedSend(id, { events: [...send.events, { type: "edited", by: send.accountId, at: new Date().toISOString() }] });
    if (showsMail(getState())) await pushDraftAndNote(send, html, text, false);
    return;
  }
  const version = send.version + 1;
  const sendAtDate = computeSendAt(send.delay === "tomorrow_9am" ? 60 : send.delay, new Date(), settings.timeZone);
  const sendAt = sendAtDate ? sendAtDate.toISOString() : null;
  patchReviewedSend(id, {
    version,
    sendAt,
    state: "pending_review",
    events: [...send.events.filter((event) => event.type !== "send_early_vote"), { type: "edited", by: send.accountId, at: new Date().toISOString() }],
  });
  if (sendAt) {
    patchScheduledSend(send.scheduledMessageId, { sendAt });
    patchLocalMessage(send.conversationId, send.scheduledMessageId, { scheduledAt: sendAt });
  }
  if (showsMail(getState())) await pushDraftAndNote({ ...send, version, sendAt }, html, text, true);
}

async function pushDraftAndNote(send: ReviewedSend, html: string, text: string, restart: boolean) {
  const api = desktopAPI();
  const stateNow = getState();
  const conversation = stateNow.conversations.find((item) => item.id === send.conversationId);
  const message = (stateNow.messages[send.conversationId] ?? []).find((item) => item.id === send.scheduledMessageId);
  if (!api || !conversation || !message || !send.draftId) return;
  const lanes = reviewedRecipientLanes(message);
  const payload: ScheduleMailPayload = stampSend({
    kind: "new",
    optimisticConversationID: send.conversationId,
    optimisticMessage: message,
    to: lanes.to,
    cc: lanes.cc,
    bcc: lanes.bcc,
    subject: conversation.subject,
    text,
    html: looksLikeHtml(html) ? html : undefined,
    attachments: outgoingAttachments(message.attachments),
    sendAt: send.sendAt,
    threadId: conversation.gmailThreadID,
  });
  await api.updateScheduledDraft?.({ ...payload, draftId: send.draftId }).catch(() => undefined);
  if (!send.scheduleId || !api.patchScheduledMail || !api.sendReviewPreview) return;
  if (restart) {
    const patched = await api.patchScheduledMail({
      scheduleId: send.scheduleId,
      patch: {
        version: send.version,
        sendAt: send.sendAt,
        resetVotes: true,
        state: "scheduled",
        label: conversation.subject,
      },
    });
    const settings = settingsFor(send.accountId);
    const threadIds: string[] = [];
    const { buildReviewEmail } = await import("./reviewEmail");
    for (const email of send.reviewerEmails) {
      const links = patched.actionLinks?.find((link) => link.email === email);
      const preview = buildReviewEmail({
        sender: send.accountId,
        senderName: getState().account?.displayName,
        sendAt: send.sendAt ? new Date(send.sendAt) : null,
        timeZone: settings.timeZone,
        now: new Date(),
        to: payload.to,
        cc: payload.cc,
        bcc: payload.bcc,
        subject: payload.subject,
        attachments: payload.attachments.map((file) => ({ name: file.filename, size: "attached" })),
        body: text,
        version: send.version,
        links,
        concernMailto: concernMailto(send.accountId, payload.subject, send.version),
      });
      const sent = await api.sendReviewPreview({
        to: [email],
        subject: previewSubject(conversation.subject, send.version),
        text: preview.text,
        html: preview.html,
        replyTo: send.accountId,
        attachments: payload.attachments,
        fromEmail: preferredFromEmail(),
      });
      threadIds.push(sent.threadId);
    }
    await api.patchScheduledMail({ scheduleId: send.scheduleId, patch: { previewThreadIds: threadIds } });
    patchReviewedSend(send.id, { previewThreadIds: threadIds });
    if (send.version > 1 && send.previewThreadIds.length > 0) {
      await sendReviewerNote(send, cancelledNote(conversation.subject, send.version - 1, "replaced"));
    }
    return;
  }
  const note = updatedNote(conversation.subject, send.version);
  for (const email of send.reviewerEmails) {
    await api.sendReviewPreview({
      to: [email],
      subject: previewSubject(conversation.subject, send.version),
      text: note,
      replyTo: send.accountId,
      attachments: [],
    }).catch(() => undefined);
  }
}

async function changeReviewedReviewers(id: string, email: string) {
  const send = listReviewedSends().find((item) => item.id === id);
  if (!send) return;
  const reviewerEmails = send.reviewerEmails.filter((item) => item !== email.toLowerCase());
  if (reviewerEmails.length === 0) {
    if (!send.sendAt) {
      setReviewNotice("Until approved needs at least one reviewer.");
      return;
    }
    const api = desktopAPI();
    if (send.scheduleId && api?.patchScheduledMail && showsMail(getState())) {
      try {
        await api.patchScheduledMail({ scheduleId: send.scheduleId, patch: { reviewerEmails: [] } });
      } catch (error) {
        setReviewNotice(error instanceof Error ? error.message : "Could not update the scheduled send.");
        return;
      }
    }
    removeReviewedSend(id);
    setReviewNotice(LAST_REVIEWER_NOTICE);
    return;
  }
  patchReviewedSend(id, { reviewerEmails });
  const api = desktopAPI();
  if (send.scheduleId && api?.patchScheduledMail && showsMail(getState())) {
    await api.patchScheduledMail({ scheduleId: send.scheduleId, patch: { reviewerEmails } }).catch(() => undefined);
  }
}

async function retryReviewed(id: string) {
  const original = listReviewedSends().find((item) => item.id === id);
  if (!original || reviewBusy(id)) return;
  const found = reviewedDraft(original);
  const send = listReviewedSends().find((item) => item.id === id) ?? original;
  const message = found?.message;
  const conversation = found?.conversation;
  if (!message || !conversation) {
    setReviewNotice("Could not find this draft to retry. Open it from Scheduled.");
    return;
  }
  setReviewBusy(id, "retry");
  try {
  const signed = message.htmlBody ?? message.body;
  const priorMessages = (getState().messages[send.conversationId] ?? []).filter((item) => item.id !== message.id);
  const outgoing = priorMessages.some((item) => !item.isDraft && !item.scheduledAt)
    ? quotedReplyBodies(signed, priorMessages)
    : { text: outgoingPlainText(signed), html: message.htmlBody };
  const lanes = reviewedRecipientLanes(message);
  await publishReviewed(send, {
    kind: "new",
    optimisticConversationID: send.conversationId,
    optimisticMessage: message,
    to: lanes.to,
    cc: lanes.cc,
    bcc: lanes.bcc,
    subject: conversation.subject,
    text: outgoing.text,
    html: outgoing.html,
    attachments: outgoingAttachments(message.attachments),
    sendAt: send.sendAt,
    threadId: conversation.gmailThreadID,
  });
  } finally {
    setReviewBusy(id, null);
  }
}

function syncReviewedFromWorker() {
  return reviewActions.syncFromWorker();
}

function absorbReviewedReplies() {
  const stateNow = getState();
  const self = stateNow.account?.email;
  if (!self) return;
  for (const send of activeReviewedSends()) {
    if (!send.previewThreadIds.length) continue;
    const ids = new Set(send.previewThreadIds);
    const reviewers = new Set(send.reviewerEmails.map((email) => email.toLowerCase()));
    const messages = stateNow.conversations.flatMap((conversation) => {
      const inThread = Boolean(conversation.gmailThreadID && ids.has(conversation.gmailThreadID));
      // A reply started from an email button may land as its own thread with the same subject.
      const bySubject = !inThread && conversation.id !== send.conversationId && isPreviewReplySubject(conversation.subject, send.subject);
      if (!inThread && !bySubject) return [];
      return (stateNow.messages[conversation.id] ?? [])
        .filter((message) => inThread || reviewers.has((message.from ?? "").trim().toLowerCase()))
        .map((message) => ({
        id: message.id,
        from: message.from,
        body: message.body,
        sentAt: message.sentAt,
      }));
    });
    const absorbed = absorbPreviewReplies({ send, messages, selfEmail: self, now: new Date().toISOString() });
    if (absorbed.send.events.length === send.events.length && absorbed.send.state === send.state) continue;
    upsertReviewedSend(absorbed.send);
    const api = desktopAPI();
    if (send.scheduleId && api?.patchScheduledMail && showsMail(stateNow)) {
      const votes = absorbed.send.events.filter((event) => event.type === "send_early_vote").map((event) => event.by);
      void api.patchScheduledMail({
        scheduleId: send.scheduleId,
        patch: {
          ...(absorbed.hold ? { state: "on_hold" } : {}),
          sendEarlyVotes: votes,
        },
      }).catch(() => undefined);
    }
    if (absorbed.lateConcern && desktopAPI()?.showNotification) {
      const left = send.sendAt ? Math.max(1, Math.round((Date.parse(send.sendAt) - Date.now()) / 60000)) : 0;
      void desktopAPI()?.showNotification?.({
        title: "Concern raised",
        body: left ? `Concern raised, ${left} min left.` : "A reviewer raised a concern.",
      });
    }
  }
}

function replyAddressingForSend(conversation: Conversation, conversationID: string): { to: string[]; cc: string[] } {
  const self = state.account?.email;
  if (!self) return { to: [], cc: [] };
  const customized = Object.hasOwn(state.replyToEmailsByThread, conversationID);
  const messages = state.messages[conversationID] ?? [];
  return recipientsForSend({
    participantEmails: conversation.participantEmails,
    selfEmail: self,
    replyToEmails: customized ? state.replyToEmailsByThread[conversationID] : undefined,
    replyCcEmails: customized ? state.replyCcByThread[conversationID] : undefined,
    replyMode: "replyAll",
    anchorMessage: customized ? null : anchorMessageForReply(messages, self),
  });
}

function logHubSpotSend(args: {
  draftId: string;
  subject: string;
  html: string;
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  associations?: { kind: "contact" | "company" | "deal"; id: string }[];
}) {
  const associations = args.associations ?? takeHubSpotAssociations(args.draftId);
  if (!associations.length) return;
  const hubspotLog = desktopAPI()?.hubspotLogEmail;
  if (!hubspotLog) return;
  void hubspotLog({
    subject: args.subject,
    text: editorPlainText(args.html),
    html: args.html,
    from: args.from,
    to: args.to,
    cc: args.cc,
    bcc: args.bcc,
    associations: associations.map((item) => ({ kind: item.kind, id: item.id })),
  })
    .catch((error: unknown) => {
      console.warn("[z8l] HubSpot log failed", error);
    });
}

function logGoHighLevelSend(args: { subject: string; html: string; to: string[] }) {
  const gohighlevel = getGoHighLevel();
  if (!gohighlevel.configured || !gohighlevel.logOnSend || !args.to.length) return;
  const gohighlevelLog = desktopAPI()?.gohighlevelLogEmail;
  if (!gohighlevelLog) return;
  void gohighlevelLog({ subject: args.subject, text: editorPlainText(args.html), to: args.to })
    .catch((error: unknown) => {
      console.warn("[z8l] GoHighLevel log failed", error);
    });
}

function fireGmailSchedule(
  payload: ScheduleMailPayload,
  hooks: { onSuccess?: (result: { scheduleId: string; sendAt: string; draftId?: string }) => void; onFail: () => void },
) {
  const api = desktopAPI();
  if (!api?.scheduleMail) {
    hooks.onFail();
    return;
  }
  void api
    .scheduleMail(stampSend(payload))
    .then((result) => {
      if (!result.sendAt) {
        hooks.onFail();
        return;
      }
      hooks.onSuccess?.({ scheduleId: result.scheduleId, sendAt: result.sendAt, draftId: result.draftId });
    })
    .catch((error: unknown) => {
      console.warn("[z8l] schedule failed", error);
      hooks.onFail();
    });
}

function fireGmailSend(
  payload: SendMailPayload,
  hooks: { onSuccess?: (conversationID: string) => void; onFail: () => void },
) {
  const api = desktopAPI();
  if (!api?.sendMail) {
    hooks.onFail();
    return;
  }
  pendingSends.set(payload.optimisticConversationID, {
    kind: payload.kind,
    messageID: payload.optimisticMessage.id,
  });
  syncQueuedSendIDs();
  void api
    .sendMail(stampSend(payload))
    .then((result) => {
      pendingSends.delete(payload.optimisticConversationID);
      noteSendSent();
      noteJustSent(payload.optimisticMessage.id);
      syncQueuedSendIDs();
      dropReplacedOptimistic(payload.optimisticConversationID, result.conversationID);
      dropCoveredOptimisticSend(
        payload.optimisticConversationID,
        payload.optimisticMessage.id,
        payload.kind === "new",
      );
      hooks.onSuccess?.(result.conversationID);
      if (!getState().uiPreview) void recordSuccessfulSend();
    })
    .catch((error: unknown) => {
      pendingSends.delete(payload.optimisticConversationID);
      failedSendCount += 1;
      syncQueuedSendIDs();
      console.warn("[z8l] send failed", error);
      // A 5xx/network failure on messages.send is ambiguous: Gmail may have
      // committed it. The draft comes back and the sidebar banner warns
      // before a manual resend turns into a duplicate — no duplicate toast.
      hooks.onFail();
    });
}

/** Gmail replaced the local send. Drop that copy so it does not sit beside the real thread. */
function dropReplacedOptimistic(optimisticID: string, ingestedID: string) {
  if (!optimisticID || optimisticID === ingestedID) return;
  if (!state.conversations.some((item) => item.id === optimisticID)) return;
  const messages = { ...state.messages };
  delete messages[optimisticID];
  set({
    conversations: state.conversations.filter((item) => item.id !== optimisticID),
    messages,
    selectedID: state.selectedID === optimisticID ? ingestedID : state.selectedID,
  });
}

/** Drop a leftover local reply once Gmail's copy is already on screen. */
function dropCoveredOptimisticSend(conversationID: string, messageID: string, createdConversation: boolean) {
  const cleaned = dropCoveredLocalSend({
    conversations: state.conversations,
    messages: state.messages,
    conversationID,
    messageID,
    createdConversation,
    selfEmails: collectSelfEmails(state.account),
  });
  if (!cleaned.dropped) return;
  const swap = cleaned.conversationSwaps[0];
  set({
    conversations: cleaned.conversations,
    messages: cleaned.messages,
    selectedID: swap && state.selectedID === swap.localID ? swap.gmailID : state.selectedID,
  });
}

function localOutgoingSends(): { conversationID: string; kind: "reply" | "new"; messageID: string }[] {
  return [
    ...[...pendingSends.entries()].map(([conversationID, pending]) => ({
      conversationID,
      kind: pending.kind,
      messageID: pending.messageID,
    })),
    ...[...queuedSends.values()].map((job) => ({
      conversationID: job.conversationID,
      kind: job.createdConversation ? ("new" as const) : ("reply" as const),
      messageID: job.messageID,
    })),
  ];
}

function overlayPendingSends(boot: Bootstrap): {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  conversationSwaps: { localID: string; gmailID: string }[];
} {
  const overlaid = overlayPendingSendMail({
    conversations: boot.conversations,
    messages: boot.messages,
    focusConversationID: boot.focusConversationID,
    localConversations: state.conversations,
    localMessages: state.messages,
    pending: localOutgoingSends(),
    selfEmails: collectSelfEmails(boot.account ?? state.account),
  });
  return {
    conversations: overlaid.conversations,
    messages: overlaid.messages,
    conversationSwaps: overlaid.conversationSwaps,
  };
}

function overlayScheduledSends(boot: {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
}): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const pending = listScheduledSends();
  if (pending.length === 0) return boot;

  let conversations = boot.conversations;
  const messages = { ...boot.messages };
  const now = Date.now();

  for (const record of pending) {
    const sendAtMs = Date.parse(record.sendAt);
    const due = Number.isFinite(sendAtMs) && sendAtMs <= now;
    const match = findMatchingDraft(messages, record);

    if (match) {
      if (match.message.id !== record.messageID || match.conversationID !== record.conversationID) {
        repointReviewedSends(record.messageID, match.message.id, match.conversationID);
        removeScheduledSend(record.messageID);
        upsertScheduledSend({
          ...record,
          messageID: match.message.id,
          conversationID: match.conversationID,
        });
      }
      messages[match.conversationID] = (messages[match.conversationID] ?? []).map((item) =>
        item.id === match.message.id ? stampScheduled(item, record) : item,
      );
      continue;
    }

    if (due && !record.failure) {
      removeScheduledSend(record.messageID);
      continue;
    }

    const localConversation = state.conversations.find((item) => item.id === record.conversationID);
    const localMessage = (state.messages[record.conversationID] ?? []).find((item) => item.id === record.messageID);
    if (!localConversation || !localMessage) continue;

    if (record.createdConversation && !conversations.some((item) => item.id === record.conversationID)) {
      conversations = [localConversation, ...conversations];
    }
    const incoming = messages[record.conversationID] ?? [];
    if (!incoming.some((item) => item.id === record.messageID)) {
      messages[record.conversationID] = [...incoming, stampScheduled(localMessage, record)];
    }
  }

  return { conversations, messages };
}

function stampScheduled(
  message: Message,
  record: { sendAt: string; scheduleId?: string },
): Message {
  return {
    ...message,
    isDraft: true,
    scheduledAt: record.sendAt,
    scheduleId: record.scheduleId ?? message.scheduleId,
  };
}

function findMatchingDraft(
  messages: Record<string, Message[]>,
  record: { conversationID: string; snippet: string },
): { conversationID: string; message: Message } | null {
  const preferred = (messages[record.conversationID] ?? []).filter((item) => item.isDraft);
  const exact = preferred.find((item) => scheduleSnippet(item.body) === record.snippet);
  if (exact) return { conversationID: record.conversationID, message: exact };
  if (preferred.length === 1) return { conversationID: record.conversationID, message: preferred[0]! };

  for (const [conversationID, list] of Object.entries(messages)) {
    if (conversationID === record.conversationID) continue;
    const match = list.find((item) => item.isDraft && scheduleSnippet(item.body) === record.snippet);
    if (match) return { conversationID, message: match };
  }
  return null;
}

function patchLocalMessage(conversationID: string, messageID: string, patch: Partial<Message>) {
  const list = state.messages[conversationID];
  if (!list?.some((item) => item.id === messageID)) return;
  set({
    messages: {
      ...state.messages,
      [conversationID]: list.map((item) => (item.id === messageID ? { ...item, ...patch } : item)),
    },
  });
}

function findLocalMessage(messageID: string): { conversationID: string; message: Message } | null {
  for (const [conversationID, list] of Object.entries(state.messages)) {
    const message = list.find((item) => item.id === messageID);
    if (message) return { conversationID, message };
  }
  return null;
}

function quotedReplyBodies(signed: string, messages: Message[]) {
  return outgoingReplyBodies({
    signed,
    messages,
    people: state.people,
    queuedIDs: state.queuedSendIDs,
  });
}

function threadingHeaders(messages: Message[]): { inReplyTo?: string; references?: string } {
  return threadingHeadersFromMessages(messages);
}

function stampSend(payload: ScheduleMailPayload): ScheduleMailPayload;
function stampSend(payload: SendMailPayload): SendMailPayload;
function stampSend(payload: SendMailPayload): SendMailPayload {
  return stampPreferredFrom(payload, preferredFromEmail());
}

function outgoingAttachments(files: Attachment[]): SendMailPayload["attachments"] {
  const out: SendMailPayload["attachments"] = [];
  for (const file of files) {
    if (file.dataURL || file.fileURL) {
      out.push({
        filename: file.filename,
        mimeType: file.mimeType,
        dataURL: file.dataURL,
        fileURL: file.fileURL,
      });
      continue;
    }
    if (file.gmailMessageID && file.gmailAttachmentID) {
      out.push({
        filename: file.filename,
        mimeType: file.mimeType,
        gmailMessageID: file.gmailMessageID,
        gmailAttachmentID: file.gmailAttachmentID,
      });
    }
  }
  return out;
}

function slimOutgoingMessage(message: Message): Message {
  return {
    ...message,
    attachments: message.attachments.map((file) => ({
      id: file.id,
      filename: file.filename,
      byteCount: file.byteCount,
      kind: file.kind,
    })),
  };
}

function forwardMailSubject(subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed) return "Fwd:";
  if (/^(fwd|fw):/i.test(trimmed)) return trimmed;
  return `Fwd: ${trimmed}`;
}

function escapeMail(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function forwardThreadMail(
  note: string,
  parent: Conversation,
  messages: Message[],
  people: Record<string, Person>,
): string {
  const intro = note.trim() ? `<p>${escapeMail(note).replaceAll("\n", "<br>")}</p>` : "";
  const blocks = messages.map((message) => {
    const person = people[message.from.toLowerCase()];
    const name = person?.name || message.fromName || message.from;
    const from = message.from.includes("@") ? `${name} <${message.from}>` : name;
    const date = new Date(message.sentAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
    const body = editorPlainText(message.htmlBody?.trim() || message.body).trim() || message.body.trim();
    return [
      '<div class="gmail_quote">',
      "<p>---------- Forwarded message ---------</p>",
      `<p>From: ${escapeMail(from)}</p>`,
      `<p>Date: ${escapeMail(date)}</p>`,
      `<p>Subject: ${escapeMail(parent.subject)}</p>`,
      `<p>To: ${escapeMail(message.recipientEmails.join(", "))}</p>`,
      `<p>${escapeMail(body).replaceAll("\n", "<br>")}</p>`,
      "</div>",
    ].join("");
  });
  return `${intro}${blocks.join("")}`;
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

function composeOutgoingLanes(s: { compose: { to: string; toEmails?: string[]; cc?: string[]; bcc?: string[] } }) {
  return partitionRecipientLanes(
    {
      to: uniqueMailAddresses(s.compose.toEmails?.length ? s.compose.toEmails : [s.compose.to.trim().toLowerCase()]),
      cc: uniqueMailAddresses(s.compose.cc ?? []),
      bcc: uniqueMailAddresses(s.compose.bcc ?? []),
    },
    hubspotSendBcc(),
  );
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
    const next = applyPaneRemoval({ ...prev, conversations, messages, composing: false }, id);
    const listed = listedConversations(next);
    const offList = Boolean(
      next.selectedID && !listed.some((item) => item.id === next.selectedID) && !isMultiLayout(next.threadLayout),
    );
    const selectedID = selectedIdAfterSync({
      openId: next.selectedID,
      readingClosed,
      stillPresent: Boolean(next.selectedID && next.conversations.some((item) => item.id === next.selectedID)),
      listedPick: offList ? (listed[0]?.id ?? null) : next.selectedID,
    });
    if (selectedID === next.selectedID) return next;
    return { ...next, selectedID };
  });
}

function neighborAfter(listed: Conversation[], id: string): string | null {
  const index = listed.findIndex((item) => item.id === id);
  if (index < 0) return listed[0]?.id ?? null;
  return listed[index + 1]?.id ?? listed[index - 1]?.id ?? null;
}

const trashOrigin = new Map<string, { mailbox: Mailbox; inboxTab: InboxTab | null }>();

function restoreTrashed(id: string) {
  const origin = trashOrigin.get(id);
  const mailbox = origin?.mailbox ?? "inbox";
  const inboxTab = origin?.inboxTab ?? null;
  moveMailbox(id, mailbox, inboxTab);
  if (showsMail(state)) void desktopAPI()?.untrash?.(id, { mailbox, inboxTab });
}

function moveMailbox(id: string, mailbox: Mailbox, inboxTab?: InboxTab | null) {
  admitConversationToMailbox(id, mailbox, inboxTab);
  const listed = listedConversations(state);
  const neighbor = neighborAfter(listed, id);
  const previousSelected = state.selectedID;
  set((prev) => {
    const updated: AppState = {
      ...prev,
      composing: false,
      conversations: prev.conversations.map((c) =>
        c.id === id
          ? { ...c, mailbox, inboxTab: mailbox === "inbox" ? (inboxTab ?? c.inboxTab ?? "primary") : null }
          : c,
      ),
    };
    const afterRemoval = applyPaneRemoval(updated, id);
    const still = listedConversations(afterRemoval);
    if (still.some((c) => c.id === id)) return afterRemoval;
    if (afterRemoval.selectedID && still.some((c) => c.id === afterRemoval.selectedID)) {
      return afterRemoval;
    }
    const selectedID = (neighbor && still.some((c) => c.id === neighbor) ? neighbor : still[0]?.id) ?? null;
    return { ...afterRemoval, selectedID };
  });
  if (state.selectedID && state.selectedID !== previousSelected) {
    markThreadOpened(state.selectedID, { auto: true });
    threadPrefetcher.schedule(state.selectedID, previousSelected);
  }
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

subscribeSnoozes(() => {
  externalListVersion += 1;
  emit();
});
subscribeWaitingDismiss(() => {
  externalListVersion += 1;
  emit();
});
subscribeAppPrefs(() => {
  externalListVersion += 1;
  observeOtpAutoArchive();
  if (getAppPrefs().waitingEnabled || state.nav.kind !== "waiting") return;
  actions().selectNav(defaultInboxNav(getAppPrefs().inboxSortMode));
});

labelSyncReady = true;
queueLocalLabelSync();
