import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { downloadModel, downloadRetryDelayMs, verifyModel } from "./download.ts";
import { MODEL_FILES, MODEL_REVISION, modelFileUrl } from "./model.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

function fakeFetch(bodies: Record<string, string>): typeof fetch {
  return (async (url: string | URL | Request) => {
    const key = String(url);
    const body = bodies[key];
    if (body === undefined) return new Response("nope", { status: 404 });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
}

test("model URLs are pinned to a revision", () => {
  for (const file of MODEL_FILES) assert.ok(modelFileUrl(file).includes(`/resolve/${MODEL_REVISION}/`));
  assert.equal(MODEL_FILES[0]!.sha256, "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4");
});

test("download verifies SHA-256 before renaming, and a bad file never lands", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-model-"));
  const files = [{ path: "a/one.bin", sha256: sha("one") }, { path: "two.json", sha256: sha("two") }];
  const urlFor = (f: { path: string }) => `https://example.test/${f.path}`;
  await downloadModel(dir, { files, urlFor, fetchImpl: fakeFetch({ "https://example.test/a/one.bin": "one", "https://example.test/two.json": "two" }) });
  assert.equal(await verifyModel(dir, files), "ready");

  const bad = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-model-bad-"));
  await assert.rejects(downloadModel(bad, { files, urlFor, fetchImpl: fakeFetch({ "https://example.test/a/one.bin": "tampered", "https://example.test/two.json": "two" }) }), /SHA-256/);
  assert.equal(fs.existsSync(path.join(bad, "a/one.bin")), false);
  assert.equal(fs.existsSync(path.join(bad, "a/one.bin.part")), false);
  assert.equal(await verifyModel(bad, files), "missing");
});

test("a corrupted model file on disk is reported and removed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-model-c-"));
  const files = [{ path: "m.bin", sha256: sha("good") }];
  fs.writeFileSync(path.join(dir, "m.bin"), "evil");
  assert.equal(await verifyModel(dir, files), "corrupt");
  assert.equal(fs.existsSync(path.join(dir, "m.bin")), false);
});

test("no network: download rejects and retries back off over hours", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-model-n-"));
  const offline = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(downloadModel(dir, { files: [{ path: "x", sha256: sha("x") }], urlFor: () => "https://x.test/x", fetchImpl: offline }));
  assert.deepEqual([0, 1, 2, 5].map(downloadRetryDelayMs), [60_000, 600_000, 3_600_000, 3_600_000]);
});
