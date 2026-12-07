type ClipboardLike = { writeText: (text: string) => Promise<void> };

/** Copy text. Resolves false when the clipboard refuses, so the button can say so. */
export async function copyText(text: string, clipboard: ClipboardLike | undefined = globalThis.navigator?.clipboard): Promise<boolean> {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
