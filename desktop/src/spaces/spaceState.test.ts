import test from "node:test";
import assert from "node:assert/strict";
import {
  buildStages,
  finishHistory,
  finishLocal,
  historyQueries,
  isBuilding,
  newRuleKeys,
  pendingQueries,
  recordPage,
  resetBackfill,
  resumeStatus,
  startLocal,
  TERMS_PER_QUERY,
  gmailLabelTerm,
} from "./spaceBackfill.ts";
import { defaultThumb, monogramLetter, nextThumbSource, reconcileThumb, sameSiteIcon, swatchFor, thumbCandidates, thumbOptions } from "./spaceThumb.ts";
import { recoverFormerSharedSpaces, sanitizeSpace } from "./spaceSanitize.ts";
import { canSync, liveSpaces, mergeCloud, rowToSpace, spaceToRow, TOMBSTONE_KEEP_MS } from "./spaceCloud.ts";
import { rules, space } from "./spaceTestKit.ts";
import { emptyBackfill } from "./spaceTypes.ts";

test("two-stage backfill: local pass, then resumable history, then done", () => {
  let s = space({ rules: rules({ domains: ["evolutionpgs.com", "parkrevpass.com"], keywordRules: [{ kind: "label", value: "Clients/EPGS" }] }) });
  s = { ...s, backfill: startLocal(s.backfill, 1) };
  assert.equal(isBuilding(s.backfill), true);
  s = { ...s, backfill: finishLocal(s, 23, 412.4, 2) };
  assert.equal(s.backfill.status, "history");
  assert.equal(s.backfill.localFound, 23);
  assert.equal(s.backfill.localMs, 412);
  const queries = pendingQueries(s);
  assert.equal(queries.length, 2);
  assert.match(queries[0], /^\{from:evolutionpgs\.com to:evolutionpgs\.com cc:evolutionpgs\.com from:parkrevpass\.com/);
  assert.equal(queries[1], "label:clients-epgs");
  // One page in, then quit: the cursor survives and resume continues from it.
  s = { ...s, backfill: recordPage(s.backfill, queries[0], "TOKEN2", 25) };
  s = { ...s, backfill: resumeStatus({ ...s.backfill, status: "local" }) };
  assert.equal(s.backfill.status, "history");
  assert.deepEqual(pendingQueries(s), queries);
  assert.equal(s.backfill.cursors[queries[0]], "TOKEN2");
  s = { ...s, backfill: recordPage(recordPage(s.backfill, queries[0], "", 10), queries[1], "", 7) };
  assert.equal(s.backfill.historyFound, 42);
  assert.deepEqual(pendingQueries(s), []);
  s = { ...s, backfill: finishHistory(s, 6, 3) };
  assert.equal(s.backfill.status, "done");
  assert.deepEqual(s.backfill.cursors, {});
  assert.equal(buildStages(s, { granted: false, done: false }).percent, 100);
});

test("a finished Space backfill does not search again until a rule is new", () => {
  const done = space({ rules: rules({ domains: ["evolutionpgs.com"] }) });
  const full = { ...done, backfill: finishHistory(done, 0, 1) };
  assert.equal(full.backfill.coveredKey.includes("share:full"), false);
  assert.deepEqual(pendingQueries(full), []);
});

test("a later rule change only backfills the new rule; removing a rule needs nothing", () => {
  const done = space({ rules: rules({ domains: ["evolutionpgs.com"] }) });
  const covered = { ...done, backfill: finishHistory(done, 0, 1) };
  assert.deepEqual(newRuleKeys(covered), []);
  const added = { ...covered, rules: rules({ domains: ["evolutionpgs.com"], emails: ["marcus@gmail.com"] }) };
  assert.deepEqual(newRuleKeys(added), ["e:marcus@gmail.com"]);
  assert.deepEqual(pendingQueries(added), ["{from:marcus@gmail.com to:marcus@gmail.com cc:marcus@gmail.com}"]);
  const removed = { ...covered, rules: rules() };
  assert.deepEqual(pendingQueries(removed), []);
  assert.equal(finishLocal(removed, 0, 1, 2).status, "done");
});

test("history queries group people, do not carry exclusions, and stay short", () => {
  const many = Array.from({ length: TERMS_PER_QUERY + 2 }, (_, i) => `d${i}.com`);
  const qs = historyQueries(rules({ domains: many, exclusions: ["noreply@d0.com", "@spam.com", "bot@"] }));
  assert.equal(qs.length, 2);
  // No -from: Gmail negation is thread-level and would drop threads the
  // local judge admits through another member. The judge filters instead.
  assert.ok(qs.every((q) => !q.includes("-from:")));
  assert.ok(qs.every((q) => q.length < 1500));
  assert.equal(gmailLabelTerm("Clients/EPGS Main"), "label:clients-epgs-main");
});

test("re-run backfill resets coverage and cursors", () => {
  const b = resetBackfill({ ...emptyBackfill(), status: "done", coveredKey: ["d:x.com"], cursors: { q: "" }, historyFound: 9, meetingsMatched: 3 });
  assert.deepEqual(b, { status: "idle", coveredKey: [], cursors: {}, historyFound: 0, meetingsMatched: 3 });
});

test("thumbnail: only the domain's own site, then the monogram", () => {
  assert.deepEqual(thumbCandidates("evolutionpgs.com"), [
    "https://evolutionpgs.com/apple-touch-icon.png",
    "https://evolutionpgs.com/apple-touch-icon-precomposed.png",
    "https://www.evolutionpgs.com/apple-touch-icon.png",
    "https://evolutionpgs.com/favicon.ico",
    "https://evolutionpgs.com/favicon.png",
    "https://evolutionpgs.com/favicon.svg",
  ]);
  assert.ok(thumbCandidates("evolutionpgs.com").every((url) => new URL(url).hostname.endsWith("evolutionpgs.com")));
  const declared = "https://evolutionpgs.com/wp-content/themes/evolution/img/favicon.png";
  assert.equal(sameSiteIcon("evolutionpgs.com", declared), true);
  assert.equal(sameSiteIcon("evolutionpgs.com", "https://icons.duckduckgo.com/ip3/evolutionpgs.com.ico"), false);
  assert.equal(nextThumbSource("evolutionpgs.com", new Set(thumbCandidates("evolutionpgs.com")), [declared]), declared);
  const failed = new Set(thumbCandidates("evolutionpgs.com"));
  assert.equal(nextThumbSource("evolutionpgs.com", failed), null);
  assert.deepEqual(thumbCandidates("localhost"), []);
  assert.equal(monogramLetter("  #tradewinds"), "T");
  assert.equal(monogramLetter("EPGS", "z"), "Z");
  assert.equal(swatchFor("EPGS"), swatchFor("epgs"));
  assert.deepEqual(defaultThumb("New", []), { kind: "monogram", color: swatchFor("New") });
  const s = space({ thumb: { kind: "domain", domain: "gone.com" }, rules: rules({ domains: ["evolutionpgs.com"] }) });
  assert.deepEqual(reconcileThumb(s), { kind: "domain", domain: "evolutionpgs.com" });
  assert.equal(thumbOptions(s).length, 2);
});

test("sanitizeSpace drops junk and keeps tombstones", () => {
  assert.equal(sanitizeSpace(null), null);
  assert.equal(sanitizeSpace({ id: "x" }), null);
  const s = sanitizeSpace({ id: "x", name: " EPGS ", rules: { domains: ["B.com", 3] }, deletedAt: 5, note: "n".repeat(10_000) });
  assert.ok(s);
  assert.equal(s!.name, "EPGS");
  assert.equal(s!.deletedAt, 5);
  assert.ok(s!.note.length <= 4000);
});

test("sanitizeSpace keeps an owner Space as solo and turns a joined mirror into a solo Space", () => {
  const mirror = sanitizeSpace({
    id: "shared:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "EPGS",
    rules: { domains: ["evolutionpgs.com"], emails: [], exclusions: [], keywordRules: [] },
  });
  assert.ok(mirror);
  assert.equal(mirror!.id.startsWith("shared:"), false);
  assert.match(mirror!.id, /^[0-9a-f-]{36}$/i);
  assert.equal(mirror!.name, "EPGS");
  const owner = sanitizeSpace({
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "EPGS",
    updatedAt: 2_000,
    shared: { spaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", role: "owner", orgDomain: "spotparking.com" },
    manualThreads: ["t1"],
  });
  assert.ok(owner);
  assert.equal("shared" in owner!, false);
  assert.deepEqual(owner!.manualThreads, ["t1"]);
  assert.ok(owner!.updatedAt > 2_000, "unlink bumps updatedAt so a solo tombstone cannot hide the Space");
});

test("recoverFormerSharedSpaces revives a tombstoned Space that sharing had replaced", () => {
  const local = [
    space({ id: "ba5f84cc-8fe4-4346-ab8b-ba6ff967f61e", name: "United" }),
    space({ id: "c92e54bf-c240-45b4-b07e-f2f55fa5d273", name: "EPGS", deletedAt: 5, updatedAt: 5 }),
  ];
  const next = recoverFormerSharedSpaces(local, [{ name: "EPGS", description: "", rules: { domains: ["evolutionpgs.com"], emails: [], exclusions: [] } }]);
  const epgs = next.find((s) => s.name === "EPGS");
  assert.ok(epgs);
  assert.equal(epgs!.deletedAt, undefined);
  assert.equal(epgs!.id, "c92e54bf-c240-45b4-b07e-f2f55fa5d273");
  assert.equal(next.filter((s) => !s.deletedAt).map((s) => s.name).sort().join(","), "EPGS,United");
});

test("cloud rows round-trip; backfill never leaves the Mac", () => {
  const s = space({ note: "Carly owns fees", noteEditedAt: 1_700_000_000_000, pins: [{ kind: "thread", id: "t1" }], muted: ["a@b.com"], backfill: { ...emptyBackfill(), status: "history", cursors: { q: "tok" }, historyFound: 9 } });
  const row = spaceToRow(s);
  assert.equal("backfill" in row, false);
  assert.equal(JSON.stringify(row).includes("tok"), false);
  const back = rowToSpace(row as unknown as Record<string, unknown>)!;
  assert.deepEqual(spaceToRow(back), row);
  assert.equal(back.backfill.status, "idle");
  assert.deepEqual(back.backfill.cursors, {});
  assert.equal(back.backfill.historyFound, 0);
  assert.equal(rowToSpace({ ...row, id: "not-a-uuid" }), null);
  assert.equal(canSync({ id: "legacy-id" }), false);
});

test("merge: newer edit wins each way, equal timestamps converge, remote-only Spaces arrive", () => {
  const base = space({ updatedAt: 1000 });
  const localBackfill = { ...emptyBackfill(), status: "done" as const, coveredKey: ["d:evolutionpgs.com"] };
  const local = [{ ...base, backfill: localBackfill, closedLoops: [{ id: "t", at: "2026-01-01T00:00:00.000Z" }] }];
  const remoteNewer = spaceToRow({ ...base, name: "EPGS (renamed)", rules: rules({ domains: ["evolutionpgs.com", "parkrevpass.com"] }), updatedAt: 2000 });
  const a = mergeCloud(local, [remoteNewer as unknown as Record<string, unknown>], 5000);
  assert.equal(a.spaces[0].name, "EPGS (renamed)");
  assert.deepEqual(a.spaces[0].backfill, localBackfill, "keeps this Mac's backfill");
  assert.deepEqual(a.spaces[0].closedLoops, [{ id: "t", at: "2026-01-01T00:00:00.000Z" }]);
  assert.deepEqual(a.rebuild, [base.id]);
  assert.deepEqual(a.push, []);

  const remoteOlder = spaceToRow({ ...base, name: "Old", updatedAt: 500 });
  const b = mergeCloud(local, [remoteOlder as unknown as Record<string, unknown>], 5000);
  assert.equal(b.spaces[0].name, "EPGS");
  assert.equal(b.push.length, 1);

  const same = mergeCloud(local, [spaceToRow(base) as unknown as Record<string, unknown>], 5000);
  assert.deepEqual(same.push, []);

  const other = space({ id: "0b7c2f1e-1111-4222-8333-944455556666", name: "ParkEngage" });
  const c = mergeCloud(local, [spaceToRow(base) as unknown as Record<string, unknown>, spaceToRow(other) as unknown as Record<string, unknown>], 5000);
  assert.deepEqual(c.spaces.map((x) => x.name), ["EPGS", "ParkEngage"]);
  assert.deepEqual(c.rebuild, [other.id]);

  const unsynced = mergeCloud(local, [], 5000);
  assert.equal(unsynced.push.length, 1, "never reached the server: push it");
});

test("merge: tombstones hide deletes everywhere and age out once both sides agree", () => {
  const base = space({ updatedAt: 1000 });
  const deletedRemote = spaceToRow({ ...base, deletedAt: 2000, updatedAt: 2000 });
  const a = mergeCloud([base], [deletedRemote as unknown as Record<string, unknown>], 3000);
  assert.equal(liveSpaces(a.spaces).length, 0);
  assert.equal(a.rebuild.length, 0);
  const old = 2000 + TOMBSTONE_KEEP_MS + 1;
  const b = mergeCloud(a.spaces, [deletedRemote as unknown as Record<string, unknown>], old);
  assert.equal(b.spaces.length, 0);
  // A remote-only tombstone never shows up.
  const c = mergeCloud([], [deletedRemote as unknown as Record<string, unknown>], 3000);
  assert.equal(c.spaces.length, 0);
  // A local delete is pushed so other Macs hide it.
  const d = mergeCloud([{ ...base, deletedAt: 4000, updatedAt: 4000 }], [spaceToRow(base) as unknown as Record<string, unknown>], 5000);
  assert.equal(d.push.length, 1);
  assert.ok(d.push[0].deletedAt);
});

test("removing an exclusion re-runs the include queries", () => {
  const withExclusion = space({
    rules: rules({ domains: ["evolutionpgs.com"], exclusions: ["noreply@evolutionpgs.com"] }),
  });
  const covered = { ...withExclusion, backfill: finishHistory(withExclusion, 0, 1) };
  assert.deepEqual(newRuleKeys(covered), []);
  const removed = { ...covered, rules: rules({ domains: ["evolutionpgs.com"] }) };
  assert.deepEqual(newRuleKeys(removed), ["d:evolutionpgs.com"]);
  assert.equal(pendingQueries(removed).length, 1, "the finished cursor does not block the re-run");
  // Adding an exclusion alone needs no fetch.
  const added = { ...covered, rules: rules({ domains: ["evolutionpgs.com"], exclusions: ["noreply@evolutionpgs.com", "bot@evolutionpgs.com"] }) };
  assert.deepEqual(pendingQueries(added), []);
});
