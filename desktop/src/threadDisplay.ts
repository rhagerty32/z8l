import type { Message } from "./types";
import type { TimelineItem } from "./timeline";

export type ThreadRunStyle = "spine" | "envelope" | "digest";
export type ThreadQuoteStyle = "peek" | "chips" | "none";
export type ThreadDensity = "comfortable" | "compact";
export type RunRole = "solo" | "first" | "middle" | "last";

export const THREAD_RUN_STYLES: { id: ThreadRunStyle; title: string; detail: string }[] = [
  { id: "spine", title: "Spine", detail: "Time on every message, a rail for follow-ups." },
  { id: "envelope", title: "Envelope", detail: "One well with dividers between sends." },
  { id: "digest", title: "Digest", detail: "Collapse same-sender bursts to a header." },
];

export const THREAD_QUOTE_STYLES: { id: ThreadQuoteStyle; title: string; detail: string }[] = [
  { id: "chips", title: "Chips", detail: "Quoted and signature as pills." },
  { id: "peek", title: "Peek", detail: "First quoted line plus a count." },
  { id: "none", title: "None", detail: "Hidden in the bubble. Click avatar or name for their card." },
];

export const THREAD_DENSITIES: { id: ThreadDensity; title: string }[] = [
  { id: "compact", title: "Compact" },
  { id: "comfortable", title: "Comfortable" },
];

export const DIGEST_MIN_AUTO = 5;
export const DIGEST_MIN_ALWAYS = 2;

export function digestMinCount(runStyle: ThreadRunStyle, autoDigest: boolean): number {
  if (runStyle === "digest") return DIGEST_MIN_ALWAYS;
  if (autoDigest) return DIGEST_MIN_AUTO;
  return Number.POSITIVE_INFINITY;
}

export type TimelineMessageItem = Extract<TimelineItem, { kind: "message" }> & { runRole: RunRole };

export type SenderDigestItem = {
  kind: "senderDigest";
  id: string;
  from: string;
  messages: Message[];
  runRoles: RunRole[];
};

export type PresentedItem = TimelineItem | SenderDigestItem | TimelineMessageItem;

export function presentTimeline(items: TimelineItem[], minDigest: number): PresentedItem[] {
  return applySenderDigest(annotateRunRoles(items), minDigest);
}

export function digestContaining(messageID: string, items: PresentedItem[]): SenderDigestItem | null {
  for (const item of items) {
    if (item.kind !== "senderDigest") continue;
    if (item.messages.some((message) => message.id === messageID)) return item;
  }
  return null;
}

export function latestSenderSignature(messages: Message[], email: string): string {
  const key = email.trim().toLowerCase();
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.from.toLowerCase() !== key) continue;
    const { signature } = splitSignature(message.body, message.signatureBody);
    if (signature) return signature;
  }
  return "";
}

export function quoteMeta(quoted: string): { lines: number; peek: string } {
  const trimmed = quoted.trim();
  if (!trimmed) return { lines: 0, peek: "" };
  const lines = trimmed.split(/\n/).filter((line) => line.trim());
  const peek = (lines[0] ?? trimmed).replace(/^>\s?/, "").trim();
  return { lines: Math.max(lines.length, 1), peek };
}

export function splitSignature(
  visible: string,
  stored?: string,
  taught?: string,
): { body: string; signature: string } {
  const storedTrim = stored?.trim() ?? "";
  if (storedTrim) {
    return {
      body: stripSuffix(visible, storedTrim),
      signature: storedTrim,
    };
  }
  const peeled = peelPlainSignature(visible);
  if (peeled.signature) return peeled;
  const taughtTrim = taught?.trim() ?? "";
  if (taughtTrim.length >= 12 && visible.includes(taughtTrim)) {
    return { body: stripSuffix(visible, taughtTrim), signature: taughtTrim };
  }
  return { body: visible.trim(), signature: "" };
}

export function peelHtmlSignature(html: string): { visible: string; signature: string } {
  const markers = [
    "z8l-signature",
    "gmail_signature",
    "moz-signature",
    "apple-mail-signature",
    'id="Signature"',
    "id='Signature'",
  ];
  let earliest = -1;
  for (const marker of markers) {
    const idx = html.toLowerCase().indexOf(marker.toLowerCase());
    if (idx < 0) continue;
    const start = tagStartBefore(html, idx);
    if (earliest < 0 || start < earliest) earliest = start;
  }
  if (earliest < 0) return { visible: html, signature: "" };
  const visible = html.slice(0, earliest);
  const signature = html.slice(earliest);
  if (visible.replace(/<[^>]+>/g, "").trim().length < 8 && !/z8l-signature/i.test(signature)) {
    return { visible: html, signature: "" };
  }
  return { visible, signature };
}

export function peelPlainSignature(text: string): { body: string; signature: string } {
  const lines = text.split("\n");
  let sig = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] === "-- " || lines[i] === "--") {
      sig = i;
      break;
    }
  }
  if (sig <= 0 || sig < (lines.length * 2) / 3) {
    return { body: text.trim(), signature: "" };
  }
  const body = lines.slice(0, sig).join("\n").trim();
  const signature = lines.slice(sig + 1).join("\n").trim();
  if (body.length < 8) return { body: text.trim(), signature: "" };
  return { body, signature };
}

function annotateRunRoles(items: TimelineItem[]): Array<TimelineItem | TimelineMessageItem> {
  const roles = new Map<string, RunRole>();
  let start = 0;
  while (start < items.length) {
    const item = items[start];
    if (item?.kind !== "message") {
      start += 1;
      continue;
    }
    let end = start + 1;
    const from = item.message.from.toLowerCase();
    while (end < items.length) {
      const next = items[end];
      if (next?.kind !== "message" || next.message.from.toLowerCase() !== from) break;
      end += 1;
    }
    const count = end - start;
    for (let i = start; i < end; i++) {
      const current = items[i];
      if (current?.kind !== "message") continue;
      const offset = i - start;
      const role: RunRole =
        count === 1 ? "solo" : offset === 0 ? "first" : offset === count - 1 ? "last" : "middle";
      roles.set(current.id, role);
    }
    start = end;
  }
  return items.map((item) => {
    if (item.kind !== "message") return item;
    return { ...item, runRole: roles.get(item.id) ?? "solo" };
  });
}

function applySenderDigest(
  items: Array<TimelineItem | TimelineMessageItem>,
  minCount: number,
): PresentedItem[] {
  if (!Number.isFinite(minCount) || minCount < 2) {
    return items as PresentedItem[];
  }
  const result: PresentedItem[] = [];
  let index = 0;
  while (index < items.length) {
    const item = items[index];
    if (!item || item.kind !== "message") {
      if (item) result.push(item as PresentedItem);
      index += 1;
      continue;
    }
    let end = index + 1;
    const from = item.message.from.toLowerCase();
    while (end < items.length) {
      const next = items[end];
      if (next?.kind !== "message" || next.message.from.toLowerCase() !== from) break;
      end += 1;
    }
    const slice = items.slice(index, end) as TimelineMessageItem[];
    if (slice.length >= minCount) {
      result.push({
        kind: "senderDigest",
        id: `digest-${item.message.id}`,
        from: item.message.from,
        messages: slice.map((entry) => entry.message),
        runRoles: slice.map((entry) => entry.runRole ?? "solo"),
      });
    } else {
      result.push(...(slice as PresentedItem[]));
    }
    index = end;
  }
  return result;
}

function stripSuffix(text: string, suffix: string): string {
  const trimmed = text.trim();
  const needle = suffix.trim();
  const idx = trimmed.toLowerCase().lastIndexOf(needle.toLowerCase());
  if (idx < 0) return trimmed;
  return trimmed.slice(0, idx).trim();
}

function tagStartBefore(html: string, index: number): number {
  const slice = html.slice(0, index);
  const open = slice.lastIndexOf("<");
  return open >= 0 ? open : index;
}
