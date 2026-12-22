import { compileSignature } from "./signatureLibrary.ts";
import { getLibrary } from "./signatureStore.ts";

/** Plain and HTML forms of every saved signature, so emptiness checks can ignore them. */
export function configuredSignatureTexts(): string[] {
  const out: string[] = [];
  for (const sig of getLibrary().signatures) {
    const html = compileSignature(sig).trim();
    if (!html) continue;
    out.push(html);
    const plain = html
      .replace(/<\s*br\s*\/?\s*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|\u00a0/gi, " ")
      .replace(/&middot;/gi, "·")
      .replace(/\s+/g, " ")
      .trim();
    if (plain) out.push(plain);
  }
  return out;
}
