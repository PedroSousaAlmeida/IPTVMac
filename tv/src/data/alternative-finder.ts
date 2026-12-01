import { isAborted } from '../api/errors';
import { streamUrl } from '../api/stream-url';
import type { Credentials, Episode, Movie, Series, SeriesInfo } from '../api/types';
import { XtreamClient, type ClientOptions } from '../api/xtream-client';
import {
  fetchCatalog,
  loadCatalogCache,
  saveCatalogCache,
  type CatalogItemOf,
} from './catalog-store';
import type { KeyValueStore } from './kv-store';
import { titleCandidates } from './title-matcher';

/**
 * "Tentar em outra lista": o filme/episódio não abriu, procura o mesmo título nas outras listas e
 * toca de lá sem trocar a lista em uso. Mesma regra do `AlternativeFinder` do Mac. Ver docs/DECISOES.md.
 */

/** Listas cujo catálogo pode ser baixado numa tentativa (as outras só pelo cache). */
export const MAX_ALTERNATIVE_DOWNLOADS = 2;
/** Tempo limite de cada requisição ao procurar em outra lista. */
export const ALTERNATIVE_TIMEOUT_MS = 45_000;
/** Séries com o mesmo nome abertas por lista (cada uma é um `get_series_info`). */
export const MAX_SERIES_CANDIDATES = 3;

/** O que procurar: só textos e números do catálogo (ids não valem entre provedores). */
export type MediaLookup =
  | { kind: 'movie'; title: string }
  | { kind: 'episode'; seriesTitle: string; season: number; episode: number };

/** Outra lista guardada. A senha só vive em memória, para montar a URL no player. */
export interface AlternativeList {
  id: string;
  name: string;
  creds: Credentials;
}

export type AlternativeHit =
  | { list: AlternativeList; kind: 'movie'; movie: Movie }
  | { list: AlternativeList; kind: 'episode'; series: Series; episode: Episode };

type VodKind = 'movie' | 'series';

/** De onde vêm os catálogos das outras listas. Injetável: os testes usam um falso. */
export interface AlternativeSource {
  /** Catálogo em cache da lista, ou null. */
  cached<K extends VodKind>(kind: K, list: AlternativeList): Promise<CatalogItemOf<K>[] | null>;
  /** Baixa o catálogo (e grava o cache para a próxima vez). Lança em erro. */
  download<K extends VodKind>(
    kind: K,
    list: AlternativeList,
    signal: AbortSignal,
  ): Promise<CatalogItemOf<K>[]>;
  seriesInfo(list: AlternativeList, seriesId: number, signal: AbortSignal): Promise<SeriesInfo>;
}

export function movieLookup(movie: Pick<Movie, 'name'>): MediaLookup {
  return { kind: 'movie', title: movie.name };
}

export function episodeLookup(
  series: Pick<Series, 'name'>,
  episode: Pick<Episode, 'season' | 'episode'>,
): MediaLookup {
  return {
    kind: 'episode',
    seriesTitle: series.name,
    season: episode.season,
    episode: episode.episode,
  };
}

/** URL na outra lista. Tem a senha: só para o player, nunca logar nem mostrar. */
export function alternativeStreamUrl(hit: AlternativeHit): string {
  return hit.kind === 'movie'
    ? streamUrl(hit.list.creds, 'movie', hit.movie.id, hit.movie.ext)
    : streamUrl(hit.list.creds, 'series', hit.episode.id, hit.episode.ext);
}

export interface FindOptions {
  signal?: AbortSignal;
  maxDownloads?: number;
  maxSeriesCandidates?: number;
}

/**
 * Procura nas listas, na ordem dada. Usa o cache de cada uma; sem cache, baixa (no máximo
 * `maxDownloads` listas). Na primeira lista com o título, fica com a melhor correspondência.
 * null: não achou (ou cancelado).
 */
export async function findAlternative(
  lookup: MediaLookup,
  lists: readonly AlternativeList[],
  source: AlternativeSource,
  options: FindOptions = {},
): Promise<AlternativeHit | null> {
  const signal = options.signal ?? new AbortController().signal;
  const maxDownloads = options.maxDownloads ?? MAX_ALTERNATIVE_DOWNLOADS;
  const maxSeries = options.maxSeriesCandidates ?? MAX_SERIES_CANDIDATES;
  let downloads = 0;
  // Função (não a propriedade direto): o TypeScript não sabe que muda entre os `await`.
  const aborted = (): boolean => signal.aborted;

  async function items<K extends VodKind>(
    kind: K,
    list: AlternativeList,
  ): Promise<CatalogItemOf<K>[] | null> {
    const cached = await source.cached(kind, list).catch(() => null);
    if (cached) return cached;
    if (downloads >= maxDownloads) return null;
    downloads++;
    return source.download(kind, list, signal).catch(() => null);
  }

  for (const list of lists) {
    if (aborted()) return null;
    if (lookup.kind === 'movie') {
      const movies = await items('movie', list);
      if (aborted()) return null;
      const movie = movies ? titleCandidates(lookup.title, movies)[0] : undefined;
      if (movie) return { list, kind: 'movie', movie };
      continue;
    }
    const shows = await items('series', list);
    if (aborted()) return null;
    if (!shows) continue;
    for (const series of titleCandidates(lookup.seriesTitle, shows).slice(0, maxSeries)) {
      let info: SeriesInfo;
      try {
        info = await source.seriesInfo(list, series.id, signal);
      } catch (error) {
        if (isAborted(error) || aborted()) return null;
        continue;
      }
      const episode = info.episodes.find(
        (e) => e.season === lookup.season && e.episode === lookup.episode,
      );
      if (episode) return { list, kind: 'episode', series, episode };
    }
  }
  return null;
}

/** Fonte padrão: cache do IndexedDB e o servidor Xtream de cada lista (45 s por requisição). */
export function xtreamAlternativeSource(
  kv: KeyValueStore,
  options: { clientOptions?: ClientOptions; now?: () => number } = {},
): AlternativeSource {
  const now = options.now ?? Date.now;
  const client = (list: AlternativeList) =>
    new XtreamClient(list.creds, { ...options.clientOptions, timeoutMs: ALTERNATIVE_TIMEOUT_MS });
  return {
    async cached(kind, list) {
      const envelope = await loadCatalogCache(kv, kind, list.id);
      return envelope && envelope.items.length > 0 ? envelope.items : null;
    },
    async download(kind, list, signal) {
      const [categories, items] = await fetchCatalog(kind, client(list), signal);
      await saveCatalogCache(kv, kind, list.id, { categories, items, savedAt: now() });
      return items;
    },
    seriesInfo(list, seriesId, signal) {
      return client(list).seriesInfo(seriesId, signal);
    },
  };
}
