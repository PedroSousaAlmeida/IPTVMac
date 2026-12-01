import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { LiveChannel, Movie } from '@tv/api';
import {
  appData,
  countByCategory,
  filterCatalog,
  resumePosition,
  useCatalog,
  useContinueWatching,
  useFavorites,
  useLastChannel,
  useRecent,
  type CatalogSort,
  type Progress,
  type ShelfEntry,
} from '@tv/data';
import { progressKey } from '@tv/data/user-data-store';
import { loadSort, saveSort } from '@tv/screens/sort-options';
import { CategoryDropdown, type DropdownGroup } from '../components/category-dropdown';
import { EmptyState } from '../components/common';
import { FilterBar } from '../components/filter-bar';
import { HomeView } from '../components/home-view';
import { Icon } from '../components/icon';
import { SearchToggle, TopBar } from '../components/top-bar';
import {
  pickColor,
  pickGroups,
  pickItems,
  pickTitle,
  type Pick,
  type PickGroup,
} from '../lib/categories';
import { applyFilters, buildFilterIndex, NO_FILTERS, type ActiveFilters } from '../lib/filters';
import { buildVodRows, heroPool, type VodItem } from '../lib/home';
import { browseItems, countText, SEARCH_PROMPT, type Scope } from '../lib/library';
import { playback } from '../player/use-playback';
import { CatalogGrid } from './catalog';
import { LiveList } from './live';
import {
  DetailLayer,
  emptyFor,
  playMovie,
  SortMenu,
  useBack,
  useSearch,
  useTopbarSolid,
  useVodDetail,
  type SectionProps,
} from './shared';

/** Valor da lista suspensa para "Início" (destaque + fileiras). */
const HOME_VALUE = 'home';

function useUserDataSnapshot() {
  const { userData } = appData();
  return useSyncExternalStore(userData.subscribe, userData.getSnapshot);
}

function toDropdown(groups: readonly PickGroup[]): DropdownGroup[] {
  return groups.map((g) => ({
    title: g.title,
    options: g.options.map((o) => ({
      value: o.pick,
      label: o.label,
      ...(o.count !== undefined ? { count: o.count } : {}),
      ...(o.color ? { color: o.color } : {}),
    })),
  }));
}

/** Carregando: o esqueleto das fileiras (sem destaque ainda). */
export function RowsSkeleton() {
  return (
    <div className="rows-skeleton">
      <div className="skeleton" style={{ width: '42%', height: 44 }} />
      <div className="skeleton" style={{ width: '30%', height: 16, marginTop: 14 }} />
      {[0, 1].map((r) => (
        <div key={r} style={{ marginTop: 44 }}>
          <div className="skeleton" style={{ width: 220, height: 18, marginBottom: 14 }} />
          <div style={{ display: 'flex', gap: 10 }}>
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton" style={{ width: 170, aspectRatio: '2 / 3' }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export interface VodSectionProps extends SectionProps {
  kind: 'movie' | 'series';
  initialPick?: Pick | null;
  initialQuery?: string;
}

/**
 * Filmes ou Séries. Sem categoria nem busca: Início da seção (destaque + fileiras). Com uma
 * categoria na lista suspensa (ou busca): grade virtual com chips de Gênero e Ordenar.
 * Detalhes por cima, com o resto montado embaixo (Voltar volta para a mesma rolagem).
 */
export function VodSection({
  kind,
  initialPick = null,
  initialQuery = '',
  onNavigate,
  onSettings,
}: VodSectionProps) {
  const catalog = useCatalog(kind);
  const favorites = useFavorites(kind);
  const otherFavorites = useFavorites(kind === 'movie' ? 'series' : 'movie');
  const recentEntries = useRecent(kind) as ShelfEntry<VodItem>[];
  const continueEntries = useContinueWatching(kind) as ShelfEntry<VodItem>[];
  const userData = useUserDataSnapshot();
  const [pick, setPickState] = useState<Pick | null>(initialPick);
  const [sort, setSortState] = useState<CatalogSort>(() => loadSort(kind));
  const { input, setInput, query } = useSearch(initialQuery);
  const [selected, setSelected] = useState(-1);
  const [filters, setFilters] = useState<ActiveFilters>(NO_FILTERS);

  const items = catalog.items as readonly VodItem[];
  const recentIds = useMemo(() => recentEntries.map((e) => e.item.id), [recentEntries]);
  const counts = useMemo(() => countByCategory(items), [items]);
  // Índice de plataformas/gêneros: uma vez por catálogo (cache por array em buildFilterIndex).
  const index = useMemo(
    () => buildFilterIndex(items, catalog.categories),
    [items, catalog.categories],
  );
  const showGrid = pick !== null || query !== '';
  const effectivePick: Pick = pick ?? 'all';

  // ---------- Início da seção ----------
  const newest = useMemo(() => filterCatalog(items, { sort: 'recent' }), [items]);
  const byId = useMemo(() => {
    const map = new Map<number, VodItem>();
    for (const item of items) map.set(item.id, item);
    return map;
  }, [items]);
  const favoriteItems = useMemo(
    () => favorites.ids.map((id) => byId.get(id)).filter((x): x is VodItem => x !== undefined),
    [favorites.ids, byId],
  );
  const rows = useMemo(
    () => buildVodRows({ kind, newest, index, continueEntries, favorites: favoriteItems }),
    [kind, newest, index, continueEntries, favoriteItems],
  );
  const pool = useMemo(() => heroPool(rows), [rows]);

  // ---------- Grade ----------
  const visible = useMemo(
    () =>
      showGrid
        ? pickItems({
            items,
            pick: effectivePick,
            favorites: favorites.ids,
            recent: recentIds,
            query,
            sort,
            index,
          })
        : [],
    [showGrid, items, effectivePick, favorites.ids, recentIds, query, sort, index],
  );
  const genreFilter = useMemo<ActiveFilters>(
    () => ({ platform: null, genre: filters.genre }),
    [filters.genre],
  );
  const filtered = useMemo(
    () => applyFilters(visible, genreFilter, index),
    [visible, genreFilter, index],
  );

  const favoriteSets = useMemo(
    () =>
      kind === 'movie'
        ? { movie: favorites.set, series: otherFavorites.set }
        : { movie: otherFavorites.set, series: favorites.set },
    [kind, favorites.set, otherFavorites.set],
  );
  const continueByKind = useMemo(
    () =>
      kind === 'movie'
        ? { movie: continueEntries, series: [] }
        : { movie: [], series: continueEntries },
    [kind, continueEntries],
  );
  const { detail, close, actions, open } = useVodDetail(favoriteSets, continueByKind);
  const topbar = useTopbarSolid(detail ? 'detail' : showGrid ? 'grid' : 'home');
  const { reset } = topbar;

  const setPick = useCallback(
    (next: Pick | null) => {
      setPickState(next);
      setSelected(-1);
      setFilters(NO_FILTERS);
      reset('grid', false);
    },
    [reset],
  );
  useEffect(() => {
    if (detail) return;
    reset('detail', false);
  }, [detail, reset]);

  const back = useMemo(() => {
    if (close) return close;
    if (showGrid)
      return () => {
        setInput('');
        setPick(null);
      };
    return undefined;
  }, [close, showGrid, setInput, setPick]);
  useBack(back);

  const setSort = (s: CatalogSort) => {
    setSortState(s);
    saveSort(kind, s);
  };

  const progressOf = useCallback(
    (item: VodItem): Progress | undefined =>
      kind === 'movie' ? userData.progress[progressKey('movie', item.id)] : undefined,
    [kind, userData.progress],
  );
  const quickPlay = useMemo(
    () =>
      kind === 'movie'
        ? (item: VodItem) => {
            playMovie(
              item as Movie,
              resumePosition(userData.progress[progressKey('movie', item.id)]),
            );
          }
        : undefined,
    [kind, userData.progress],
  );
  const openItem = useCallback(
    (item: VodItem) => {
      open(kind, item);
    },
    [kind, open],
  );

  const groups = useMemo(
    () =>
      toDropdown(
        pickGroups({
          kind,
          categories: catalog.categories,
          counts,
          total: items.length,
          favorites: favoriteItems.length,
          recent: recentIds.length,
          index,
        }),
      ),
    [kind, catalog.categories, counts, items.length, favoriteItems.length, recentIds.length, index],
  );
  const dropdownGroups = useMemo<DropdownGroup[]>(
    () => [
      {
        title: '',
        options: [
          { value: HOME_VALUE, label: 'Início (destaques)' },
          ...(groups[0]?.options ?? []),
        ],
      },
      ...groups.slice(1),
    ],
    [groups],
  );

  const pickName = pick === null ? null : pickTitle(kind, pick, catalog.categories, index);
  const title = query
    ? pickName && pick !== 'all'
      ? `${pickName}: “${query}”`
      : `Resultados para “${query}”`
    : (pickName ?? '');
  const loading = catalog.status === 'loading' && items.length === 0;
  const failed = catalog.status === 'error' && items.length === 0;
  const errorBanner =
    catalog.error && items.length > 0 ? (
      <div className="banner">
        <Icon name="alert" size={15} />
        Não deu para atualizar o catálogo: {catalog.error}
      </div>
    ) : null;

  let homeOverlay: ReactNode = null;
  if (loading) homeOverlay = <RowsSkeleton />;
  else if (failed)
    homeOverlay = (
      <EmptyState icon="alert" title="Não foi possível carregar" message={catalog.error}>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            void catalog.refresh();
          }}
        >
          Tentar de novo
        </button>
      </EmptyState>
    );
  else if (catalog.status === 'ready' && items.length === 0)
    homeOverlay = (
      <EmptyState
        icon={kind === 'movie' ? 'film' : 'tv'}
        title={kind === 'movie' ? 'Nenhum filme nesta lista' : 'Nenhuma série nesta lista'}
        message="O provedor não mandou nada aqui. Veja as outras abas ou troque de lista no menu do canto."
      />
    );

  return (
    <>
      <TopBar
        tab={kind}
        onTab={(tab) => {
          onNavigate({ tab });
        }}
        solid={topbar.solid}
        onSettings={onSettings}
        onRefresh={() => {
          void catalog.refresh();
        }}
        refreshing={catalog.refreshing}
        category={
          <CategoryDropdown
            label={pickName ?? 'Categorias'}
            color={pickColor(pick, index)}
            value={pick ?? HOME_VALUE}
            groups={dropdownGroups}
            onChange={(value) => {
              setPick(value === HOME_VALUE ? null : (value as Pick));
              close?.();
            }}
          />
        }
        search={
          <SearchToggle
            value={input}
            onChange={(v) => {
              setInput(v);
              setSelected(-1);
              if (v.trim()) close?.();
            }}
            placeholder={SEARCH_PROMPT[kind]}
            onSubmit={() => {
              close?.();
              setSelected(0);
              document.querySelector<HTMLElement>('.scroller[role="grid"]')?.focus();
            }}
          />
        }
      />
      <div className="content" onScrollCapture={topbar.onScrollCapture}>
        <HomeView
          rows={rows}
          pool={pool}
          hidden={showGrid || detail !== null}
          actions={actions}
          onSeeAll={(target) => {
            setPick(target.pick);
          }}
          overlay={homeOverlay}
          banner={errorBanner}
        />
        {showGrid && (
          <CatalogGrid
            kind={kind}
            items={filtered}
            title={title}
            color={query ? undefined : pickColor(pick, index)}
            count={countText(kind, filtered.length, filters.genre !== null ? 'filtro' : query)}
            status={catalog.status}
            error={catalog.error}
            favorites={favorites.set}
            progressOf={progressOf}
            resetKey={`${effectivePick}|${sort}|${query}|${filters.genre ?? ''}`}
            selectedIndex={selected}
            onSelect={setSelected}
            onOpen={openItem}
            actions={
              effectivePick !== 'favorites' && effectivePick !== 'recent' ? (
                <SortMenu kind={kind} sort={sort} onSort={setSort} />
              ) : null
            }
            filterBar={
              effectivePick.startsWith('genre:') ? null : (
                <FilterBar
                  index={index}
                  filters={genreFilter}
                  showPlatforms={false}
                  onChange={(next) => {
                    setFilters(next);
                    setSelected(-1);
                  }}
                />
              )
            }
            onPlay={quickPlay}
            onRetry={() => {
              void catalog.refresh();
            }}
            emptyMessage={emptyFor(effectivePick, query, kind)}
            hidden={detail !== null}
            extraHeader={errorBanner}
          />
        )}
        {detail && close && <DetailLayer detail={detail} onClose={close} />}
      </div>
    </>
  );
}

/** TV ao vivo: categoria na lista suspensa, canais em lista com o guia (agora/a seguir). */
export function LiveSection({ onNavigate, onSettings }: SectionProps) {
  const catalog = useCatalog('live');
  const favorites = useFavorites('live');
  const { lastChannel, recentChannels } = useLastChannel();
  const [pick, setPick] = useState<Pick>('all');
  const [sort, setSortState] = useState<CatalogSort>(() => loadSort('live'));
  const { input, setInput, query } = useSearch();
  const [selected, setSelected] = useState(-1);
  const topbar = useTopbarSolid('grid');

  const channels = catalog.items;
  const scope = pick as Scope;
  const visible = useMemo(
    () =>
      browseItems({
        items: channels,
        scope,
        favorites: favorites.ids,
        recent: recentChannels,
        query,
        sort,
      }),
    [channels, scope, favorites.ids, recentChannels, query, sort],
  );
  const counts = useMemo(() => countByCategory(channels), [channels]);
  const last = useMemo(
    () => (lastChannel === undefined ? undefined : channels.find((c) => c.id === lastChannel)),
    [channels, lastChannel],
  );
  const pickName = pickTitle('live', pick, catalog.categories);
  const title = query ? `${pick === 'all' ? 'Canais' : pickName}: “${query}”` : pickName;
  const groups = useMemo(
    () =>
      toDropdown(
        pickGroups({
          kind: 'live',
          categories: catalog.categories,
          counts,
          total: channels.length,
          favorites: favorites.ids.length,
          recent: recentChannels.length,
        }),
      ),
    [catalog.categories, counts, channels.length, favorites.ids.length, recentChannels.length],
  );

  const back = useMemo(
    () =>
      pick !== 'all'
        ? () => {
            setPick('all');
            setSelected(-1);
          }
        : undefined,
    [pick],
  );
  useBack(back);

  const play = useCallback((list: readonly LiveChannel[], index: number) => {
    playback().play({ kind: 'live', channels: list, index });
  }, []);
  const sortable = pick !== 'favorites' && pick !== 'recent';

  return (
    <>
      <TopBar
        tab="live"
        onTab={(tab) => {
          onNavigate({ tab });
        }}
        solid={topbar.solid}
        onSettings={onSettings}
        onRefresh={() => {
          void catalog.refresh();
        }}
        refreshing={catalog.refreshing}
        category={
          <CategoryDropdown
            label={pickName}
            value={pick}
            groups={groups}
            onChange={(value) => {
              setPick(value as Pick);
              setSelected(-1);
            }}
          />
        }
        search={
          <SearchToggle
            value={input}
            onChange={(v) => {
              setInput(v);
              setSelected(-1);
            }}
            placeholder={SEARCH_PROMPT.live}
            onSubmit={() => {
              setSelected(0);
              document.querySelector<HTMLElement>('.scroller[role="listbox"]')?.focus();
            }}
          />
        }
      />
      <div className="content" onScrollCapture={topbar.onScrollCapture}>
        <LiveList
          channels={visible}
          title={title}
          count={countText('live', visible.length, query)}
          status={catalog.status}
          error={catalog.error}
          favorites={favorites.set}
          lastChannel={last}
          resetKey={`${pick}|${sort}|${query}`}
          selectedIndex={selected}
          onSelect={setSelected}
          onPlay={play}
          onPlayLast={() => {
            if (!last) return;
            const index = visible.findIndex((c) => c.id === last.id);
            if (index >= 0) play(visible, index);
            else play([last], 0);
          }}
          onRetry={() => {
            void catalog.refresh();
          }}
          emptyMessage={emptyFor(pick, query, 'live')}
          actions={
            sortable ? (
              <SortMenu
                kind="live"
                sort={sort}
                onSort={(s) => {
                  setSortState(s);
                  saveSort('live', s);
                }}
              />
            ) : null
          }
        />
      </div>
    </>
  );
}
