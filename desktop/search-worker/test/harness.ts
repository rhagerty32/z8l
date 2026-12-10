import { openWriteDb } from "../db/open.ts";
import { IndexStore } from "../index/store.ts";
import { threadToDocs } from "../index/emailChunks.ts";
import { QueryEngine } from "../query/engine.ts";
import type { Hit, PostFilters, Stage } from "../protocol.ts";
import type { GmailThread } from "../../electron/gmailApi.ts";
import { ACCOUNT } from "./fixtures.ts";

export const LABELS = new Map([
  ["Label_1", "Clients"],
  ["Label_2", "Spot/Hardware"],
]);

export function makeIndex(file = ":memory:") {
  const db = openWriteDb(file, ACCOUNT);
  const store = new IndexStore(db, ACCOUNT);
  const engine = new QueryEngine(db, [ACCOUNT]);
  const add = (...threads: GmailThread[]) => {
    for (const raw of threads) store.upsertThread(threadToDocs(raw, ACCOUNT, LABELS));
    engine.touch();
  };
  const search = async (q: string, limit = 50) => {
    const out: Partial<Record<Stage, Hit[]>> & { post?: PostFilters; tookMs: Partial<Record<Stage, number>> } = { tookMs: {} };
    await engine.run(q, {
      limit,
      emit: (stage, hits, tookMs, post) => {
        out[stage] = hits;
        out.tookMs[stage] = tookMs;
        out.post = post;
      },
    });
    return out;
  };
  const threadIds = async (q: string) => ((await search(q)).final ?? []).map((hit) => hit.gmailThreadId);
  return { db, store, engine, add, search, threadIds };
}
