import type { Conversation, Person } from "../types";

export function ForwardReopen({
  conversations,
  people,
  parentID,
  selfEmail,
  onOpen,
}: {
  conversations: Conversation[];
  people: Record<string, Person>;
  parentID: string;
  selfEmail?: string;
  onOpen: (sourceIDs: string[]) => void;
}) {
  const self = selfEmail?.toLowerCase() ?? "";
  const threads = listForwardThreads(conversations, parentID);
  if (threads.length === 0) return null;
  return (
    <div className="forward-reopen">
      <div className="forward-reopen-clip">
      {threads.map((conversation) => {
        const names = conversation.participantEmails
          .filter((email) => email.toLowerCase() !== self)
          .map((email) => personLabel(people, email));
        const kind = (conversation.forwardSourceIDs?.length ?? 0) > 1 ? "thread" : "message";
        const who = names.join(", ");
        const label = who ? `Forwarded ${kind} to ${who}` : `Forwarded ${kind}`;
        return (
          <button
            key={conversation.id}
            type="button"
            className="forward-reopen-btn"
            onClick={() => onOpen(conversation.forwardSourceIDs ?? [])}
          >
            {label}
          </button>
        );
      })}
      </div>
    </div>
  );
}

export function findForwardChild(
  conversations: Conversation[],
  parentID: string,
  sourceIDs: string[],
): Conversation | null {
  const key = sourceKey(sourceIDs);
  if (!key) return null;
  const matches = conversations.filter(
    (conversation) =>
      conversation.forwardParentID === parentID && sourceKey(conversation.forwardSourceIDs ?? []) === key,
  );
  return matches.find((conversation) => conversation.gmailThreadID) ?? matches[0] ?? null;
}

function rankForwardThreads(matches: Conversation[]): Conversation[] {
  const ranked = matches
    .slice()
    .sort((a, b) => Number(Boolean(b.gmailThreadID)) - Number(Boolean(a.gmailThreadID)));
  const seen = new Set<string>();
  const unique: Conversation[] = [];
  for (const conversation of ranked) {
    const key = sourceKey(conversation.forwardSourceIDs ?? []);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(conversation);
  }
  return unique;
}

/** One thread per forwarded letter. A send can briefly leave the local copy next to the Gmail thread. */
export function listForwardThreads(conversations: Conversation[], parentID: string): Conversation[] {
  return rankForwardThreads(
    conversations.filter(
      (conversation) => conversation.forwardParentID === parentID && (conversation.forwardSourceIDs?.length ?? 0) > 0,
    ),
  );
}

/**
 * Forwarded rows for every parent, in one walk. The thread list used to scan the whole mailbox
 * once per row, so opening a large list froze the window.
 */
export function forwardChildrenByParent(conversations: Conversation[]): Map<string, Conversation[]> {
  const grouped = new Map<string, Conversation[]>();
  for (const conversation of conversations) {
    const parentID = conversation.forwardParentID;
    if (!parentID || (conversation.forwardSourceIDs?.length ?? 0) === 0) continue;
    const bucket = grouped.get(parentID);
    if (bucket) bucket.push(conversation);
    else grouped.set(parentID, [conversation]);
  }
  const out = new Map<string, Conversation[]>();
  for (const [parentID, kids] of grouped) out.set(parentID, rankForwardThreads(kids));
  return out;
}

/** Every local copy of one forwarded letter, including the row Gmail assigns after send. */
export function forwardThreadIDs(conversations: Conversation[], parentID: string, sourceIDs: string[]): string[] {
  const key = sourceKey(sourceIDs);
  if (!key) return [];
  return conversations
    .filter((conversation) => conversation.forwardParentID === parentID && sourceKey(conversation.forwardSourceIDs ?? []) === key)
    .map((conversation) => conversation.id);
}

export function forwardDraftID(parentID: string, sourceIDs: string[]): string {
  return `forward:${parentID}:${sourceKey(sourceIDs)}`;
}

function sourceKey(ids: string[]): string {
  return [...ids].sort().join("\n");
}

function personLabel(people: Record<string, Person>, email: string): string {
  return people[email.toLowerCase()]?.name || email.split("@")[0] || email;
}
