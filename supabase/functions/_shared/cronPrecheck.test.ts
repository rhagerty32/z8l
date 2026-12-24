import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const MIGRATION = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../migrations/20261224120000_cut_idle_cron.sql");

type Rec = {
  draftId?: string;
  refreshToken?: string;
  sendAt?: number | string | null;
  kind?: string;
  state?: string;
  untilApproved?: boolean;
  previewThreadIds?: string[];
};

function sendAtMs(rec: Rec): number | null {
  const raw = rec.sendAt;
  if (raw == null) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw > 1e12 ? Math.floor(raw) : Math.floor(raw * 1000);
  if (typeof raw === "string" && raw.trim()) {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

/** Mirrors schedule.record_needs_worker in the idle-cron migration. */
function recordNeedsWorker(rec: Rec | null, nowMs: number): boolean {
  if (!rec || typeof rec !== "object") return true;
  if (!rec.draftId || !rec.refreshToken) return true;
  const state = rec.state ?? "scheduled";
  if (state === "failed") return false;
  const kind = rec.kind ?? "send_later";
  const sendAt = sendAtMs(rec);
  const preview = rec.previewThreadIds ?? [];
  if (kind === "review" && preview.length > 0 && (rec.untilApproved || sendAt == null || sendAt - nowMs <= 600_000)) {
    return true;
  }
  if (state === "on_hold") return false;
  if (sendAt == null) return false;
  return sendAt <= nowMs;
}

test("idle cron migration checks due mail and blob_gc before any HTTP post", () => {
  const sql = fs.readFileSync(MIGRATION, "utf8");
  assert.match(sql, /create or replace function schedule\.invoke_due\(\)/);
  assert.match(sql, /if not schedule\.any_mail_needs_worker\(\) then/);
  const invokeDue = sql.slice(sql.indexOf("create or replace function schedule.invoke_due()"));
  const dueBody = invokeDue.slice(0, invokeDue.indexOf("revoke all on function schedule.invoke_due()"));
  assert.ok(dueBody.indexOf("any_mail_needs_worker") < dueBody.indexOf("net.http_post"));
  assert.match(sql, /create or replace function spaces_share\.invoke_gc\(\)/);
  assert.match(sql, /if not exists \(select 1 from public\.blob_gc where attempts < 10\) then/);
  const invokeGc = sql.slice(sql.indexOf("create or replace function spaces_share.invoke_gc()"));
  assert.ok(invokeGc.indexOf("blob_gc") < invokeGc.indexOf("net.http_post"));
  assert.match(sql, /sync_done is distinct from least\(p_done, 100000\)/);
});

test("scheduled mail worker runs only for due sends, review scans, or corrupt rows", () => {
  const base = { draftId: "d1", refreshToken: "r1" };
  assert.equal(recordNeedsWorker({ ...base, sendAt: NOW + 60 * 60 * 1000 }, NOW), false, "future send-later stays idle");
  assert.equal(recordNeedsWorker({ ...base, sendAt: NOW - 1 }, NOW), true, "a due send still wakes the worker");
  assert.equal(recordNeedsWorker({ ...base, sendAt: NOW }, NOW), true);
  assert.equal(recordNeedsWorker({ ...base, sendAt: NOW + 1_000, state: "failed" }, NOW), false);
  assert.equal(recordNeedsWorker({ ...base, sendAt: NOW - 1, state: "on_hold" }, NOW), false);
  assert.equal(
    recordNeedsWorker(
      { ...base, kind: "review", sendAt: NOW + 5 * 60 * 1000, previewThreadIds: ["t1"], state: "scheduled" },
      NOW,
    ),
    true,
    "review preview scans inside the ten-minute window",
  );
  assert.equal(
    recordNeedsWorker(
      { ...base, kind: "review", sendAt: NOW + 30 * 60 * 1000, previewThreadIds: ["t1"], state: "scheduled" },
      NOW,
    ),
    false,
  );
  assert.equal(
    recordNeedsWorker({ ...base, kind: "review", sendAt: null, untilApproved: true, previewThreadIds: ["t1"] }, NOW),
    true,
  );
  assert.equal(recordNeedsWorker({ draftId: "d1" }, NOW), true, "corrupt rows still reach quarantine");
});
