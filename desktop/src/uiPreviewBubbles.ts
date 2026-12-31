/**
 * Message-bubble fixtures for UI preview only (`?bubbles=1`): a short Dean/Ryan
 * exchange with grouped runs and one long flat letter. `bubblesPreview()` is
 * false in a normal build, so the one dynamic
 * import of this file is dropped.
 */
import type { Bootstrap } from "./desktopApi.ts";
import type { Conversation, Message, Person } from "./types.ts";

const ME = "ryan@spotparking.com";
const DEAN = "dean@spotparking.com";
export const BUBBLES_PREVIEW_THREAD_ID = "pv-bubbles-dean";

function minutesAgo(minutes: number): string {
  // Anchor to a minute boundary so grouped bursts share a clock minute.
  const base = Math.floor(Date.now() / 60_000) * 60_000;
  return new Date(base - minutes * 60_000).toISOString();
}

const people: Record<string, Person> = {
  [ME]: { name: "Ryan Hagerty", email: ME, initials: "RH", color: "green" },
  [DEAN]: { name: "Dean Smith", email: DEAN, initials: "DS", color: "blue" },
};

type Seed = { from: string; at: number; body: string };

const SEEDS: Seed[] = [
  {
    from: DEAN,
    at: 42,
    body: "Pushed the label fix. Can you sanity-check the thread list on your build?",
  },
  { from: DEAN, at: 41.7, body: "Especially the unread counts after archiving." },
  { from: ME, at: 38, body: "On it — checking now." },
  { from: ME, at: 37.7, body: "Counts look right. Ship it." },
  {
    from: DEAN,
    at: 24,
    body: "One longer note so the flat letter shape stays honest: messages read like email, with the avatar and meta line carrying the structure and a hairline between senders. That keeps the pane calm at wide widths, leaves rich mail cards room to be cards, and keeps short back-and-forth in the same reading column as everything else.",
  },
  { from: ME, at: 9, body: "Perfect — merging after CI." },
];

export function bubblesPreviewSnapshot(): Bootstrap {
  const messages: Message[] = SEEDS.map((seed, index) => ({
    id: `${BUBBLES_PREVIEW_THREAD_ID}-m${index + 1}`,
    conversationID: BUBBLES_PREVIEW_THREAD_ID,
    from: seed.from,
    fromName: people[seed.from]!.name,
    sentAt: minutesAgo(seed.at),
    body: seed.body,
    recipientEmails: [seed.from === ME ? DEAN : ME],
    attachments: [],
    gmailMessageID: `g-bubbles-${index + 1}`,
    rfcMessageID: `pv-bubbles-${index + 1}@z8l.preview`,
  }));
  const conversation: Conversation = {
    id: BUBBLES_PREVIEW_THREAD_ID,
    accountID: ME,
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Label fix + thread list check",
    participantEmails: [DEAN, ME],
    lastMessageAt: minutesAgo(9),
    unread: false,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: "t-pv-bubbles-dean",
    preview: SEEDS.at(-1)!.body,
    messageCount: messages.length,
    attachmentCount: 0,
    lastFrom: ME,
  };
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
    conversations: [conversation],
    messages: { [BUBBLES_PREVIEW_THREAD_ID]: messages },
    gmailLabels: [],
    seq: 1,
  } as Bootstrap;
}
