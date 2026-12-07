/**
 * What a bubble shows while only Gmail's snippet is here.
 *
 * Gmail cuts `snippet` at about 200 characters, wherever that lands: mid-sentence, and
 * sometimes mid-word. Shown as-is it reads like the sender stopped typing ("… I have").
 * While the full body loads we cut back to a whole word and end with an ellipsis, so the
 * bubble plainly reads as partial.
 */

/** Gmail's snippet tops out a little over 200 characters. Past this, the last word may be cut. */
export const SNIPPET_CUT_LENGTH = 180;

const TRAILING_ELLIPSIS = /\s*(?:\u2026|\.{3,})\s*$/u;
/** Connectors and openers that should not sit right before the ellipsis. */
const TRAILING_JOINERS = /[\s,;:\-\u2013\u2014([{"'\u201c\u2018/&]+$/u;
const SENTENCE_END = /[.!?]["'\u201d\u2019)\]]*$/u;

export function partialSnippetText(snippet: string): string {
  let text = snippet.replace(/\s+/g, " ").trim();
  if (!text) return "";
  const hadEllipsis = TRAILING_ELLIPSIS.test(text);
  text = text.replace(TRAILING_ELLIPSIS, "");
  if (!text) return "";
  const likelyCut = hadEllipsis || text.length >= SNIPPET_CUT_LENGTH;
  // A short snippet that ends a sentence is most likely the whole message ("Thanks!").
  if (!likelyCut && SENTENCE_END.test(text)) return text;
  if (text.length >= SNIPPET_CUT_LENGTH && !SENTENCE_END.test(text)) {
    // The last word may be a fragment ("tomorr"). Drop it when there is something before it.
    const lastSpace = text.lastIndexOf(" ");
    if (lastSpace > 0) text = text.slice(0, lastSpace);
  }
  text = text.replace(TRAILING_JOINERS, "");
  if (!text) return "";
  return `${text}\u2026`;
}
