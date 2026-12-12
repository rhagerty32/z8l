import { ArchiveFlipGuard, planArchive } from "./archiveIntent";
import { isThreadMuted, setThreadMuted } from "./appPrefs";
import { desktopAPI } from "./desktopApi";
import { actions, beginMailboxAction, endMailboxAction, getState, listedConversations } from "./store";
import type { Conversation, Message, Person } from "./types";
import {
  clearThreadMultiSelect,
  commandClickSelection,
  currentSelectionIds,
  extendSelection,
  focusListRow,
  focusedListConversationId,
  getThreadMultiSelect,
  listPaneHasFocus,
  nextFocusAfterRemoval,
  plainClickSelection,
  selectAllVisible,
  setThreadMultiSelect,
  shiftClickSelection,
  toggleRow,
} from "./threadMultiSelect";

export function currentActionIds(fallback: string | null): string[] {
  return currentSelectionIds(fallback);
}

export function knownConversationIds(ids: string[], conversations: { id: string }[]): string[] {
  const known = new Set(conversations.map((conversation) => conversation.id));
  return ids.filter((id) => known.has(id));
}

/** Menu and inspector actions fan out only when their row is part of the check set. */
export function idsTouching(anchorId: string): string[] {
  const selected = getThreadMultiSelect().ids;
  if (selected.length > 0 && selected.includes(anchorId)) return [...selected];
  return [anchorId];
}

export function toggleFocusedRow(fallback: string | null) {
  const id = focusedListConversationId(fallback);
  if (!id) return;
  setThreadMultiSelect(toggleRow(getThreadMultiSelect(), id));
}

export function extendFocusedSelection(delta: 1 | -1, fallback: string | null) {
  const visible = listedConversations().map((conversation) => conversation.id);
  const focusId = focusedListConversationId(fallback);
  if (!focusId) return;
  const result = extendSelection(getThreadMultiSelect(), visible, focusId, delta);
  setThreadMultiSelect(result.selection);
  if (result.focusId !== getState().selectedID) actions().selectConversation(result.focusId);
  focusListRow(result.focusId);
}

export function selectAllVisibleRows(fallback: string | null) {
  const visible = listedConversations().map((conversation) => conversation.id);
  setThreadMultiSelect(selectAllVisible(visible, focusedListConversationId(fallback)));
}

/** Trash every thread currently listed. Same path as selecting all, then Delete. */
export function emptyListedFolder() {
  bulkTrash(listedConversations().map((conversation) => conversation.id));
}

export function applyRowClick(
  event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  id: string,
): "open" | "keep" {
  const openId = getState().selectedID;
  const visible = listedConversations().map((conversation) => conversation.id);
  if (event.shiftKey) {
    setThreadMultiSelect(shiftClickSelection(getThreadMultiSelect(), visible, id, openId));
    return "keep";
  }
  if (event.metaKey || event.ctrlKey) {
    setThreadMultiSelect(commandClickSelection(getThreadMultiSelect(), id, openId));
    return "keep";
  }
  setThreadMultiSelect(plainClickSelection());
  return "open";
}

export function clearRowSelection(fallback: string | null) {
  const inList = listPaneHasFocus();
  const focusId = focusedListConversationId(fallback);
  clearThreadMultiSelect();
  if (inList) focusListRow(focusId);
}

export function runBulk(ids: string[], apply: (id: string) => void, removes: boolean) {
  if (ids.length === 0) return;
  const visible = listedConversations().map((conversation) => conversation.id);
  const openId = getState().selectedID;
  const focusedBefore = focusedListConversationId(openId);
  const listFocused = listPaneHasFocus();
  const removed = new Set(ids);
  beginMailboxAction();
  try {
    for (const id of ids) apply(id);
    if (!removes) return;
    const kept = getThreadMultiSelect().ids.filter((id) => !removed.has(id));
    setThreadMultiSelect(kept.length === 0 ? { ids: [], anchor: null } : { ids: kept, anchor: kept[kept.length - 1] ?? null });
    const focusedGone = focusedBefore != null && removed.has(focusedBefore);
    const openGone = openId != null && removed.has(openId);
    if (!focusedGone && !openGone) {
      if (listFocused) focusListRow(openId);
      return;
    }
    const next = nextFocusAfterRemoval(visible, ids);
    if (next && listedConversations().some((conversation) => conversation.id === next)) {
      if (getState().selectedID !== next) actions().selectConversation(next);
      if (listFocused) focusListRow(next);
      return;
    }
    if (listFocused) focusListRow(listedConversations()[0]?.id ?? null);
  } finally {
    endMailboxAction();
  }
}

const archiveFlipGuard = new ArchiveFlipGuard();

/**
 * Archive, or Restore from Archive. The direction is decided once for the whole set, and an accidental
 * double tap on one thread is ignored instead of undoing the first.
 */
export function bulkArchive(ids: string[]) {
  const items = ids.flatMap((id) => {
    const conversation = getState().conversations.find((item) => item.id === id);
    return conversation ? [{ id, mailbox: conversation.mailbox }] : [];
  });
  const plan = planArchive(items);
  if (plan.direction === "none") return;
  const direction = plan.direction;
  const now = Date.now();
  const fresh = plan.ids.filter((id) => !archiveFlipGuard.shouldSkip(id, direction, now));
  if (fresh.length === 0) return;
  for (const id of fresh) archiveFlipGuard.note(id, direction, now);
  runBulk(fresh, (id) => actions().archive(id), true);
}

export function bulkTrash(ids: string[]) {
  runBulk(ids, (id) => actions().trash(id), true);
}

export function bulkSpam(ids: string[]) {
  const sample = ids
    .map((id) => getState().conversations.find((conversation) => conversation.id === id))
    .find((conversation) => conversation && conversation.mailbox !== "trash");
  if (!sample) return;
  const spam = sample.mailbox !== "spam";
  const targets = ids.filter((id) => getState().conversations.find((conversation) => conversation.id === id)?.mailbox !== "trash");
  runBulk(targets, (id) => actions().setSpam(id, spam), true);
}

export function bulkMarkRead(ids: string[]) {
  runBulk(ids, (id) => actions().markRead(id), false);
}

export function bulkMarkUnread(ids: string[]) {
  runBulk(ids, (id) => actions().markUnread(id), false);
}

/** One new message containing the newest message from each selected thread. */
export async function bulkForward(ids: string[]) {
  const api = desktopAPI();
  if (api && getState().google) {
    await Promise.all(
      ids.map((id) => {
        const loaded = getState().messages[id]?.some((message) => !message.isPartial && (message.body || message.htmlBody));
        return loaded ? Promise.resolve() : api.hydrateThread(id);
      }),
    );
  }
  const state = getState();
  const blocks: string[] = [];
  const attachments: Message["attachments"] = [];
  let subject = "";
  for (const id of ids) {
    const conversation = state.conversations.find((item) => item.id === id);
    const message = state.messages[id]?.at(-1);
    if (!conversation) continue;
    if (!subject) subject = forwardSubject(conversation.subject);
    blocks.push(forwardedBlock(conversation, message, state.people));
    if (message) attachments.push(...message.attachments.map((file) => ({ ...file })));
  }
  if (blocks.length === 0) return;
  if (blocks.length > 1) subject = `Fwd: ${blocks.length} conversations`;
  actions().beginCompose({
    subject,
    body: `<p></p>${blocks.join("")}`,
    attachments,
    to: "",
    toEmails: [],
    cc: [],
    bcc: [],
  });
}

function forwardSubject(subject: string) {
  const trimmed = subject.trim();
  if (!trimmed) return "";
  const folded = trimmed.toLowerCase();
  if (folded.startsWith("fwd:") || folded.startsWith("fw:")) return trimmed;
  return `Fwd: ${trimmed}`;
}

function forwardedBlock(
  conversation: Conversation,
  message: Message | undefined,
  people: Record<string, Person>,
): string {
  const from = message?.from ?? "";
  const name = (from && people[from.toLowerCase()]?.name) || from || conversation.participantEmails[0] || "";
  const date = message
    ? new Date(message.sentAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })
    : "";
  const body = escapeHtml(message ? messageText(message) : "").replaceAll("\n", "<br>");
  return [
    "<p>---------- Forwarded message ---------</p>",
    `<p>From: ${escapeHtml(from ? `${name} <${from}>` : name)}</p>`,
    `<p>Date: ${escapeHtml(date)}</p>`,
    `<p>Subject: ${escapeHtml(conversation.subject)}</p>`,
    `<p>To: ${escapeHtml(message?.recipientEmails.join(", ") ?? "")}</p>`,
    "<p></p>",
    `<p>${body}</p>`,
    "<p></p>",
  ].join("");
}

function messageText(message: Message): string {
  const source = message.htmlBody?.trim() || message.body || "";
  return source
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function alignPin(ids: string[], anchorId: string | null) {
  if (ids.length === 0) return;
  const anchor = anchorId && ids.includes(anchorId) ? anchorId : ids[0]!;
  const want = !getState().conversations.find((conversation) => conversation.id === anchor)?.pinnedAt;
  runBulk(ids, (id) => {
    const pinned = Boolean(getState().conversations.find((conversation) => conversation.id === id)?.pinnedAt);
    if (pinned !== want) actions().togglePin(id);
  }, false);
}

export function bulkToggleTodo(ids: string[]) {
  if (ids.length === 0) return;
  for (const id of ids) void actions().toggleTodo(id);
}

export function alignMute(ids: string[], anchorId: string | null) {
  if (ids.length === 0) return;
  const anchor = anchorId && ids.includes(anchorId) ? anchorId : ids[0]!;
  const want = !isThreadMuted(anchor);
  for (const id of ids) setThreadMuted(id, want);
}

export function alignLabel(ids: string[], labelId: string, adding: boolean) {
  runBulk(ids, (id) => {
    const has = (getState().conversations.find((conversation) => conversation.id === id)?.userLabelIDs ?? []).includes(labelId);
    if (has !== adding) actions().toggleUserLabel(labelId, id);
  }, false);
}

/** Apply the anchor thread's label picks to every selected thread that touches it. */
export function applyLabelSelection(anchorId: string, nextOnAnchor: string[]) {
  const anchor = getState().conversations.find((conversation) => conversation.id === anchorId);
  if (!anchor) return;
  const original = anchor.userLabelIDs ?? [];
  const add = nextOnAnchor.filter((id) => !original.includes(id));
  const remove = original.filter((id) => !nextOnAnchor.includes(id));
  if (add.length === 0 && remove.length === 0) return;
  runBulk(idsTouching(anchorId), (id) => {
    const current = getState().conversations.find((conversation) => conversation.id === id)?.userLabelIDs ?? [];
    const next = current.filter((labelId) => !remove.includes(labelId));
    for (const labelId of add) {
      if (!next.includes(labelId)) next.push(labelId);
    }
    const same = next.length === current.length && next.every((labelId, index) => labelId === current[index]);
    if (!same) actions().setConversationLabels(id, next);
  }, false);
}

export function bulkMove(anchorId: string, mailbox: "inbox" | "sent" | "drafts" | "trash" | "spam" | "archive") {
  runBulk(idsTouching(anchorId), (id) => actions().moveToMailbox(id, mailbox), true);
}

export function bulkSnooze(anchorId: string, until: Date) {
  runBulk(idsTouching(anchorId), (id) => actions().snooze(id, until), true);
}

export function bulkUnsnooze(anchorId: string) {
  runBulk(idsTouching(anchorId), (id) => actions().unsnooze(id), true);
}

export function bulkWaiting(ids: string[], removes: boolean) {
  runBulk(ids, (id) => actions().toggleWaitingDismiss(id), removes);
}
