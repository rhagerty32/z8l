import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { downloadModel, downloadRetryDelayMs, verifyModel } from "./download.ts";
import { SMALL_MODEL, modelTarballUrl, type ModelSpec } from "./model.ts";

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** Minimal ustar writer: enough to build the tarballs the downloader reads. */
function tar(entries: { name: string; body: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.body);
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100, "utf8");
    header.write("0000644\0", 100, 8, "ascii");
    header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.write("0", 156, 1, "ascii");
    header.write("ustar\0", 257, 6, "ascii");
    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += i >= 148 && i < 156 ? 0x20 : header[i]!;
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    blocks.push(header, body);
    const pad = (512 - (body.length % 512)) % 512;
    if (pad) blocks.push(Buffer.alloc(pad));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

function fakeSpec(entries: { name: string; body: string }[]): { spec: ModelSpec; tarball: Buffer } {
  const tarball = gzipSync(tar(entries));
  const spec: ModelSpec = {
    ...SMALL_MODEL,
    name: "fake-model",
    releaseTag: "fake-v1",
    releaseAsset: "fake.tar.gz",
    tarballSha256: sha(tarball),
    tarballBytes: tarball.length,
    files: [
      { path: "a/one.bin", sha256: sha("one") },
      { path: "two.json", sha256: sha("two") },
    ],
  };
  return { spec, tarball };
}

function fakeFetch(bodies: Record<string, Buffer>): typeof fetch {
  return (async (url: string | URL | Request) => {
    const body = bodies[String(url)];
    if (body === undefined) return new Response("nope", { status: 404 });
    return new Response(new Uint8Array(body), { status: 200 });
  }) as typeof fetch;
}

const tmpDir = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test("download fetches the release tarball, verifies it, and extracts the pinned files", async () => {
  const dir = tmpDir("z8l-model-");
  const { spec, tarball } = fakeSpec([
    { name: "a/one.bin", body: "one" },
    { name: "two.json", body: "two" },
  ]);
  await downloadModel(dir, spec, { fetchImpl: fakeFetch({ [modelTarballUrl(spec)]: tarball }) });
  assert.equal(await verifyModel(dir, spec), "ready");
  assert.equal(fs.readFileSync(path.join(dir, "a/one.bin"), "utf8"), "one");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["a", "two.json"]);

  // Already complete: no second download, even offline.
  const offline = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await downloadModel(dir, spec, { fetchImpl: offline });
});

test("a tarball that fails its SHA-256 check never lands a file", async () => {
  const dir = tmpDir("z8l-model-bad-");
  const { spec } = fakeSpec([
    { name: "a/one.bin", body: "one" },
    { name: "two.json", body: "two" },
  ]);
  const tampered = gzipSync(
    tar([
      { name: "a/one.bin", body: "evil" },
      { name: "two.json", body: "two" },
    ]),
  );
  await assert.rejects(
    downloadModel(dir, spec, { fetchImpl: fakeFetch({ [modelTarballUrl(spec)]: tampered }) }),
    /SHA-256/,
  );
  assert.equal(fs.existsSync(path.join(dir, "a/one.bin")), false);
  assert.equal(await verifyModel(dir, spec), "missing");
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("extraction writes only pinned files and rejects a missing one", async () => {
  const dir = tmpDir("z8l-model-extra-");
  const { spec, tarball } = fakeSpec([
    { name: "../evil.txt", body: "evil" },
    { name: "a/one.bin", body: "one" },
    { name: "two.json", body: "two" },
    { name: "extra.bin", body: "extra" },
  ]);
  await downloadModel(dir, spec, { fetchImpl: fakeFetch({ [modelTarballUrl(spec)]: tarball }) });
  assert.equal(await verifyModel(dir, spec), "ready");
  assert.equal(fs.existsSync(path.join(dir, "extra.bin")), false);
  assert.equal(fs.existsSync(path.join(path.dirname(dir), "evil.txt")), false);

  const short = tmpDir("z8l-model-short-");
  const missing = fakeSpec([{ name: "a/one.bin", body: "one" }]);
  await assert.rejects(
    downloadModel(short, missing.spec, { fetchImpl: fakeFetch({ [modelTarballUrl(missing.spec)]: missing.tarball }) }),
    /missing two\.json/,
  );
});

test("a corrupted model file on disk is reported and removed", async () => {
  const dir = tmpDir("z8l-model-c-");
  const files = [{ path: "m.bin", sha256: sha("good") }];
  fs.writeFileSync(path.join(dir, "m.bin"), "evil");
  assert.equal(await verifyModel(dir, files), "corrupt");
  assert.equal(fs.existsSync(path.join(dir, "m.bin")), false);
});

test("no network: download rejects and retries back off over hours", async () => {
  const dir = tmpDir("z8l-model-n-");
  const { spec } = fakeSpec([
    { name: "a/one.bin", body: "one" },
    { name: "two.json", body: "two" },
  ]);
  const offline = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await assert.rejects(downloadModel(dir, spec, { fetchImpl: offline }));
  assert.deepEqual([0, 1, 2, 5].map(downloadRetryDelayMs), [60_000, 600_000, 3_600_000, 3_600_000]);
});
