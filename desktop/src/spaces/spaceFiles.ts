import type { Attachment, Conversation, Message, Person } from "../types";
import { normalizeAddress } from "./spaceRules.ts";
import { displayName } from "./spacePeople.ts";

export type SpaceFileKind = "pdf" | "deck" | "sheet" | "image" | "doc" | "other";

export type SpaceFile = {
  key: string;
  name: string;
  ext: string;
  kind: SpaceFileKind;
  bytes: number;
  sender: string;
  sentAt: string;
  conversationID: string;
  messageID: string;
  attachment: Attachment;
};

const EXT_KIND: Record<string, SpaceFileKind> = {
  pdf: "pdf",
  ppt: "deck", pptx: "deck", key: "deck", odp: "deck",
  xls: "sheet", xlsx: "sheet", csv: "sheet", numbers: "sheet", ods: "sheet",
  png: "image", jpg: "image", jpeg: "image", gif: "image", heic: "image", webp: "image",
  doc: "doc", docx: "doc", pages: "doc", txt: "doc", rtf: "doc", odt: "doc",
};

export function fileExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function fileKind(name: string, mimeType?: string): SpaceFileKind {
  const kind = EXT_KIND[fileExt(name)];
  if (kind) return kind;
  if (mimeType?.startsWith("image/")) return "image";
  if (mimeType === "application/pdf") return "pdf";
  return "other";
}

/** Inline images that came with a signature or a calendar file are not "files" anyone traded. */
function isTraded(attachment: Attachment): boolean {
  if (/\.ics$/i.test(attachment.filename) || attachment.mimeType === "text/calendar") return false;
  if (attachment.kind === "image" && attachment.byteCount > 0 && attachment.byteCount < 12_000) return false;
  return Boolean(attachment.filename);
}

/** Every attachment on the Space's threads, newest first, with repeats (same name and size) folded into the newest. */
export function collectFiles(args: {
  threads: Conversation[];
  messages: Record<string, Message[]>;
  people: Record<string, Person>;
  self: ReadonlySet<string>;
}): SpaceFile[] {
  const out = new Map<string, SpaceFile>();
  for (const thread of args.threads) {
    const list = args.messages[thread.id] ?? [];
    for (const message of list) {
      for (const attachment of message.attachments) {
        if (!isTraded(attachment)) continue;
        const key = `${attachment.filename.toLowerCase()}|${attachment.byteCount}`;
        const prev = out.get(key);
        if (prev && Date.parse(prev.sentAt) >= Date.parse(message.sentAt)) continue;
        const from = normalizeAddress(message.from);
        out.set(key, {
          key,
          name: attachment.filename,
          ext: fileExt(attachment.filename),
          kind: fileKind(attachment.filename, attachment.mimeType),
          bytes: attachment.byteCount,
          sender: args.self.has(from) || message.fromSelf ? "you" : displayName(from, args.people, list),
          sentAt: message.sentAt,
          conversationID: thread.id,
          messageID: message.id,
          attachment,
        });
      }
    }
  }
  return [...out.values()].sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

export type FileFilter = "all" | "pdf" | "deck" | "sheet" | "image";

export const FILE_FILTERS: { id: FileFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "pdf", label: "PDFs" },
  { id: "deck", label: "Decks" },
  { id: "sheet", label: "Sheets" },
  { id: "image", label: "Images" },
];

export function filterFiles(files: SpaceFile[], filter: FileFilter, query: string): SpaceFile[] {
  const q = query.trim().toLowerCase();
  return files.filter((file) => (filter === "all" || file.kind === filter) && (!q || file.name.toLowerCase().includes(q) || file.sender.toLowerCase().includes(q)));
}

export function filterCounts(files: SpaceFile[]): Record<FileFilter, number> {
  const counts: Record<FileFilter, number> = { all: files.length, pdf: 0, deck: 0, sheet: 0, image: 0 };
  for (const file of files) if (file.kind in counts && file.kind !== ("all" as string)) counts[file.kind as FileFilter] += 1;
  return counts;
}

/** "This month", then month names (with the year once it is not this year). */
export function groupFilesByMonth(files: SpaceFile[], now: number): { label: string; files: SpaceFile[] }[] {
  const n = new Date(now);
  const groups = new Map<string, SpaceFile[]>();
  for (const file of files) {
    const d = new Date(file.sentAt);
    const label = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth()
      ? "This month"
      : d.toLocaleDateString("en-US", d.getFullYear() === n.getFullYear() ? { month: "long" } : { month: "long", year: "numeric" });
    groups.set(label, [...(groups.get(label) ?? []), file]);
  }
  return [...groups].map(([label, list]) => ({ label, files: list }));
}

/** The short type label on a tile: PDF, PPTX, XLSX, JPG. */
export function typeLabel(file: Pick<SpaceFile, "ext">): string {
  return (file.ext || "file").toUpperCase().slice(0, 4);
}

/** Bytes the Space's light details take on disk: about 5 KB per thread plus 0.4 KB per file name and size. */
export function metadataBytes(threads: number, files: number): number {
  return threads * 5_000 + files * 400;
}
