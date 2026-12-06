import { clipboard } from "electron";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { filePathsFromUriList, mimeFromFilename, type ClipboardPayloadFile } from "./clipboardFiles.js";

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 20;

export async function readClipboardFiles(): Promise<ClipboardPayloadFile[]> {
  const paths = [
    ...filePathsFromUriList(safeRead("public.file-url")),
    ...filePathsFromUriList(safeRead("text/uri-list")),
  ];
  const unique = [...new Set(paths)].slice(0, MAX_FILES);
  const out: ClipboardPayloadFile[] = [];
  for (const filePath of unique) {
    try {
      const info = await stat(filePath);
      if (!info.isFile() || info.size > MAX_BYTES || info.size === 0) continue;
      const buf = await readFile(filePath);
      const name = path.basename(filePath);
      const mimeType = mimeFromFilename(name);
      out.push({ name, mimeType, dataURL: `data:${mimeType};base64,${buf.toString("base64")}` });
    } catch {
      continue;
    }
  }
  if (out.length) return out;
  try {
    const image = clipboard.readImage();
    if (!image.isEmpty()) {
      out.push({ name: "Pasted image.png", mimeType: "image/png", dataURL: image.toDataURL() });
    }
  } catch {
    return out;
  }
  return out;
}

function safeRead(format: string): string {
  try {
    return clipboard.read(format);
  } catch {
    return "";
  }
}
