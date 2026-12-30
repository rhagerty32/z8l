import fs from "node:fs";
import path from "node:path";
import { DEFAULT_MODEL, QUERY_PREFIX, type ModelSpec } from "./model.ts";
import { quantize } from "../query/vectors.ts";

/**
 * bge (small by default, base under Labs) through onnxruntime-node + @huggingface/tokenizers
 * (plan §5.4). CLS pooling, then L2
 * normalize. Both packages load lazily so a broken native binary only turns semantic search off.
 */

type OrtModule = typeof import("onnxruntime-node");
type OrtSession = Awaited<ReturnType<OrtModule["InferenceSession"]["create"]>>;
type TokenizerLike = { encode(text: string, options?: { return_token_type_ids?: boolean }): { ids: number[]; token_type_ids?: number[] } };

/**
 * Peak activation memory scales with padded tokens per inference run (batch × longest sequence),
 * not with batch count: 32 full 260-word chunks peaked at ~943 MB RSS in the embedding process,
 * while the same work capped at 1,536 padded tokens per run peaked at 297 MB RSS with slightly better
 * throughput (Dec 29, 2026 bench, 512 synthetic chunks, bge-small, 2 threads). Short texts still
 * batch up to 32 per run, so subject-only chunks keep their throughput.
 */
export const EMBED_TOKEN_BUDGET = 1536;
export const EMBED_MAX_BATCH = 32;

/**
 * Group item indices into inference runs: length-sorted so padding waste stays small, each run
 * capped at `tokenBudget` padded tokens (run length × longest item) and `maxBatch` items.
 * A single item longer than the budget still gets its own run. Order within the input is
 * restored by the caller; grouping only changes which texts share a run.
 */
export function planEmbedBatches(
  lengths: readonly number[],
  tokenBudget = EMBED_TOKEN_BUDGET,
  maxBatch = EMBED_MAX_BATCH,
): number[][] {
  const order = lengths.map((_, i) => i).sort((a, b) => lengths[a]! - lengths[b]!);
  const runs: number[][] = [];
  let i = 0;
  while (i < order.length) {
    let j = i;
    let longest = 0;
    while (j < order.length && j - i < maxBatch) {
      const next = Math.max(longest, lengths[order[j]!]!);
      if (j > i && next * (j - i + 1) > tokenBudget) break;
      longest = next;
      j++;
    }
    runs.push(order.slice(i, j));
    i = j;
  }
  return runs;
}

export class Embedder {
  private readonly ort: OrtModule;
  private readonly session: OrtSession;
  private readonly tokenizer: TokenizerLike;
  readonly maxTokens: number;
  readonly dims: number;

  private constructor(ort: OrtModule, session: OrtSession, tokenizer: TokenizerLike, maxTokens: number, dims: number) {
    this.ort = ort;
    this.session = session;
    this.tokenizer = tokenizer;
    this.maxTokens = maxTokens;
    this.dims = dims;
  }

  static async load(
    modelDir: string,
    options: { threads?: number; maxTokens?: number; spec?: ModelSpec } = {},
  ): Promise<Embedder> {
    const spec = options.spec ?? DEFAULT_MODEL;
    const ort = (await import("onnxruntime-node")) as OrtModule;
    const { Tokenizer } = await import("@huggingface/tokenizers");
    const tokenizerJson = JSON.parse(fs.readFileSync(path.join(modelDir, "tokenizer.json"), "utf8"));
    const tokenizerConfig = JSON.parse(fs.readFileSync(path.join(modelDir, "tokenizer_config.json"), "utf8"));
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig) as unknown as TokenizerLike;
    const session = await ort.InferenceSession.create(path.join(modelDir, "onnx/model_quantized.onnx"), {
      intraOpNumThreads: options.threads ?? 1,
      interOpNumThreads: 1,
      graphOptimizationLevel: "all",
    });
    return new Embedder(ort, session, tokenizer, options.maxTokens ?? spec.maxTokens, spec.dims);
  }

  /** L2-normalized float vectors, one per text, in input order. */
  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const encoded = texts.map((text) => this.tokenizer.encode(text, { return_token_type_ids: true }));
    const lengths = encoded.map((e) => Math.max(2, Math.min(this.maxTokens, e.ids.length)));
    const out: Float32Array[] = new Array(texts.length);
    for (const run of planEmbedBatches(lengths)) {
      const vectors = await this.embedRun(run.map((i) => encoded[i]!));
      run.forEach((inputIndex, t) => {
        out[inputIndex] = vectors[t]!;
      });
    }
    return out;
  }

  private async embedRun(
    encoded: { ids: number[]; token_type_ids?: number[] }[],
  ): Promise<Float32Array[]> {
    const L = Math.max(2, Math.min(this.maxTokens, Math.max(...encoded.map((e) => e.ids.length))));
    const n = encoded.length;
    const ids = new BigInt64Array(n * L);
    const mask = new BigInt64Array(n * L);
    const types = new BigInt64Array(n * L);
    encoded.forEach((e, i) => {
      const len = Math.min(L, e.ids.length);
      const tokenIds = e.ids.slice(0, len);
      // Truncated input still ends with [SEP] like the model saw in training.
      if (e.ids.length > L && len > 0) tokenIds[len - 1] = e.ids[e.ids.length - 1]!;
      for (let j = 0; j < len; j++) {
        ids[i * L + j] = BigInt(tokenIds[j]!);
        mask[i * L + j] = 1n;
        types[i * L + j] = BigInt(e.token_type_ids?.[j] ?? 0);
      }
    });
    const feeds: Record<string, InstanceType<OrtModule["Tensor"]>> = {
      input_ids: new this.ort.Tensor("int64", ids, [n, L]),
      attention_mask: new this.ort.Tensor("int64", mask, [n, L]),
    };
    if (this.session.inputNames.includes("token_type_ids")) feeds.token_type_ids = new this.ort.Tensor("int64", types, [n, L]);
    const output = await this.session.run(feeds);
    const hidden = output[this.session.outputNames[0]!]!;
    const D = hidden.dims[2] as number;
    const data = hidden.data as Float32Array;
    const out: Float32Array[] = [];
    for (let i = 0; i < n; i++) {
      const v = new Float32Array(D);
      let sum = 0;
      for (let d = 0; d < D; d++) {
        const x = data[i * L * D + d]!;
        v[d] = x;
        sum += x * x;
      }
      const norm = Math.sqrt(sum) || 1;
      for (let d = 0; d < D; d++) v[d] = v[d]! / norm;
      out.push(v);
    }
    return out;
  }

  async embedQuery(text: string): Promise<Int8Array> {
    const [vector] = await this.embed([QUERY_PREFIX + text]);
    return quantize(vector!);
  }

  async embedDocuments(texts: string[]): Promise<Int8Array[]> {
    return (await this.embed(texts)).map((vector) => quantize(vector));
  }

  async release(): Promise<void> {
    try {
      await this.session.release();
    } catch {
      // Already released.
    }
  }
}
