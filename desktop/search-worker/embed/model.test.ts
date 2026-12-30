import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MODEL,
  LARGE_MODEL,
  MODEL_DIMS,
  MODEL_FILES,
  MODEL_ID,
  SMALL_MODEL,
  modelFileUrl,
  modelForLargerSetting,
  modelTarballUrl,
} from "./model.ts";

test("the Labs toggle selects the model; off is the small default", () => {
  assert.equal(modelForLargerSetting(false), SMALL_MODEL);
  assert.equal(modelForLargerSetting(true), LARGE_MODEL);
  assert.equal(DEFAULT_MODEL, SMALL_MODEL);
  assert.equal(SMALL_MODEL.dims, 384);
  assert.equal(LARGE_MODEL.dims, 768);
  assert.notEqual(SMALL_MODEL.id, LARGE_MODEL.id);
  assert.notEqual(SMALL_MODEL.name, LARGE_MODEL.name);
});

test("back-compat aliases still describe the small model", () => {
  assert.equal(MODEL_ID, "bge-small-en-v1.5-q8@384");
  assert.equal(MODEL_DIMS, 384);
  assert.equal(MODEL_FILES, SMALL_MODEL.files);
  assert.equal(MODEL_FILES[0]!.sha256, "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4");
});

test("download URLs point at the pinned z8l-models releases", () => {
  assert.equal(
    modelTarballUrl(SMALL_MODEL),
    "https://github.com/rhagerty32/z8l-models/releases/download/bge-small-en-v1.5-q8-v1/bge-small-en-v1.5-q8.tar.gz",
  );
  assert.equal(
    modelTarballUrl(LARGE_MODEL),
    "https://github.com/rhagerty32/z8l-models/releases/download/bge-base-en-v1.5-q8-v1/bge-base-en-v1.5-q8.tar.gz",
  );
  for (const spec of [SMALL_MODEL, LARGE_MODEL]) {
    assert.match(spec.tarballSha256, /^[0-9a-f]{64}$/);
    assert.ok(spec.tarballBytes > 0);
    for (const file of spec.files) assert.match(file.sha256, /^[0-9a-f]{64}$/);
  }
});

test("both models share the tokenizer and record their Hugging Face provenance", () => {
  const tokenizer = (spec: typeof SMALL_MODEL) => spec.files.filter((file) => file.path.startsWith("tokenizer"));
  assert.deepEqual(tokenizer(LARGE_MODEL), tokenizer(SMALL_MODEL));
  assert.equal(
    modelFileUrl(SMALL_MODEL.files[0]!),
    "https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/ea104dacec62c0de699686887e3f920caeb4f3e3/onnx/model_quantized.onnx",
  );
  assert.equal(
    modelFileUrl(LARGE_MODEL.files[0]!, LARGE_MODEL),
    "https://huggingface.co/Xenova/bge-base-en-v1.5/resolve/4d6cd88e18e51a5e020c2c305726d76ada9c03cf/onnx/model_quantized.onnx",
  );
});
