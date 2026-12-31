import type { ComposeDraft, Conversation, Message } from "./types";

const STORAGE_KEY = "z8l.composeDrafts.v1";
/** The in-progress new message. A crash restores this composer from local storage. */
export const OPEN_COMPOSE_LOCAL_ID = "local-draft:open";

export type StoredComposeDraft = {
  id: string;
  savedAt: string;
  /** Owning account. Absent on pre-scoping rows; the first account claims them. */
  account?: string;
  compose: ComposeDraft;
  /** Set once this draft exists on Gmail. The local row steps aside when that message syncs in. */
  gmailDraftId?: string;
  gmailMessageID?: string;
};

let memory: StoredComposeDraft[] | null = null;
let account = "";
/** Ids deleted in this window, so a merge with fresh storage keeps them gone. */
const deletedIds = new Set<string>();

export function setComposeDraftAccount(email: string | null | undefined) {
  const next = (email ?? "").trim().toLowerCase();
  if (next === account) return;
  account = next;
  memory = null;
  deletedIds.clear();
}

export function composeDraftAccount(): string {
  return account;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readStored(): StoredComposeDraft[] {
  const raw = storage()?.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const row = item as StoredComposeDraft;
      if (typeof row.id !== "string" || !row.compose || typeof row.compose !== "object") return [];
      return [
        {
          id: row.id,
          savedAt: typeof row.savedAt === "string" ? row.savedAt : "",
          account: typeof row.account === "string" ? row.account : undefined,
          compose: row.compose,
          gmailDraftId: typeof row.gmailDraftId === "string" ? row.gmailDraftId : undefined,
          gmailMessageID: typeof row.gmailMessageID === "string" ? row.gmailMessageID : undefined,
        },
      ];
    });
  } catch {
    return [];
  }
}

export function listComposeDrafts(): StoredComposeDraft[] {
  if (!memory) memory = readStored();
  if (!account) return memory;
  // Unscoped rows predate account scoping and belong to whoever signed in
  // first; rows tagged for another account never surface here.
  return memory.filter((item) => !item.account || item.account === account);
}

/**
 * Merge this window's rows over fresh storage. Rows another window saved
 * survive; this window's rows win per id; ids deleted here stay deleted.
 * Rewriting the whole list from stale memory is how pop-outs used to erase
 * drafts the main window had just parked.
 */
export function mergeComposeDraftLists(
  stored: StoredComposeDraft[],
  ours: StoredComposeDraft[],
  deleted: ReadonlySet<string>,
): StoredComposeDraft[] {
  const byId = new Map<string, StoredComposeDraft>();
  for (const row of stored) {
    if (!deleted.has(row.id)) byId.set(row.id, row);
  }
  for (const row of ours) {
    if (!deleted.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()].sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function composeDraftById(id: string): StoredComposeDraft | undefined {
  return listComposeDrafts().find((item) => item.id === id);
}

export function isComposeDraftId(id: string): boolean {
  return id.startsWith("local-draft:");
}

function persist(next: StoredComposeDraft[]) {
  const tagged = next.map((row) =>
    account && !row.account ? { ...row, account } : row,
  );
  const merged = mergeComposeDraftLists(readStored(), tagged, deletedIds);
  memory = merged;
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // A large attachment can miss the quota. The in-memory copy still lasts this session.
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) memory = null;
  });
}

export function saveComposeDraft(id: string, compose: ComposeDraft, savedAt = new Date().toISOString()) {
  deletedIds.delete(id);
  const prev = listComposeDrafts().find((item) => item.id === id);
  const rest = listComposeDrafts().filter((item) => item.id !== id);
  persist([
    {
      id,
      savedAt,
      compose,
      gmailDraftId: prev?.gmailDraftId,
      gmailMessageID: prev?.gmailMessageID,
    },
    ...rest,
  ]);
}

export function noteComposeGmailDraft(id: string, gmailDraftId: string, gmailMessageID: string) {
  const row = composeDraftById(id);
  if (!row) return;
  const rest = listComposeDrafts().filter((item) => item.id !== id);
  persist([{ ...row, gmailDraftId, gmailMessageID }, ...rest]);
}

export function forgetComposeDraft(id: string) {
  deletedIds.add(id);
  persist(listComposeDrafts().filter((item) => item.id !== id));
}

export function composeDraftRecord(
  id: string,
  compose: ComposeDraft,
  accountEmail: string,
  savedAt: string,
): { conversation: Conversation; message: Message } {
  const to = unique(compose.toEmails?.length ? compose.toEmails : compose.to.trim() ? [compose.to] : []);
  const cc = unique(compose.cc ?? []);
  const bcc = unique(compose.bcc ?? []);
  const others = unique([...to, ...cc, ...bcc]);
  const conversation: Conversation = {
    id,
    accountID: accountEmail,
    mailbox: "drafts",
    inboxTab: null,
    subject: compose.subject.trim(),
    participantEmails: others.length ? others : accountEmail ? [accountEmail] : [],
    lastMessageAt: savedAt,
    unread: false,
    localTitle: null,
    pinnedAt: null,
  };
  const message: Message = {
    id: `${id}:body`,
    conversationID: id,
    from: accountEmail,
    sentAt: savedAt,
    body: compose.body,
    htmlBody: compose.body.includes("<") ? compose.body : undefined,
    recipientEmails: unique([...to, ...cc, ...bcc]),
    bccEmails: bcc.length ? bcc : undefined,
    attachments: compose.attachments ?? [],
  };
  return { conversation, message };
}

/** Put saved new-message drafts back on the mailbox after a sync replaces the list. */
export function overlayComposeDrafts(
  conversations: Conversation[],
  messages: Record<string, Message[]>,
  accountEmail: string,
  skipId: string | null,
): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const drafts = listComposeDrafts().filter((item) => item.id !== skipId);
  if (drafts.length === 0) return { conversations, messages };
  const ids = new Set(drafts.map((item) => item.id));
  const gmailIDs = new Set<string>();
  for (const list of Object.values(messages)) {
    for (const message of list) {
      if (message.gmailMessageID) gmailIDs.add(message.gmailMessageID);
    }
  }
  const nextMessages = { ...messages };
  const nextConversations = conversations.filter((item) => !ids.has(item.id));
  const added: Conversation[] = [];
  for (const draft of drafts) {
    if (draft.gmailMessageID && gmailIDs.has(draft.gmailMessageID)) continue;
    const record = composeDraftRecord(draft.id, draft.compose, accountEmail, draft.savedAt);
    added.push(record.conversation);
    nextMessages[draft.id] = [record.message];
  }
  return { conversations: [...added, ...nextConversations], messages: nextMessages };
}

function unique(emails: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const email of emails) {
    const key = email.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}
