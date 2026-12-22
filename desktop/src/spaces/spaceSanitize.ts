import type { CalendarEvent, Space, SpaceBackfill, SpaceKeywordRule, SpacePin, SpaceSwatch, SpaceThumb } from "./spaceTypes";
import { emptyBackfill } from "./spaceTypes.ts";
import { sanitizeRules } from "./spaceRules.ts";
import { defaultThumb } from "./spaceThumb.ts";

const SWATCHES = new Set<SpaceSwatch>(["green", "moss", "purple", "orange", "red", "blue", "pink", "gray"]);
const str = (v: unknown, max = 2000): string => (typeof v === "string" ? v.slice(0, max) : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function thumbOf(v: unknown, name: string, domains: string[]): SpaceThumb {
  const t = v as Partial<{ kind: string; domain: string; letter: string; color: string; dataURL: string }> | null;
  if (t?.kind === "domain" && typeof t.domain === "string" && domains.includes(t.domain)) return { kind: "domain", domain: t.domain };
  if (t?.kind === "custom" && typeof t.dataURL === "string" && /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/.test(t.dataURL) && t.dataURL.length < 300_000) {
    return { kind: "custom", dataURL: t.dataURL };
  }
  if (t?.kind === "monogram") {
    return { kind: "monogram", ...(t.letter ? { letter: str(t.letter, 2) } : {}), ...(t.color && SWATCHES.has(t.color as SpaceSwatch) ? { color: t.color as SpaceSwatch } : {}) };
  }
  return defaultThumb(name, domains);
}

function keywordRules(v: unknown): SpaceKeywordRule[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((r) => r as Partial<SpaceKeywordRule>)
    .filter((r) => (r.kind === "label" || r.kind === "subject" || r.kind === "keyword") && typeof r.value === "string" && r.value.trim())
    .map((r) => ({ kind: r.kind!, value: r.value!.trim().slice(0, 120) }));
}

function closedLoops(v: unknown): { id: string; at: string }[] {
  if (!Array.isArray(v)) return [];
  const out: { id: string; at: string }[] = [];
  for (const raw of v) {
    const item = raw as Partial<{ id: string; at: string }>;
    if (typeof item.id !== "string" || !item.id || item.id.length > 200) continue;
    if (typeof item.at !== "string" || !Number.isFinite(Date.parse(item.at))) continue;
    out.push({ id: item.id, at: item.at });
  }
  return out.slice(-500);
}

function pins(v: unknown): SpacePin[] {
  if (!Array.isArray(v)) return [];
  const out: SpacePin[] = [];
  for (const raw of v) {
    const p = raw as Partial<{ kind: string; id: string; name: string }>;
    if (p.kind === "thread" && typeof p.id === "string") out.push({ kind: "thread", id: p.id });
    else if (p.kind === "file" && typeof p.id === "string") out.push({ kind: "file", id: p.id, name: str(p.name, 300) });
  }
  return out.slice(0, 3);
}

function backfill(v: unknown): SpaceBackfill {
  const b = v as Partial<SpaceBackfill> | null;
  if (!b || typeof b !== "object") return emptyBackfill();
  const status = ["idle", "local", "history", "done", "paused"].includes(String(b.status)) ? (b.status as SpaceBackfill["status"]) : "idle";
  const cursors: Record<string, string> = {};
  if (b.cursors && typeof b.cursors === "object") for (const [k, c] of Object.entries(b.cursors)) if (typeof c === "string") cursors[k] = c;
  return {
    status,
    coveredKey: strs(b.coveredKey),
    cursors,
    historyFound: num(b.historyFound) ?? 0,
    localMs: num(b.localMs),
    localFound: num(b.localFound),
    startedAt: num(b.startedAt),
    finishedAt: num(b.finishedAt),
    meetingsMatched: num(b.meetingsMatched),
  };
}

/** A Space read back from disk. Anything malformed becomes a safe default; a row with no id or name is dropped. */
export function sanitizeSpace(raw: unknown): Space | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, 80);
  const name = str(r.name, 80).trim();
  if (!id || !name) return null;
  // Joined shared Spaces lived only as local mirrors. Keep the Space as a solo filter over this Mac's mail.
  const localId = id.startsWith("shared:") ? newLocalId() : id;
  const rulesRaw = (r.rules ?? {}) as Record<string, unknown>;
  const rules = sanitizeRules({
    domains: strs(rulesRaw.domains),
    emails: strs(rulesRaw.emails),
    exclusions: strs(rulesRaw.exclusions),
    keywordRules: keywordRules(rulesRaw.keywordRules),
  });
  const savedAt = num(r.updatedAt) ?? Date.now();
  // An owner Space that was linked keeps its local id. Bump the edit time so a solo tombstone cannot hide it.
  const updatedAt = r.shared ? Math.max(savedAt + 1, Date.now()) : savedAt;
  return {
    id: localId,
    name,
    description: str(r.description, 300),
    thumb: thumbOf(r.thumb, name, rules.domains),
    rules,
    muted: strs(r.muted).map((e) => e.toLowerCase()),
    pins: pins(r.pins),
    closedLoops: closedLoops(r.closedLoops),
    note: str(r.note, 4000),
    noteEditedAt: num(r.noteEditedAt),
    offlineAttachments: r.offlineAttachments === true,
    createdAt: num(r.createdAt) ?? Date.now(),
    updatedAt,
    ...(num(r.deletedAt) ? { deletedAt: num(r.deletedAt) } : {}),
    backfill: backfill(r.backfill),
    ...localThreadFields(r),
  };
}

function newLocalId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export type FormerSharedSpace = {
  name: string;
  description?: string;
  rules?: { domains?: string[]; emails?: string[]; exclusions?: string[] };
};

/**
 * Sharing hid some solo Spaces behind a shared copy. After the share UI is gone, revive a
 * tombstoned Space with the same name, or add a solo Space from the leftover shared cache.
 */
export function recoverFormerSharedSpaces(local: Space[], cached: FormerSharedSpace[]): Space[] {
  const out = local.map((space) => ({ ...space }));
  const liveNames = new Set(out.filter((space) => !space.deletedAt).map((space) => space.name.trim().toLowerCase()));
  for (const item of cached) {
    const name = item.name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (liveNames.has(key)) continue;
    const tomb = out.find((space) => space.deletedAt && space.name.trim().toLowerCase() === key);
    const now = Date.now();
    if (tomb) {
      const { deletedAt: _drop, ...rest } = tomb;
      Object.assign(tomb, rest, { deletedAt: undefined, updatedAt: Math.max(now, tomb.updatedAt + 1) });
      delete tomb.deletedAt;
    } else {
      const rules = sanitizeRules({
        domains: item.rules?.domains ?? [],
        emails: item.rules?.emails ?? [],
        exclusions: item.rules?.exclusions ?? [],
        keywordRules: [],
      });
      out.push({
        id: newLocalId(),
        name: name.slice(0, 80),
        description: (item.description ?? "").slice(0, 300),
        thumb: defaultThumb(name, rules.domains),
        rules,
        muted: [],
        pins: [],
        closedLoops: [],
        note: "",
        offlineAttachments: false,
        createdAt: now,
        updatedAt: now,
        backfill: emptyBackfill(),
      });
    }
    liveNames.add(key);
  }
  return out;
}

/** Hand-added and excluded thread lists. Malformed values are dropped. */
function localThreadFields(r: Record<string, unknown>): Pick<Space, "manualThreads" | "excludedThreads"> {
  const out: Pick<Space, "manualThreads" | "excludedThreads"> = {};
  const manual = strs(r.manualThreads).slice(0, 2000);
  if (manual.length) out.manualThreads = manual;
  const excluded = strs(r.excludedThreads).slice(0, 5000);
  if (excluded.length) out.excludedThreads = excluded;
  return out;
}

export function sanitizeEvents(raw: unknown): CalendarEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is CalendarEvent => {
    const x = e as Partial<CalendarEvent>;
    return typeof x?.id === "string" && typeof x.title === "string" && typeof x.start === "string" && Array.isArray(x.attendees);
  });
}
