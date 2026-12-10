/**
 * Splits clean text into overlapping chunks (plan §5.2.6). Chunks are sized in words, about 260 words
 * ≈ 350 bge tokens with ~15% overlap. Counting words instead of tokenizer tokens keeps chunking the
 * same whether or not the model has downloaded yet, so FTS rows never churn when it arrives.
 */

export const CHUNK_WORDS = 260;
export const CHUNK_OVERLAP_WORDS = 40;
export const MAX_MESSAGE_CHARS = 20_000;

export function cleanText(text: string, maxChars = MAX_MESSAGE_CHARS): string {
  const collapsed = text
    .replace(/\u00a0/g, " ")
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return collapsed.length > maxChars ? collapsed.slice(0, maxChars) : collapsed;
}

/** At least one chunk (possibly empty) so subject, participants and file names stay searchable. */
export function chunkText(text: string, options: { words?: number; overlap?: number } = {}): string[] {
  const size = options.words ?? CHUNK_WORDS;
  const overlap = Math.min(options.overlap ?? CHUNK_OVERLAP_WORDS, Math.floor(size / 2));
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= size) return [words.join(" ")];
  const chunks: string[] = [];
  const step = size - overlap;
  for (let start = 0; start < words.length; start += step) {
    const slice = words.slice(start, start + size);
    chunks.push(slice.join(" "));
    if (start + size >= words.length) break;
  }
  return chunks;
}
