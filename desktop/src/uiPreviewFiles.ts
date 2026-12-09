/**
 * A small mailbox with files on it, for UI preview only (`?files=1`). The focus guard and the screenshot
 * tour use it to reach the Files section of the command bar and the filter in a thread's Files view.
 * Nothing here ships: `filesPreview()` is false in a normal build, so the one dynamic import of this
 * file is dropped with it.
 */
import type { Bootstrap } from "./desktopApi.ts";
import type { Attachment, Conversation, Message, Person } from "./types.ts";

const ME = "jordan@ellisdesign.co";

/** A one-page PDF with a title and a few lines, small enough to inline. */
function pdf(title: string, lines: string[]): string {
  const text = [`BT /F1 20 Tf 54 740 Td (${title}) Tj ET`, ...lines.map((line, i) => `BT /F1 11 Tf 54 ${700 - i * 18} Td (${line}) Tj ET`)].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return `data:application/pdf;base64,${btoa(out)}`;
}

/** A flat picture, so an image thumbnail has something to show. */
function art(a: string, b: string, shape: "circle" | "bars"): string {
  const mark =
    shape === "circle"
      ? `<circle cx="160" cy="120" r="64" fill="${b}"/>`
      : `<rect x="40" y="150" width="40" height="70" fill="${b}"/><rect x="100" y="110" width="40" height="110" fill="${b}"/><rect x="160" y="70" width="40" height="150" fill="${b}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="${a}"/>${mark}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

let nextFile = 0;
function file(filename: string, byteCount: number, extra: Partial<Attachment> = {}): Attachment {
  nextFile += 1;
  return { id: `pv-f${nextFile}`, filename, byteCount, kind: /\.(png|jpe?g)$/i.test(filename) ? "image" : "file", ...extra };
}

const person = (name: string, email: string, color: Person["color"], company?: string): Person => ({
  name,
  email,
  initials: name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2),
  color,
  ...(company ? { company } : {}),
});

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

export function filesPreviewSnapshot(): Bootstrap {
  const people: Record<string, Person> = {
    [ME]: person("Jordan Ellis", ME, "green"),
    "maya@northline.co": person("Maya Chen", "maya@northline.co", "purple", "Northline Studio"),
    "kara@canyonrow.com": person("Kara Whitfield", "kara@canyonrow.com", "orange", "Canyon Row"),
    "billing@fieldwork.io": person("Fieldwork Billing", "billing@fieldwork.io", "blue"),
  };
  const conversations: Conversation[] = [];
  const messages: Record<string, Message[]> = {};
  const add = (id: string, subject: string, from: string, when: string, files: Attachment[], unread = false) => {
    conversations.push({
      id,
      accountID: ME,
      mailbox: "inbox",
      inboxTab: "primary",
      subject,
      participantEmails: [ME, from === ME ? "maya@northline.co" : from],
      lastMessageAt: when,
      unread,
      localTitle: null,
      pinnedAt: null,
      gmailThreadID: `t-${id}`,
    });
    messages[id] = [
      {
        id: `${id}-m1`,
        conversationID: id,
        from,
        sentAt: when,
        body: "Files attached.",
        recipientEmails: from === ME ? ["maya@northline.co"] : [ME],
        attachments: files.map((f) => ({ ...f, gmailMessageID: `g-${id}-m1` })),
        gmailMessageID: `g-${id}-m1`,
      },
    ];
  };
  // The first thread holds eleven files, so its Files view shows the filter.
  add("pv-c1", "Northline: final logo files", "maya@northline.co", daysAgo(0.2), [
    file("Northline-Logo-Primary.png", 84_000, { dataURL: art("#efe9dc", "#3d7a59", "circle") }),
    file("Northline-Logo-Mono.png", 61_000, { dataURL: art("#ffffff", "#1f2124", "circle") }),
    file("Northline-Wordmark.png", 48_000, { dataURL: art("#1f2124", "#f4f2ed", "bars") }),
    file("Northline-Brand-Guidelines.pdf", 1_240_000, { dataURL: pdf("Northline brand guidelines", ["Logo, colour, type and spacing.", "Version 3, final."]) }),
    file("Northline-Logo-Final.zip", 9_400_000),
    file("Logo-usage-rules.docx", 38_000),
    file("Typeface-licence.pdf", 212_000, { dataURL: pdf("Typeface licence", ["Desktop and web licence for Northline."]) }),
    file("Colour-palette.xlsx", 22_000),
    file("Social-avatars.zip", 3_100_000),
    file("Letterhead.docx", 41_000),
    file("Business-card.pdf", 150_000, { dataURL: pdf("Business card", ["Front and back, bleed included."]) }),
  ]);
  add("pv-c2", "Invoice 1042 is ready", "billing@fieldwork.io", daysAgo(2), [
    file("Fieldwork-Invoice-1042.pdf", 212_000, { dataURL: pdf("Invoice 1042", ["Fieldwork, November services.", "Total due: $4,200.00"]) }),
  ], true);
  add("pv-c3", "Northline brand refresh: SOW v3", "maya@northline.co", daysAgo(5), [
    file("Northline-SOW-v3.pdf", 480_000, { dataURL: pdf("Statement of work, v3", ["Brand refresh for Northline Studio."]) }),
    file("Moodboard.png", 120_000, { dataURL: art("#dfe7e1", "#8dbe9f", "bars") }),
    file("Northline-Invoice-INV-2026-118.pdf", 186_000, { dataURL: pdf("Invoice INV-2026-118", ["Northline brand refresh, deposit."]) }),
  ]);
  add("pv-c4", "Contractor paperwork for 2026", ME, daysAgo(12), [
    file("W-9-Ellis-Design.pdf", 98_000, { dataURL: pdf("Form W-9", ["Ellis Design, sole proprietor."]) }),
    file("Invoices-Q4-2026.xlsx", 52_000),
    file("1099-NEC-summary-2026.csv", 4_000),
  ]);
  add("pv-c5", "Your 2025 lease, signed", "kara@canyonrow.com", "2024-12-09T15:02:00-07:00", [
    file("Lease-2025-Unit-4B-signed.pdf", 411_000, { dataURL: pdf("Residential lease 2025", ["Unit 4B, Canyon Row."]) }),
  ]);
  add("pv-c6", "Calendar: kickoff", "maya@northline.co", daysAgo(20), [
    file("invite.ics", 1_200, { mimeType: "text/calendar" }),
  ]);
  return {
    uiPreview: true,
    oauthConfigured: true,
    scheduleConfigured: false,
    electron: true,
    google: { email: ME, displayName: "Jordan Ellis" },
    signingIn: false,
    authError: null,
    syncFraction: 1,
    syncLabel: "",
    firstSync: false,
    accountUnread: null,
    labelCounts: null,
    account: { email: ME, displayName: "Jordan Ellis", color: "green" },
    people,
    conversations,
    messages,
    gmailLabels: [],
    seq: 1,
  };
}
