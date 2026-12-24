/**
 * Inline dictation transcript model.
 *
 * The helper streams a cumulative transcript plus the finalized ("stable")
 * prefix of it. Everything after the stable prefix is volatile and may be
 * revised; the stable prefix only grows. The composer renders both ranges
 * as real editable text: stable sections lock in place, only the volatile
 * tail is ever rewritten, so edits the user makes to earlier text while
 * still talking are never clobbered.
 */

export type DictationSplit = { stable: string; volatile: string };

/** Split a cumulative transcript into its locked prefix and live tail. */
export function splitDictationTranscript(stable: string, text: string): DictationSplit {
  if (stable && text.startsWith(stable)) {
    return { stable, volatile: text.slice(stable.length) };
  }
  // Stable text that is not a prefix of the transcript (should not happen
  // with the helper, but never lose words): treat the whole transcript as
  // volatile so it stays revisable instead of locking wrong text.
  return { stable: "", volatile: text };
}

/**
 * The newly locked text when the stable prefix grows, or null when it did
 * not grow by extension (unchanged, shrank, or was revised). Locked text is
 * append-only: a revision never rewrites what is already in the composer.
 */
export function stableExtension(previousStable: string, nextStable: string): string | null {
  if (nextStable === previousStable) return null;
  if (nextStable.startsWith(previousStable)) return nextStable.slice(previousStable.length);
  return null;
}

/** Word/space tokens, preserving the exact spacing of the transcript. */
export function dictationTokens(text: string): string[] {
  return text.match(/\s+|\S+/g) ?? [];
}

/** Count of leading tokens two token lists share (volatile word diff). */
export function commonTokenPrefix(previous: string[], next: string[]): number {
  let count = 0;
  while (
    count < previous.length &&
    count < next.length &&
    previous[count] === next[count]
  ) {
    count += 1;
  }
  return count;
}

/**
 * Remove the inline-dictation wrapper spans from editor HTML, keeping the
 * text. Drafts and sent mail must contain plain text, never the live
 * decoration markup. Also drops the zero-width anchor character.
 */
export function stripDictationHtml(html: string): string {
  // Closing spans carry no attributes, so track span nesting: drop
  // dictation spans and their matching closers, keep every other tag.
  const stack: boolean[] = [];
  const stripped = html.replace(/<\/?span\b[^>]*>/gi, (tag) => {
    if (tag.startsWith("</")) {
      return stack.pop() ? "" : tag;
    }
    const isDictation = /\bdata-dictation(?:="[^"]*")?/.test(tag);
    if (!tag.endsWith("/>")) stack.push(isDictation);
    return isDictation ? "" : tag;
  });
  return stripped.replace(/\u200b/g, "");
}

/** Escape stops dictation (keeping the text) unless a menu/modal owns it. */
export function dictationEscapeShouldStop(
  event: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; isComposing: boolean },
  listening: boolean,
  menuOpen: boolean,
): boolean {
  if (!listening || menuOpen || event.key !== "Escape" || event.isComposing) return false;
  return !event.metaKey && !event.ctrlKey && !event.altKey;
}

/** Unwrap any dictation decoration spans in the editor, keeping text.
 *  Used after undo/redo, whose history frames may contain the spans. */
export function unwrapDictationSpans(root: HTMLElement) {
  for (const span of Array.from(root.querySelectorAll("span[data-dictation]")).reverse()) {
    span.replaceWith(...Array.from(span.childNodes));
  }
}
