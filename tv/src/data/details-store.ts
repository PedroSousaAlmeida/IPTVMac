import { XtreamError } from '../api/errors';
import type { MovieInfo, SeriesInfo } from '../api/types';
import type { XtreamClient } from '../api/xtream-client';

/** Cache pequeno em memória com ordem de uso (o mais antigo sai primeiro). */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  get(key: K): V | undefined {
    const value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.map.set(key, value);
    }
    return value;
  }

  set(key: K, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }

  /** Lê sem mexer na ordem de uso. */
  peek(key: K): V | undefined {
    return this.map.get(key);
  }

  delete(key: K): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}

/**
 * Detalhes de filme/série com cache em memória e pedidos repetidos unidos.
 */
export class DetailsStore {
  private readonly movies = new LruCache<number, Promise<MovieInfo>>(100);
  private readonly series = new LruCache<number, Promise<SeriesInfo>>(50);
  private client: XtreamClient | null = null;

  setClient(client: XtreamClient | null): void {
    if (client === this.client) return;
    this.client = client;
    this.movies.clear();
    this.series.clear();
  }

  readonly getMovieInfo = (id: number): Promise<MovieInfo> =>
    this.cached(this.movies, id, (c) => c.vodInfo(id));

  readonly getSeriesInfo = (id: number): Promise<SeriesInfo> =>
    this.cached(this.series, id, (c) => c.seriesInfo(id));

  private cached<V>(
    cache: LruCache<number, Promise<V>>,
    id: number,
    fetcher: (c: XtreamClient) => Promise<V>,
  ): Promise<V> {
    const hit = cache.get(id);
    if (hit) return hit;
    const client = this.client;
    if (!client) return Promise.reject(new XtreamError('auth'));
    const promise = fetcher(client);
    cache.set(id, promise);
    // Falha não fica em cache: abrir de novo tenta de novo.
    promise.catch(() => {
      if (cache.peek(id) === promise) cache.delete(id);
    });
    return promise;
  }
}
