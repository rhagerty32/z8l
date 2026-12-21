/**
 * Remind-if-no-reply: after sending, watch a thread; if no inbound reply
 * lands by the deadline, resurface it (the caller snoozes/notifies). A reply
 * from anyone else cancels the reminder. Local to this Mac.
 */

const KEY = "z8l.remindIfNoReply";

export type ReplyReminder = {
  conversationID: string;
  /** Epoch ms when to resurface if still unanswered. */
  at: number;
  /** Newest message id known at send time; anything inbound past it is a reply. */
  knownMessageIDs: string[];
};

function load(): ReplyReminder[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ReplyReminder =>
        Boolean(item) &&
        typeof (item as ReplyReminder).conversationID === "string" &&
        typeof (item as ReplyReminder).at === "number" &&
        Array.isArray((item as ReplyReminder).knownMessageIDs),
    );
  } catch {
    return [];
  }
}

function persist(list: ReplyReminder[]): ReplyReminder[] {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
  return list;
}

export function listReplyReminders(): ReplyReminder[] {
  return load();
}

export function setReplyReminder(reminder: ReplyReminder): ReplyReminder[] {
  return persist([...load().filter((r) => r.conversationID !== reminder.conversationID), reminder]);
}

export function clearReplyReminder(conversationID: string): ReplyReminder[] {
  return persist(load().filter((r) => r.conversationID !== conversationID));
}

/**
 * Which reminders are due and still unanswered. `inboundByConversation`
 * maps conversation id -> gmail message ids of inbound (not self, not draft)
 * messages currently known. A reminder with a new inbound id is answered
 * and dropped; a due unanswered one fires once and is dropped.
 */
export function takeDueReplyReminders(
  inboundByConversation: ReadonlyMap<string, readonly string[]>,
  now = Date.now(),
): ReplyReminder[] {
  const due: ReplyReminder[] = [];
  const keep: ReplyReminder[] = [];
  for (const reminder of load()) {
    const known = new Set(reminder.knownMessageIDs);
    const answered = (inboundByConversation.get(reminder.conversationID) ?? []).some(
      (id) => !known.has(id),
    );
    if (answered) continue;
    if (reminder.at <= now) due.push(reminder);
    else keep.push(reminder);
  }
  persist(keep);
  return due;
}
