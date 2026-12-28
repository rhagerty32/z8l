/**
 * Which Gmail-draft-sync passes a store change actually needs.
 *
 * The sync watcher subscribed to the whole store and, on every emit, walked
 * every conversation twice (`watchUnsavedReplies` + `adoptRemoteReplyDrafts`)
 * — including every keystroke in the new-message composer, which patches
 * `state.compose` and emits. Each pass only reads a few slices, so gate each
 * one on the slices it reads: a compose keystroke now runs only the compose
 * fingerprint check, and the O(conversations) scans run when the mailbox,
 * messages, or draft attachments actually change.
 */

export type DraftSyncSlices = {
  composing: boolean;
  compose: unknown;
  conversations: unknown;
  messages: unknown;
  draftAttachmentsByThread: unknown;
  selectedID: string | null;
  google: unknown;
  uiPreview: boolean;
};

export type DraftSyncWork = {
  /** Open/parked new-message drafts may need saving. */
  compose: boolean;
  /** Reply drafts without a Gmail link yet may need saving. */
  unsavedReplies: boolean;
  /** Remote reply drafts may need adopting into the editor. */
  adopt: boolean;
  selectionChanged: boolean;
};

export function draftSyncSlicesOf(state: DraftSyncSlices): DraftSyncSlices {
  return {
    composing: state.composing,
    compose: state.compose,
    conversations: state.conversations,
    messages: state.messages,
    draftAttachmentsByThread: state.draftAttachmentsByThread,
    selectedID: state.selectedID,
    google: state.google,
    uiPreview: state.uiPreview,
  };
}

export function draftSyncWork(prev: DraftSyncSlices, next: DraftSyncSlices): DraftSyncWork {
  const mailboxMoved =
    !Object.is(prev.conversations, next.conversations) ||
    !Object.is(prev.draftAttachmentsByThread, next.draftAttachmentsByThread) ||
    !Object.is(prev.google, next.google) ||
    prev.uiPreview !== next.uiPreview;
  return {
    compose:
      prev.composing !== next.composing ||
      !Object.is(prev.compose, next.compose) ||
      !Object.is(prev.google, next.google) ||
      prev.uiPreview !== next.uiPreview,
    unsavedReplies: mailboxMoved,
    adopt: mailboxMoved || !Object.is(prev.messages, next.messages),
    selectionChanged: prev.selectedID !== next.selectedID,
  };
}
