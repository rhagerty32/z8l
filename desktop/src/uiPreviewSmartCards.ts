/**
 * Smart card fixtures for UI preview (`?smartcards=gallery|github|bill|bill-fallback|flight`).
 */
import type { Bootstrap } from "./desktopApi.ts";
import type { Conversation, Message, Person } from "./types.ts";
import { SMART_CARD_GALLERY } from "./smartCards/gallerySpec.ts";
import { smartCardFromGallery } from "./smartCards/mapSpecTexts.ts";

const ME = "ryan.hagerty@gmail.com";

function galleryCard(id: string) {
  const entry = SMART_CARD_GALLERY.find((e) => e.id === id);
  if (!entry) throw new Error(`Missing gallery id ${id}`);
  return smartCardFromGallery(entry);
}

function person(name: string, email: string, initials: string): Person {
  return { name, email, initials, color: "green" };
}

function thread(
  id: string,
  subject: string,
  from: string,
  fromName: string,
  cardId: string,
): { conversation: Conversation; message: Message; person: Person } {
  const conversationID = `sc-preview-${id}`;
  const sentAt = new Date().toISOString();
  const smartCard = galleryCard(cardId);
  const message: Message = {
    id: `sc-msg-${id}`,
    conversationID,
    from,
    fromName,
    sentAt,
    body: "Original vendor email body (hidden when the card covers it).",
    recipientEmails: [ME],
    attachments: [],
    smartCard,
  };
  const conversation: Conversation = {
    id: conversationID,
    accountID: ME,
    mailbox: "inbox",
    inboxTab: "primary",
    subject,
    participantEmails: [from, ME],
    lastMessageAt: sentAt,
    unread: false,
    localTitle: null,
    pinnedAt: null,
    userLabelIDs: [],
    gmailThreadID: `sc-${id}`,
    preview: subject,
    messageCount: 1,
    attachmentCount: 0,
    lastFrom: from,
  };
  return { conversation, message, person: person(fromName, from, fromName.slice(0, 2).toUpperCase()) };
}

function pack(row: ReturnType<typeof thread>): Bootstrap {
  const people: Record<string, Person> = { [row.person.email]: row.person };
  return {
    uiPreview: true,
    oauthConfigured: true,
    scheduleConfigured: false,
    electron: true,
    google: { email: ME, displayName: "Ryan Hagerty" },
    signingIn: false,
    authError: null,
    syncFraction: 1,
    syncLabel: "",
    firstSync: false,
    accountUnread: null,
    labelCounts: null,
    account: { email: ME, displayName: "Ryan Hagerty", color: "green" },
    people,
    conversations: [row.conversation],
    messages: { [row.conversation.id]: [row.message] },
    gmailLabels: [],
    focusConversationID: row.conversation.id,
    seq: 1,
  } as Bootstrap;
}

export function smartCardsPreviewSnapshot(mode: string): Bootstrap | null {
  if (mode === "github") {
    return pack(
      thread(
        "github",
        "Add citation schedule sync endpoint",
        "notifications@github.com",
        "Dean Smith via GitHub",
        "github:review-requested:light",
      ),
    );
  }
  if (mode === "bill") {
    return pack(
      thread(
        "bill",
        "Your December statement is ready",
        "billing@frontrangewater.org",
        "Front Range Water",
        "bill:due:light",
      ),
    );
  }
  if (mode === "bill-fallback") {
    return pack(
      thread(
        "bill-fb",
        "Your December statement is ready",
        "billing@frontrangewater.org",
        "Front Range Water",
        "bill:low-confidence:light",
      ),
    );
  }
  if (mode === "flight") {
    return pack(
      thread(
        "flight",
        "Check in now for your flight to San Francisco",
        "united@united.com",
        "United Airlines",
        "flight:check-in-open:dark",
      ),
    );
  }
  return null;
}

export function smartCardsPreviewOpen(mode: string): string | null {
  if (mode === "github") return "sc-preview-github";
  if (mode === "bill" || mode === "bill-fallback") return mode === "bill" ? "sc-preview-bill" : "sc-preview-bill-fb";
  if (mode === "flight") return "sc-preview-flight";
  return null;
}