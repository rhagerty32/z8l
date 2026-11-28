import type { Account, Attachment, Conversation, Message, Person } from "./types";

export const IDs = {
  offsite: "11111111-1111-1111-1111-111111111111",
  maya: "22222222-2222-2222-2222-222222222222",
  invoice: "33333333-3333-3333-3333-333333333333",
  standup: "44444444-4444-4444-4444-444444444444",
  linkedin: "55555555-5555-5555-5555-555555555555",
  promo: "66666666-6666-6666-6666-666666666666",
  spam: "77777777-7777-7777-7777-777777777777",
  archive: "88888888-8888-8888-8888-888888888888",
  otp: "99999999-9999-9999-9999-999999999999",
  ship: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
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
  title: "Director, Ops",
  company: "Northline",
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

export const googleAuth: Person = {
  name: "Google",
  email: "noreply@accounts.google.com",
  initials: "G",
  color: "blue",
};

export const amazonShip: Person = {
  name: "Amazon",
  email: "shipment-tracking@amazon.com",
  initials: "A",
  color: "orange",
};

export function peopleMap(): Record<string, Person> {
  const people: Person[] = [
    maya,
    jordan,
    priya,
    billing,
    linkedin,
    linear,
    googleAuth,
    amazonShip,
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

/** Solid sample stills — local preview only, not Gmail bytes. */
function previewImageDataUrl(kind: "lodge" | "cafe"): string {
  const lodgeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100" viewBox="0 0 160 100">
  <rect width="160" height="100" fill="#111111"/>
  <path d="M0 72 L48 38 L88 58 L128 28 L160 48 L160 100 L0 100 Z" fill="#1a1a1a"/>
  <path d="M52 44 L80 20 L108 44 L108 76 L52 76 Z" fill="#222018" stroke="#d57878" stroke-width="1.2"/>
  <rect x="64" y="50" width="12" height="10" fill="#d57878" opacity="0.75"/>
  <rect x="84" y="50" width="12" height="10" fill="#d57878" opacity="0.45"/>
  <path d="M68 44 L80 32 L92 44" fill="none" stroke="#d57878" stroke-width="1.2"/>
</svg>`;
  const cafeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100" viewBox="0 0 160 100">
  <rect width="160" height="100" fill="#111111"/>
  <rect x="0" y="62" width="160" height="38" fill="#1a1a1a"/>
  <rect x="28" y="24" width="96" height="52" rx="4" fill="#1c1c1c" stroke="#d57878" stroke-width="1.2"/>
  <rect x="36" y="32" width="28" height="20" fill="#d57878" opacity="0.35"/>
  <rect x="68" y="32" width="28" height="20" fill="#d57878" opacity="0.25"/>
  <rect x="100" y="32" width="16" height="36" fill="#2a2222"/>
  <circle cx="48" cy="78" r="6" fill="#d57878" opacity="0.5"/>
  <circle cx="80" cy="78" r="6" fill="#d57878" opacity="0.35"/>
  <circle cx="112" cy="78" r="6" fill="#d57878" opacity="0.25"/>
</svg>`;
  const raw = kind === "lodge" ? lodgeSvg : cafeSvg;
  return `data:image/svg+xml,${encodeURIComponent(raw)}`;
}

const lodgePhoto = previewImageDataUrl("lodge");
const cafePhoto = previewImageDataUrl("cafe");

function file(
  id: string,
  filename: string,
  byteCount: number,
  kind: Attachment["kind"] = "file",
  extra: Partial<Attachment> = {},
): Attachment {
  return { id, filename, byteCount, kind, ...extra };
}

function msg(
  id: string,
  conversationID: string,
  from: string,
  sentAt: string,
  body: string,
  recipientEmails: string[],
  attachments: Attachment[] = [],
  extra: Partial<Message> = {},
): Message {
  return {
    id,
    conversationID,
    from,
    sentAt,
    body,
    recipientEmails,
    attachments,
    rfcMessageID: extra.rfcMessageID ?? `${id}@z8l.sample`,
    ...extra,
  };
}

export function seedPersonal(): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const offsite = offsiteThread();
  const mayaThread = mayaDm();
  const standup = standupThread();
  const social = linkedinThread();
  const updates = linearThread();
  const promotions = promoThread();
  const otp = otpThread();
  const ship = shipThread();
  const spam = spamThread();
  const archived = archiveThread();
  const threads = [offsite, mayaThread, standup, social, updates, promotions, otp, ship, spam, archived];
  return {
    conversations: threads.map((t) => t.conversation),
    messages: Object.fromEntries(threads.map((t) => [t.conversation.id, t.messages])),
  };
}

function offsiteThread() {
  const id = IDs.offsite;
  const messages = [
    msg("o1", id, maya.email, at(1, 11, 2), "Can we lock the offsite to Oct 3–5? The lodge still has space if we confirm today.", [personal.email]),
    msg(
      "o2",
      id,
      personal.email,
      at(1, 11, 18),
      "Works for me. I’ll check the budget and reply here.",
      [maya.email],
      [],
      {
        quotedBody:
          "On Fri, Maya wrote:\n> Can we lock the offsite to Oct 3–5? The lodge still has space if we confirm today.",
      },
    ),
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
      [
        file("oa2", "dietary.xlsx", 84_000),
        file("oa3", "lodge.jpg", 1_200_000, "image", { dataURL: lodgePhoto }),
      ],
    ),
    msg("o6", id, maya.email, at(0, 14, 14), "Can you actually make Friday? Don’t want to put Jordan on the spot in the thread.", [personal.email], [], { unread: true }),
    msg("o7", id, personal.email, at(0, 14, 19), "I can do Friday. Keep it between us.", [maya.email]),
    msg("o8", id, maya.email, at(0, 14, 22), "Thanks. I’ll keep the invite as Thu–Fri.", [personal.email], [], { unread: true }),
    msg("o9", id, jordan.email, at(0, 15, 4), "Priya the lodge photo is perfect. Let’s send invites today.", [maya.email, personal.email, priya.email], [], { unread: true }),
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
    msg("m1b", id, maya.email, at(1, 18, 3), "Place is packed. I put our name in.", [personal.email]),
    msg("m1c", id, maya.email, at(1, 18, 4), "They said 15. I’ll text if it slips.", [personal.email]),
    msg(
      "m1d",
      id,
      maya.email,
      at(1, 18, 5),
      "We’re seated in the back. Ask for Chen.\n\n-- \nMaya Chen\nDirector, Ops",
      [personal.email],
      [],
      {
        quotedBody: "On Fri, Ryan wrote:\n> Grab a table if you get there first?",
        signatureBody: "Maya Chen\nDirector, Ops",
      },
    ),
    msg(
      "m2",
      id,
      maya.email,
      at(1, 18, 6),
      "This is the place.",
      [personal.email],
      [file("ma1", "cafe.jpg", 640_000, "image")],
      {
        htmlBody: `<p>This is the place.</p><img src="${cafePhoto}" alt="cafe.jpg" />`,
      },
    ),
    msg("m3", id, personal.email, at(1, 18, 8), "On my way, 10 min.", [maya.email]),
  ];
  return {
    conversation: conv(id, "", [maya.email, personal.email], messages, false, "primary"),
    messages,
  };
}

function standupThread() {
  const id = IDs.standup;
  const messages = [
    msg("s1", id, jordan.email, at(0, 9, 58), "Shipping the search polish this afternoon. Anything blocking review?", [personal.email, priya.email], [], { unread: true }),
    msg("s2", id, priya.email, at(0, 10, 4), "Blocked on the dietary sheet until Maya confirms headcount.", [jordan.email, personal.email], [], { unread: true }),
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
    msg("p1", id, billing.email, at(4, 11, 20), "20% off annual if you renew before Friday. Invoice 1842 still open. Unsubscribe anytime.", [personal.email], [file("pa1", "INV-1842.pdf", 112_000)], {
      unsubscribe: { oneClick: true, https: "https://acme.example.com/unsubscribe/sample" },
    }),
  ];
  return {
    conversation: conv(id, "Renewal offer", [billing.email, personal.email], messages, false, "promotions"),
    messages,
  };
}

function otpThread() {
  const id = IDs.otp;
  const messages = [
    msg(
      "otp1",
      id,
      googleAuth.email,
      at(0, 16, 12),
      "Your verification code is 482911. It expires in 10 minutes. Don’t share this code.",
      [personal.email],
    ),
  ];
  return {
    conversation: conv(id, "Your Google verification code", [googleAuth.email, personal.email], messages, true, "updates"),
    messages,
  };
}

function shipThread() {
  const id = IDs.ship;
  const messages = [
    msg(
      "sh1",
      id,
      amazonShip.email,
      at(0, 8, 40),
      "Your order confirmation for $64.20 is on the way. Tracking number 1Z999AA10123456784. Delivery Thursday by 8:00 PM.",
      [personal.email],
      [file("sh-rec", "receipt.pdf", 86_000)],
      {
        htmlBody: `<table role="presentation" width="600" cellpadding="0" cellspacing="0" bgcolor="#f3f2ee" style="width:600px;background:#f3f2ee">
  <tr>
    <td align="center" style="padding:24px 12px">
      <table role="presentation" width="520" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:520px;background:#ffffff">
        <tr>
          <td bgcolor="#111111" align="left" style="padding:18px 24px;background:#111111;color:#fff;font:650 13px/1.2 sans-serif;letter-spacing:0.08em">AMAZON</td>
        </tr>
        <tr>
          <td style="padding:28px 24px 12px;font:650 22px/1.25 -apple-system,sans-serif;color:#111">Your package is out for delivery</td>
        </tr>
        <tr>
          <td style="padding:0 24px 20px;font:400 14px/1.5 -apple-system,sans-serif;color:#333">
            Order number 112-4829110-3344. Invoice #1842 for $64.20. Tracking 1Z999AA10123456784. Delivery Thursday by 8:00 PM.
          </td>
        </tr>
        <tr>
          <td style="padding:0 24px 28px;font:400 13px/1.5 -apple-system,sans-serif;color:#555">
            <a href="https://www.amazon.com">View your receipt</a>
            · Unsubscribe
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
<img src="https://example.com/spacer.gif" width="1" height="1" alt="" />`,
      },
    ),
  ];
  return {
    conversation: conv(id, "Your package is out for delivery", [amazonShip.email, personal.email], messages, true, "updates"),
    messages,
  };
}

function spamThread() {
  const id = IDs.spam;
  const messages = [
    msg("sp1", id, billing.email, at(5, 16, 8), "Claim your prize — confirm your password at this link.", [personal.email]),
  ];
  return {
    conversation: conv(id, "Urgent account notice", [billing.email, personal.email], messages, true, null, "spam"),
    messages,
  };
}

function archiveThread() {
  const id = IDs.archive;
  const messages = [
    msg("ar1", id, jordan.email, at(12, 10, 20), "Parking notes from last quarter are in the shared folder.", [personal.email]),
    msg("ar2", id, personal.email, at(12, 10, 44), "Got it — filing this away.", [jordan.email]),
  ];
  return {
    conversation: conv(id, "Q1 parking notes", [jordan.email, personal.email], messages, false, null, "archive"),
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
  mailbox: Conversation["mailbox"] = "inbox",
): Conversation {
  return {
    id,
    accountID: personal.email,
    mailbox,
    inboxTab,
    subject,
    participantEmails,
    lastMessageAt: messages.at(-1)?.sentAt ?? new Date().toISOString(),
    unread,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: sampleThreadID(id),
  };
}

/** A stable 16-hex-digit stand-in for a Gmail thread id, so the sample mailbox can show copy-link actions. */
function sampleThreadID(id: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < id.length; i += 1) {
    a = Math.imul(a ^ id.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b + id.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}
