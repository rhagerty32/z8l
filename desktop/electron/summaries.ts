import { createHash } from "node:crypto";
import { AppleIntelligenceUnavailableError, type GeneratedSummary } from "./appleIntelligence.js";
import type { SummaryStore } from "./summaryStore.js";
import type { Message, Person } from "./types.js";

/**
 * On-device thread/message summaries: build a bounded transcript, serve the
 * SQLite cache while the input hash still matches, otherwise generate through
 * the Apple Intelligence helper and cache the result. The renderer only sees
 * the typed outcome; where summaries display is a separate design pass.
 *
 * Invalidation is by content hash, not by clock: the hash covers the exact
 * prompt input, so a new message, an edited body, or a prompt-format change
 * (bump INPUT_VERSION) all miss the cache and regenerate.
 */

const INPUT_VERSION = "summary-v5";
/** Foundation Models context is small; keep the whole prompt near the draft-reply budget. */
const THREAD_CHAR_BUDGET = 8800;
const MESSAGE_CHAR_BUDGET = 8000;

export type SummaryRequest = {
  conversationID: string;
  /** Summarize one long email instead of the whole thread. */
  messageID?: string;
  /** Cache lookup only, never generate. A miss or stale row returns status "miss". */
  cachedOnly?: boolean;
  /** Bypass a matching cache row and regenerate (the peek's refresh button). */
  force?: boolean;
};

export type SummaryOutcome =
  | {
      status: "ok";
      summary: string;
      generatedAt: number;
      /** True when served from the SQLite cache without running the model. */
      cached: boolean;
    }
  | { status: "miss" }
  | { status: "empty" }
  | { status: "unavailable"; help: string }
  | { status: "error"; message: string };

export type SummaryThreadContext = {
  subject: string;
  messages: Message[];
  people: Record<string, Person>;
  selfEmails: Set<string>;
};

export type SummaryDeps = {
  store: SummaryStore;
  loadThread: (conversationID: string) => SummaryThreadContext | null;
  generate: (prompt: string) => Promise<GeneratedSummary>;
  now?: () => number;
};

function clamp(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, limit - 1)}…`;
}

function displayName(email: string, mine: boolean, people: Record<string, Person>): string {
  if (mine) return "Me";
  const person = people[email.toLowerCase()];
  if (person?.name && !person.name.includes("@")) return person.name;
  return email;
}

/** Sent mail only: drafts and emoji reactions are not thread content worth summarizing. */
function summarizable(messages: Message[]): Message[] {
  // Only an actual emoji reaction is excluded: ordinary messages carry
  // reaction metadata (sentTo/list) for Gmail's reaction limits.
  // Culled (isPartial) bodies are 180-char snippets; summarizing them invents
  // confidence from a preview. Only full bodies count.
  return messages.filter(
    (message) =>
      !message.isDraft && !message.isPartial && !message.reaction?.emoji && message.body.trim().length > 0,
  );
}

function transcript(context: SummaryThreadContext, messages: Message[]): string {
  const selfKeys = new Set([...context.selfEmails].map((email) => email.toLowerCase()));
  const count = messages.length;
  const blocks: string[] = [];
  for (let index = 0; index < count; index++) {
    const message = messages[index]!;
    const fromEnd = count - 1 - index;
    const cap = fromEnd === 0 ? 2400 : fromEnd <= 2 ? 1400 : fromEnd <= 5 ? 700 : 320;
    const name = displayName(message.from, selfKeys.has(message.from.toLowerCase()), context.people);
    blocks.push(`[${index + 1}/${count}] ${name}: ${clamp(message.body.trim(), cap)}`);
  }
  let remaining = THREAD_CHAR_BUDGET;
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

/**
 * What the summary is for: not a neutral recap, but the things Ryan needs
 * to act on. Kept in sync with the Swift helper's instructions/Guide.
 */
const SUMMARY_INSTRUCTIONS = [
  "Write one short sentence for the reader (labeled Me in threads), 25 words maximum, ideally fewer.",
  "Read the whole thread; the latest state wins. Do not echo the last message, and never present someone else's task as the reader's.",
  "Lead with the reader's next step if they have one. If they are blocked on someone else, say who and what they are waiting on. If it is done, give the key outcome.",
  "Include the concrete specifics (numbers, names, dates) that make it actionable; no generic filler.",
  "Style examples only, do not copy their facts: \"Add install costs to the 17+4 camera quote; Michael is confirming garage lane counts.\" \"Waiting on Dana's signed MSA before you can send the invoice.\" \"Venue booked for June 12; nothing needed from you.\"",
  "No category labels, no lists of topics, no bullets, no greeting. Cut every word that does not help the reader act.",
  "Never invent facts, names, dates, or amounts that are not in the email.",
].join(" ");

export type SummaryInput = {
  prompt: string;
  contentHash: string;
};

/**
 * The exact model input for a request, or null when there is nothing to
 * summarize (unknown thread, unknown message, or no sent message bodies).
 */
export function buildSummaryInput(
  context: SummaryThreadContext,
  messageID?: string,
): SummaryInput | null {
  const subject = context.subject.trim() || "(no subject)";
  let prompt: string;
  if (messageID) {
    const message = context.messages.find((item) => item.id === messageID);
    if (!message || message.isPartial || !message.body.trim()) return null;
    const selfKeys = new Set([...context.selfEmails].map((email) => email.toLowerCase()));
    const name = displayName(message.from, selfKeys.has(message.from.toLowerCase()), context.people);
    prompt = [
      SUMMARY_INSTRUCTIONS,
      `Subject: ${subject}`,
      `From: ${name}`,
      "",
      clamp(message.body.trim(), MESSAGE_CHAR_BUDGET),
    ].join("\n");
  } else {
    const messages = summarizable(context.messages);
    if (!messages.length) return null;
    prompt = [
      SUMMARY_INSTRUCTIONS,
      `Subject: ${subject}`,
      "",
      transcript(context, messages),
    ].join("\n");
  }
  const contentHash = createHash("sha256").update(`${INPUT_VERSION}\n${prompt}`).digest("hex");
  return { prompt, contentHash };
}

/** One in-flight generation per (thread, message, content, force), so repeat calls share the model run. */
const inFlight = new Map<string, Promise<SummaryOutcome>>();

/**
 * j/k-ing through uncached threads must not spawn a Swift helper per row.
 * At most this many model runs at once; the rest queue (and usually get
 * superseded by a newer peek before they start).
 */
export const MAX_CONCURRENT_SUMMARIES = 2;
let runningSummaries = 0;
const summaryWaiters: (() => void)[] = [];

async function withSummarySlot<T>(run: () => Promise<T>): Promise<T> {
  if (runningSummaries >= MAX_CONCURRENT_SUMMARIES) {
    await new Promise<void>((resolve) => summaryWaiters.push(resolve));
  } else {
    runningSummaries += 1;
  }
  try {
    return await run();
  } finally {
    const next = summaryWaiters.shift();
    if (next) next();
    else runningSummaries -= 1;
  }
}

export function getOrGenerateSummary(deps: SummaryDeps, request: SummaryRequest): Promise<SummaryOutcome> {
  const messageID = request.messageID ?? "";
  // Key on the actual input: a thread that gained a message, or a force
  // refresh, must not join a stale in-flight run and show its result as current.
  let contentHash = "";
  try {
    const context = deps.loadThread(request.conversationID);
    if (context) contentHash = buildSummaryInput(context, messageID || undefined)?.contentHash ?? "";
  } catch {
    /* resolveSummary reports the real outcome */
  }
  const key = `${request.conversationID}\0${messageID}\0${contentHash}\0${request.force ? "force" : ""}`;
  const existing = inFlight.get(key);
  if (existing && !request.cachedOnly) return existing;
  const run = resolveSummary(deps, request, messageID);
  if (!request.cachedOnly) {
    inFlight.set(key, run);
    const cleanup = () => {
      if (inFlight.get(key) === run) inFlight.delete(key);
    };
    // then(onOk, onErr), not finally(): a rejected run must not become an
    // unhandled rejection through the cleanup chain.
    void run.then(cleanup, cleanup);
  }
  return run;
}

async function resolveSummary(
  deps: SummaryDeps,
  request: SummaryRequest,
  messageID: string,
): Promise<SummaryOutcome> {
  const context = deps.loadThread(request.conversationID);
  if (!context) {
    console.log(`[z8l:summary] no thread context for ${request.conversationID}`);
    return { status: "empty" };
  }
  const input = buildSummaryInput(context, messageID || undefined);
  if (!input) {
    console.log(
      `[z8l:summary] nothing summarizable in ${request.conversationID} (${context.messages.length} messages)`,
    );
    return { status: "empty" };
  }

  const cached = deps.store.get(request.conversationID, messageID);
  if (!request.force && cached && cached.contentHash === input.contentHash) {
    return {
      status: "ok",
      summary: cached.summary,
      generatedAt: cached.generatedAt,
      cached: true,
    };
  }
  if (request.cachedOnly) return { status: "miss" };

  let generated: GeneratedSummary;
  try {
    generated = await withSummarySlot(() => deps.generate(input.prompt));
  } catch (error) {
    if (error instanceof AppleIntelligenceUnavailableError) {
      return { status: "unavailable", help: error.message };
    }
    return {
      status: "error",
      message: error instanceof Error ? error.message : "Couldn’t summarize this thread.",
    };
  }

  const generatedAt = (deps.now ?? Date.now)();
  try {
    deps.store.put({
      conversationID: request.conversationID,
      messageID,
      contentHash: input.contentHash,
      summary: generated.summary,
      model: "apple-intelligence",
      generatedAt,
    });
  } catch (error) {
    // A cache write failure should not lose a summary we already paid to generate.
    console.log("[z8l] summary not cached:", error instanceof Error ? error.message : error);
  }
  return {
    status: "ok",
    summary: generated.summary,
    generatedAt,
    cached: false,
  };
}
