/** The time column already draws a draft icon. This mark covers every other draft. */
export function listRowNeedsDraftIcon(input: {
  scheduled: boolean;
  timeShowsDraft: boolean;
  hasDraftFlag: boolean;
  anyMessageDraft: boolean;
  replyText: boolean;
  draftFiles: number;
}): boolean {
  if (input.scheduled || input.timeShowsDraft) return false;
  return input.hasDraftFlag || input.anyMessageDraft || input.replyText || input.draftFiles > 0;
}
