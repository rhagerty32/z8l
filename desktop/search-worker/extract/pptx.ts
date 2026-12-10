import { ZipArchive } from "../../src/sheet/zip.ts";
import { decodeHtmlEntities } from "../../src/htmlEntities.ts";
import type { Extracted } from "./types.ts";

/** Slide text runs (`<a:t>`) in slide order. */
export async function extractPptx(bytes: Uint8Array): Promise<Extracted> {
  let zip: ZipArchive;
  try {
    zip = new ZipArchive(bytes);
  } catch {
    return { status: "corrupt", text: "" };
  }
  if (zip.has("EncryptionInfo") || zip.has("EncryptedPackage")) return { status: "password", text: "" };
  const slides = [...zip.entries.keys()]
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)![1]) - Number(/(\d+)\.xml$/.exec(b)![1]));
  const out: string[] = [];
  for (const name of slides) {
    const xml = await zip.readText(name);
    if (!xml) continue;
    const paragraphs = xml.split(/<\/a:p>/).map((para) =>
      [...para.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeHtmlEntities(m[1]!)).join(""),
    );
    const text = paragraphs.filter((p) => p.trim()).join("\n");
    if (text) out.push(text);
  }
  const text = out.join("\n\n");
  return { status: text.trim() ? "ok" : "empty", text };
}
