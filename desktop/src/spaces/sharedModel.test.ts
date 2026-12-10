import test from "node:test";
import assert from "node:assert/strict";
import {
  activityText,
  firstName,
  mergeThreads,
  nameFromEmail,
  sharedViewOf,
  storageBytes,
  storageLevel,
  viaLabel,
  workspaceDomain,
  type SharedSpaceRows,
} from "./sharedModel.ts";
import { sharedPreviewSeed } from "../uiPreviewShared.ts";

const seed = sharedPreviewSeed("shared-threads");
const rows = seed.state.snapshot!.spaces[0] as unknown as SharedSpaceRows;
const ME = seed.state.snapshot!.userId!;
const names = new Map([["tanner@spotparking.com", "Tanner Pratt"]]);
const view = sharedViewOf(rows, ME, names);
const hex = (n: number) => n.toString(16).padStart(64, "0");

test("names: email local parts become readable names; first name splits on space", () => {
  assert.equal(nameFromEmail("marcus.hale.ops@gmail.com"), "Marcus Hale Ops");
  assert.equal(firstName("Tanner Pratt"), "Tanner");
  assert.equal(workspaceDomain("spotparking.com"), "spotparking.com");
  assert.equal(workspaceDomain(null), null);
  assert.equal(workspaceDomain("not a domain"), null);
});

test("view: me, members with names, invites flagged outside the org, threads grouped by root", () => {
  assert.equal(view.me?.role, "owner");
  assert.equal(view.members.length, 4);
  assert.equal(view.members.find((m) => m.email === "tanner@spotparking.com")?.name, "Tanner Pratt");
  assert.deepEqual(view.invites.map((i) => i.outside), [false, true]);
  const crew = view.threads.find((t) => t.rootKey === hex(10))!;
  assert.equal(crew.messages.length, 4);
  assert.deepEqual(crew.messages.map((m) => m.sentAt), [...crew.messages.map((m) => m.sentAt)].sort((a, b) => a - b));
  assert.equal(crew.pinned, true);
  assert.equal(crew.archived, null, "the newest body is still hot");
  const onboarding = view.threads.find((t) => t.rootKey === hex(60))!;
  assert.equal(onboarding.archived, "ttl");
  const ops = view.threads.find((t) => t.rootKey === hex(50))!;
  assert.equal(ops.archived, "storage");
});

test("view: excluded list keeps the label the excluder saved, never the body", () => {
  assert.equal(view.excluded.length, 2);
  assert.equal(view.excluded[0]?.keyType, "thread");
  assert.ok(view.excluded.some((e) => e.label === "Re: Q1 comp review" && e.sender === "Carly Ruiz"));
});

test("merge: my threads fold with their shared root; teammate-only threads appear once; filters", () => {
  const local = [
    { id: "ep-fees", lastAt: Date.now() - 1000 },
    { id: "ep-signed", lastAt: Date.now() - 6 * 86_400_000 },
    { id: "ep-other", lastAt: Date.now() - 2000 },
  ];
  const roots = { "ep-fees": hex(1), "ep-signed": hex(2) };
  const all = mergeThreads(local, view, roots, "everyone");
  const fees = all.find((i) => i.id === "ep-fees");
  assert.equal(fees?.kind, "local");
  assert.ok(fees?.kind === "local" && fees.shared?.rootKey === hex(1));
  assert.deepEqual(fees?.via.length, 1, "Tanner also shares it");
  assert.equal(all.filter((i) => i.kind === "shared" && i.thread.rootKey === hex(1)).length, 0, "folded, not duplicated");
  assert.ok(all.some((i) => i.kind === "shared" && i.thread.rootKey === hex(10)));
  for (let i = 1; i < all.length; i++) assert.ok(all[i - 1]!.lastAt >= all[i]!.lastAt);

  const mine = mergeThreads(local, view, roots, "mine");
  assert.ok(mine.every((i) => i.kind === "local"));
  assert.equal(mine.length, 3);

  const mates = mergeThreads(local, view, roots, "teammates");
  assert.ok(mates.some((i) => i.id === "ep-fees"), "mine but also a teammate's");
  assert.ok(!mates.some((i) => i.id === "ep-signed"), "only I share it");
  assert.ok(!mates.some((i) => i.id === "ep-other"));

  const hidden = mergeThreads(local, view, roots, "everyone", new Set(["ep-fees"]));
  assert.ok(!hidden.some((i) => i.id === "ep-fees"));
});

test("via label, storage level and storage units", () => {
  const tanner = view.members.find((m) => m.email === "tanner@spotparking.com")!;
  const jessa = view.members.find((m) => m.email === "jessa@spotparking.com")!;
  assert.equal(viaLabel([tanner.userId], view.members), "Tanner Pratt");
  assert.equal(viaLabel([tanner.userId, jessa.userId], view.members), "Tanner Pratt +1");
  assert.equal(viaLabel([], view.members), "a teammate");
  assert.equal(storageLevel(view.storage), "ok");
  const near = sharedViewOf(sharedPreviewSeed("shared-storage").state.snapshot!.spaces[0] as unknown as SharedSpaceRows, ME);
  assert.equal(storageLevel(near.storage), "evicting");
  assert.equal(storageLevel(null), "ok");
  assert.equal(storageBytes(2_400_000_000), "2.4 GB");
  assert.equal(storageBytes(10_000_000_000), "10 GB");
  assert.equal(storageBytes(840_000_000), "840 MB");
});

test("activity copy names people and counts, never subjects", () => {
  const text = view.activity.map((a) => activityText(a, view.members, view.invites, new Map()));
  assert.ok(text.some((t) => /^Jessa joined$/.test(t)));
  assert.ok(text.some((t) => /excluded 1 email/.test(t)));
  assert.ok(text.every((t) => !/Fees|Revenue|Nashville/.test(t)));
});
