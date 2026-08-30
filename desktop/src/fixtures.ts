import type { Account, Attachment, Conversation, Message, Person } from "./types";

export const IDs = {
  offsite: "11111111-1111-1111-1111-111111111111",
  maya: "22222222-2222-2222-2222-222222222222",
  invoice: "33333333-3333-3333-3333-333333333333",
  standup: "44444444-4444-4444-4444-444444444444",
  linkedin: "55555555-5555-5555-5555-555555555555",
  promo: "66666666-6666-6666-6666-666666666666",
};

export const personal: Account = {
  email: "ryan@z8l.app",
  displayName: "Ryan",
  color: "green",
};

export const maya: Person = {
  name: "Maya Chen",
  email: "maya@northline.co",
  initials: "MC",
  color: "blue",
};

export const jordan: Person = {
  name: "Jordan Lee",
  email: "jordan@northline.co",
  initials: "JL",
  color: "purple",
};

export const priya: Person = {
  name: "Priya Shah",
  email: "priya@northline.co",
  initials: "PS",
  color: "orange",
};

export const billing: Person = {
  name: "Acme Billing",
  email: "billing@acme.com",
  initials: "AB",
  color: "cyan",
};

export const linkedin: Person = {
  name: "LinkedIn",
  email: "updates@linkedin.com",
  initials: "LI",
  color: "blue",
};

export const linear: Person = {
  name: "Linear",
  email: "noreply@linear.app",
  initials: "L",
  color: "purple",
};

export function peopleMap(): Record<string, Person> {
  const people: Person[] = [
    maya,
    jordan,
    priya,
    billing,
    linkedin,
    linear,
    {
      name: personal.displayName,
      email: personal.email,
      initials: "R",
      color: personal.color,
    },
  ];
  return Object.fromEntries(people.map((p) => [p.email, p]));
}

function at(daysAgo: number, hour: number, minute: number): string {
  const day = new Date();
  day.setDate(day.getDate() - daysAgo);
  day.setHours(hour, minute, 0, 0);
  return day.toISOString();
}

function file(id: string, filename: string, byteCount: number, kind: Attachment["kind"] = "file"): Attachment {
  return { id, filename, byteCount, kind };
}

function msg(
  id: string,
  conversationID: string,
  from: string,
  sentAt: string,
  body: string,
  recipientEmails: string[],
  attachments: Attachment[] = [],
): Message {
  return { id, conversationID, from, sentAt, body, recipientEmails, attachments };
}

export function seedPersonal(): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const offsite = offsiteThread();
  const mayaThread = mayaDm();
  const standup = standupThread();
  const social = linkedinThread();
  const updates = linearThread();
  const promotions = promoThread();
  const threads = [offsite, mayaThread, standup, social, updates, promotions];
  return {
    conversations: threads.map((t) => t.conversation),
    messages: Object.fromEntries(threads.map((t) => [t.conversation.id, t.messages])),
  };
}

function offsiteThread() {
  const id = IDs.offsite;
  const messages = [
    msg("o1", id, maya.email, at(1, 11, 2), "Can we lock the offsite to Oct 3–5? The lodge still has space if we confirm today.", [personal.email]),
    msg("o2", id, personal.email, at(1, 11, 18), "Works for me. I’ll check the budget and reply here.", [maya.email]),
    msg(
      "o3",
      id,
      jordan.email,
      at(1, 11, 41),
      "I’m in. Deck from last year is attached — ignore the catering slide, that’s changed.",
      [maya.email, personal.email],
      [file("oa1", "offsite-deck.pdf", 2_400_000)],
    ),
    msg("o4", id, maya.email, at(0, 9, 4), "Thanks. Looping Priya in for catering.", [personal.email, jordan.email, priya.email]),
    msg(
      "o5",
      id,
      priya.email,
      at(0, 9, 22),
      "Got it. Dietary notes in the sheet. Lodge photo for the invite.",
      [maya.email, jordan.email, personal.email],
      [file("oa2", "dietary.xlsx", 84_000), file("oa3", "lodge.jpg", 1_200_000, "image")],
    ),
    msg("o6", id, maya.email, at(0, 14, 14), "Can you actually make Friday? Don’t want to put Jordan on the spot in the thread.", [personal.email]),
    msg("o7", id, personal.email, at(0, 14, 19), "I can do Friday. Keep it between us.", [maya.email]),
    msg("o8", id, maya.email, at(0, 14, 22), "Thanks. I’ll keep the invite as Thu–Fri.", [personal.email]),
    msg("o9", id, jordan.email, at(0, 15, 4), "Priya the lodge photo is perfect. Let’s send invites today.", [maya.email, personal.email, priya.email]),
  ];
  return {
    conversation: conv(id, "Q4 offsite", [maya.email, jordan.email, priya.email, personal.email], messages, true, "primary"),
    messages,
  };
}

function mayaDm() {
  const id = IDs.maya;
  const messages = [
    msg("m1", id, maya.email, at(1, 18, 2), "Running 10 late — grab a table if you get there first?", [personal.email]),
    msg("m2", id, maya.email, at(1, 18, 3), "This is the place.", [personal.email], [file("ma1", "cafe.jpg", 640_000, "image")]),
    msg("m3", id, personal.email, at(1, 18, 5), "On my way, 10 min.", [maya.email]),
  ];
  return {
    conversation: conv(id, "", [maya.email, personal.email], messages, false, "primary"),
    messages,
  };
}

function standupThread() {
  const id = IDs.standup;
  const messages = [
    msg("s1", id, jordan.email, at(0, 9, 58), "Shipping the search polish this afternoon. Anything blocking review?", [personal.email, priya.email]),
    msg("s2", id, priya.email, at(0, 10, 4), "Blocked on the dietary sheet until Maya confirms headcount.", [jordan.email, personal.email]),
    msg("s3", id, personal.email, at(0, 10, 7), "Unblocked — I pinged her in the offsite thread.", [jordan.email, priya.email]),
  ];
  return {
    conversation: conv(id, "Standup", [jordan.email, priya.email, personal.email], messages, true, "primary"),
    messages,
  };
}

function linkedinThread() {
  const id = IDs.linkedin;
  const messages = [
    msg("l1", id, linkedin.email, at(2, 8, 12), "Maya Chen and 3 others viewed your profile this week.", [personal.email]),
  ];
  return {
    conversation: conv(id, "Your profile is getting views", [linkedin.email, personal.email], messages, true, "social"),
    messages,
  };
}

function linearThread() {
  const id = IDs.invoice;
  const messages = [
    msg("u1", id, linear.email, at(3, 7, 40), "Cycles now support WIP limits. You can cap how many issues sit in Started.", [personal.email]),
    msg("u2", id, personal.email, at(3, 9, 15), "Nice — turning this on for the mail team.", [linear.email]),
  ];
  return {
    conversation: conv(id, "WIP limits in cycles", [linear.email, personal.email], messages, false, "updates"),
    messages,
  };
}

function promoThread() {
  const id = IDs.promo;
  const messages = [
    msg("p1", id, billing.email, at(4, 11, 20), "20% off annual if you renew before Friday. Invoice 1842 still open.", [personal.email], [file("pa1", "INV-1842.pdf", 112_000)]),
  ];
  return {
    conversation: conv(id, "Renewal offer", [billing.email, personal.email], messages, false, "promotions"),
    messages,
  };
}

function conv(
  id: string,
  subject: string,
  participantEmails: string[],
  messages: Message[],
  unread: boolean,
  inboxTab: Conversation["inboxTab"],
): Conversation {
  return {
    id,
    accountID: personal.email,
    mailbox: "inbox",
    inboxTab,
    subject,
    participantEmails,
    lastMessageAt: messages.at(-1)?.sentAt ?? new Date().toISOString(),
    unread,
    localTitle: null,
    pinnedAt: null,
  };
}
