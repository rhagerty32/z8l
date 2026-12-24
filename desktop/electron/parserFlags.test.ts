import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  PARSER_FLAG_LIMITS,
  ParserFlags,
  buildParserFlagRow,
  contentSha256,
  parserFlagPlatform,
  senderDomainFrom,
  truncateUtf8,
  type FetchLike,
} from "./parserFlags.js";

const CONFIG = {
  functionsUrl: "https://ref.supabase.co/functions/v1",
  realtimeUrl: "wss://ref.supabase.co/realtime/v1/websocket",
  restUrl: "https://ref.supabase.co/rest/v1",
  anonKey: "anon",
};
const USER = "11111111-2222-4333-8444-555555555555";
const FLAG_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

function session(email = "me@gmail.com", expiresAt = 1_000_000 + 3600, jwt = "jwt-1") {
  return new Response(JSON.stringify({ jwt, userId: USER, email, expiresAt }), { status: 200 });
}

function fakeFlags(handler: (url: string, init: RequestInit) => Response | Promise<Response>, account: string | null = "me@gmail.com") {
  const calls: { url: string; init: RequestInit }[] = [];
  let now = 1_000_000;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  };
  const flags = new ParserFlags({
    config: CONFIG,
    account: () => account,
    accessToken: async () => "google-token",
    fetch: fetchImpl,
    nowSec: () => now,
    appVersion: "0.1.45",
    platform: "macos",
  });
  return { flags, calls, advance: (sec: number) => (now += sec) };
}

const sample = {
  category: "html" as const,
  description: "The quoted reply was left in the bubble.",
  correction: "Strip the gmail_quote block.",
  gmail_message_id: "18abc",
  rfc_message_id: "<id@mail.example>",
  sender_domain: "acme.com",
  subject: "Re: invoices",
  raw_html: "<div>Hi<blockquote>old</blockquote></div>",
  plain_text: "Hi\n> old",
  quoted_body: "> old",
  signature_body: "--\nJane",
  parsed_html: "<p>Hi</p>",
  parsed_meta: { from: "jane@acme.com", threadId: "t1", isRichLayout: false, plainFallback: false },
  hints: { hideSignature: true, senderName: "Jane" },
};

test("sender_domain: bare address, angle-addr, Name <email>, junk", () => {
  assert.equal(senderDomainFrom("jane@acme.com"), "acme.com");
  assert.equal(senderDomainFrom("Jane Doe <jane@acme.com>"), "acme.com");
  assert.equal(senderDomainFrom("Notifications <no-reply@mail.linear.app>"), "mail.linear.app");
  assert.equal(senderDomainFrom("  JANE@Acme.COM  "), "acme.com");
  assert.equal(senderDomainFrom("not-an-email"), null);
  assert.equal(senderDomainFrom("jane@localhost"), null);
  assert.equal(senderDomainFrom(""), null);
  assert.equal(senderDomainFrom(null), null);
});

test("parserFlagPlatform maps darwin and win32", () => {
  assert.equal(parserFlagPlatform("darwin"), "macos");
  assert.equal(parserFlagPlatform("win32"), "windows");
  assert.equal(parserFlagPlatform("linux"), "linux");
});

test("content_sha256 is hex SHA-256 of category + description + raw_html + plain_text", () => {
  const hash = contentSha256({
    category: "html",
    description: "bad quote",
    raw_html: "<p>x</p>",
    plain_text: "x",
  });
  const expected = createHash("sha256").update("html\nbad quote\n<p>x</p>\nx", "utf8").digest("hex");
  assert.equal(hash, expected);
  assert.match(hash, /^[0-9a-f]{64}$/);
});

test("buildParserFlagRow fills the PostgREST shape, omits user_id, hashes truncated content", () => {
  const built = buildParserFlagRow(sample, { appVersion: "0.1.45", platform: "macos" });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  const { row } = built;
  assert.equal(row.app_version, "0.1.45");
  assert.equal(row.platform, "macos");
  assert.equal(row.category, "html");
  assert.equal(row.description, sample.description);
  assert.equal(row.gmail_message_id, "18abc");
  assert.equal(row.sender_domain, "acme.com");
  assert.equal(row.raw_html, sample.raw_html);
  assert.equal(row.parsed_html, sample.parsed_html);
  assert.deepEqual(row.hints, sample.hints);
  assert.equal((row as { user_id?: unknown }).user_id, undefined);
  assert.equal(row.content_sha256, contentSha256(row));
  assert.equal("truncatedFields" in row.parsed_meta, false);
});

test("sender_domain is derived from parsed_meta.from when omitted", () => {
  const built = buildParserFlagRow(
    { category: "other", description: "layout is off", parsed_meta: { from: "Alerts <ops@mail.stripe.com>" } },
    { appVersion: "1", platform: "macos" },
  );
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.row.sender_domain, "mail.stripe.com");
});

test("empty description and unknown category are rejected before any POST", () => {
  const empty = buildParserFlagRow({ category: "html", description: "   " }, { appVersion: "1", platform: "macos" });
  assert.equal(empty.ok, false);
  const bad = buildParserFlagRow({ category: "nope", description: "x" }, { appVersion: "1", platform: "macos" });
  assert.equal(bad.ok, false);
  const missing = buildParserFlagRow(null, { appVersion: "1", platform: "macos" });
  assert.equal(missing.ok, false);
});

test("description and correction are truncated to char limits and recorded in parsed_meta", () => {
  const description = "é".repeat(PARSER_FLAG_LIMITS.descriptionChars + 8);
  const correction = "x".repeat(PARSER_FLAG_LIMITS.correctionChars + 1);
  const built = buildParserFlagRow({ category: "other", description, correction }, { appVersion: "1", platform: "macos" });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal([...built.row.description].length, PARSER_FLAG_LIMITS.descriptionChars);
  assert.equal([...built.row.correction!].length, PARSER_FLAG_LIMITS.correctionChars);
  assert.deepEqual(built.row.parsed_meta.truncatedFields, ["description", "correction"]);
});

test("body fields are truncated on UTF-8 byte boundaries under the DB octet_length caps", () => {
  const raw = "a".repeat(PARSER_FLAG_LIMITS.rawHtmlBytes + 20);
  const parsed = "b".repeat(PARSER_FLAG_LIMITS.parsedHtmlBytes + 1);
  const plain = "c".repeat(PARSER_FLAG_LIMITS.plainTextBytes + 1);
  const quoted = "d".repeat(PARSER_FLAG_LIMITS.quotedBodyBytes + 1);
  const signature = "e".repeat(PARSER_FLAG_LIMITS.signatureBodyBytes + 1);
  const built = buildParserFlagRow(
    { category: "layout", description: "card overflow", raw_html: raw, parsed_html: parsed, plain_text: plain, quoted_body: quoted, signature_body: signature },
    { appVersion: "1", platform: "macos" },
  );
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(Buffer.byteLength(built.row.raw_html!, "utf8"), PARSER_FLAG_LIMITS.rawHtmlBytes);
  assert.equal(Buffer.byteLength(built.row.parsed_html!, "utf8"), PARSER_FLAG_LIMITS.parsedHtmlBytes);
  assert.equal(Buffer.byteLength(built.row.plain_text!, "utf8"), PARSER_FLAG_LIMITS.plainTextBytes);
  assert.equal(Buffer.byteLength(built.row.quoted_body!, "utf8"), PARSER_FLAG_LIMITS.quotedBodyBytes);
  assert.equal(Buffer.byteLength(built.row.signature_body!, "utf8"), PARSER_FLAG_LIMITS.signatureBodyBytes);
  assert.deepEqual(built.row.parsed_meta.truncatedFields, ["raw_html", "plain_text", "quoted_body", "signature_body", "parsed_html"]);
  assert.equal(built.row.content_sha256, contentSha256(built.row));
});

test("truncateUtf8 does not split a multi-byte character", () => {
  const value = "aaé"; // é is 2 bytes; total 4
  const cut = truncateUtf8(value, 3);
  assert.equal(cut.truncated, true);
  assert.equal(cut.value, "aa");
  assert.ok(Buffer.byteLength(cut.value, "utf8") <= 3);
});

test("parser flags: POST uses the user JWT, anon key, and no user_id", async () => {
  const { flags, calls } = fakeFlags((url) =>
    url.endsWith("/spaces-session") ? session() : new Response(JSON.stringify([{ id: FLAG_ID }]), { status: 201 }),
  );
  const res = await flags.submit(sample);
  assert.deepEqual(res, { ok: true, id: FLAG_ID });
  const sessionCall = calls[0];
  assert.ok(sessionCall.url.endsWith("/spaces-session"));
  assert.equal((sessionCall.init.headers as Record<string, string>).Authorization, "Bearer google-token");
  const rest = calls.find((c) => c.url.endsWith("/rest/v1/parser_flags"));
  assert.ok(rest);
  const headers = rest.init.headers as Record<string, string>;
  assert.equal(headers.apikey, "anon");
  assert.equal(headers.Authorization, "Bearer jwt-1");
  assert.equal(headers.Prefer, "return=representation");
  const body = JSON.parse(String(rest.init.body)) as Record<string, unknown>;
  assert.equal(body.user_id, undefined);
  assert.equal(body.category, "html");
  assert.equal(body.app_version, "0.1.45");
  assert.equal(typeof body.content_sha256, "string");
});

test("parser flags: a 401 drops the session and retries once", async () => {
  let rest = 0;
  const { flags, calls } = fakeFlags((url) => {
    if (url.endsWith("/spaces-session")) return session("me@gmail.com", 1_000_000 + 3600, rest === 0 ? "jwt-old" : "jwt-new");
    rest += 1;
    return rest === 1
      ? new Response(JSON.stringify({ message: "JWT expired" }), { status: 401 })
      : new Response(JSON.stringify([{ id: FLAG_ID }]), { status: 201 });
  });
  const res = await flags.submit(sample);
  assert.deepEqual(res, { ok: true, id: FLAG_ID });
  assert.equal(calls.filter((c) => c.url.endsWith("/spaces-session")).length, 2);
  const posts = calls.filter((c) => c.url.endsWith("/rest/v1/parser_flags"));
  assert.equal(posts.length, 2);
  assert.equal((posts[0].init.headers as Record<string, string>).Authorization, "Bearer jwt-old");
  assert.equal((posts[1].init.headers as Record<string, string>).Authorization, "Bearer jwt-new");
});

test("parser flags: refuses unconfigured, signed out, offline, and bad payload without POST", async () => {
  const off = new ParserFlags({
    config: null,
    account: () => "me@gmail.com",
    accessToken: async () => "t",
    fetch: async () => new Response("[]"),
    nowSec: () => 0,
    appVersion: "1",
    platform: "macos",
  });
  assert.deepEqual(await off.submit(sample), { ok: false, error: "Parser flags are not configured", unconfigured: true });

  const signedOut = fakeFlags(() => session(), null);
  const signed = await signedOut.flags.submit(sample);
  assert.equal(signed.ok, false);
  assert.match((signed as { error: string }).error, /[Nn]ot signed in/);

  const offline = new ParserFlags({
    config: CONFIG,
    account: () => "me@gmail.com",
    accessToken: async () => "t",
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
    nowSec: () => 0,
    appVersion: "1",
    platform: "macos",
  });
  const r = await offline.submit(sample);
  assert.equal(r.ok, false);
  assert.equal((r as { offline?: boolean }).offline, true);

  const { flags, calls } = fakeFlags(() => session());
  const bad = await flags.submit({ category: "html", description: "" });
  assert.equal(bad.ok, false);
  assert.equal(calls.length, 0);
});

test("parser flags: a 500 surfaces the PostgREST message", async () => {
  const { flags } = fakeFlags((url) =>
    url.endsWith("/spaces-session")
      ? session()
      : new Response(JSON.stringify({ message: "new row violates check constraint" }), { status: 500 }),
  );
  const res = await flags.submit(sample);
  assert.equal(res.ok, false);
  assert.match((res as { error: string }).error, /check constraint/);
});

test("preload exposes submitParserFlag", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const source = fs.readFileSync(path.join(here, "..", "electron", "preload.cjs"), "utf8");
  assert.match(source, /submitParserFlag/);
  assert.match(source, /z8l:submit-parser-flag/);
});
