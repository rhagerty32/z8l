/**
 * Least-recently-used map with a fixed size. Used for derived data that is costly to rebuild
 * (sanitized HTML, peeled bodies). An optional weight bound (usually retained string chars)
 * keeps a few huge entries — a 2 MB newsletter body, a data-URL thumbnail — from making the
 * count bound meaningless: eviction runs until both bounds hold, except that the single
 * newest entry is always kept, since it is the one on screen.
 */
export class BoundedCache<K, V> {
  private readonly map = new Map<K, V>();
  private readonly weights = new Map<K, number>();
  private totalWeight = 0;
  hits = 0;
  misses = 0;
  private readonly limit: number;
  private readonly maxWeight: number;
  private readonly weigh: (value: V, key: K) => number;

  constructor(limit: number, options: { maxWeight?: number; weight?: (value: V, key: K) => number } = {}) {
    this.limit = limit;
    this.maxWeight = options.maxWeight ?? Number.POSITIVE_INFINITY;
    this.weigh = options.weight ?? (() => 1);
  }

  /** Total retained weight under the weight function (chars for string caches). */
  get weight(): number {
    return this.totalWeight;
  }

  get size(): number {
    return this.map.size;
  }

  get(key: K): V | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.drop(key);
    this.map.set(key, value);
    const weight = Math.max(0, this.weigh(value, key));
    this.weights.set(key, weight);
    this.totalWeight += weight;
    while (this.map.size > 1 && (this.map.size > this.limit || this.totalWeight > this.maxWeight)) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.drop(oldest.value);
    }
  }

  private drop(key: K): void {
    if (!this.map.delete(key)) return;
    this.totalWeight -= this.weights.get(key) ?? 0;
    this.weights.delete(key);
  }

  delete(key: K): void {
    this.drop(key);
  }

  /** Delete only when the entry is still `value` — a late failure must not evict its replacement. */
  deleteIf(key: K, value: V): boolean {
    if (this.map.get(key) !== value) return false;
    this.drop(key);
    return true;
  }

  clear(): void {
    this.map.clear();
    this.weights.clear();
    this.totalWeight = 0;
  }

  /** Return the cached value when `valid` accepts it, otherwise compute, store and return a new one. */
  memo(key: K, valid: (cached: V) => boolean, compute: () => V): V {
    const cached = this.get(key);
    if (cached !== undefined && valid(cached)) {
      this.hits += 1;
      return cached;
    }
    this.misses += 1;
    const value = compute();
    this.set(key, value);
    return value;
  }
}

/**
 * Share one in-flight promise per key. A rejection evicts its own entry (so the next
 * call retries) but never a newer entry that replaced it while it was running.
 */
export function cachedPromise<K, V>(
  cache: BoundedCache<K, Promise<V>>,
  key: K,
  compute: () => Promise<V>,
): Promise<V> {
  const cached = cache.get(key);
  if (cached) return cached;
  let pending!: Promise<V>;
  pending = compute().catch((error: unknown) => {
    cache.deleteIf(key, pending);
    throw error;
  });
  cache.set(key, pending);
  return pending;
}
