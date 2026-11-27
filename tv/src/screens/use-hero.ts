import { useEffect, useState } from 'react';
import type { Movie, MovieInfo, Series } from '../api';
import { getMovieInfo, getSeriesInfo } from '../data';
import { useDebounced } from '../ui/use-debounced';

/** Espera o foco parar antes de pedir detalhes e trocar o fundo (segurar a seta não baixa nada). */
export const HERO_DELAY_MS = 450;

export interface HeroState {
  /** Detalhes do item atual (undefined enquanto carrega ou se falhou). */
  info: MovieInfo | undefined;
  /** Fundo a mostrar: o do último item resolvido (não pisca enquanto o próximo carrega). */
  backdropUrl: string | undefined;
}

interface Resolved {
  key: string;
  info: MovieInfo | undefined;
  backdropUrl: string | undefined;
}

function keyOf(kind: 'movie' | 'series', item: Movie | Series | undefined): string | null {
  return item ? `${kind}:${item.id}` : null;
}

/**
 * Detalhes e fundo do título em destaque. Filme: `get_vod_info` (cache LRU do DetailsStore).
 * Série: o catálogo já traz sinopse e fundo; `get_series_info` só quando falta o fundo.
 * Sem fundo nenhum, a capa serve de fundo (o gradiente por cima segura a leitura).
 */
export function useHero(kind: 'movie' | 'series', item: Movie | Series | undefined): HeroState {
  const target = useDebounced(item, HERO_DELAY_MS);
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const targetKey = keyOf(kind, target);

  useEffect(() => {
    if (!target || targetKey === null) return undefined;
    let cancelled = false;
    const settle = (info: MovieInfo | undefined) => {
      if (cancelled) return;
      const series = kind === 'series' ? (target as Series) : undefined;
      const backdropUrl =
        info?.backdropUrl ?? series?.backdropUrl ?? info?.coverUrl ?? target.posterUrl;
      setResolved({ key: targetKey, info, backdropUrl });
    };
    if (kind === 'movie') {
      getMovieInfo(target.id).then(settle, () => {
        settle(undefined);
      });
    } else {
      const series = target as Series;
      const load: Promise<MovieInfo | undefined> = series.backdropUrl
        ? Promise.resolve(undefined)
        : getSeriesInfo(series.id).then((value) => value.info);
      load.then(settle, () => {
        settle(undefined);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [kind, target, targetKey]);

  const currentKey = keyOf(kind, item);
  return {
    info: resolved !== null && resolved.key === currentKey ? resolved.info : undefined,
    backdropUrl: resolved?.backdropUrl,
  };
}
