import { createHash } from "node:crypto";
import type { RelayConfig } from "./relayConfig.js";
import type { FetchLike, SpacesCloudSession } from "./spacesCloud.js";

export type { FetchLike };

/**
 * Parser flags: a badly parsed message, posted to `public.parser_flags` so the
 * nightly loop can improve HTML / quote / signature / layout handling.
 *
 * Same Google → `spaces-session` JWT pattern as settingsCloud / spacesCloud:
 * renew 120 s before expiry, retry once on 401. `user_id` is never sent —
 * Postgres defaults it to `auth.uid()` and RLS checks the same.
 */

export const PARSER_FLAG_CATEGORIES = ["html", "quote", "signature", "layout", "smart_card", "other"] as const;
export type ParserFlagCategory = (typeof PARSER_FLAG_CATEGORIES)[number];

export const PARSER_FLAG_LIMITS = {
  descriptionChars: 4000,
  correctionChars: 20_000,
  rawHtmlBytes: 2_097_152,
  parsedHtmlBytes: 1_048_576,
  plainTextBytes: 524_288,
  quotedBodyBytes: 524_288,
  signatureBodyBytes: 131_072,
  subjectChars: 2000,
  senderDomainChars: 253,
} as const;

const SESSION_SLACK_SEC = 120;

export type ParserFlagsDeps = {
  config: RelayConfig | null;
  account(): string | null;
  accessToken(): Promise<string>;
  fetch: FetchLike;
  nowSec(): number;
  appVersion: string;
  platform: string;
};

export type ParserFlagResult = { ok: true; id?: string } | { ok: false; error: string; offline?: boolean; unconfigured?: boolean };

export type ParserFlagRow = {
  app_version: string;
  platform: string;
  gmail_message_id: string | null;
  rfc_message_id: string | null;
  sender_domain: string | null;
  subject: string | null;
  category: ParserFlagCategory;
  description: string;
  correction: string | null;
  raw_html: string | null;
  plain_text: string | null;
  quoted_body: string | null;
  signature_body: string | null;
  parsed_html: string | null;
  parsed_meta: Record<string, unknown>;
  hints: Record<string, unknown>;
  content_sha256: string;
};

class CloudError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly offline = false,
  ) {
    super(message);
  }
}

function isCategory(value: unknown): value is ParserFlagCategory {
  return typeof value === "string" && (PARSER_FLAG_CATEGORIES as readonly string[]).includes(value);
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function asText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function charLength(value: string): number {
  return [...value].length;
}

function truncateChars(value: string, max: number): { value: string; truncated: boolean } {
  const chars = [...value];
  if (chars.length <= max) return { value, truncated: false };
  return { value: chars.slice(0, max).join(""), truncated: true };
}

/** Cut on a UTF-8 boundary so Postgres `octet_length` never rejects the row. */
export function truncateUtf8(value: string, maxBytes: number): { value: string; truncated: boolean } {
  const buf = Buffer.from(value, "utf8");
  if (buf.length <= maxBytes) return { value, truncated: false };
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
  return { value: buf.subarray(0, end).toString("utf8"), truncated: true };
}

function optionalBytes(value: unknown, maxBytes: number, field: string, truncated: string[]): string | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const next = truncateUtf8(value, maxBytes);
  if (next.truncated) truncated.push(field);
  return next.value.length ? next.value : null;
}

function optionalChars(value: unknown, max: number, field: string, truncated: string[]): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const next = truncateChars(trimmed, max);
  if (next.truncated) truncated.push(field);
  return next.value;
}

/** Host of a From address (`Name <a@b.com>` or `a@b.com`). Null when there isn't one. */
export function senderDomainFrom(from: string | null | undefined): string | null {
  const raw = (from ?? "").trim();
  if (!raw) return null;
  const angle = /<([^>]+)>/.exec(raw);
  const email = (angle?.[1] ?? raw).trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at < 0) return null;
  const domain = email.slice(at + 1).replace(/\.+$/, "");
  if (!domain.includes(".") || /\s/.test(domain) || charLength(domain) > PARSER_FLAG_LIMITS.senderDomainChars) return null;
  return domain;
}

export function parserFlagPlatform(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return "macos";
  if (platform === "win32") return "windows";
  return platform;
}

export function contentSha256(parts: {
  category: string;
  description: string;
  raw_html: string | null;
  plain_text: string | null;
}): string {
  const canonical = `${parts.category}\n${parts.description}\n${parts.raw_html ?? ""}\n${parts.plain_text ?? ""}`;
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function buildParserFlagRow(
  input: unknown,
  opts: { appVersion: string; platform: string },
): { ok: true; row: ParserFlagRow } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, error: "Flag payload must be an object" };
  const raw = input as Record<string, unknown>;
  if (!isCategory(raw.category)) return { ok: false, error: "Pick a category" };
  if (typeof raw.description !== "string") return { ok: false, error: "Describe what looks wrong" };
  const descriptionTrimmed = raw.description.trim();
  if (!descriptionTrimmed) return { ok: false, error: "Describe what looks wrong" };

  const truncated: string[] = [];
  const descriptionCut = truncateChars(descriptionTrimmed, PARSER_FLAG_LIMITS.descriptionChars);
  if (descriptionCut.truncated) truncated.push("description");
  const description = descriptionCut.value;
  if (!description) return { ok: false, error: "Describe what looks wrong" };

  const parsedMeta = asObject(raw.parsed_meta);
  const from = asText(raw.from) ?? (typeof parsedMeta.from === "string" ? parsedMeta.from : null);
  const sender_domain = senderDomainFrom(asText(raw.sender_domain)) ?? senderDomainFrom(from);

  const row: ParserFlagRow = {
    app_version: opts.appVersion.slice(0, 64) || "unknown",
    platform: opts.platform.slice(0, 32) || "unknown",
    gmail_message_id: optionalChars(raw.gmail_message_id, 256, "gmail_message_id", truncated),
    rfc_message_id: optionalChars(raw.rfc_message_id, 998, "rfc_message_id", truncated),
    sender_domain,
    subject: optionalChars(raw.subject, PARSER_FLAG_LIMITS.subjectChars, "subject", truncated),
    category: raw.category,
    description,
    correction: optionalChars(raw.correction, PARSER_FLAG_LIMITS.correctionChars, "correction", truncated),
    raw_html: optionalBytes(raw.raw_html, PARSER_FLAG_LIMITS.rawHtmlBytes, "raw_html", truncated),
    plain_text: optionalBytes(raw.plain_text, PARSER_FLAG_LIMITS.plainTextBytes, "plain_text", truncated),
    quoted_body: optionalBytes(raw.quoted_body, PARSER_FLAG_LIMITS.quotedBodyBytes, "quoted_body", truncated),
    signature_body: optionalBytes(raw.signature_body, PARSER_FLAG_LIMITS.signatureBodyBytes, "signature_body", truncated),
    parsed_html: optionalBytes(raw.parsed_html, PARSER_FLAG_LIMITS.parsedHtmlBytes, "parsed_html", truncated),
    parsed_meta: truncated.length ? { ...parsedMeta, truncatedFields: truncated } : parsedMeta,
    hints: asObject(raw.hints),
    content_sha256: "",
  };
  row.content_sha256 = contentSha256(row);
  return { ok: true, row };
}

export class ParserFlags {
  private session: SpacesCloudSession | null = null;
  private inflight: Promise<SpacesCloudSession> | null = null;

  constructor(private readonly deps: ParserFlagsDeps) {}

  reset(): void {
    this.session = null;
    this.inflight = null;
  }

  private async ensureSession(): Promise<SpacesCloudSession> {
    const config = this.deps.config;
    if (!config) throw new CloudError("Parser flags are not configured", 0);
    const account = this.deps.account()?.toLowerCase() ?? null;
    if (!account) throw new CloudError("Not signed in with Google", 401);
    const cached = this.session;
    if (cached && cached.email === account && cached.expiresAt - SESSION_SLACK_SEC > this.deps.nowSec()) return cached;
    this.inflight ??= (async () => {
      try {
        const token = await this.deps.accessToken();
        const response = await this.send(`${config.functionsUrl}/spaces-session`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, apikey: config.anonKey, "Content-Type": "application/json" },
          body: "{}",
        });
        const body = (await response.json()) as Partial<SpacesCloudSession>;
        if (typeof body.jwt !== "string" || typeof body.userId !== "string" || typeof body.email !== "string" || typeof body.expiresAt !== "number") {
          throw new CloudError("Spaces session response was malformed", 502);
        }
        if (body.email.toLowerCase() !== account) throw new CloudError("Spaces session is for another account", 409);
        const session = { userId: body.userId, email: body.email.toLowerCase(), jwt: body.jwt, expiresAt: body.expiresAt };
        this.session = session;
        return session;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    let response: Response;
    try {
      response = await this.deps.fetch(url, init);
    } catch {
      throw new CloudError("Supabase is unreachable", 0, true);
    }
    if (!response.ok) {
      let detail = "";
      try {
        const body = (await response.json()) as { error?: unknown; message?: unknown };
        detail = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : "";
      } catch {
        // Non-JSON error body.
      }
      throw new CloudError(detail ? `Supabase ${response.status}: ${detail}` : `Supabase ${response.status}`, response.status, response.status >= 500);
    }
    return response;
  }

  private async rest(path: string, init: RequestInit = {}): Promise<Response> {
    const config = this.deps.config!;
    for (let attempt = 0; ; attempt += 1) {
      const session = await this.ensureSession();
      try {
        return await this.send(`${config.restUrl}/${path}`, {
          ...init,
          headers: {
            apikey: config.anonKey,
            Authorization: `Bearer ${session.jwt}`,
            "Content-Type": "application/json",
            ...(init.headers ?? {}),
          },
        });
      } catch (error) {
        if (attempt === 0 && error instanceof CloudError && error.status === 401) {
          this.reset();
          continue;
        }
        throw error;
      }
    }
  }

  submit(payload: unknown): Promise<ParserFlagResult> {
    if (!this.deps.config) return Promise.resolve({ ok: false, error: "Parser flags are not configured", unconfigured: true });
    const built = buildParserFlagRow(payload, { appVersion: this.deps.appVersion, platform: this.deps.platform });
    if (!built.ok) return Promise.resolve(built);
    return this.post(built.row);
  }

  private async post(row: ParserFlagRow): Promise<ParserFlagResult> {
    try {
      const response = await this.rest("parser_flags", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(row),
      });
      let id: string | undefined;
      try {
        const body = (await response.json()) as unknown;
        const first = Array.isArray(body) ? body[0] : body;
        if (first && typeof first === "object" && typeof (first as { id?: unknown }).id === "string") {
          id = (first as { id: string }).id;
        }
      } catch {
        // Representation missing is still a successful insert.
      }
      return id ? { ok: true, id } : { ok: true };
    } catch (error) {
      if (error instanceof CloudError) return { ok: false, error: error.message, offline: error.offline || undefined };
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}
