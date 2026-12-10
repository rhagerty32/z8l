/** The embedding model (plan §5.4): bge-small-en-v1.5, quantized ONNX, 384 dims, MIT. */

export const MODEL_NAME = "bge-small-en-v1.5-q8";
export const MODEL_ID = "bge-small-en-v1.5-q8@384";
export const MODEL_DIMS = 384;
export const MODEL_MAX_TOKENS = 512;
export const MODEL_REPO = "Xenova/bge-small-en-v1.5";
/** Pinned Hugging Face revision. The hashes below were checked against this revision on Dec 9, 2026. */
export const MODEL_REVISION = "ea104dacec62c0de699686887e3f920caeb4f3e3";
/** bge's query instruction. Documents get no prefix. */
export const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

export type ModelFile = { path: string; sha256: string; bytes?: number };

export const MODEL_FILES: ModelFile[] = [
  { path: "onnx/model_quantized.onnx", sha256: "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4", bytes: 34_014_426 },
  { path: "tokenizer.json", sha256: "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66" },
  { path: "tokenizer_config.json", sha256: "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3" },
];

export function modelFileUrl(file: ModelFile): string {
  return `https://huggingface.co/${MODEL_REPO}/resolve/${MODEL_REVISION}/${file.path}`;
}
