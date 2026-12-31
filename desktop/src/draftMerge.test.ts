import assert from "node:assert/strict";
import test from "node:test";
import {
  captureDraftCandidates,
  decideDraftMerge,
  draftContentHash,
  draftSyncLeaseDecision,
  remoteDraftIsPartial,
  remoteGoneDisposition,
  savedDraftDisposition,
} from "./draftMerge.ts";

const parts = (html: string) => ({
  html,
  to: ["a@example.com"],
  cc: [],
  bcc: [],
  subject: "Hello",
  files: [],
});

test("content hash ignores Gmail's HTML rewriting of the same words", () => {
  assert.equal(
    draftContentHash(parts("<p>Hi there</p><p>Second line</p>")),
    draftContentHash(parts('<div dir="ltr">Hi there<br><br>Second line</div>')),
  );
  assert.notEqual(draftContentHash(parts("<p>Hi</p>")), draftContentHash(parts("<p>Hi!</p>")));
});

test("merge: phone edit adopts when local did not change since base", () => {
  const base = draftContentHash(parts("<p>base</p>"));
  assert.equal(
    decideDraftMerge({
      baseHash: base,
      localHash: base,
      remoteHash: draftContentHash(parts("<p>phone edit</p>")),
      localEmpty: false,
      remotePartial: false,
      tombstoned: false,
    }),
    "adopt",
  );
});

test("merge: local edit pushes when remote did not change since base", () => {
  const base = draftContentHash(parts("<p>base</p>"));
  assert.equal(
    decideDraftMerge({
      baseHash: base,
      localHash: draftContentHash(parts("<p>local edit</p>")),
      remoteHash: base,
      localEmpty: false,
      remotePartial: false,
      tombstoned: false,
    }),
    "push",
  );
});

test("fault: phone-edit conflict preserves remote instead of silent overwrite", () => {
  const base = draftContentHash(parts("<p>base</p>"));
  assert.equal(
    decideDraftMerge({
      baseHash: base,
      localHash: draftContentHash(parts("<p>typed here</p>")),
      remoteHash: draftContentHash(parts("<p>typed on phone</p>")),
      localEmpty: false,
      remotePartial: false,
      tombstoned: false,
    }),
    "conflict",
  );
});

test("fault: partial/snippet remote draft is never adopted", () => {
  assert.equal(remoteDraftIsPartial({ isPartial: true, body: "full looking text" }), true);
  assert.equal(remoteDraftIsPartial({ body: "a truncated snippet of the draft…" }), true);
  assert.equal(remoteDraftIsPartial({ body: "short", htmlBody: "<p>short</p>" }), false);
  const base = draftContentHash(parts("<p>base</p>"));
  assert.equal(
    decideDraftMerge({
      baseHash: base,
      localHash: base,
      remoteHash: draftContentHash(parts("<p>snippet</p>")),
      localEmpty: true,
      remotePartial: true,
      tombstoned: false,
    }),
    "skip-partial",
  );
});

test("fault: delete-to-empty during in-flight save discards the returned draft id", () => {
  assert.equal(
    savedDraftDisposition({
      epochAtStart: 3,
      epochNow: 4, // emptied while saving
      paused: false,
      fingerprintSaved: "fp",
      fingerprintNow: "",
      localEmptyNow: true,
    }),
    "discard",
  );
  assert.equal(
    savedDraftDisposition({
      epochAtStart: 3,
      epochNow: 3,
      paused: true, // send started while saving
      fingerprintSaved: "fp",
      fingerprintNow: "fp",
      localEmptyNow: false,
    }),
    "discard",
  );
  assert.equal(
    savedDraftDisposition({
      epochAtStart: 3,
      epochNow: 3,
      paused: false,
      fingerprintSaved: "fp1",
      fingerprintNow: "fp2", // typed during the save
      localEmptyNow: false,
    }),
    "keep-and-resave",
  );
});

test("fault: remote delete + local edit never recreates for the same content", () => {
  assert.equal(
    remoteGoneDisposition({ remoteGoneFingerprint: "fp", fingerprintNow: "fp", localEmptyNow: false }),
    "stay-gone",
  );
  assert.equal(
    remoteGoneDisposition({ remoteGoneFingerprint: "fp", fingerprintNow: "fp-new-typing", localEmptyNow: false }),
    "create-fresh",
  );
  assert.equal(
    remoteGoneDisposition({ remoteGoneFingerprint: "fp", fingerprintNow: "", localEmptyNow: true }),
    "discard",
  );
});

test("send capture is plural: adopted id-less, open, parked, and thread copies", () => {
  const candidates = captureDraftCandidates({
    links: [
      { draftId: "open-draft", gmailMessageID: "m-open" },
      { draftId: "", gmailMessageID: "m-adopted" },
      undefined,
    ],
    storedDraftIds: ["parked-draft", "open-draft"],
    messages: [
      { isDraft: true, gmailMessageID: "m-thread-copy" },
      { isDraft: true, scheduledAt: "2027-01-01T00:00:00Z", gmailMessageID: "m-scheduled" },
      { isDraft: false, gmailMessageID: "m-real" },
    ],
  });
  assert.deepEqual(candidates.draftIds.sort(), ["open-draft", "parked-draft"]);
  assert.deepEqual(candidates.messageIDs.sort(), ["m-adopted", "m-open", "m-thread-copy"]);
});

test("pop-out window follows the sync lease; stale leader is replaced", () => {
  assert.equal(
    draftSyncLeaseDecision({
      holder: { windowId: "main", at: 1000 },
      windowId: "popout",
      now: 2000,
      staleMs: 6000,
    }),
    "follow",
  );
  assert.equal(
    draftSyncLeaseDecision({
      holder: { windowId: "main", at: 1000 },
      windowId: "popout",
      now: 9000,
      staleMs: 6000,
    }),
    "lead",
  );
  assert.equal(
    draftSyncLeaseDecision({ holder: null, windowId: "popout", now: 0, staleMs: 6000 }),
    "lead",
  );
});
