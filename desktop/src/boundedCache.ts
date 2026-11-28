/** Least-recently-used map with a fixed size. Used for derived data that is costly to rebuild (sanitized HTML, peeled bodies). */
export class BoundedCache<K, V> {
  private readonly map = new Map<K, V>();
  hits = 0;
  misses = 0;
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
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
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.limit) {
      const oldest = this.map.keys().next();
      if (!oldest.done) this.map.delete(oldest.value);
    }
  }

  delete(key: K): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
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
