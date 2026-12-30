export type ClipboardPayloadFile = {
  name: string;
  mimeType: string;
  dataURL: string;
};

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
  mp3: "audio/mpeg",
};

/** `public.file-url` and `text/uri-list` values from the macOS clipboard. */
export function filePathsFromUriList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.toLowerCase().startsWith("file://")) continue;
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(trimmed).pathname);
    } catch {
      continue;
    }
    if (/^\/[A-Za-z]:\//.test(pathname)) pathname = pathname.slice(1);
    if (!pathname || seen.has(pathname)) continue;
    seen.add(pathname);
    out.push(pathname);
  }
  return out;
}

export function mimeFromFilename(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}
