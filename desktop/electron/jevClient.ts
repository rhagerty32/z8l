import {
  JEV_ENDPOINT,
  JEV_EXCERPT_MAX,
  JEV_MODEL,
  JEV_QUESTIONS,
  bodyHash,
  jevState,
  messageExcerpt,
  parseJevResponse,
  retryDelayMs,
  type JevInsight,
} from "./jevCore.js";
import type { JevCache } from "./jevCache.js";

const CONCURRENCY = 3;
const MAX_ATTEMPTS = 4;

export type JevClassifyInput = {
  messageId: string;
  from: string;
  subject: string;
  excerpt?: string;
  body?: string;
  htmlBody?: string;
  quotedBody?: string;
  signatureBody?: string;
  sentByMe?: boolean;
  force?: boolean;
};

export type JevTransportResponse = {
  status: number;
  headers: { get(name: string): string | null };
  json: () => Promise<unknown>;
};

export type JevRequestInit = {
  method: string;
  headers: Record<string, string>;
  body: string;
};

export type JevTransport = (input: { url: string; init: JevRequestInit }) => Promise<JevTransportResponse>;

export type JevClassifyResult = {
  configured: boolean;
  offline: boolean;
  insights: JevInsight[];
};

type FetchOutcome =
  | { kind: "insight"; insight: JevInsight }
  | { kind: "skip" }
  | { kind: "offline" };

function defaultTransport(input: { url: string; init: JevRequestInit }): Promise<JevTransportResponse> {
  return fetch(input.url, input.init);
}

class Lane {
  private active = 0;
  private waiting: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const start = () => {
        this.active += 1;
        task().then(resolve, reject).finally(() => {
          this.active -= 1;
          const next = this.waiting.shift();
          if (next) next();
        });
      };
      if (this.active < this.limit) start();
      else this.waiting.push(start);
    });
  }
}

export function createJevClassifier(options: {
  apiKey: () => string | null;
  cache: JevCache;
  transport?: JevTransport;
  sleep?: (ms: number) => Promise<void>;
  now?: () => string;
  concurrency?: number;
}) {
  const transport = options.transport ?? defaultTransport;
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => new Date().toISOString());
  const lane = new Lane(options.concurrency ?? CONCURRENCY);

  function excerptOf(input: JevClassifyInput): string {
    const given = (input.excerpt ?? "").replace(/\u0000/g, "").trim();
    if (given) return given.length > JEV_EXCERPT_MAX ? given.slice(0, JEV_EXCERPT_MAX).trim() : given;
    return messageExcerpt(input);
  }

  function cachedFor(input: JevClassifyInput): JevInsight | null {
    const excerpt = excerptOf(input);
    if (!excerpt || input.sentByMe) return null;
    return options.cache.get(input.messageId, bodyHash(excerpt));
  }

  async function classifyOne(input: JevClassifyInput): Promise<FetchOutcome> {
    if (!input.messageId || input.sentByMe) {
      console.log("[z8l] Jev classify skip", { messageId: input.messageId || null, reason: input.sentByMe ? "sentByMe" : "no-id" });
      return { kind: "skip" };
    }
    const excerpt = excerptOf(input);
    if (!excerpt) {
      console.log("[z8l] Jev classify skip", { messageId: input.messageId, reason: "empty-excerpt" });
      return { kind: "skip" };
    }
    const hash = bodyHash(excerpt);
    const hit = input.force ? null : options.cache.get(input.messageId, hash);
    if (hit) {
      console.log("[z8l] Jev classify cache", { messageId: input.messageId, excerptChars: excerpt.length });
      return { kind: "insight", insight: hit };
    }
    const key = options.apiKey()?.trim();
    if (!key) {
      console.log("[z8l] Jev classify skip", { messageId: input.messageId, reason: "no-key" });
      return { kind: "skip" };
    }
    console.log("[z8l] Jev classify fetch", { messageId: input.messageId, excerptChars: excerpt.length, force: Boolean(input.force) });

    return lane.run(async () => {
      if (!input.force) {
        const again = options.cache.get(input.messageId, hash);
        if (again) return { kind: "insight", insight: again };
      }
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        try {
          const response = await transport({
            url: JEV_ENDPOINT,
            init: {
              method: "POST",
              headers: {
                Authorization: `Bearer ${key}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model: JEV_MODEL,
                state: jevState(input.from, input.subject, excerpt),
                questions: JEV_QUESTIONS,
              }),
            },
          });
          if (response.status === 429) {
            if (attempt === MAX_ATTEMPTS - 1) return { kind: "offline" };
            await sleep(retryDelayMs(response.headers.get("retry-after"), attempt));
            continue;
          }
          if (response.status < 200 || response.status >= 300) {
            console.warn("[z8l] Jev classify HTTP", response.status);
            return { kind: "skip" };
          }
          const parsed = parseJevResponse(await response.json(), input.messageId, hash, now());
          if (!parsed) return { kind: "skip" };
          options.cache.put(parsed);
          return { kind: "insight", insight: parsed };
        } catch {
          if (attempt === MAX_ATTEMPTS - 1) return { kind: "offline" };
          await sleep(retryDelayMs(null, attempt));
        }
      }
      return { kind: "offline" };
    });
  }

  return {
    cached(inputs: JevClassifyInput[]): JevClassifyResult {
      const key = options.apiKey()?.trim();
      const insights: JevInsight[] = [];
      for (const input of inputs) {
        const hit = cachedFor(input);
        if (hit) insights.push(hit);
      }
      return { configured: Boolean(key), offline: false, insights };
    },

    async classify(inputs: JevClassifyInput[]): Promise<JevClassifyResult> {
      const key = options.apiKey()?.trim();
      const insights: JevInsight[] = [];
      let offline = false;
      const outcomes = await Promise.all(inputs.slice(0, 24).map((input) => classifyOne(input)));
      for (const outcome of outcomes) {
        if (outcome.kind === "insight") insights.push(outcome.insight);
        if (outcome.kind === "offline") offline = true;
      }
      return { configured: Boolean(key), offline, insights };
    },
  };
}
