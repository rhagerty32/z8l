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

  /** L2-normalized float vectors, one per text. */
  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const encoded = texts.map((text) => this.tokenizer.encode(text, { return_token_type_ids: true }));
    const L = Math.max(2, Math.min(this.maxTokens, Math.max(...encoded.map((e) => e.ids.length))));
    const n = texts.length;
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
