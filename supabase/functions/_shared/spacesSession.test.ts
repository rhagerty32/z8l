import assert from "node:assert/strict";
import test from "node:test";
import { handleSpacesSession, spacesClaims, supabaseSpacesAccounts, SPACES_TOKEN_TTL_SEC, type SpacesSessionDeps } from "./spacesSession.ts";
import { fetchGoogleHd, GOOGLE_TOKENINFO_URL, GOOGLE_USERINFO_URL, verifyGoogleIdentity, verifyGoogleUser } from "./google.ts";
import { verifyHs256 } from "./jwt.ts";
import { RelayError } from "./errors.ts";
import { fakeFetch, json } from "./testKit.ts";

const SECRET = "test-secret-at-least-32-characters-long!!";
const USER = "11111111-2222-4333-8444-555555555555";
const NOW = 1_800_000_000;
const CLIENT_ID = "123-z8l.apps.googleusercontent.com";

function deps(over: Partial<SpacesSessionDeps> = {}): SpacesSessionDeps {
  return {
    verifyIdentity: async () => ({ email: "Ryan@Example.com", sub: "1093" }),
    accounts: { ensure: async () => USER },
    jwtSecret: SECRET,
    nowSec: () => NOW,
    ...over,
  };
}

const post = (auth = "Bearer google-token") => new Request("https://x/functions/v1/spaces-session", { method: "POST", headers: { authorization: auth } });

test("claims: authenticated role, sub is the auth user, one hour", () => {
  const c = spacesClaims(USER.toUpperCase(), "Ryan@Example.com", NOW);
  assert.equal(c.sub, USER);
  assert.equal(c.role, "authenticated");
  assert.equal(c.aud, "authenticated");
  assert.equal(c.email, "ryan@example.com");
  assert.equal(c.exp, NOW + SPACES_TOKEN_TTL_SEC);
  assert.throws(() => spacesClaims("not-a-uuid", "a@b.c", NOW));
});

test("session: a verified Google token gets a signed JWT for the linked user", async () => {
  let ensured: unknown = null;
  const res = await handleSpacesSession(post(), deps({ accounts: { ensure: async (id) => ((ensured = id), USER) } }));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { jwt: string; userId: string; email: string; expiresAt: number };
  assert.deepEqual(ensured, { sub: "1093", email: "ryan@example.com" });
  assert.equal(body.userId, USER);
  assert.equal(body.email, "ryan@example.com");
  const claims = await verifyHs256(body.jwt, SECRET, NOW);
  assert.equal(claims.sub, USER);
  assert.equal(claims.role, "authenticated");
  assert.equal(body.expiresAt, NOW + SPACES_TOKEN_TTL_SEC);
});

test("session: wrong method, no bearer, bad token, unconfigured, store down", async () => {
  assert.equal((await handleSpacesSession(new Request("https://x", { method: "GET" }), deps())).status, 405);
  assert.equal((await handleSpacesSession(post(""), deps())).status, 401);
  const rejected = await handleSpacesSession(post(), deps({ verifyIdentity: async () => { throw new RelayError(401, "Google rejected the token"); } }));
  assert.equal(rejected.status, 401);
  assert.equal((await handleSpacesSession(post(), deps({ jwtSecret: null }))).status, 500);
  assert.equal((await handleSpacesSession(post(), deps({ accounts: null }))).status, 500);
  const logs: string[] = [];
  const down = await handleSpacesSession(post(), deps({ accounts: { ensure: async () => { throw new Error("secret detail"); } }, log: (m) => logs.push(m) }));
  assert.equal(down.status, 500);
  assert.deepEqual(await down.json(), { error: "internal error" });
  assert.ok(logs.every((l) => !l.includes("secret detail")));
});

test("accounts: an existing link is reused without touching Auth", async () => {
  const f = fakeFetch({ "https://p.supabase.co/rest/v1/rpc/z8l_spaces_account": () => json(USER) });
  const id = await supabaseSpacesAccounts("https://p.supabase.co", "service", f.fn).ensure({ sub: "1093", email: "r@x.com" });
  assert.equal(id, USER);
  assert.equal(f.calls.length, 1);
  assert.equal((f.calls[0].init?.headers as Record<string, string>).Authorization, "Bearer service");
});

test("accounts: first sign-in creates a confirmed Auth user and links it", async () => {
  const f = fakeFetch({
    "https://p.supabase.co/rest/v1/rpc/z8l_spaces_account": () => json(null),
    "https://p.supabase.co/auth/v1/admin/users": () => json({ id: USER }),
    "https://p.supabase.co/rest/v1/rpc/z8l_spaces_link": () => json(USER),
  });
  const id = await supabaseSpacesAccounts("https://p.supabase.co", "service", f.fn).ensure({ sub: "1093", email: "r@x.com" });
  assert.equal(id, USER);
  const created = JSON.parse(String(f.calls[1].init?.body));
  assert.equal(created.email_confirm, true);
  assert.equal(created.app_metadata.provider, "google");
  assert.equal(created.password, undefined);
  assert.deepEqual(JSON.parse(String(f.calls[2].init?.body)), { p_sub: "1093", p_email: "r@x.com", p_user: USER });
});

test("accounts: an email that already has an Auth user is linked, not duplicated", async () => {
  const f = fakeFetch({
    "https://p.supabase.co/rest/v1/rpc/z8l_spaces_account": () => json(null),
    "https://p.supabase.co/auth/v1/admin/users": () => json({ msg: "already registered" }, 422),
    "https://p.supabase.co/rest/v1/rpc/z8l_spaces_user_by_email": () => json(USER),
    "https://p.supabase.co/rest/v1/rpc/z8l_spaces_link": () => json(USER),
  });
  assert.equal(await supabaseSpacesAccounts("https://p.supabase.co", "service", f.fn).ensure({ sub: "1093", email: "r@x.com" }), USER);
  const broken = fakeFetch({
    "https://p.supabase.co/rest/v1/rpc/z8l_spaces_account": () => json(null),
    "https://p.supabase.co/auth/v1/admin/users": () => json({}, 500),
  });
  await assert.rejects(supabaseSpacesAccounts("https://p.supabase.co", "service", broken.fn).ensure({ sub: "1", email: "r@x.com" }), (e: unknown) => e instanceof RelayError && e.status === 502);
});

test("verifyGoogleIdentity needs Google's account id; verifyGoogleUser still does not", async () => {
  const info = (extra: Record<string, unknown>) => fakeFetch({ [GOOGLE_TOKENINFO_URL]: () => json({ aud: CLIENT_ID, azp: CLIENT_ID, email: "r@x.com", email_verified: "true", expires_in: "3000", ...extra }) });
  const certs = async () => [];
  const opts = { allowedClientIds: [CLIENT_ID], nowSec: NOW };
  assert.deepEqual(await verifyGoogleIdentity("ya29.token", { fetch: info({ sub: "1093" }).fn, certs }, opts), { email: "r@x.com", sub: "1093" });
  await assert.rejects(verifyGoogleIdentity("ya29.token", { fetch: info({}).fn, certs }, opts), (e: unknown) => e instanceof RelayError && e.status === 401);
  await assert.rejects(verifyGoogleIdentity("ya29.token", { fetch: info({ sub: "bad sub!" }).fn, certs }, opts));
  assert.deepEqual(await verifyGoogleUser("ya29.token", { fetch: info({}).fn, certs }, opts), { email: "r@x.com" });
  await assert.rejects(verifyGoogleIdentity("ya29.token", { fetch: info({ sub: "1", aud: "other" }).fn, certs }, opts));
});

test("session: stores the Workspace hd from Google userinfo and returns it", async () => {
  const stored: unknown[] = [];
  const res = await handleSpacesSession(post(), deps({
    lookupHd: async () => "spotparking.com",
    accounts: { ensure: async () => USER, setHd: async (sub, hd) => void stored.push([sub, hd]) },
  }));
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as { hd: string }).hd, "spotparking.com");
  assert.deepEqual(stored, [["1093", "spotparking.com"]]);
});

test("session: unknown hd leaves the stored value alone; a failed hd write never blocks sign-in", async () => {
  const stored: unknown[] = [];
  const unknown = await handleSpacesSession(post(), deps({ lookupHd: async () => undefined, accounts: { ensure: async () => USER, setHd: async (s, h) => void stored.push([s, h]) } }));
  assert.equal(unknown.status, 200);
  assert.equal("hd" in ((await unknown.json()) as object), false);
  assert.equal(stored.length, 0);
  const failing = await handleSpacesSession(post(), deps({ lookupHd: async () => "x.com", accounts: { ensure: async () => USER, setHd: async () => { throw new Error("no rpc yet"); } } }));
  assert.equal(failing.status, 200);
});

test("fetchGoogleHd: Workspace domain, null for personal Gmail, undefined when Google is unreachable", async () => {
  const f = (body: unknown, status = 200) => fakeFetch({ [GOOGLE_USERINFO_URL]: () => json(body, status) }).fn;
  assert.equal(await fetchGoogleHd("ya29.a", f({ email: "r@spotparking.com", hd: "SpotParking.com" })), "spotparking.com");
  assert.equal(await fetchGoogleHd("ya29.a", f({ email: "r@gmail.com" })), null);
  assert.equal(await fetchGoogleHd("ya29.a", f({}, 401)), undefined);
  assert.equal(await fetchGoogleHd("ya29.a", async () => { throw new Error("offline"); }), undefined);
  const sent = fakeFetch({ [GOOGLE_USERINFO_URL]: () => json({ hd: "a.com" }) });
  await fetchGoogleHd("ya29.secret", sent.fn);
  assert.equal((sent.calls[0].init?.headers as Record<string, string>).authorization, "Bearer ya29.secret");
});

test("accounts.setHd calls z8l_spaces_set_hd with the service key", async () => {
  const f = fakeFetch({ "https://p.supabase.co/rest/v1/rpc/z8l_spaces_set_hd": () => json(null) });
  await supabaseSpacesAccounts("https://p.supabase.co", "service", f.fn).setHd!("1093", "spotparking.com");
  assert.deepEqual(JSON.parse(String(f.calls[0].init?.body)), { p_sub: "1093", p_hd: "spotparking.com" });
});

test("accounts.setHd accepts the empty 204 PostgREST returns for a void function", async () => {
  const f = fakeFetch({ "https://p.supabase.co/rest/v1/rpc/z8l_spaces_set_hd": () => new Response(null, { status: 204 }) });
  await supabaseSpacesAccounts("https://p.supabase.co", "service", f.fn).setHd!("1093", "spotparking.com");
  assert.equal(f.calls.length, 1);
});
