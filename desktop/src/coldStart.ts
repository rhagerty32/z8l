/**
 * First paint uses the saved local inbox. A signed-out window never shows
 * leftover account rows, even if a stale snapshot still carries them.
 */
export function localInboxFromSnapshot<
  C,
  M,
  P,
>(
  snapshot: {
    google: unknown;
    conversations: C[];
    messages: M;
    people: P;
  },
  empty: { conversations: C[]; messages: M; people: P },
): { showMail: boolean; conversations: C[]; messages: M; people: P } {
  if (!snapshot.google) {
    return { showMail: false, conversations: empty.conversations, messages: empty.messages, people: empty.people };
  }
  return {
    showMail: true,
    conversations: snapshot.conversations,
    messages: snapshot.messages,
    people: snapshot.people,
  };
}
