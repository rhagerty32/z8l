/** Pure Jev ranking, excerpt, and cache identity. No I/O. */

export type JevKeySource = "settings" | "typesafe" | "jev";

/** Drop blank and placeholder values. Never logs the secret. */
export function usableSecret(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  if (trimmed.includes("YOUR_CLIENT_ID") || trimmed.includes("YOUR_SLACK") || trimmed.includes("REPLACE")) return null;
  return trimmed;
}

/**
 * Key lookup for Jev. Order is fixed:
 * 1. in-app Settings secret store
 * 2. process.env.TYPESAFE_API_KEY
 * 3. process.env.JEV_API_KEY
 */
export function resolveJevApiKey(input: {
  settings?: string | null;
  typesafeApiKey?: string | null;
  jevApiKey?: string | null;
}): { key: string | null; source: JevKeySource | null } {
  const settings = usableSecret(input.settings);
  if (settings) return { key: settings, source: "settings" };
  const typesafe = usableSecret(input.typesafeApiKey);
  if (typesafe) return { key: typesafe, source: "typesafe" };
  const jev = usableSecret(input.jevApiKey);
  if (jev) return { key: jev, source: "jev" };
  return { key: null, source: null };
}

export const JEV_MODEL = "jev-1.13.0";
export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const JEV_CONFIDENCE_MIN = 0.45;
export const JEV_EXCERPT_MAX = 4000;
export const PRIORITY_LEVELS = [
  "Can wait",
  "This week",
  "Today",
  "Needs reply now",
] as const;

export const TONES = ["calm", "neutral", "frustrated", "urgent", "angry", "positive"] as const;
export type JevTone = (typeof TONES)[number];

/** Higher tones pull a message up. Kept in z8l, not sent to Jev. */
export const TONE_WEIGHT: Record<JevTone, number> = {
  angry: 1,
  urgent: 0.85,
  frustrated: 0.7,
  neutral: 0.4,
  calm: 0.25,
  positive: 0.2,
};

export type JevInsight = {
  messageId: string;
  bodyHash: string;
  tone: JevTone;
  toneConfidence: number;
  /** Raw score on the priority ladder (0 = can wait … 3 = needs reply now). May be fractional. */
  priority: number;
  priorityConfidence: number;
  /** Noul probability that the user should reply, 0–1. */
  needsReply: number;
  model: string;
  classifiedAt: string;
};

export type ThreadOrderMode = "prioritized" | "chronological";

export const JEV_QUESTIONS = {
  tone: {
    type: "choice",
    instructions: "What tone does this message take toward the recipient?",
    criteria: {
      calm: "Measured, unhurried, no pressure",
      neutral: "Plain information without a strong feeling",
      frustrated: "Annoyed or blocked, but still civil",
      urgent: "Time-sensitive and wants action soon",
      angry: "Hostile, blaming, or heated",
      positive: "Warm, grateful, or encouraging",
    },
  },
  priority: {
    type: "score",
    instructions: "How soon should the recipient deal with this message?",
    criteria: [
      "Can wait — no time pressure",
      "This week — should be handled in the next few days",
      "Today — needs attention before the day ends",
      "Needs reply now — blocking or explicitly immediate",
    ],
  },
  needs_reply: {
    type: "noul",
    instructions: "Should the recipient send a reply?",
    criteria: {
      true: "A human reply is expected or would unblock the sender",
      false: "No reply needed — FYI, automated, or already resolved",
    },
  },
} as const;

export function isJevTone(value: string): value is JevTone {
  return (TONES as readonly string[]).includes(value);
}

export function toneLabel(tone: JevTone): string {
  return tone.charAt(0).toUpperCase() + tone.slice(1);
}

export function normalizePriority(score: number): number {
  if (!Number.isFinite(score)) return 0;
  const clamped = Math.min(PRIORITY_LEVELS.length - 1, Math.max(0, score));
  return clamped / (PRIORITY_LEVELS.length - 1);
}

export function rankInsight(insight: {
  priority: number;
  needsReply: number;
  tone: JevTone;
}): number {
  const needs = Number.isFinite(insight.needsReply) ? Math.min(1, Math.max(0, insight.needsReply)) : 0;
  return 0.55 * normalizePriority(insight.priority) + 0.3 * needs + 0.15 * TONE_WEIGHT[insight.tone];
}

export function insightUsable(insight: {
  toneConfidence: number;
  priorityConfidence: number;
} | null | undefined): boolean {
  if (!insight) return false;
  return insight.toneConfidence >= JEV_CONFIDENCE_MIN && insight.priorityConfidence >= JEV_CONFIDENCE_MIN;
}

/** Auto chips stay gated. An explicit hover classify request always shows the result. */
export function jevChipVisible(input: {
  enabled: boolean;
  configured: boolean | null;
  requested: boolean;
  usable: boolean;
}): boolean {
  if (input.requested) return true;
  return input.enabled && input.configured === true && input.usable;
}

export function highPriority(insight: { priority: number } | null | undefined): boolean {
  return Boolean(insight && insight.priority >= 2);
}

/** Stable cache key. Not cryptographic — only invalidates when the excerpt changes. */
export function bodyHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

export function cacheHit(entry: { messageId: string; bodyHash: string } | null | undefined, messageId: string, hash: string): boolean {
  return Boolean(entry && entry.messageId === messageId && entry.bodyHash === hash);
}

/** Last insight for a message. Matching body wins; a usable tone is kept across excerpt churn. */
export function insightForMessage(
  message: { id: string } & Parameters<typeof messageExcerpt>[0],
  cache: Map<string, JevInsight>,
  opts: { holdStale?: boolean } = {},
): JevInsight | null {
  const insight = cache.get(message.id);
  if (!insight) return null;
  const excerpt = messageExcerpt(message);
  if (excerpt && cacheHit(insight, message.id, bodyHash(excerpt))) return insight;
  const hold = opts.holdStale || insightUsable(insight);
  return hold ? insight : null;
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

function decodeHtmlEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (entity, body: string) => {
    if (body.startsWith("#")) {
      const hex = body[1] === "x" || body[1] === "X";
      const n = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(n) || n < 0 || n > 0x10ffff) return entity;
      try {
        return String.fromCodePoint(n);
      } catch {
        return entity;
      }
    }
    return HTML_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

export function stripHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ");
}

function looksLikeHtml(value: string): boolean {
  return /<\/?[a-z][\s\S]*>/i.test(value);
}

/** Plain-text excerpt for Jev state: no HTML, quotes, or signatures. Capped. */
export function messageExcerpt(input: {
  body?: string;
  htmlBody?: string;
  quotedBody?: string;
  signatureBody?: string;
}): string {
  let text = (input.body ?? "").replace(/\u0000/g, "");
  if (!text.trim() && input.htmlBody) text = stripHtml(input.htmlBody);
  else if (looksLikeHtml(text)) text = stripHtml(text);
  else text = decodeHtmlEntities(text);

  const signature = (input.signatureBody ?? "").trim();
  if (signature && text.trimEnd().endsWith(signature)) {
    text = text.trimEnd().slice(0, -signature.length);
  }
  const quotedLines = new Set(
    (input.quotedBody ?? "")
      .split("\n")
      .map((line) => line.replace(/^>\s?/, "").trim())
      .filter((line) => line.length > 0 && !/^on .+ wrote:$/i.test(line)),
  );

  const kept: string[] = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      kept.push("");
      continue;
    }
    if (trimmed.startsWith(">")) continue;
    if (/^on .+ wrote:$/i.test(trimmed)) continue;
    if (quotedLines.has(trimmed)) continue;
    if (/^-{2,}\s*original message\s*-{2,}$/i.test(trimmed)) break;
    if (/^--\s*$/.test(trimmed)) break;
    kept.push(line);
  }
  text = kept.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > JEV_EXCERPT_MAX) text = text.slice(0, JEV_EXCERPT_MAX).trim();
  return text;
}

/** Mail Jev can classify: not a draft, and it has a usable excerpt. */
export function isJevClassifiable(message: {
  from: string;
  isDraft?: boolean;
  body?: string;
  htmlBody?: string;
  quotedBody?: string;
  signatureBody?: string;
}): boolean {
  if (message.isDraft) return false;
  return Boolean(messageExcerpt(message));
}

/**
 * Newest classifiable message from each sender, in chronological order.
 * `keep` defaults to {@link isJevClassifiable}.
 */
export function latestPerSender<T extends { id: string; from: string; sentAt: string }>(
  messages: T[],
  keep: (message: T) => boolean = (message) => isJevClassifiable(message),
): T[] {
  const chrono = [...messages].sort((a, b) => {
    const delta = new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime();
    if (delta !== 0) return delta;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const last = new Map<string, T>();
  for (const message of chrono) {
    if (!keep(message)) continue;
    last.set(message.from.trim().toLowerCase() || message.id, message);
  }
  return chrono.filter((message) => last.get(message.from.trim().toLowerCase() || message.id) === message);
}

export function jevState(from: string, subject: string, excerpt: string): string {
  return `From: ${from.trim()}\nSubject: ${subject.trim()}\n\n${excerpt}`;
}

export type UnreadCarrier = {
  id: string;
  from: string;
  sentAt: string;
  unread?: boolean;
  isDraft?: boolean;
};

/**
 * Messages Jev may classify for this thread.
 * Prefers per-message Gmail UNREAD stamps. If the thread is unread but no message
 * was stamped (older cache), uses the incoming tail after the last message you sent.
 */
export function computeUnreadMessageIDs(
  conversation: { unread: boolean } | null,
  messages: UnreadCarrier[],
  selfEmail: string | null,
): string[] {
  const self = selfEmail?.trim().toLowerCase() ?? "";
  const incoming = (message: UnreadCarrier) => {
    if (message.isDraft) return false;
    if (self && message.from.trim().toLowerCase() === self) return false;
    return true;
  };
  const chrono = [...messages].sort((a, b) => {
    const delta = new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime();
    if (delta !== 0) return delta;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  if (chrono.some((message) => typeof message.unread === "boolean")) {
    return chrono.filter((message) => message.unread === true && incoming(message)).map((message) => message.id);
  }
  if (!conversation?.unread) return [];
  let lastSelf = -1;
  chrono.forEach((message, index) => {
    if (self && message.from.trim().toLowerCase() === self) lastSelf = index;
  });
  const tail = chrono.slice(lastSelf + 1).filter(incoming);
  if (tail.length) return tail.map((message) => message.id);
  const latest = [...chrono].reverse().find(incoming);
  return latest ? [latest.id] : [];
}

export type RankedRef = {
  usable: boolean;
  rank: number;
};

/**
 * Reorder only unread messages that have a confident insight.
 * They trade places inside the slots they already occupy, highest rank first.
 * Read messages stay on their chronological indexes.
 */
export function orderThreadMessages<T extends { id: string; sentAt: string }>(
  messages: T[],
  unreadIds: ReadonlySet<string>,
  ranked: ReadonlyMap<string, RankedRef>,
  mode: ThreadOrderMode,
): { messages: T[]; reordered: boolean } {
  const chrono = [...messages].sort((a, b) => {
    const delta = new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime();
    if (delta !== 0) return delta;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  if (mode !== "prioritized") return { messages: chrono, reordered: false };
  const slots: number[] = [];
  chrono.forEach((message, index) => {
    if (!unreadIds.has(message.id)) return;
    const insight = ranked.get(message.id);
    if (!insight?.usable) return;
    slots.push(index);
  });
  if (slots.length < 2) return { messages: chrono, reordered: false };
  const block = slots
    .map((index) => chrono[index]!)
    .sort((a, b) => {
      const delta = (ranked.get(b.id)?.rank ?? 0) - (ranked.get(a.id)?.rank ?? 0);
      if (delta !== 0) return delta;
      const time = new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime();
      if (time !== 0) return time;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  const next = chrono.slice();
  slots.forEach((slot, index) => {
    next[slot] = block[index]!;
  });
  const reordered = next.some((message, index) => message.id !== chrono[index]?.id);
  return { messages: next, reordered };
}

export function parseJevResponse(raw: unknown, messageId: string, hash: string, classifiedAt: string): JevInsight | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as { model?: unknown; answers?: unknown };
  if (!record.answers || typeof record.answers !== "object") return null;
  const answers = record.answers as Record<string, unknown>;
  const tone = answers.tone;
  const priority = answers.priority;
  const needs = answers.needs_reply;
  if (!tone || typeof tone !== "object") return null;
  if (!priority || typeof priority !== "object") return null;
  if (!needs || typeof needs !== "object") return null;
  const toneRec = tone as { type?: unknown; choice?: unknown; confidence?: unknown };
  const priorityRec = priority as { type?: unknown; score?: unknown; confidence?: unknown };
  const needsRec = needs as { type?: unknown; noul?: unknown };
  if (toneRec.type !== "choice" || typeof toneRec.choice !== "string" || !isJevTone(toneRec.choice)) return null;
  if (priorityRec.type !== "score" || typeof priorityRec.score !== "number" || !Number.isFinite(priorityRec.score)) return null;
  if (needsRec.type !== "noul" || typeof needsRec.noul !== "number" || !Number.isFinite(needsRec.noul)) return null;
  return {
    messageId,
    bodyHash: hash,
    tone: toneRec.choice,
    toneConfidence: typeof toneRec.confidence === "number" && Number.isFinite(toneRec.confidence) ? toneRec.confidence : 0,
    priority: priorityRec.score,
    priorityConfidence:
      typeof priorityRec.confidence === "number" && Number.isFinite(priorityRec.confidence) ? priorityRec.confidence : 0,
    needsReply: Math.min(1, Math.max(0, needsRec.noul)),
    model: typeof record.model === "string" && record.model.trim() ? record.model : JEV_MODEL,
    classifiedAt,
  };
}

export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30_000);
    const when = Date.parse(retryAfter);
    if (Number.isFinite(when)) return Math.min(Math.max(0, when - Date.now()), 30_000);
  }
  return Math.min(1000 * 2 ** attempt, 16_000);
}
