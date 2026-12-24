import path from "node:path";

/**
 * Immutable GitHub Releases mirror for Parakeet TDT v3 CoreML.
 * Change `PARAKEET_TDT_V3_MIRROR_BASE_URL` to point at another host that
 * serves the same archive name. Tests can also set
 * `Z8L_DICTATION_MODEL_BASE_URL`.
 *
 * Archive: `parakeet-tdt-v3-coreml.tar.gz`
 * SHA-256: `ced7c9ce5f195052d863ed8b2f306d0aea58f93b033f913f28961663e45788b3`
 * Size: 477305993 bytes
 *
 * Extracting the archive into the cache directory places these folders at
 * the root, with no wrapper directory:
 *   Preprocessor.mlmodelc/
 *   Encoder.mlmodelc/
 *   Decoder.mlmodelc/
 *   JointDecisionv3.mlmodelc/
 *   JointDecision.mlmodelc/
 *   parakeet_vocab.json
 *
 * Optional remote `manifest.json` can override the built-in archive:
 *   {
 *     "archive": {
 *       "path": "parakeet-tdt-v3-coreml.tar.gz",
 *       "sha256": "<hex>",
 *       "bytes": 477305993,
 *       "format": "tar.gz"
 *     },
 *     "files": [{ "path": "parakeet_vocab.json", "sha256": "<hex>" }]
 *   }
 */
export const PARAKEET_TDT_V3_MIRROR_BASE_URL =
  "https://github.com/rhagerty32/z8l-models/releases/download/parakeet-tdt-v3-coreml-v1";

export const PARAKEET_TDT_V3_ARCHIVE_NAME = "parakeet-tdt-v3-coreml.tar.gz";

export const PARAKEET_TDT_V3_ARCHIVE_SHA256 =
  "ced7c9ce5f195052d863ed8b2f306d0aea58f93b033f913f28961663e45788b3";

export const PARAKEET_TDT_V3_ARCHIVE_BYTES = 477_305_993;

export const PARAKEET_TDT_V3_CACHE_DIRNAME = "parakeet-tdt-v3";

export const PARAKEET_TDT_V3_APPROX_BYTES = PARAKEET_TDT_V3_ARCHIVE_BYTES;

export type DictationModelFile = {
  path: string;
  sha256?: string;
  bytes?: number;
};

export type DictationModelArchive = {
  path: string;
  sha256?: string;
  bytes?: number;
  format?: "zip" | "tar" | "tar.gz";
};

export type DictationModelManifest = {
  files: DictationModelFile[];
  archive?: DictationModelArchive;
};

/** FluidAudio v3 default bundles. SHA-256 values match the pinned release archive. */
export const PARAKEET_TDT_V3_FILES: DictationModelFile[] = [
  { path: "Preprocessor.mlmodelc/analytics/coremldata.bin", sha256: "c9beeb989c8d66f8be11df59bc6df277ec76cee404f6865b46243835ef562f6d", bytes: 243 },
  { path: "Preprocessor.mlmodelc/coremldata.bin", sha256: "dbde3f2300842c1fd51ef3ff948a0bcffe65ffd2dca10707f2509f32c1d65b1d", bytes: 486 },
  { path: "Preprocessor.mlmodelc/metadata.json", sha256: "2a98699e22d279dd37fa1d238aeb1c6db1df0d6fad687775324157689d8f3acf", bytes: 2841 },
  { path: "Preprocessor.mlmodelc/model.mil", sha256: "4b8518a956450fec57f06c2a21bdffc26973f7f1fa6842fb38fe917f896b6b93", bytes: 28181 },
  { path: "Preprocessor.mlmodelc/weights/weight.bin", sha256: "129b76e3aeafa8afa3ea76d995b964b145fe83700d579f6ff42c4c38fa0968ea", bytes: 491072 },
  { path: "Encoder.mlmodelc/analytics/coremldata.bin", sha256: "42e638870d73f26b332918a3496ce36793fbb413a81cbd3d16ba01328637a105", bytes: 243 },
  { path: "Encoder.mlmodelc/coremldata.bin", sha256: "d48034a167a82e88fc3df64f60af963ab3983538271175b8319e7d5720a0fb86", bytes: 485 },
  { path: "Encoder.mlmodelc/metadata.json", sha256: "da24da9cca943fb29d7fa8e376d57fca7cb3aa08ca51b956b0b0e56813f087e9", bytes: 2921 },
  { path: "Encoder.mlmodelc/model.mil", sha256: "ed7b19156ca29fa7dfd6891deb9fda4b0e8893f68597c985d135736546a43808", bytes: 959769 },
  { path: "Encoder.mlmodelc/weights/weight.bin", sha256: "e2020f323703477a5b21d7c2d282c403e371afb5962e79877e3033e73ba6f421", bytes: 445187200 },
  { path: "Decoder.mlmodelc/analytics/coremldata.bin", sha256: "4238c4e81ecd0dc94bd7dfbb60f7e2cc824107c1ffe0387b8607b72833dba350", bytes: 243 },
  { path: "Decoder.mlmodelc/coremldata.bin", sha256: "18647af085d87bd8f3121c8a9b4d4564c1ede038dab63d295b4e745cf2d7fb99", bytes: 554 },
  { path: "Decoder.mlmodelc/metadata.json", sha256: "a39e93cd8371b8ded92635c7804fcd0590f0d1dd9415c6d19a0484be073077d9", bytes: 3427 },
  { path: "Decoder.mlmodelc/model.mil", sha256: "ef2a0a281695398a62fde86ac269c68f73d5b578d7ed3b31f2ba91a2d1ea1f35", bytes: 13110 },
  { path: "Decoder.mlmodelc/weights/weight.bin", sha256: "48adf0f0d47c406c8253d4f7fef967436a39da14f5a65e66d5a4b407be355d41", bytes: 23604992 },
  { path: "JointDecisionv3.mlmodelc/analytics/coremldata.bin", sha256: "26def4bf73dd56d29dee21c8ef97cb8969e62f6120ed1adc91e46828e2737b6c", bytes: 243 },
  { path: "JointDecisionv3.mlmodelc/coremldata.bin", sha256: "f5fc08b741400f0088492c9e839418b1e18522f19cba28d361dd030c5f398342", bytes: 521 },
  { path: "JointDecisionv3.mlmodelc/metadata.json", sha256: "d9307211b9a37e0f0ac260c7660b1571a3de25841035cfdf9b58fd40425f890f", bytes: 3453 },
  { path: "JointDecisionv3.mlmodelc/model.mil", sha256: "be60732943389a047175111a83f8839f3eb39d4803adafa828a0871b2f39818d", bytes: 11775 },
  { path: "JointDecisionv3.mlmodelc/weights/weight.bin", sha256: "4e0e63d840032f7f07ddb1d64446051166281e5491bf22da8a945c41f6eedb3e", bytes: 12642764 },
  { path: "parakeet_vocab.json", sha256: "7ec60e05f1b24480736ec0eed40900f4626bce1fa9a60fd700ec7e2a59198735", bytes: 151122 },
];

export const PARAKEET_TDT_V3_ARCHIVE: DictationModelArchive = {
  path: PARAKEET_TDT_V3_ARCHIVE_NAME,
  sha256: PARAKEET_TDT_V3_ARCHIVE_SHA256,
  bytes: PARAKEET_TDT_V3_ARCHIVE_BYTES,
  format: "tar.gz",
};

export const PARAKEET_TDT_V3_MANIFEST: DictationModelManifest = {
  files: PARAKEET_TDT_V3_FILES,
  archive: PARAKEET_TDT_V3_ARCHIVE,
};

export function parakeetMirrorBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.Z8L_DICTATION_MODEL_BASE_URL?.trim();
  return (override || PARAKEET_TDT_V3_MIRROR_BASE_URL).replace(/\/+$/, "");
}

export function parakeetModelFileUrl(baseUrl: string, relativePath: string): string {
  const encoded = relativePath
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `${baseUrl.replace(/\/+$/, "")}/${encoded}`;
}

export function parakeetManifestUrl(baseUrl: string): string {
  return parakeetModelFileUrl(baseUrl, "manifest.json");
}

/** `~/Library/Application Support/z8l-desktop/models/parakeet-tdt-v3` on macOS. */
export function parakeetModelCacheDir(userData: string): string {
  return path.join(userData, "models", PARAKEET_TDT_V3_CACHE_DIRNAME);
}

export function parseDictationModelManifest(value: unknown): DictationModelManifest | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const files: DictationModelFile[] = [];
  if (raw.files !== undefined) {
    if (!Array.isArray(raw.files)) return null;
    for (const item of raw.files) {
      if (!item || typeof item !== "object") return null;
      const file = item as Record<string, unknown>;
      if (typeof file.path !== "string" || !safeRelativePath(file.path)) return null;
      const next: DictationModelFile = { path: file.path };
      if (typeof file.sha256 === "string" && file.sha256) next.sha256 = file.sha256.toLowerCase();
      if (typeof file.bytes === "number" && Number.isFinite(file.bytes)) next.bytes = file.bytes;
      files.push(next);
    }
  }
  const manifest: DictationModelManifest = { files };
  if (raw.archive && typeof raw.archive === "object") {
    const archive = raw.archive as Record<string, unknown>;
    if (typeof archive.path !== "string" || !safeRelativePath(archive.path)) return null;
    const next: DictationModelArchive = { path: archive.path };
    if (typeof archive.sha256 === "string" && archive.sha256) next.sha256 = archive.sha256.toLowerCase();
    if (typeof archive.bytes === "number" && Number.isFinite(archive.bytes)) next.bytes = archive.bytes;
    if (archive.format === "zip" || archive.format === "tar" || archive.format === "tar.gz") next.format = archive.format;
    manifest.archive = next;
  }
  if (manifest.files.length === 0 && !manifest.archive) return null;
  return manifest;
}

export function safeRelativePath(relativePath: string): boolean {
  if (!relativePath || relativePath.startsWith("/") || relativePath.includes("\\")) return false;
  const parts = relativePath.split("/");
  return parts.every((part) => part !== "" && part !== "." && part !== "..");
}
