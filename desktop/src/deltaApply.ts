import type { MailDelta } from "./desktopApi";

/**
 * Full mailbox rebuild is only required when the signed-in surface itself
 * changes, a sync asks the window to focus a thread, or a label catalog
 * rename remaps ids on every conversation. Routine deltas, including a new
 * thread while a send is pending, apply to the named threads only.
 */
export function deltaNeedsFullApply(input: {
  stateShowsMail: boolean;
  deltaShowsMail: boolean;
  focusConversationID?: string | null;
  renamedLabelIDs?: Record<string, string> | null;
}): boolean {
  if (!input.stateShowsMail || !input.deltaShowsMail) return true;
  if (input.focusConversationID) return true;
  if (input.renamedLabelIDs && Object.keys(input.renamedLabelIDs).length > 0) return true;
  return false;
}

export function deltaRenamesLabels(delta: Pick<MailDelta, "gmailLabels">, renamedLabelIDs: Record<string, string>): boolean {
  return Boolean(delta.gmailLabels) && Object.keys(renamedLabelIDs).length > 0;
}
