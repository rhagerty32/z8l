import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CALENDAR_SCOPE, CalendarScopeError, calendarEventsURL, calendarGranted, fetchCalendarEvents, mapCalendarEvent } from "./calendarApi.js";
import { SPACE_BACKFILL_DETAIL, spaceBackfillRequest, MAX_SPACE_QUERY } from "./spaceBackfillPolicy.js";
import { BODY_KEEP_MS, cullStaleBodies } from "./bodyCull.js";
import { buildAuthorizationURL } from "./oauthUrl.js";
import { metaMessage, threadMeta, SPACE_META_BODY_CHARS, SPACE_META_MAX_IDS } from "./spaceMeta.js";
import { SpacesCloud, restUrlFor, type FetchLike } from "./spacesCloud.js";
import { SpacesDb } from "./spacesDb.js";
import type { Message } from "./types.js";

test("calendar: read-only scope, primary calendar URL, paging and field mask", () => {
  assert.equal(CALENDAR_SCOPE, "https://www.googleapis.com/auth/calendar.readonly");
  assert.equal(calendarGranted(["https://www.googleapis.com/auth/gmail.modify"]), false);
  assert.equal(calendarGranted(["https://www.googleapis.com/auth/gmail.modify", CALENDAR_SCOPE]), true);
  const url = new URL(calendarEventsURL({ timeMin: "a", timeMax: "b", pageToken: "p" }));
  assert.equal(url.pathname, "/calendar/v3/calendars/primary/events");
  assert.equal(url.searchParams.get("singleEvents"), "true");
  assert.equal(url.searchParams.get("pageToken"), "p");
  assert.match(url.searchParams.get("fields")!, /attendees\(email,responseStatus\)/);
});

test("calendar: events map to the trimmed row; declined and room attendees are dropped", () => {
  const row = mapCalendarEvent({
    id: "e1",
    status: "confirmed",
    summary: " EPGS weekly sync ",
    description: "<b>Agenda</b><br>fees &amp; install",
    hangoutLink: "https://meet.google.com/abc-defg-hij",
    start: { dateTime: "2026-12-10T14:00:00-07:00" },
    end: { dateTime: "2026-12-10T14:45:00-07:00" },
    organizer: { email: "Carly@EvolutionPGS.com" },
    attendees: [
      { email: "carly@evolutionpgs.com", responseStatus: "accepted" },
      { email: "nope@x.com", responseStatus: "declined" },
      { email: "room@resource.calendar.google.com" },
    ],
  });
  assert.deepEqual(row, {
    id: "e1",
    title: "EPGS weekly sync",
    start: "2026-12-10T21:00:00.000Z",
    end: "2026-12-10T21:45:00.000Z",
    attendees: ["carly@evolutionpgs.com"],
    organizer: "carly@evolutionpgs.com",
    meetLink: "https://meet.google.com/abc-defg-hij",
    description: "Agenda fees & install",
    status: "confirmed",
  });
  assert.equal(mapCalendarEvent({ id: "x" }), null);
  assert.equal(mapCalendarEvent({ id: "x", start: { date: "2026-12-24" } })!.allDay, true);
});

test("calendar: follows pages and treats 401/403 as a revoked grant", async () => {
  const pages = [
    { items: [{ id: "a", start: { dateTime: "2026-12-01T00:00:00Z" } }], nextPageToken: "n2" },
    { items: [{ id: "b", start: { dateTime: "2026-12-02T00:00:00Z" } }] },
  ];
  const seen: string[] = [];
  const ok = (async (input: string | URL | Request) => {
    seen.push(String(input));
    return new Response(JSON.stringify(pages.shift()), { status: 200 });
  }) as typeof fetch;
  const rows = await fetchCalendarEvents("tok", { timeMin: "a", timeMax: "b" }, ok);
  assert.deepEqual(rows.map((r) => r.id), ["a", "b"]);
  assert.match(seen[1], /pageToken=n2/);
  const revoked = (async () => new Response("{}", { status: 403 })) as typeof fetch;
  await assert.rejects(fetchCalendarEvents("tok", { timeMin: "a", timeMax: "b" }, revoked), CalendarScopeError);
});

test("calendar grant is incremental consent on the same account, not a new sign-in", () => {
  const url = new URL(buildAuthorizationURL({ clientID: "c", redirectURI: "http://127.0.0.1:1/cb", state: "s", challenge: "x", scopes: [CALENDAR_SCOPE], incremental: { loginHint: "me@gmail.com" } }));
  assert.equal(url.searchParams.get("scope"), CALENDAR_SCOPE);
  assert.equal(url.searchParams.get("include_granted_scopes"), "true");
  assert.equal(url.searchParams.get("login_hint"), "me@gmail.com");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
});

test("history backfill never fetches full bodies, so the 7-day body rule is untouched", () => {
  assert.notEqual(SPACE_BACKFILL_DETAIL, "full");
  assert.equal(BODY_KEEP_MS, 7 * 24 * 60 * 60 * 1000);
  const now = Date.parse("2026-12-09T00:00:00Z");
  const old = { sentAt: new Date(now - BODY_KEEP_MS - 1000).toISOString(), body: "x".repeat(5000), htmlBody: "<p>x</p>" };
  const fresh = { sentAt: new Date(now - 1000).toISOString(), body: "y".repeat(5000), htmlBody: "<p>y</p>" };
  const out = cullStaleBodies({ t: [old, fresh] }, now);
  assert.ok(out.t[0].body.length < 200);
  assert.equal(out.t[0].htmlBody, undefined);
  assert.equal(out.t[1].body.length, 5000);
  assert.equal(spaceBackfillRequest({ query: "x".repeat(MAX_SPACE_QUERY + 1) }), null);
  assert.deepEqual(spaceBackfillRequest({ query: " from:a.com ", pageToken: "" }), { query: "from:a.com" });
});

test("thread meta for Spaces carries headers and a short excerpt, never HTML or bytes", () => {
  const full: Message = {
    id: "m",
    conversationID: "t",
    from: "carly@evolutionpgs.com",
    fromName: "Carly Ruiz",
    sentAt: "2026-12-09T00:00:00Z",
    body: `<p>${"word ".repeat(400)}</p>`,
    htmlBody: "<table>secret layout</table>",
    quotedBody: "older",
    recipientEmails: ["me@gmail.com"],
    attachments: [{ id: "a", filename: "Fees.pdf", byteCount: 9, kind: "file", dataURL: "data:application/pdf;base64,AAAA", fileURL: "file:///x" }],
  };
  const meta = metaMessage(full);
  assert.ok(meta.body.length <= SPACE_META_BODY_CHARS);
  assert.ok(!meta.body.includes("<"));
  assert.equal(meta.htmlBody, undefined);
  assert.equal(meta.quotedBody, undefined);
  assert.equal(meta.attachments[0].dataURL, undefined);
  assert.equal(meta.attachments[0].fileURL, undefined);
  assert.equal(meta.attachments[0].filename, "Fees.pdf");
  const reads: string[] = [];
  const out = threadMeta(["t", "bad", 7, "t", "x".repeat(300)], (id) => {
    reads.push(id);
    if (id === "bad") throw new Error("boom");
    return [full];
  });
  assert.deepEqual(Object.keys(out), ["t"]);
  assert.deepEqual(reads, ["t", "bad"]);
  assert.deepEqual(threadMeta("nope", () => []), {});
  let n = 0;
  threadMeta(Array.from({ length: SPACE_META_MAX_IDS + 50 }, (_, i) => `id${i}`), () => {
    n += 1;
    return [];
  });
  assert.equal(n, SPACE_META_MAX_IDS);
});

const CONFIG = { functionsUrl: "https://ref.supabase.co/functions/v1", realtimeUrl: "wss://ref.supabase.co/realtime/v1/websocket", anonKey: "anon" };
const USER = "11111111-2222-4333-8444-555555555555";

function fakeCloud(handler: (url: string, init: RequestInit) => Response | Promise<Response>, account: string | null = "me@gmail.com") {
  const calls: { url: string; init: RequestInit }[] = [];
  let now = 1_000_000;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  };
  const cloud = new SpacesCloud({ config: CONFIG, account: () => account, accessToken: async () => "google-token", fetch: fetchImpl, nowSec: () => now });
  return { cloud, calls, advance: (sec: number) => (now += sec) };
}

const session = (email = "me@gmail.com", expiresAt = 1_000_000 + 3600) => new Response(JSON.stringify({ jwt: "jwt-1", userId: USER, email, expiresAt }), { status: 200 });

test("spaces cloud: REST URL comes from the functions URL", () => {
  assert.equal(restUrlFor(CONFIG), "https://ref.supabase.co/rest/v1");
});

test("spaces cloud: one session per hour, sent as the user's JWT with the anon key", async () => {
  let clock = 1_000_000;
  const { cloud, calls, advance } = fakeCloud((url) => (url.endsWith("/spaces-session") ? session("me@gmail.com", clock + 3600) : new Response("[]", { status: 200 })));
  const first = await cloud.pull();
  assert.equal(first.ok, true);
  await cloud.pull();
  assert.equal(calls.filter((c) => c.url.endsWith("/spaces-session")).length, 1);
  const sessionCall = calls[0];
  assert.equal((sessionCall.init.headers as Record<string, string>).Authorization, "Bearer google-token");
  const rest = calls.find((c) => c.url.includes("/rest/v1/spaces"))!;
  assert.equal((rest.init.headers as Record<string, string>).Authorization, "Bearer jwt-1");
  assert.equal((rest.init.headers as Record<string, string>).apikey, "anon");
  advance(3600);
  clock += 3600;
  await cloud.pull();
  assert.equal(calls.filter((c) => c.url.endsWith("/spaces-session")).length, 2, "expired session is renewed");
});

test("spaces cloud: a 401 drops the session and retries once", async () => {
  let rest = 0;
  const { cloud, calls } = fakeCloud((url) => {
    if (url.endsWith("/spaces-session")) return session();
    rest += 1;
    return rest === 1 ? new Response(JSON.stringify({ message: "JWT expired" }), { status: 401 }) : new Response("[]", { status: 200 });
  });
  const res = await cloud.push([{ id: USER }]);
  assert.deepEqual(res, { ok: true, written: 0 });
  assert.equal(calls.filter((c) => c.url.endsWith("/spaces-session")).length, 2);
  const rpc = calls.filter((c) => c.url.endsWith("/rest/v1/rpc/z8l_spaces_upsert"));
  assert.equal(rpc.length, 2);
  assert.deepEqual(JSON.parse(String(rpc[1].init.body)), { p_rows: [{ id: USER }] });
});

test("spaces cloud: refuses a session for another account, unconfigured, signed out, offline", async () => {
  const other = fakeCloud(() => session("someone@else.com"));
  const res = await other.cloud.pull();
  assert.equal(res.ok, false);
  assert.match((res as { error: string }).error, /another account/);

  const off = new SpacesCloud({ config: null, account: () => "me@gmail.com", accessToken: async () => "t", fetch: async () => new Response("[]"), nowSec: () => 0 });
  assert.deepEqual(await off.pull(), { ok: false, error: "Spaces sync is not configured", unconfigured: true });
  assert.equal(off.status().configured, false);

  const signedOut = fakeCloud(() => session(), null);
  assert.equal((await signedOut.cloud.pull()).ok, false);

  const offline = new SpacesCloud({ config: CONFIG, account: () => "me@gmail.com", accessToken: async () => "t", fetch: async () => { throw new TypeError("fetch failed"); }, nowSec: () => 0 });
  const r = await offline.pull();
  assert.equal(r.ok, false);
  assert.equal((r as { offline?: boolean }).offline, true);
});

test("spaces cloud: push validates rows before any network call", async () => {
  const { cloud, calls } = fakeCloud(() => session());
  assert.equal((await cloud.push("nope")).ok, false);
  assert.deepEqual(await cloud.push([]), { ok: true, written: 0 });
  assert.equal((await cloud.push(Array.from({ length: 501 }, () => ({})))).ok, false);
  assert.equal(calls.length, 0);
});

test("spaces cloud: settings upsert targets the user's own row", async () => {
  const { cloud, calls } = fakeCloud((url) => (url.endsWith("/spaces-session") ? session() : new Response(null, { status: 201 })));
  const res = await cloud.saveSettings({ calendarBannerDismissed: true });
  assert.deepEqual(res, { ok: true, saved: true });
  const call = calls.find((c) => c.url.includes("space_settings"))!;
  assert.match(call.url, /on_conflict=user_id/);
  const body = JSON.parse(String(call.init.body));
  assert.equal(body.user_id, USER);
  assert.deepEqual(body.settings, { calendarBannerDismissed: true });
  assert.equal((await cloud.saveSettings([1])).ok, false);
});

test("spaces.sqlite: save, reload in order, refuse junk, keep events and the dismissed flag", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-spaces-"));
  try {
    const file = path.join(dir, "spaces.sqlite");
    const db = new SpacesDb(file);
    const saved = db.saveSpaces([{ id: "b", name: "B" }, { id: "a", name: "A" }, { nope: true }, "x"]);
    assert.equal(saved, 2);
    db.saveEvents([{ id: "e1", start: "2026-12-10T00:00:00Z" }], 42);
    db.setCalendarDismissed(true);
    db.close();
    const again = new SpacesDb(file);
    const snap = again.load();
    assert.deepEqual(snap.spaces.map((s) => (s as { id: string }).id), ["b", "a"]);
    assert.equal(snap.events.length, 1);
    assert.equal(snap.calendarDismissed, true);
    assert.equal(snap.eventsFetchedAt, 42);
    assert.ok(again.bytes() > 0);
    again.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
