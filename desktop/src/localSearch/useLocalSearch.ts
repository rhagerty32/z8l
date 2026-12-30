import { startTransition, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  cacheUncachedThreads,
  localCapabilities,
  localSearchReady,
  onLocalResults,
  sendLocalQuery,
  subscribeCapabilities,
  type Hit,
  type PostFilters,
  type SearchAnswer,
} from "./port.ts";
import { stableMerge } from "./toPaletteMail.ts";
import { desktopAPI } from "../desktopApi.ts";

export type LocalSearchState = {
  /** Local results may replace the in-memory scan. */
  ready: boolean;
  semantic: boolean;
  /** The query these hits belong to. */
  query: string;
  exactHits: Hit[] | null;
  finalHits: Hit[] | null;
  postFilters?: PostFilters;
  answer?: SearchAnswer;
  /** Pin the row under the cursor so `final` doesn't move it (conversation id, or null). */
  anchor: { current: string | null };
};

type Held = { requestId: number; query: string; exact: Hit[] | null; final: Hit[] | null; postFilters?: PostFilters; answer?: SearchAnswer };

/**
 * Sends every change of the (deferred) query to the search process, with no debounce: the worker
 * coalesces and drops stale requests. Returns the newest stage for the newest request.
 */
export function useLocalSearch(deferredQuery: string): LocalSearchState {
  const caps = useSyncExternalStore(subscribeCapabilities, localCapabilities, localCapabilities);
  const ready = localSearchReady(caps);
  const [held, setHeld] = useState<Held | null>(null);
  const latest = useRef(0);
  const sentQuery = useRef("");
  const anchor = useRef<string | null>(null);

  useEffect(
    () =>
      onLocalResults((message) => {
        if (message.requestId !== latest.current) return;
        startTransition(() => {
          setHeld((prev) => {
            const base: Held =
              prev && prev.requestId === message.requestId
                ? prev
                : { requestId: message.requestId, query: sentQuery.current, exact: null, final: null };
            if (message.stage === "exact") return { ...base, exact: message.hits, postFilters: message.postFilters };
            const merged = stableMerge(base.exact ?? prev?.final ?? [], message.hits, anchor.current);
            return { ...base, final: merged, postFilters: message.postFilters, answer: message.answer };
          });
        });
      }),
    [],
  );

  useEffect(() => {
    const q = deferredQuery.trim();
    if (!ready || !q) {
      latest.current = 0;
      setHeld(null);
      return;
    }
    anchor.current = null;
    sentQuery.current = deferredQuery;
    const id = sendLocalQuery(deferredQuery, { limit: 50 });
    if (id !== null) latest.current = id;
    // Local-only query counter for Stats for nerds: once a query settles,
    // not per keystroke. Only the count is kept, never the query text.
    const timer = window.setTimeout(() => {
      void desktopAPI()?.nerdCounter?.("search_query").catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [deferredQuery, ready]);

  return {
    ready,
    semantic: caps.semantic,
    query: held?.query ?? "",
    exactHits: held?.exact ?? null,
    finalHits: held?.final ?? null,
    postFilters: held?.postFilters,
    answer: held?.answer,
    anchor,
  };
}

/** After the query has settled for 400 ms, ask main to cache the top uncached hits (plan §6.4). */
export function useCacheUncached(uncached: string[]): void {
  const key = uncached.slice(0, 10).join(",");
  useEffect(() => {
    if (!key) return;
    const timer = window.setTimeout(() => cacheUncachedThreads(key.split(",")), 400);
    return () => window.clearTimeout(timer);
  }, [key]);
}
