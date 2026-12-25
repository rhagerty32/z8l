import type { Conversation, Person } from "../types";
import { listForwardThreads } from "../forwardChildren.ts";

export {
  findForwardChild,
  forwardChildrenByParent,
  forwardDraftID,
  forwardThreadIDs,
  listForwardThreads,
} from "../forwardChildren.ts";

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

function personLabel(people: Record<string, Person>, email: string): string {
  return people[email.toLowerCase()]?.name || email.split("@")[0] || email;
}
