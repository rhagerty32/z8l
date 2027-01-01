/** Gmail's own attachment ceiling. Files in the 20-25MB band used to download, then silently vanish. */
export const MAX_ATTACHMENT_BYTES = 25_000_000;

export function attachmentTooLargeMessage(
  filename: string | undefined,
  byteCount: number,
  source = "Gmail",
): string {
  const mb = (byteCount / 1_000_000).toFixed(1);
  const name = filename?.trim() ? `“${filename.trim()}”` : "This attachment";
  return `${name} is ${mb} MB, over z8l's 25 MB preview limit. Open it in ${source} to download it.`;
}

export function attachmentOverLimit(byteCount: number | undefined | null): boolean {
  return typeof byteCount === "number" && byteCount > MAX_ATTACHMENT_BYTES;
}
