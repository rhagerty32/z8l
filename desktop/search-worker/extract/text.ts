import { htmlToText } from "../../src/emailPeel.ts";
import type { Extracted } from "./types.ts";

export function extractText(bytes: Uint8Array, html: boolean): Extracted {
  let text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (html) text = htmlToText(text);
  return { status: text.trim() ? "ok" : "empty", text };
}
