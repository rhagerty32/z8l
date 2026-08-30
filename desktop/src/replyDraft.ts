import { editorPlainText } from "./editorSettings";
import { givenNameFrom } from "./person";
import type { Message, Person } from "./types";

export type SuggestedEmailReply = {
  kind: string;
  body: string;
  signOff: string;
};

function clamp(value: string, limit: number) {
  if (value.length <= limit) return value;
  return `${value.slice(0, limit - 1)}…`;
}

function htmlToText(html: string) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function visibleBody(message: Message, limit: number) {
  const source = message.htmlBody ?? message.body;
  const text = htmlToText(source) || editorPlainText(source);
  return clamp(text.trim(), limit);
}

function displayName(email: string, mine: boolean, people: Record<string, Person>) {
  if (mine) return "Me";
  const person = people[email.toLowerCase()];
  if (person?.name && !person.name.includes("@")) return person.name;
  return email;
}

function selfLabel(selfEmails: Set<string>, people: Record<string, Person>) {
  const email = [...selfEmails][0];
  if (!email) return "Me";
  const name = people[email.toLowerCase()]?.name;
  return name && name.length ? name : email;
}

function allowedNames(messages: Message[], people: Record<string, Person>, selfKeys: Set<string>) {
  const seen = new Set<string>();
  const names: string[] = [];
  const add = (email: string) => {
    const key = email.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(displayName(email, selfKeys.has(key), people));
  };
  for (const message of messages) {
    add(message.from);
    for (const recipient of message.recipientEmails) add(recipient);
  }
  return names;
}

function isBriefThanks(text: string) {
  const t = text.trim();
  if (!t || t.length >= 220) return false;
  const folded = t.toLowerCase();
  return ["thank", "thanks", "thx", "appreciate", "great update", "sounds good", "got it"].some(
    (marker) => folded.includes(marker),
  );
}

function transcript(messages: Message[], people: Record<string, Person>, selfEmails: Set<string>) {
  const selfKeys = new Set([...selfEmails].map((email) => email.toLowerCase()));
  const count = messages.length;
  if (!count) return "";
  const blocks: string[] = [];
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!;
    const fromEnd = count - 1 - index;
    const cap = fromEnd === 0 ? 2400 : fromEnd <= 2 ? 1400 : fromEnd <= 5 ? 700 : 320;
    const email = message.from;
    const mine = selfKeys.has(email.toLowerCase());
    const name = displayName(email, mine, people);
    const body = visibleBody(message, cap);
    if (!body) continue;
    blocks.push(`[${index + 1}/${count}] ${name}: ${body}`);
  }
  if (!blocks.length) return "";
  let remaining = 8800;
  const kept: (string | null)[] = Array(blocks.length).fill(null);
  for (let index = blocks.length - 1; index >= 0; index--) {
    const full = blocks[index]!;
    if (full.length + 2 <= remaining) {
      kept[index] = full;
      remaining -= full.length + 2;
      continue;
    }
    const room = remaining - 2;
    if (room <= 80) continue;
    kept[index] = clamp(full, room);
    remaining = 0;
  }
  return kept.filter(Boolean).join("\n\n");
}

export function buildDraftPrompt(input: {
  subject: string;
  messages: Message[];
  people: Record<string, Person>;
  selfEmails: Set<string>;
  notes: string;
}): { prompt: string; addressAs: string; lastWasThanks: boolean } | null {
  const selfKeys = new Set([...input.selfEmails].map((email) => email.toLowerCase()));
  const lastInbound = [...input.messages].reverse().find((message) => !selfKeys.has(message.from.toLowerCase()));
  if (!lastInbound) return null;
  const person = input.people[lastInbound.from.toLowerCase()];
  const addressAs = person ? givenNameFrom(person.name) : givenNameFrom(displayName(lastInbound.from, false, input.people));
  const lastBody = visibleBody(lastInbound, 2400);
  const thanks = isBriefThanks(lastBody);
  const thread = transcript(input.messages, input.people, input.selfEmails);
  if (!thread) return null;
  const noteText = editorPlainText(input.notes).trim();
  const prompt = `You are ${selfLabel(input.selfEmails, input.people)}. Write the NEXT message in this email thread.

Address the reply to ${addressAs} only. Greeting will be added by the app — do not include it.
Allowed names (do not mention anyone else): ${allowedNames(input.messages, input.people, selfKeys).join(", ")}.

Last inbound message, from ${addressAs} <${lastInbound.from}>:
${lastBody || "(empty)"}

${thanks ? "That message is a short thank-you. The next message should be a brief, warm acknowledgment (one or two sentences). Do not recap the whole thread. Do not make a list." : "Decide what the next message is: answer a question, confirm you'll do something, or continue the conversation. Match their length."}

Subject: ${input.subject.trim() || "(no subject)"}

Earlier thread for context (quotes stripped):
${thread}
${noteText ? `\nUser notes to follow:\n${clamp(noteText, 1200)}\n` : ""}`;
  return { prompt, addressAs, lastWasThanks: thanks };
}

function clean(raw: string) {
  let text = raw.trim();
  if (text.startsWith("```")) {
    const lines = text.split("\n");
    let inner = lines.slice(1);
    if (inner.at(-1)?.startsWith("```")) inner = inner.slice(0, -1);
    text = inner.join("\n").trim();
  }
  text = text.replace(/\*\*(.+?)\*\*/g, "$1");
  while (text.includes("\n\n\n")) text = text.replace("\n\n\n", "\n\n");
  return text.trim();
}

function stripLeadingGreeting(text: string) {
  const lines = text.split("\n");
  const first = lines[0]?.trim().toLowerCase() ?? "";
  const isGreeting =
    first.startsWith("hi ") ||
    first.startsWith("hey ") ||
    first.startsWith("hello ") ||
    first === "hi" ||
    first === "hey" ||
    first.startsWith("hi,");
  if (!isGreeting) return text.trim();
  lines.shift();
  while (lines[0]?.trim() === "") lines.shift();
  return lines.join("\n").trim();
}

function firstParagraph(text: string) {
  const parts = text
    .split("\n\n")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts[0] ?? text;
}

function stripBulletDump(text: string) {
  const lines = text.split("\n");
  const bullets = lines.filter((line) => {
    const t = line.trim();
    return t.startsWith("-") || t.startsWith("•") || /^\d+\.\s/.test(t);
  });
  if (bullets.length < 2) return text;
  const kept = lines.filter((line) => {
    const t = line.trim();
    return !t.startsWith("-") && !t.startsWith("•") && !/^\d+\.\s/.test(t);
  });
  const joined = kept.join("\n").trim();
  return joined || text;
}

function wrapReply(text: string) {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const paragraphs = normalized
    .split("\n\n")
    .map((part) => part.trim())
    .filter(Boolean);
  const chunks = paragraphs.length ? paragraphs : [normalized.trim()];
  const inner = chunks
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) =>
          line
            .trim()
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;"),
        )
        .join("<br>"),
    )
    .join("<br><br>");
  return `<div dir="ltr">${inner}</div>`;
}

export function assembleReply(
  reply: SuggestedEmailReply,
  addressAs: string,
  lastWasThanks: boolean,
): string {
  let body = clean(reply.body);
  body = stripBulletDump(body);
  if (lastWasThanks || reply.kind === "thanks") body = firstParagraph(body);
  body = stripLeadingGreeting(body);
  let signOff = (clean(reply.signOff).split("\n")[0] ?? "").replace(/,/g, "");
  if (signOff.toLowerCase().includes("best") && signOff.toLowerCase().includes("thank")) {
    signOff = "Thanks";
  }
  if (signOff.length > 28) signOff = lastWasThanks ? "Thanks" : signOff.slice(0, 28);
  if (addressAs) body = `Hi ${addressAs},\n\n${body}`;
  if (signOff && !body.toLowerCase().includes(signOff.toLowerCase())) {
    body += `\n\n${signOff}`;
  }
  return wrapReply(body.trim());
}

export function previewFromHTML(html: string) {
  return htmlToText(html).trim();
}
