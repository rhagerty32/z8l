/**
 * The embedding models (plan §5.4). Default: bge-small-en-v1.5, quantized ONNX, 384 dims, MIT.
 * Labs opt-in (Settings › Labs › Larger search model): bge-base-en-v1.5, 768 dims. The eval put
 * base only marginally ahead (vector-only MRR 0.642 vs 0.622, same top-1), so small stays the
 * default and base is never downloaded unless the user asks for it.
 *
 * Both models are mirrored as tarballs on github.com/rhagerty32/z8l-models releases; that is the
 * download source. The Hugging Face repo + pinned revision each tarball was built from are recorded
 * here for provenance, and every file inside the tarball is hash-checked after extraction.
 */

export type ModelFile = { path: string; sha256: string; bytes?: number };

export type ModelSpec = {
  /** Directory name under <userData>/models. */
  name: string;
  /** Stored in chunks.model_id; a mismatch invalidates the vector (see IndexStore.dropForeignVectors). */
  id: string;
  dims: number;
  maxTokens: number;
  /** Hugging Face source the mirror tarball was built from, at a pinned revision. */
  hfRepo: string;
  hfRevision: string;
  /** Mirror release coordinates: https://github.com/rhagerty32/z8l-models/releases/download/<tag>/<asset> */
  releaseTag: string;
  releaseAsset: string;
  tarballSha256: string;
  tarballBytes: number;
  files: ModelFile[];
};

/** bge's query instruction. Documents get no prefix. Same for both models. */
export const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

// The tokenizer files are identical between small and base (same vocab).
const TOKENIZER_FILES: ModelFile[] = [
  { path: "tokenizer.json", sha256: "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66" },
  { path: "tokenizer_config.json", sha256: "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3" },
];

export const SMALL_MODEL: ModelSpec = {
  name: "bge-small-en-v1.5-q8",
  id: "bge-small-en-v1.5-q8@384",
  dims: 384,
  maxTokens: 512,
  hfRepo: "Xenova/bge-small-en-v1.5",
  hfRevision: "ea104dacec62c0de699686887e3f920caeb4f3e3",
  releaseTag: "bge-small-en-v1.5-q8-v1",
  releaseAsset: "bge-small-en-v1.5-q8.tar.gz",
  tarballSha256: "a0700347f229dd3f76d9057b646f1466a12aca9515ceffbacc8892c36eeb5535",
  tarballBytes: 24_563_391,
  files: [
    { path: "onnx/model_quantized.onnx", sha256: "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4", bytes: 34_014_426 },
    ...TOKENIZER_FILES,
  ],
};

export const LARGE_MODEL: ModelSpec = {
  name: "bge-base-en-v1.5-q8",
  id: "bge-base-en-v1.5-q8@768",
  dims: 768,
  maxTokens: 512,
  hfRepo: "Xenova/bge-base-en-v1.5",
  hfRevision: "4d6cd88e18e51a5e020c2c305726d76ada9c03cf",
  releaseTag: "bge-base-en-v1.5-q8-v1",
  releaseAsset: "bge-base-en-v1.5-q8.tar.gz",
  tarballSha256: "081239b877938a5396f92ab82174f2248b92bb0450a96d9483cf532e78581573",
  tarballBytes: 81_238_939,
  files: [
    { path: "onnx/model_quantized.onnx", sha256: "c9729cc84cbd0e9fecc759505d2be65916c9fe05222d7ea26c65fcb3382af38d", bytes: 110_083_337 },
    ...TOKENIZER_FILES,
  ],
};

export const DEFAULT_MODEL = SMALL_MODEL;

/** The Labs toggle (appPrefs `labsLargerSearchModel`) picks the spec. Off = the default small model. */
export function modelForLargerSetting(larger: boolean): ModelSpec {
  return larger ? LARGE_MODEL : SMALL_MODEL;
}

export function modelTarballUrl(spec: ModelSpec): string {
  return `https://github.com/rhagerty32/z8l-models/releases/download/${spec.releaseTag}/${spec.releaseAsset}`;
}

/** Provenance URL for one file at the pinned Hugging Face revision. Not the download source. */
export function modelFileUrl(file: ModelFile, spec: ModelSpec = DEFAULT_MODEL): string {
  return `https://huggingface.co/${spec.hfRepo}/resolve/${spec.hfRevision}/${file.path}`;
}

// Back-compat aliases for the default (small) model.
export const MODEL_NAME = SMALL_MODEL.name;
export const MODEL_ID = SMALL_MODEL.id;
export const MODEL_DIMS = SMALL_MODEL.dims;
export const MODEL_MAX_TOKENS = SMALL_MODEL.maxTokens;
export const MODEL_REPO = SMALL_MODEL.hfRepo;
export const MODEL_REVISION = SMALL_MODEL.hfRevision;
export const MODEL_FILES = SMALL_MODEL.files;
