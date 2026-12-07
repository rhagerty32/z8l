/**
 * Sizing for the sandboxed HTML email frame.
 *
 * - inline: the thread bubble. The frame is as tall as its document (measured after images and
 *   fonts, and again whenever the document resizes), so the thread has one scroll.
 * - fill: the fullscreen preview. The frame fills the modal and the email scrolls inside it.
 *   No measured height: a measurement taken before images loaded used to pin it at ~300px.
 * - sheet: View Raw's rendered tab, sized to content within the window.
 */
export type HtmlFrameVariant = "inline" | "fill" | "sheet";

export const INLINE_MIN = 180;
/** Safety cap so a broken document cannot stretch the thread without limit. */
export const INLINE_MAX = 20000;

export function inlineFrameHeight(contentHeight: number): number {
  const safe = Number.isFinite(contentHeight) ? contentHeight : 0;
  return Math.min(Math.max(Math.ceil(safe), INLINE_MIN) + 2, INLINE_MAX);
}

export function htmlFrameStyle(
  variant: HtmlFrameVariant,
  inlineHeight: number,
  sheetBox: { width: number; height: number },
): { height?: number; width?: number; colorScheme: "light" } {
  if (variant === "inline") return { height: inlineHeight, colorScheme: "light" };
  if (variant === "fill") return { colorScheme: "light" };
  return { width: sheetBox.width, height: sheetBox.height, colorScheme: "light" };
}

/** In-thread, the inline frame never scrolls itself. Fill and sheet let the email scroll once, inside the frame. */
export function frameHidesOwnScroll(variant: HtmlFrameVariant): boolean {
  return variant === "inline";
}

/**
 * Pixel cap for a collapsed HTML email card. Newsletters lead with a logo and a hero, so the
 * text caps above would stop them partway through the headline. Matches the reading-view CSS.
 */
export function richPreviewBodyCap(length: "small" | "medium" | "large" | "unlimited"): number | null {
  if (length === "small") return 360;
  if (length === "medium") return 520;
  if (length === "large") return 720;
  return null;
}
