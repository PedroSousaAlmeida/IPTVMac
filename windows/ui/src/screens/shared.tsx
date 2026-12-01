import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type UIEvent,
} from 'react';
import type { Episode, MediaKind, Movie, MovieInfo, Series } from '@tv/api';
import {
  getProgress,
  removeFromRecent,
  resumePosition,
  toggleFavorite,
  type CatalogSort,
  type ShelfEntry,
} from '@tv/data';
import { sortOptions } from '@tv/screens/sort-options';
import { useDebounced } from '@tv/ui/use-debounced';
import { dialogOpen, MenuButton } from '../components/common';
import type { CellActions } from '../components/home-view';
import { Icon } from '../components/icon';
import type { Tab } from '../components/top-bar';
import type { Pick } from '../lib/categories';
import type { RowCell, VodItem } from '../lib/home';
import { playback, usePlayback } from '../player/use-playback';
import { MovieDetail, SeriesDetail } from './details';

/** Busca: espera ~250 ms sem digitar (regra do projeto). */
export const SEARCH_DEBOUNCE_MS = 250;

/** Navegação entre seções (o "Ver todos" do Início abre Filmes/Séries já na categoria). */
export interface NavTarget {
  tab: Tab;
  pick?: Pick | null;
  query?: string;
}

export interface SectionProps {
  onNavigate: (target: NavTarget) => void;
  onSettings: (tab?: 'lists') => void;
}

/** Busca com debounce e filtro em transição (não trava a digitação com 20 mil itens). */
export function useSearch(initial = '') {
  const [input, setInput] = useState(initial);
  const debounced = useDebounced(input, SEARCH_DEBOUNCE_MS);
  const query = useDeferredValue(input.trim() === '' ? '' : debounced.trim());
  return { input, setInput, query };
}

/**
 * Voltar: Esc ou o botão "voltar" do mouse (botão 4). Ignorado com diálogo aberto, com o vídeo
 * na frente ou com texto num campo (o Esc limpa o campo antes).
 */
export function useBack(handler: (() => void) | undefined) {
  const { request } = usePlayback();
  useEffect(() => {
    if (!handler || request) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Escape' && e.key !== 'BrowserBack') || dialogOpen() || e.defaultPrevented)
        return;
      if (e.target instanceof HTMLInputElement && e.target.value) return;
      handler();
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 || dialogOpen()) return;
      e.preventDefault();
      handler();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mouseup', onMouse);
    };
  }, [handler, request]);
}

type Layer = 'home' | 'grid' | 'detail';

/**
 * Barra de cima escura quando a tela visível rolou. Cada camada (Início, grade, detalhes) guarda
 * a sua rolagem; a rolagem horizontal das fileiras não conta.
 */
export function useTopbarSolid(visible: Layer) {
  const [solid, setSolid] = useState<Record<Layer, boolean>>({
    home: false,
    grid: false,
    detail: false,
  });
  const set = useCallback((layer: Layer, value: boolean) => {
    setSolid((prev) => (prev[layer] === value ? prev : { ...prev, [layer]: value }));
  }, []);
  const onScrollCapture = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      const layer: Layer | null = t.classList.contains('detail')
        ? 'detail'
        : t.classList.contains('home-scroller')
          ? 'home'
          : t.classList.contains('scroller')
            ? 'grid'
            : null;
      if (layer) set(layer, t.scrollTop > 8);
    },
    [set],
  );
  return { solid: solid[visible], onScrollCapture, reset: set };
}

export type Detail =
  { kind: 'movie'; movie: Movie } | { kind: 'series'; series: Series; resumeEpisodeId?: number };

export function playMovie(movie: Movie, startAt: number, info?: MovieInfo) {
  playback().play(
    info ? { kind: 'movie', movie, startAt, info } : { kind: 'movie', movie, startAt },
  );
}

function playEpisodes(
  series: Series,
  episodes: readonly Episode[],
  index: number,
  startAt: number,
) {
  playback().play({ kind: 'episode', series, episodes, index, startAt });
}

/**
 * Detalhes por cima da tela (a de baixo fica montada e escondida: Voltar volta para a mesma
 * rolagem) e as ações das capas das fileiras.
 */
export function useVodDetail(
  favorites: Record<'movie' | 'series', ReadonlySet<number>>,
  continueEntries: Record<'movie' | 'series', readonly ShelfEntry<VodItem>[]>,
) {
  const [detail, setDetail] = useState<Detail | null>(null);

  const open = useCallback((kind: 'movie' | 'series', item: VodItem) => {
    setDetail(
      kind === 'movie' ? { kind: 'movie', movie: item as Movie } : { kind: 'series', series: item },
    );
  }, []);

  const resume = useCallback((kind: 'movie' | 'series', entry: ShelfEntry<VodItem>) => {
    if (kind === 'movie') playMovie(entry.item as Movie, resumePosition(entry.progress));
    else
      setDetail({
        kind: 'series',
        series: entry.item,
        ...(entry.episodeId !== undefined ? { resumeEpisodeId: entry.episodeId } : {}),
      });
  }, []);

  // Último estado lido pelas ações (estáveis: as fileiras são memo).
  const live = useRef({ favorites, continueEntries });
  useEffect(() => {
    live.current = { favorites, continueEntries };
  });

  const actions = useMemo<CellActions>(
    () => ({
      isFavorite: (c: RowCell) => favorites[c.kind].has(c.item.id),
      resumeEntry: (c: RowCell) =>
        c.entry ?? live.current.continueEntries[c.kind].find((e) => e.item.id === c.item.id),
      onOpen: (c: RowCell) => {
        if (c.entry) resume(c.kind, c.entry);
        else open(c.kind, c.item);
      },
      onPlay: (c: RowCell) => {
        if (c.kind === 'movie') {
          const entry = c.entry;
          playMovie(
            c.item as Movie,
            entry
              ? resumePosition(entry.progress)
              : resumePosition(getProgress('movie', c.item.id)),
          );
          return;
        }
        const entry =
          c.entry ?? live.current.continueEntries.series.find((e) => e.item.id === c.item.id);
        if (entry) resume('series', entry);
        else open('series', c.item);
      },
      onToggleFavorite: (c: RowCell) => {
        toggleFavorite(c.kind, c.item.id);
      },
      onRemoveContinue: (c: RowCell) => {
        removeFromRecent(c.kind, c.item.id);
      },
    }),
    [favorites, open, resume],
  );

  const close = useMemo(
    () =>
      detail
        ? () => {
            setDetail(null);
          }
        : undefined,
    [detail],
  );

  return { detail, setDetail, open, resume, close, actions };
}

/** Detalhes por cima + botão Voltar (Esc / botão voltar do mouse também). */
export function DetailLayer({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  return (
    <>
      {detail.kind === 'movie' ? (
        <MovieDetail
          key={detail.movie.id}
          movie={detail.movie}
          onPlay={(startAt, info) => {
            playMovie(detail.movie, startAt, info);
          }}
        />
      ) : (
        <SeriesDetail
          key={detail.series.id}
          series={detail.series}
          resumeEpisodeId={detail.resumeEpisodeId}
          onPlay={(episodes, index, startAt) => {
            playEpisodes(detail.series, episodes, index, startAt);
          }}
        />
      )}
      <button type="button" className="btn glass back-float" onClick={onClose} title="Voltar (Esc)">
        <Icon name="back" size={16} />
        Voltar
      </button>
    </>
  );
}

export function SortMenu({
  kind,
  sort,
  onSort,
}: {
  kind: MediaKind;
  sort: CatalogSort;
  onSort: (s: CatalogSort) => void;
}) {
  return (
    <MenuButton
      icon="sort"
      title="Ordenar"
      label={sortOptions(kind).find((o) => o.id === sort)?.label}
      items={sortOptions(kind).map((o) => ({
        label: o.label,
        checked: o.id === sort,
        onSelect: () => {
          onSort(o.id);
        },
      }))}
    />
  );
}

export function emptyFor(
  pick: Pick,
  query: string,
  kind: MediaKind,
): { title: string; message: string } {
  if (query.trim()) {
    return {
      title: `Nada encontrado para “${query.trim()}”`,
      message: 'Confira a grafia ou escolha outra categoria.',
    };
  }
  if (pick === 'favorites') {
    return {
      title: 'Nenhum favorito ainda',
      message:
        kind === 'live'
          ? 'Passe o mouse num canal e clique no coração para guardar aqui.'
          : 'Use o coração nos detalhes ou no destaque para guardar aqui.',
    };
  }
  if (pick === 'recent') {
    return { title: 'Nada assistido ainda', message: 'O que você assistir aparece aqui.' };
  }
  return { title: 'Nada por aqui', message: 'Esta categoria está vazia neste servidor.' };
}
