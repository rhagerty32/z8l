import assert from "node:assert/strict";
import test from "node:test";
import {
  PARAKEET_TDT_V3_ARCHIVE_BYTES,
  PARAKEET_TDT_V3_ARCHIVE_NAME,
  PARAKEET_TDT_V3_ARCHIVE_SHA256,
  PARAKEET_TDT_V3_MANIFEST,
  PARAKEET_TDT_V3_MIRROR_BASE_URL,
  parakeetMirrorBaseUrl,
  parakeetModelCacheDir,
  parakeetModelFileUrl,
} from "./dictationModels.js";

test("the default mirror is the pinned GitHub Releases archive", () => {
  assert.equal(
    PARAKEET_TDT_V3_MIRROR_BASE_URL,
    "https://github.com/rhagerty32/z8l-models/releases/download/parakeet-tdt-v3-coreml-v1",
  );
  assert.equal(PARAKEET_TDT_V3_MANIFEST.archive?.path, PARAKEET_TDT_V3_ARCHIVE_NAME);
  assert.equal(PARAKEET_TDT_V3_MANIFEST.archive?.sha256, PARAKEET_TDT_V3_ARCHIVE_SHA256);
  assert.equal(PARAKEET_TDT_V3_MANIFEST.archive?.bytes, PARAKEET_TDT_V3_ARCHIVE_BYTES);
  assert.equal(PARAKEET_TDT_V3_MANIFEST.archive?.format, "tar.gz");
  assert.equal(
    parakeetModelFileUrl(PARAKEET_TDT_V3_MIRROR_BASE_URL, PARAKEET_TDT_V3_ARCHIVE_NAME),
    "https://github.com/rhagerty32/z8l-models/releases/download/parakeet-tdt-v3-coreml-v1/parakeet-tdt-v3-coreml.tar.gz",
  );
});

test("Z8L_DICTATION_MODEL_BASE_URL overrides the mirror", () => {
  assert.equal(parakeetMirrorBaseUrl({}), PARAKEET_TDT_V3_MIRROR_BASE_URL);
  assert.equal(
    parakeetMirrorBaseUrl({ Z8L_DICTATION_MODEL_BASE_URL: "http://127.0.0.1:9/models/" }),
    "http://127.0.0.1:9/models",
  );
});

test("the cache directory sits under userData/models", () => {
  assert.equal(
    parakeetModelCacheDir("/Users/ryan/Library/Application Support/z8l-desktop"),
    "/Users/ryan/Library/Application Support/z8l-desktop/models/parakeet-tdt-v3",
  );
});
