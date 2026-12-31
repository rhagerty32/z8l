/**
 * Which messages get the soft chat surface and which stay flat letter text.
 *
 * Short, plain, back-and-forth mail reads as conversation, so it gets a
 * subtle bubble (neutral wash incoming, faint accent wash for mine). Longer
 * mail, rich HTML, and anything already carrying a card (invite, smart card,
 * signature notice, support ticket, review notice) stays flat or keeps its
 * card — a tinted wall of text is worse than no bubble at all.
 */
export type BubbleSurface = "chat" | "flat";

/** Longest body (chars) that still reads as a chat message, not a letter. */
export const CHAT_BUBBLE_MAX_CHARS = 340;
/** Most lines before a short body is really a list or a letter. */
export const CHAT_BUBBLE_MAX_LINES = 7;

export function bubbleSurfaceFor(input: {
  body: string;
  rich?: boolean;
  card?: boolean;
  scheduled?: boolean;
  partial?: boolean;
}): BubbleSurface {
  if (input.rich || input.card || input.scheduled || input.partial) return "flat";
  const body = input.body.trim();
  if (!body) return "flat";
  if (body.length > CHAT_BUBBLE_MAX_CHARS) return "flat";
  const lines = body.split(/\n/).filter((line) => line.trim().length > 0);
  if (lines.length > CHAT_BUBBLE_MAX_LINES) return "flat";
  // Code fences, tables, and list-heavy bodies are documents, not chat.
  if (body.includes("```")) return "flat";
  const tableLines = lines.filter((line) => (line.match(/\|/g) ?? []).length >= 2).length;
  if (tableLines >= 2) return "flat";
  const listLines = lines.filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line)).length;
  if (listLines >= 4) return "flat";
  return "chat";
}
