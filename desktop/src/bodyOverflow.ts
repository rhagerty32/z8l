/**
 * A collapsed body is likely taller than the preview. The first paint can clamp it without a layout read.
 * `cap` is the preview height in pixels. A layout table is not enough: mail clients wrap a short note in one.
 */
export function bodyLikelyOverflows(
  message: { body?: string; htmlBody?: string },
  cap: number | null = 260,
): boolean {
  if (cap == null) return false;
  const text = (message.body ?? "").trim();
  // About 80 characters on a line, and about 22px for that line.
  const limit = Math.round((cap / 22) * 80);
  if (text.length > limit) return true;
  return /<img\b/i.test(message.htmlBody ?? "");
}
