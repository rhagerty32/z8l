type CommitFn = () => void;

const commits = new Set<CommitFn>();

export function registerRecipientCommit(fn: CommitFn): () => void {
  commits.add(fn);
  return () => {
    commits.delete(fn);
  };
}

/** Turn typed To/Cc/Bcc text into chips before Send, Tab, or schedule. */
export function commitPendingRecipients(): void {
  for (const commit of [...commits]) commit();
}

export function pendingRecipientQuery(
  lane: "to" | "cc" | "bcc",
  root?: ParentNode | null,
): string {
  const scope = root ?? (typeof document === "undefined" ? null : document);
  const input = scope?.querySelector<HTMLInputElement>(`[data-recipient-key="${lane}"]`);
  return input?.value.trim() ?? "";
}
