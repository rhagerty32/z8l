import assert from "node:assert/strict";
import test from "node:test";
import tls from "node:tls";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  HYBRID_TLS_GROUP,
  MIN_ELECTRON_MAJOR_FOR_HYBRID,
  opensslSupportsHybridMlKem,
  parseElectronMajor,
  preferHybridTlsKeyExchange,
  PREFERRED_TLS_GROUPS,
} from "./tlsHybrid.js";

const here = dirname(fileURLToPath(import.meta.url));

test("OpenSSL 3.5+ is treated as hybrid-capable", () => {
  assert.equal(opensslSupportsHybridMlKem("3.5.0"), true);
  assert.equal(opensslSupportsHybridMlKem("3.5.9"), true);
  assert.equal(opensslSupportsHybridMlKem("3.6.1"), true);
  assert.equal(opensslSupportsHybridMlKem("4.0.0"), true);
  assert.equal(opensslSupportsHybridMlKem("3.4.1"), false);
  assert.equal(opensslSupportsHybridMlKem("3.0.19"), false);
  assert.equal(opensslSupportsHybridMlKem(""), false);
});

test("Electron major floor covers Chromium hybrid + OpenSSL 3.5 Node", () => {
  assert.equal(parseElectronMajor("42.10.1"), 42);
  assert.equal(parseElectronMajor("41.9.0"), 41);
  assert.ok(MIN_ELECTRON_MAJOR_FOR_HYBRID >= 34, "Chromium 131 landed before Electron 34");
  assert.ok(MIN_ELECTRON_MAJOR_FOR_HYBRID >= 42);
});

test("package.json keeps Electron above the hybrid floor", () => {
  const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as {
    devDependencies: { electron?: string };
  };
  const range = pkg.devDependencies.electron ?? "";
  const major = parseElectronMajor(range.replace(/^[^\d]*/, ""));
  assert.ok(major !== null, `electron range unreadable: ${range}`);
  assert.ok(
    major >= MIN_ELECTRON_MAJOR_FOR_HYBRID,
    `electron ${range} is below hybrid floor ${MIN_ELECTRON_MAJOR_FOR_HYBRID}`,
  );
});

test("preferHybridTlsKeyExchange sets X25519MLKEM768 first when OpenSSL allows it", () => {
  const previous = tls.DEFAULT_ECDH_CURVE;
  try {
    const fakeTls = { DEFAULT_ECDH_CURVE: "auto" };
    const ok = preferHybridTlsKeyExchange({
      tlsModule: fakeTls as typeof tls,
      opensslVersion: "3.5.9",
    });
    assert.equal(ok.applied, true);
    assert.equal(fakeTls.DEFAULT_ECDH_CURVE, PREFERRED_TLS_GROUPS);
    assert.ok(PREFERRED_TLS_GROUPS.startsWith(`${HYBRID_TLS_GROUP}:`));

    const skip = preferHybridTlsKeyExchange({
      tlsModule: fakeTls as typeof tls,
      opensslVersion: "3.0.19",
    });
    assert.equal(skip.applied, false);
    assert.match(skip.reason, /3\.0\.19/);
  } finally {
    tls.DEFAULT_ECDH_CURVE = previous;
  }
});

test("main-process fetch negotiates hybrid KEX against a PQ-capable peer", async (t) => {
  const previous = tls.DEFAULT_ECDH_CURVE;
  try {
    const result = preferHybridTlsKeyExchange();
    if (!result.applied) {
      t.skip(result.reason);
      return;
    }

    let text: string;
    try {
      const response = await fetch("https://cloudflare.com/cdn-cgi/trace", {
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(response.ok, true);
      text = await response.text();
    } catch (error) {
      t.skip(`network unavailable: ${error instanceof Error ? error.message : error}`);
      return;
    }

    assert.match(text, /^tls=TLSv1\.3$/m);
    assert.match(text, new RegExp(`^kex=${HYBRID_TLS_GROUP}$`, "m"));
  } finally {
    tls.DEFAULT_ECDH_CURVE = previous;
  }
});
