/**
 * Read a .docx (a zip of OOXML parts) into a document the viewer can render.
 * Same zip reader as spreadsheets. Loaded only when a Word file is opened.
 */

import { SheetCorruptError, SheetPasswordError } from "../sheet/bytes.ts";
import { ZipArchive } from "../sheet/zip.ts";
import { documentHasContent, parseDocumentXml, parseRels, readNumbering, readStyles, type DocxContext } from "./parseDocument.ts";
import { MAX_DOCX_BYTES, docxError, type DocxParseResult } from "./model.ts";

const IMAGE_CAP = 12_000_000;

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.replace(/^\/+/, "");
  const parts = base.split("/").filter(Boolean);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(decodeURIComponent(part));
  }
  return parts.join("/");
}

function imageMime(name: string, bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49) return "image/gif";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57) return "image/webp";
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "svg") return "image/svg+xml";
  return null;
}

function toDataUrl(mime: string, bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const chunk = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

/** Decode an attachment src (data: URL or blob URL) to bytes. */
export async function bytesFromSrc(src: string): Promise<Uint8Array> {
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    const meta = src.slice(5, comma);
    const payload = src.slice(comma + 1);
    if (/;base64/i.test(meta)) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(payload));
  }
  const response = await fetch(src);
  if (!response.ok) throw new Error("Could not read the file.");
  return new Uint8Array(await response.arrayBuffer());
}

export async function parseDocx(bytes: Uint8Array): Promise<DocxParseResult> {
  if (bytes.byteLength === 0) return docxError("empty");
  if (bytes.byteLength > MAX_DOCX_BYTES) return docxError("too-large");
  try {
    const zip = new ZipArchive(bytes);
    if (zip.has("EncryptionInfo") || zip.has("EncryptedPackage")) return docxError("password");
    const xml = await zip.readText("word/document.xml");
    if (!xml) return docxError("corrupt");
    const relsXml = await zip.readText("word/_rels/document.xml.rels");
    const stylesXml = await zip.readText("word/styles.xml");
    const numberingXml = await zip.readText("word/numbering.xml");
    const rels = relsXml ? parseRels(relsXml) : new Map();
    const images = new Map<string, string>();
    for (const [id, rel] of rels) {
      if (rel.kind !== "image") continue;
      const data = await zip.read(resolvePath("word", rel.target));
      if (!data || data.byteLength === 0 || data.byteLength > IMAGE_CAP) continue;
      const mime = imageMime(rel.target, data);
      if (!mime) continue;
      images.set(id, toDataUrl(mime, data));
    }
    const ctx: DocxContext = {
      rels,
      styles: stylesXml ? readStyles(stylesXml) : new Map(),
      numbering: numberingXml ? readNumbering(numberingXml) : new Map(),
      images,
    };
    const doc = parseDocumentXml(xml, ctx);
    if (!documentHasContent(doc)) return docxError("empty");
    return { ok: true, doc };
  } catch (error) {
    if (error instanceof SheetPasswordError) return docxError("password");
    if (error instanceof SheetCorruptError) return docxError("corrupt");
    return docxError("corrupt");
  }
}
