import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OpLog, newUlid, opField, opWins } from "./opLog.js";
import type { SyncOp } from "./protocol.js";

function tempLog(deviceId: string): OpLog {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-oplog-"));
  return new OpLog(path.join(dir, "device-sync.sqlite"), deviceId);
}

function remoteOp(partial: Partial<SyncOp>): SyncOp {
  return {
    id: newUlid(),
    device: "phone",
    lamport: 1,
    wall: 0,
    type: "read",
    target: "thread-1",
    payload: {},
    ...partial,
  };
}

test("ULIDs are 26-char Crockford and time-ordered", () => {
  const a = newUlid(1_700_000_000_000);
  const b = newUlid(1_700_000_001_000);
  assert.match(a, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(a < b);
  assert.notEqual(newUlid(), newUlid());
});

test("local appends advance lamport and feed vector/opsSince", () => {
  const log = tempLog("mac");
  const first = log.appendLocal("archive", "t1", { archived: true });
  const second = log.appendLocal("read", "t1", {});
  assert.equal(first.lamport, 1);
  assert.equal(second.lamport, 2);
  assert.deepEqual(log.vector(), { mac: 2 });
  assert.deepEqual(log.opsSince({}).map((op) => op.id), [first.id, second.id]);
  assert.deepEqual(log.opsSince({ mac: 1 }).map((op) => op.id), [second.id]);
  assert.deepEqual(log.opsSince({ mac: 2 }), []);
  log.close();
});

test("LWW: higher lamport wins, device id breaks ties, losers do not apply", () => {
  const log = tempLog("mac");
  const older = remoteOp({ lamport: 5, type: "archive", payload: { archived: true } });
  const newer = remoteOp({ lamport: 7, type: "archive", payload: { archived: false } });
  const stale = remoteOp({ lamport: 6, type: "trash", payload: { trashed: true } });
  assert.deepEqual(log.mergeRemote([older]).map((op) => op.id), [older.id]);
  log.claimApplied([older]);
  assert.deepEqual(log.mergeRemote([newer]).map((op) => op.id), [newer.id]);
  log.claimApplied([newer]);
  // trash shares the mailbox field with archive: lamport 6 loses to 7.
  assert.deepEqual(log.mergeRemote([stale]), []);
  assert.equal(log.winner("thread-1", "mailbox")?.id, newer.id);

  // Tie on lamport: lexicographically higher device wins.
  const tieLoser = remoteOp({ device: "aaa", lamport: 7, type: "archive", payload: { archived: true } });
  const tieWinner = remoteOp({ device: "zzz", lamport: 7, type: "archive", payload: { archived: true } });
  assert.deepEqual(log.mergeRemote([tieLoser]), []);
  assert.deepEqual(log.mergeRemote([tieWinner]).map((op) => op.id), [tieWinner.id]);
  log.claimApplied([tieWinner]);
  log.close();
});

test("merge is idempotent and order-tolerant", () => {
  const log = tempLog("mac");
  const ops = [
    remoteOp({ lamport: 3, type: "star" }),
    remoteOp({ lamport: 4, type: "unstar" }),
    remoteOp({ lamport: 2, type: "read" }),
  ];
  const first = log.mergeRemote(ops);
  assert.equal(first.length, 3);
  log.claimApplied(first);
  // Same ops again: nothing re-applies.
  assert.deepEqual(log.mergeRemote(ops), []);
  // A fresh log receiving them in reverse order lands on the same winners.
  const other = tempLog("mac2");
  other.claimApplied(other.mergeRemote([...ops].reverse()));
  assert.equal(other.winner("thread-1", "star")?.type, "unstar");
  assert.equal(log.winner("thread-1", "star")?.id, other.winner("thread-1", "star")?.id);
  log.close();
  other.close();
});

test("lamport clock never falls behind a seen remote op", () => {
  const log = tempLog("mac");
  log.mergeRemote([remoteOp({ lamport: 41 })]);
  const local = log.appendLocal("read", "t9", {});
  assert.equal(local.lamport, 42);
  log.close();
});

test("fields: read/unread, star/unstar, per-label", () => {
  assert.equal(opField({ type: "read", payload: {} }), "read");
  assert.equal(opField({ type: "unread", payload: {} }), "read");
  assert.equal(opField({ type: "archive", payload: {} }), "mailbox");
  assert.equal(opField({ type: "trash", payload: {} }), "mailbox");
  assert.equal(opField({ type: "label-add", payload: { labelId: "Label_1" } }), "label:Label_1");
  assert.equal(opField({ type: "label-remove", payload: { labelId: "Label_2" } }), "label:Label_2");
  assert.equal(opWins({ lamport: 2, device: "a" }, { lamport: 1, device: "z" }), true);
  assert.equal(opWins({ lamport: 1, device: "a" }, { lamport: 1, device: "a" }), false);
});

test("malformed remote ops are dropped, valid ones still merge", () => {
  const log = tempLog("mac");
  const good = remoteOp({ lamport: 1 });
  const winners = log.mergeRemote([
    null,
    { id: "x" },
    { ...good, id: "bad-type", type: "explode" },
    { ...good, id: "bad-lamport", lamport: -1 },
    good,
  ]);
  assert.deepEqual(winners.map((op) => op.id), [good.id]);
  log.close();
});

test("apply-then-claim: a failed apply is returned again, not deduped away", () => {
  const log = tempLog("mac");
  const op = remoteOp({ lamport: 3, type: "archive", payload: { archived: true } });
  assert.deepEqual(log.mergeRemote([op]).map((o) => o.id), [op.id]);
  // Apply failed: no claim. Redelivery and unclaimedWinners both retry it.
  assert.deepEqual(log.mergeRemote([op]).map((o) => o.id), [op.id]);
  assert.deepEqual(log.unclaimedWinners().map((o) => o.id), [op.id]);
  log.claimApplied([op]);
  assert.deepEqual(log.mergeRemote([op]), []);
  assert.deepEqual(log.unclaimedWinners(), []);
  log.close();
});

test("same-effect trash is claimed silently, never re-applied", () => {
  const log = tempLog("mac");
  const first = remoteOp({ lamport: 2, type: "trash", payload: { trashed: true } });
  log.claimApplied(log.mergeRemote([first]));
  const again = remoteOp({ lamport: 5, type: "trash", payload: { trashed: true } });
  assert.deepEqual(log.mergeRemote([again]), [], "already trashed: no second trash call");
  assert.equal(log.winner("thread-1", "mailbox")?.id, again.id);
  log.close();
});

test("lamport jump and foreign device ops are rejected", () => {
  const log = tempLog("mac");
  assert.deepEqual(log.mergeRemote([remoteOp({ lamport: 50_000_000 })]), []);
  assert.deepEqual(log.mergeRemote([remoteOp({ lamport: 2, device: "evil" })], "phone"), []);
  assert.equal(log.mergeRemote([remoteOp({ lamport: 2 })], "phone").length, 1);
  assert.deepEqual(log.mergeRemote([{ ...remoteOp({}), id: "huge", lamport: 2_000_000_000 }]), []);
  log.close();
});
