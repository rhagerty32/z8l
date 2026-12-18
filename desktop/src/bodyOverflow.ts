/** A collapsed body is likely taller than the preview. The first paint can clamp it without a layout read. */
export function bodyLikelyOverflows(message: { body?: string; htmlBody?: string }): boolean {
  const text = (message.body ?? "").trim();
  if (text.length > 700) return true;
  const html = message.htmlBody ?? "";
  return /<img\b/i.test(html) || /<table\b/i.test(html);
}
