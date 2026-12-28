/**
 * Fast Muse summaries/replies (opt-in, off by default — see
 * MuseConfig.summariesReplies). Apple-Intelligence-style latency comes
 * from three things, not from a faster model:
 *   1. The job carries cached thread context (subject, participants,
 *      latest messages truncated, existing summary), so Muse answers
 *      from the payload instead of reading Gmail first.
 *   2. z8l polls the result every 500ms and Muse streams cumulative
 *      partial_text chunks, so text lands progressively at the caret.
 *   3. The default reply is short/concise with a ~5s target, and
 *      summaries are precomputed on thread open and cached, so the
 *      summary peek is instant from cache on the next open.
 * Nothing here ever sends mail.
 */

export const MUSE_POLL_INTERVAL_MS = 500;
/** Concise-by-default budget the prompt asks Muse to hit. */
export const MUSE_REPLY_TARGET_MS = 5_000;

export const MUSE_DRAFT_CHIPS = [
  { id: "short", label: "Short reply", prompt: "Draft a short, direct reply to this thread." },
  { id: "reply", label: "Draft reply", prompt: "Draft a reply to this thread." },
  { id: "formal", label: "Formal", prompt: "Draft a formal, professional reply to this thread." },
  { id: "follow-up", label: "Follow-up", prompt: "Draft a polite follow-up for this thread." },
] as const;

export type MuseContextMessage = {
  from: string;
  sentAt?: string;
  text: string;
};

/** Cached thread context shipped with a job so Muse need not read Gmail. */
export type MuseThreadContext = {
  subject: string;
  participants: string[];
  /** Latest messages, oldest first, each truncated. */
  messages: MuseContextMessage[];
  /** Summary already on screen (Apple Intelligence or a cached Muse one). */
  summary?: string;
};

const MAX_CONTEXT_MESSAGES = 6;
const MAX_MESSAGE_CHARS = 1_200;
const MAX_CONTEXT_CHARS = 9_000;

function cleanText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
}

/**
 * Build the bounded context payload from whatever the thread view already
 * has cached. Latest messages win; older ones drop first when over budget.
 */
export function buildMuseThreadContext(input: {
  subject: string;
  participants: string[];
  messages: MuseContextMessage[];
  summary?: string | null;
}): MuseThreadContext {
  const participants = [...new Set(input.participants.map((p) => p.trim()).filter(Boolean))].slice(0, 12);
  let messages = input.messages
    .filter((m) => cleanText(m.text))
    .slice(-MAX_CONTEXT_MESSAGES)
    .map((m) => ({
      from: m.from.trim().slice(0, 200),
      ...(m.sentAt ? { sentAt: m.sentAt } : {}),
      text: cleanText(m.text).slice(0, MAX_MESSAGE_CHARS),
    }));
  const summary = input.summary?.trim() ? cleanText(input.summary).slice(0, 600) : undefined;
  const context: MuseThreadContext = {
    subject: cleanText(input.subject).slice(0, 300),
    participants,
    messages,
    ...(summary ? { summary } : {}),
  };
  while (messages.length > 1 && JSON.stringify(context).length > MAX_CONTEXT_CHARS) {
    messages = messages.slice(1);
    context.messages = messages;
  }
  return context;
}

const STREAMING_INSTRUCTIONS = [
  "Stream it: as soon as you have a first chunk, POST {\"id\": \"<this job id>\", \"partial_text\": \"<cumulative text so far>\", \"status\": \"streaming\"} to the result URL beside the jobs URL (replace /jobs with /result), with the same Authorization key. Repeat with the full cumulative text each chunk (not just the delta). A partial does not ack the job.",
  "Finish by POSTing {\"id\": \"<this job id>\", \"text\": \"<final text>\"} to that same result URL. That acks the job.",
];

export function museComposerPrompt(
  userPrompt: string,
  currentDraft: string,
  context?: MuseThreadContext | null,
): string {
  const wanted = userPrompt.trim() || "Draft a short, direct reply to this thread.";
  const lines = [
    "Composer draft job from z8l. Return ONLY the reply text to insert into my composer.",
    "Do not send anything. Do not save a Gmail draft. No preamble, no subject line, no markdown fences.",
    context
      ? "The job payload includes cached thread context (subject, participants, latest messages, existing summary). Answer from that context; do not read Gmail unless the context is clearly insufficient."
      : "Read this Gmail thread, then draft from it.",
    "Default to a short reply: concise, plain, 2-4 sentences unless I ask for more. Target about 5 seconds total — stream the first chunk immediately instead of polishing in silence.",
    ...STREAMING_INSTRUCTIONS,
    "",
    `What I want: ${wanted}`,
  ];
  const draft = currentDraft.trim();
  if (draft) lines.push("", "Text already in my composer (keep what works, improve or continue it):", draft.slice(0, 2000));
  return lines.join("\n").slice(0, 8000);
}

export function museSummaryPrompt(context?: MuseThreadContext | null): string {
  return [
    "Summary job from z8l. Return ONLY a 1-2 line thread summary for the peek strip above my composer.",
    "Lead with what I must do next, or who I am waiting on. Latest state wins; never assign other people's tasks to me. No preamble, no markdown.",
    context
      ? "The job payload includes cached thread context (subject, participants, latest messages, existing summary). Summarize from that context; do not read Gmail unless the context is clearly insufficient."
      : "Read this Gmail thread, then summarize it.",
    "Target about 5 seconds total — stream the first chunk immediately.",
    ...STREAMING_INSTRUCTIONS,
  ].join("\n").slice(0, 8000);
}

export type MuseDraftPollResult = {
  ok: boolean;
  status?: "pending" | "streaming" | "done";
  text?: string;
  partialText?: string;
  error?: string;
};

export type MuseDraftPoll = () => Promise<MuseDraftPollResult>;

/**
 * Poll every 500ms until done, error, or timeout. Cumulative partials are
 * handed to onPartial as they grow/change so the caller can insert/replace
 * them progressively; resolves with the final text.
 */
export async function waitForMuseDraft(
  poll: MuseDraftPoll,
  options: {
    intervalMs?: number;
    timeoutMs?: number;
    sleep?: (ms: number) => Promise<void>;
    onPartial?: (partialText: string) => void;
  } = {},
): Promise<string> {
  const intervalMs = options.intervalMs ?? MUSE_POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? 180_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const started = Date.now();
  let lastPartial = "";
  for (;;) {
    const result = await poll();
    if (!result.ok) throw new Error(result.error ?? "Muse draft failed.");
    const partial = result.partialText ?? (result.status === "streaming" ? result.text : undefined);
    if (partial && partial !== lastPartial) {
      lastPartial = partial;
      options.onPartial?.(partial);
    }
    if (result.status === "done" && result.text?.trim()) return result.text.trim();
    if (Date.now() - started >= timeoutMs) {
      throw new Error("Muse is taking a while. The job is still queued — try again in a minute.");
    }
    await sleep(intervalMs);
  }
}

/** Local cache for precomputed Muse summaries, keyed by conversation. */
export const MUSE_SUMMARY_CACHE_KEY = "z8l.museSummaryCache";
const MUSE_SUMMARY_CACHE_CAP = 200;

export type MuseSummaryCacheEntry = {
  summary: string;
  generatedAt: number;
  /** Last message the summary covers; a newer message makes it stale. */
  lastMessageID: string;
};

export type MuseSummaryCache = Record<string, MuseSummaryCacheEntry>;

export function parseMuseSummaryCache(raw: string | null): MuseSummaryCache {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: MuseSummaryCache = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object") continue;
      const entry = value as Partial<MuseSummaryCacheEntry>;
      if (typeof entry.summary === "string" && entry.summary.trim()) {
        out[key] = {
          summary: entry.summary,
          generatedAt: typeof entry.generatedAt === "number" ? entry.generatedAt : 0,
          lastMessageID: typeof entry.lastMessageID === "string" ? entry.lastMessageID : "",
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function recordMuseSummary(
  cache: MuseSummaryCache,
  conversationID: string,
  entry: MuseSummaryCacheEntry,
): MuseSummaryCache {
  const next = { ...cache, [conversationID]: entry };
  const keys = Object.keys(next);
  if (keys.length > MUSE_SUMMARY_CACHE_CAP) {
    for (const key of keys.slice(0, keys.length - MUSE_SUMMARY_CACHE_CAP)) delete next[key];
  }
  return next;
}
