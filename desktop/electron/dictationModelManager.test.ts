import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "fflate";
import { DictationModelManager } from "./dictationModelManager.js";
import { parakeetMirrorBaseUrl, type DictationModelManifest } from "./dictationModels.js";

function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function tarGz(files: Record<string, string | Buffer>): Buffer {
  const chunks: Buffer[] = [];
  for (const [name, body] of Object.entries(files)) {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(body);
    const header = Buffer.alloc(512);
    header.write(name, 0, 100, "utf8");
    header.write("0000644\0", 100, 8, "utf8");
    header.write("0000000\0", 108, 8, "utf8");
    header.write("0000000\0", 116, 8, "utf8");
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124, 12, "utf8");
    header.write("00000000000\0", 136, 12, "utf8");
    header.fill(0x20, 148, 156);
    header[156] = 0x30;
    header.write("ustar\0", 257, 6, "utf8");
    header.write("00", 263, 2, "utf8");
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "utf8");
    chunks.push(header, data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.from(gzipSync(Buffer.concat(chunks)));
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "z8l-dictation-"));
}

async function withServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server address missing");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

function archiveManifest(archive: Buffer, files: Record<string, string>): DictationModelManifest {
  return {
    archive: {
      path: "parakeet-tdt-v3-coreml.tar.gz",
      sha256: sha256(archive),
      bytes: archive.length,
      format: "tar.gz",
    },
    files: Object.entries(files).map(([filePath, body]) => ({
      path: filePath,
      sha256: sha256(body),
      bytes: Buffer.byteLength(body),
    })),
  };
}

test("cache hit skips the network", async () => {
  const dir = tempDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "parakeet_vocab.json"), "vocab");
  let fetches = 0;
  const manager = new DictationModelManager({
    cacheDir: dir,
    baseUrl: "http://127.0.0.1:9",
    manifest: {
      files: [{ path: "parakeet_vocab.json", sha256: sha256("vocab"), bytes: 5 }],
    },
    fetchImpl: (async () => {
      fetches += 1;
      throw new Error("network should not run");
    }) as typeof fetch,
  });
  const status = await manager.ensureDownloaded();
  assert.equal(status.state, "ready");
  assert.equal(fetches, 0);
});

test("download follows redirects, reports progress, verifies SHA-256, and extracts the archive", async () => {
  const files = {
    "Preprocessor.mlmodelc/coremldata.bin": "pre",
    "parakeet_vocab.json": "vocab-bytes",
  };
  const archive = tarGz(files);
  const manifest = archiveManifest(archive, files);
  const progress: number[] = [];
  await withServer((req, res) => {
    if (req.url === "/manifest.json") {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.url === "/parakeet-tdt-v3-coreml.tar.gz") {
      res.writeHead(302, { Location: "/cdn/parakeet-tdt-v3-coreml.tar.gz" });
      res.end();
      return;
    }
    if (req.url === "/cdn/parakeet-tdt-v3-coreml.tar.gz") {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(archive);
      return;
    }
    res.writeHead(404);
    res.end();
  }, async (baseUrl) => {
    const dir = path.join(tempDir(), "parakeet-tdt-v3");
    const manager = new DictationModelManager({
      cacheDir: dir,
      baseUrl,
      manifest,
      progressIntervalMs: 0,
      onProgress: (next) => progress.push(next.bytesDownloaded),
    });
    const status = await manager.ensureDownloaded();
    assert.equal(status.state, "ready");
    assert.equal(status.percent, 100);
    assert.equal(fs.readFileSync(path.join(dir, "parakeet_vocab.json"), "utf8"), "vocab-bytes");
    assert.equal(fs.existsSync(path.join(dir, "parakeet-tdt-v3-coreml.tar.gz")), false);
    assert.ok(progress.some((value) => value > 0));
  });
});

test("SHA-256 mismatch deletes the partial archive and leaves the cache empty", async () => {
  const files = { "parakeet_vocab.json": "vocab-bytes" };
  const archive = tarGz(files);
  const manifest = archiveManifest(archive, files);
  manifest.archive!.sha256 = "0".repeat(64);
  await withServer((req, res) => {
    if (req.url === "/manifest.json") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200);
    res.end(archive);
  }, async (baseUrl) => {
    const dir = path.join(tempDir(), "parakeet-tdt-v3");
    const manager = new DictationModelManager({ cacheDir: dir, baseUrl, manifest });
    await assert.rejects(() => manager.ensureDownloaded(), /SHA-256/);
    assert.equal(manager.snapshot().state, "error");
    assert.equal(fs.existsSync(dir), false);
    assert.equal(fs.existsSync(`${dir}.staging`), false);
  });
});

test("concurrent download requests share one in-flight job", async () => {
  const files = { "parakeet_vocab.json": "vocab-bytes" };
  const archive = tarGz(files);
  const manifest = archiveManifest(archive, files);
  let downloads = 0;
  await withServer((req, res) => {
    if (req.url === "/manifest.json") {
      res.writeHead(404);
      res.end();
      return;
    }
    downloads += 1;
    res.writeHead(200);
    res.end(archive);
  }, async (baseUrl) => {
    const dir = path.join(tempDir(), "parakeet-tdt-v3");
    const manager = new DictationModelManager({ cacheDir: dir, baseUrl, manifest });
    const [first, second] = await Promise.all([manager.ensureDownloaded(), manager.ensureDownloaded()]);
    assert.equal(first.state, "ready");
    assert.equal(second.state, "ready");
    assert.equal(downloads, 1);
  });
});

test("mirror URL override is used for the archive request", async () => {
  const previous = process.env.Z8L_DICTATION_MODEL_BASE_URL;
  const files = { "parakeet_vocab.json": "vocab-bytes" };
  const archive = tarGz(files);
  const manifest = archiveManifest(archive, files);
  const seen: string[] = [];
  await withServer((req, res) => {
    seen.push(req.url ?? "");
    if (req.url === "/manifest.json") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200);
    res.end(archive);
  }, async (baseUrl) => {
    process.env.Z8L_DICTATION_MODEL_BASE_URL = baseUrl;
    try {
      const dir = path.join(tempDir(), "parakeet-tdt-v3");
      const manager = new DictationModelManager({
        cacheDir: dir,
        baseUrl: parakeetMirrorBaseUrl(),
        manifest,
      });
      const status = await manager.ensureDownloaded();
      assert.equal(status.state, "ready");
      assert.ok(seen.includes("/parakeet-tdt-v3-coreml.tar.gz"));
    } finally {
      if (previous === undefined) delete process.env.Z8L_DICTATION_MODEL_BASE_URL;
      else process.env.Z8L_DICTATION_MODEL_BASE_URL = previous;
    }
  });
});

test("a verified cache stays ready without hashing the files again", async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, "parakeet_vocab.json"), "vocab");
  const manager = new DictationModelManager({
    cacheDir: dir,
    manifest: { files: [{ path: "parakeet_vocab.json", sha256: sha256("vocab"), bytes: 5 }] },
  });
  assert.equal((await manager.refresh()).state, "ready");
  assert.equal(fs.existsSync(path.join(dir, ".verified")), true);
  const started = Date.now();
  assert.equal((await manager.refresh()).state, "ready");
  assert.ok(Date.now() - started < 200);
  fs.writeFileSync(path.join(dir, "parakeet_vocab.json"), "other!");
  assert.equal((await manager.refresh()).state, "idle");
});

test("an interrupted download resumes from the partial archive", async () => {
  const files = { "parakeet_vocab.json": "vocab-bytes" };
  const archive = tarGz(files);
  const manifest = archiveManifest(archive, files);
  const ranges: string[] = [];
  await withServer((req, res) => {
    if (req.url === "/manifest.json") {
      res.writeHead(404);
      res.end();
      return;
    }
    const range = req.headers.range ?? "";
    ranges.push(range);
    const start = range.startsWith("bytes=") ? Number(range.slice(6).split("-")[0]) : 0;
    const offset = Number.isFinite(start) ? start : 0;
    const body = archive.subarray(offset);
    res.writeHead(range ? 206 : 200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": body.length,
      ...(range ? { "Content-Range": `bytes ${offset}-${archive.length - 1}/${archive.length}` } : {}),
    });
    if (!range) {
      res.write(body.subarray(0, 12));
      const timer = setTimeout(() => res.end(body.subarray(12)), 400);
      req.on("close", () => clearTimeout(timer));
      return;
    }
    res.end(body);
  }, async (baseUrl) => {
    const dir = path.join(tempDir(), "parakeet-tdt-v3");
    const manager = new DictationModelManager({
      cacheDir: dir,
      baseUrl,
      manifest,
      progressIntervalMs: 0,
    });
    const pending = manager.ensureDownloaded();
    const started = Date.now();
    while (manager.snapshot().bytesDownloaded < 12 && Date.now() - started < 1000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    manager.cancel();
    assert.equal((await pending).state, "idle");
    const status = await manager.ensureDownloaded();
    assert.equal(status.state, "ready");
    assert.equal(fs.readFileSync(path.join(dir, "parakeet_vocab.json"), "utf8"), "vocab-bytes");
    assert.ok(ranges.some((value) => value.startsWith("bytes=") && value !== "bytes=0-"));
  });
});

test("cancel stops an in-flight download", async () => {
  const files = { "parakeet_vocab.json": "vocab-bytes" };
  const archive = tarGz(files);
  const manifest = archiveManifest(archive, files);
  await withServer((req, res) => {
    if (req.url === "/manifest.json") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.write(archive.subarray(0, 8));
    req.on("close", () => res.destroy());
  }, async (baseUrl) => {
    const dir = path.join(tempDir(), "parakeet-tdt-v3");
    const manager = new DictationModelManager({ cacheDir: dir, baseUrl, manifest });
    const pending = manager.ensureDownloaded();
    await new Promise((resolve) => setTimeout(resolve, 30));
    manager.cancel();
    const status = await pending;
    assert.equal(status.state, "idle");
    assert.equal(fs.existsSync(dir), false);
    assert.equal(fs.existsSync(`${dir}.staging`), true);
  });
});

test("remove deletes the cached model", async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, "parakeet_vocab.json"), "vocab");
  const manager = new DictationModelManager({
    cacheDir: dir,
    manifest: { files: [{ path: "parakeet_vocab.json", sha256: sha256("vocab"), bytes: 5 }] },
  });
  assert.equal((await manager.refresh()).state, "ready");
  const removed = await manager.remove();
  assert.equal(removed.state, "idle");
  assert.equal(fs.existsSync(dir), false);
});
