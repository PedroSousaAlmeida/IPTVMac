import { errorMessage, isAborted } from '../api/errors';
import type { Category, LiveChannel, MediaKind, Movie, Series } from '../api/types';
import type { XtreamClient } from '../api/xtream-client';
import type { KeyValueStore } from './kv-store';
import { Observable } from './observable';

export type CatalogItemOf<K extends MediaKind> = K extends 'movie'
  ? Movie
  : K extends 'series'
    ? Series
    : LiveChannel;

export interface CatalogState<T> {
  status: 'loading' | 'ready' | 'error';
  items: readonly T[];
  categories: readonly Category[];
  /** Mensagem fixa pt-BR. Com cache na tela, o erro de atualização aparece aqui e status segue 'ready'. */
  error?: string;
  /** Atualizando pela rede (com cache já na tela). */
  refreshing: boolean;
  /** ms da última atualização bem-sucedida. */
  updatedAt?: number;
}

interface CacheEnvelope {
  v: 1;
  savedAt: number;
  categories: Category[];
  items: unknown[];
}

const CACHE_VERSION = 1;
/** Com cache recente, não baixa de novo ao abrir: o JSON de 21k itens pesa na TV. */
export const REFRESH_AFTER_MS = 6 * 3600_000;

function isItem(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'number' && typeof v.name === 'string';
}

function isCategory(value: unknown): value is Category {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'string' && typeof v.name === 'string';
}

function readEnvelope(value: unknown): CacheEnvelope | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.v !== CACHE_VERSION || typeof v.savedAt !== 'number') return null;
  if (!Array.isArray(v.items) || !Array.isArray(v.categories)) return null;
  return {
    v: CACHE_VERSION,
    savedAt: v.savedAt,
    categories: (v.categories as unknown[]).filter(isCategory),
    items: (v.items as unknown[]).filter(isItem),
  };
}

const FETCHERS: {
  [K in MediaKind]: (c: XtreamClient, s: AbortSignal) => Promise<[Category[], CatalogItemOf<K>[]]>;
} = {
  movie: (c, s) => Promise.all([c.vodCategories(s), c.vodStreams(s)]),
  series: (c, s) => Promise.all([c.seriesCategories(s), c.series(s)]),
  live: (c, s) => Promise.all([c.liveCategories(s), c.liveStreams(s)]),
};

const INITIAL = { status: 'loading', items: [], categories: [], refreshing: false } as const;

/**
 * Catálogo de um tipo (filmes, séries ou canais) da conta atual: mostra o cache do IndexedDB na
 * hora e atualiza pela rede em background. Lista completa numa requisição; filtro é local.
 */
export class CatalogStore<K extends MediaKind> extends Observable<CatalogState<CatalogItemOf<K>>> {
  readonly kind: K;
  private readonly kv: KeyValueStore;
  private readonly now: () => number;
  private account: { key: string; client: XtreamClient } | null = null;
  private generation = 0;
  private started = false;
  private abort: AbortController | null = null;

  constructor(kind: K, kv: KeyValueStore, now: () => number = Date.now) {
    super({ ...INITIAL });
    this.kind = kind;
    this.kv = kv;
    this.now = now;
  }

  private cacheKey(account: string): string {
    return `catalog:${this.kind}:${account}`;
  }

  /** Troca de conta (ou logout com null): zera o estado; carrega de novo no próximo `ensureLoaded`. */
  setAccount(key: string | null, client: XtreamClient | null): void {
    if (key === this.account?.key && client === this.account.client) return;
    this.generation++;
    this.abort?.abort();
    this.abort = null;
    this.started = false;
    this.account = key && client ? { key, client } : null;
    this.setState({ ...INITIAL });
  }

  /** Idempotente: a tela chama ao montar. */
  readonly ensureLoaded = (): void => {
    if (this.started || !this.account) return;
    this.started = true;
    void this.load(this.generation);
  };

  /** Força buscar na rede (botão Atualizar). */
  readonly refresh = (): Promise<void> => {
    if (!this.account) return Promise.resolve();
    this.started = true;
    return this.fetchNetwork(this.generation);
  };

  /** Apaga o cache em disco desta conta e recarrega. */
  async clearCache(): Promise<void> {
    if (!this.account) return;
    await this.kv.del(this.cacheKey(this.account.key));
    await this.refresh();
  }

  private async load(gen: number): Promise<void> {
    const account = this.account;
    if (!account) return;
    const cached = await this.kv
      .get(this.cacheKey(account.key))
      .then(readEnvelope)
      .catch(() => null);
    if (gen !== this.generation) return;
    if (cached) {
      this.setState({
        status: 'ready',
        items: cached.items as CatalogItemOf<K>[],
        categories: cached.categories,
        refreshing: false,
        updatedAt: cached.savedAt,
      });
      if (this.now() - cached.savedAt < REFRESH_AFTER_MS) return;
    }
    await this.fetchNetwork(gen);
  }

  private async fetchNetwork(gen: number): Promise<void> {
    const account = this.account;
    if (!account) return;
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    const before = this.getSnapshot();
    if (before.status === 'ready') {
      const next: CatalogState<CatalogItemOf<K>> = { ...before, refreshing: true };
      delete next.error;
      this.setState(next);
    } else {
      this.setState({ ...INITIAL });
    }
    try {
      const [categories, items] = await FETCHERS[this.kind](account.client, controller.signal);
      if (gen !== this.generation) return;
      const savedAt = this.now();
      this.setState({ status: 'ready', items, categories, refreshing: false, updatedAt: savedAt });
      const envelope: CacheEnvelope = { v: CACHE_VERSION, savedAt, categories, items };
      await this.kv.set(this.cacheKey(account.key), envelope).catch(() => undefined);
    } catch (error) {
      if (gen !== this.generation || isAborted(error)) return;
      const current = this.getSnapshot();
      this.setState(
        current.status === 'ready' && current.items.length > 0
          ? { ...current, refreshing: false, error: errorMessage(error) }
          : { ...INITIAL, status: 'error', error: errorMessage(error) },
      );
    } finally {
      if (this.abort === controller) this.abort = null;
    }
  }
}
