import { useEffect, useMemo, type ReactNode } from 'react';
import type { Category } from '@tv/api';
import {
  countByCategory,
  filterCatalog,
  useCatalog,
  useContinueWatching,
  useFavorites,
  type ShelfEntry,
} from '@tv/data';
import { CategoryDropdown, type DropdownGroup } from '../components/category-dropdown';
import { EmptyState } from '../components/common';
import { HomeView } from '../components/home-view';
import { Icon } from '../components/icon';
import { SearchToggle, TopBar } from '../components/top-bar';
import { pickGroups, type Pick } from '../lib/categories';
import { buildFilterIndex, type FilterIndex } from '../lib/filters';
import {
  buildVodRows,
  heroPool,
  mergeHomeRows,
  ROW_LIMIT,
  type HomeRow,
  type VodItem,
  type VodKind,
} from '../lib/home';
import { countText } from '../lib/library';
import { RowsSkeleton } from './library';
import {
  DetailLayer,
  useBack,
  useSearch,
  useTopbarSolid,
  useVodDetail,
  type SectionProps,
} from './shared';

interface KindData {
  kind: VodKind;
  items: readonly VodItem[];
  categories: readonly Category[];
  index: FilterIndex;
  newest: readonly VodItem[];
  rows: HomeRow[];
  favorites: readonly number[];
}

/** Catálogo de uma seção já com índice, ordem e fileiras (tudo memo por catálogo). */
function useKindData(kind: VodKind, continueEntries: readonly ShelfEntry<VodItem>[]) {
  const catalog = useCatalog(kind);
  const favorites = useFavorites(kind);
  const items = catalog.items as readonly VodItem[];
  const index = useMemo(
    () => buildFilterIndex(items, catalog.categories),
    [items, catalog.categories],
  );
  const newest = useMemo(() => filterCatalog(items, { sort: 'recent' }), [items]);
  const favoriteItems = useMemo(() => {
    const byId = new Map<number, VodItem>();
    for (const item of items) byId.set(item.id, item);
    return favorites.ids.map((id) => byId.get(id)).filter((x): x is VodItem => x !== undefined);
  }, [items, favorites.ids]);
  const rows = useMemo(
    () => buildVodRows({ kind, newest, index, continueEntries, favorites: favoriteItems }),
    [kind, newest, index, continueEntries, favoriteItems],
  );
  const data: KindData = useMemo(
    () => ({
      kind,
      items,
      categories: catalog.categories,
      index,
      newest,
      rows,
      favorites: favorites.ids,
    }),
    [kind, items, catalog.categories, index, newest, rows, favorites.ids],
  );
  return { catalog, favorites, data };
}

/** Lista suspensa do Início: categorias de Filmes e de Séries; escolher abre a seção nela. */
function homeGroups(movies: KindData, series: KindData): DropdownGroup[] {
  const out: DropdownGroup[] = [];
  for (const d of [movies, series]) {
    const label = d.kind === 'movie' ? 'Filmes' : 'Séries';
    const groups = pickGroups({
      kind: d.kind,
      categories: d.categories,
      counts: countByCategory(d.items),
      total: d.items.length,
      favorites: d.favorites.length,
      recent: 0,
      index: d.index,
    });
    for (const g of groups) {
      const options = g.options
        .filter((o) => o.pick !== 'recent' && o.pick !== 'favorites')
        .map((o) => ({
          value: `${d.kind}|${o.pick}`,
          label: o.label,
          ...(o.count !== undefined ? { count: o.count } : {}),
          ...(o.color ? { color: o.color } : {}),
        }));
      if (options.length > 0)
        out.push({ title: g.title ? `${label} · ${g.title}` : label, options });
    }
  }
  return out;
}

/** Resultados da busca no Início: uma fileira de filmes e uma de séries ("Ver todos" abre a seção). */
function searchRows(movies: KindData, series: KindData, query: string): HomeRow[] {
  const rows: HomeRow[] = [];
  for (const d of [movies, series]) {
    if (d.items.length === 0) continue;
    const found = filterCatalog(d.items, { query, sort: 'recent' });
    if (found.length === 0) continue;
    rows.push({
      id: `search:${d.kind}`,
      title: `${d.kind === 'movie' ? 'Filmes' : 'Séries'} · ${countText(d.kind, found.length, query)}`,
      total: found.length,
      cells: found.slice(0, ROW_LIMIT).map((item) => ({ kind: d.kind, item })),
      seeAll: { kind: d.kind, pick: 'all' },
    });
  }
  return rows;
}

/**
 * Início: o melhor de Filmes e Séries juntos, estilo streaming. Destaque que troca sozinho,
 * Continuar assistindo, Minha lista, novidades e uma fileira por plataforma e por gênero.
 */
export function HomeSection({ onNavigate, onSettings }: SectionProps) {
  const movieContinue = useContinueWatching('movie') as ShelfEntry<VodItem>[];
  const seriesContinue = useContinueWatching('series') as ShelfEntry<VodItem>[];
  const movies = useKindData('movie', movieContinue);
  const series = useKindData('series', seriesContinue);
  const { input, setInput, query } = useSearch();

  const rows = useMemo(
    () => mergeHomeRows(movies.data.rows, series.data.rows),
    [movies.data.rows, series.data.rows],
  );
  const pool = useMemo(() => heroPool(rows), [rows]);
  const results = useMemo(
    () => (query ? searchRows(movies.data, series.data, query) : []),
    [movies.data, series.data, query],
  );
  const groups = useMemo(() => homeGroups(movies.data, series.data), [movies.data, series.data]);

  const favoriteSets = useMemo(
    () => ({ movie: movies.favorites.set, series: series.favorites.set }),
    [movies.favorites.set, series.favorites.set],
  );
  const continueByKind = useMemo(
    () => ({ movie: movieContinue, series: seriesContinue }),
    [movieContinue, seriesContinue],
  );
  const { detail, close, actions } = useVodDetail(favoriteSets, continueByKind);
  const searching = query !== '';
  const topbar = useTopbarSolid(detail ? 'detail' : searching ? 'grid' : 'home');
  const { reset } = topbar;
  useEffect(() => {
    if (!detail) reset('detail', false);
  }, [detail, reset]);
  useBack(close);

  const loading =
    (movies.catalog.status === 'loading' && movies.data.items.length === 0) ||
    (series.catalog.status === 'loading' && series.data.items.length === 0);
  const empty = movies.data.items.length === 0 && series.data.items.length === 0;
  const failed = movies.catalog.status === 'error' && series.catalog.status === 'error' && empty;
  const refreshAll = () => {
    void movies.catalog.refresh();
    void series.catalog.refresh();
  };

  let overlay: ReactNode = null;
  if (loading && empty) overlay = <RowsSkeleton />;
  else if (failed)
    overlay = (
      <EmptyState icon="alert" title="Não foi possível carregar" message={movies.catalog.error}>
        <button type="button" className="btn primary" onClick={refreshAll}>
          Tentar de novo
        </button>
      </EmptyState>
    );
  else if (!loading && empty)
    overlay = (
      <EmptyState
        icon="film"
        title="Nenhum filme ou série nesta lista"
        message="Veja a TV ao vivo ou troque de lista no menu do canto."
      />
    );

  const error = movies.catalog.error ?? series.catalog.error;
  const banner =
    error && !empty ? (
      <div className="banner">
        <Icon name="alert" size={15} />
        Não deu para atualizar o catálogo: {error}
      </div>
    ) : null;

  return (
    <>
      <TopBar
        tab="home"
        onTab={(tab) => {
          onNavigate({ tab });
        }}
        solid={topbar.solid}
        onSettings={onSettings}
        onRefresh={refreshAll}
        refreshing={movies.catalog.refreshing || series.catalog.refreshing}
        category={
          <CategoryDropdown
            label="Categorias"
            value=""
            groups={groups}
            onChange={(value) => {
              const at = value.indexOf('|');
              const kind = value.slice(0, at) as VodKind;
              onNavigate({ tab: kind, pick: value.slice(at + 1) as Pick });
            }}
          />
        }
        search={
          <SearchToggle
            value={input}
            onChange={(v) => {
              setInput(v);
              if (v.trim()) close?.();
            }}
            placeholder="Buscar filmes e séries"
            onSubmit={() => {
              document.querySelector<HTMLElement>('.search-results .row-card-btn')?.focus();
            }}
          />
        }
      />
      <div className="content" onScrollCapture={topbar.onScrollCapture}>
        <HomeView
          rows={rows}
          pool={pool}
          hidden={searching || detail !== null}
          actions={actions}
          onSeeAll={(target) => {
            onNavigate({ tab: target.kind, pick: target.pick });
          }}
          overlay={overlay}
          banner={banner}
        />
        {searching && (
          <div className="search-results layer-wrap">
            <HomeView
              rows={results}
              pool={[]}
              hidden={detail !== null}
              actions={actions}
              onSeeAll={(target) => {
                onNavigate({ tab: target.kind, pick: target.pick, query });
              }}
              banner={
                <div className="grid-header">
                  <h1>Resultados para “{query}”</h1>
                </div>
              }
              overlay={
                results.length === 0 ? (
                  <div style={{ position: 'relative', height: 320 }}>
                    <EmptyState
                      icon="search"
                      title={`Nada encontrado para “${query}”`}
                      message="Confira a grafia ou procure pela lista de Categorias."
                    />
                  </div>
                ) : null
              }
            />
          </div>
        )}
        {detail && close && <DetailLayer detail={detail} onClose={close} />}
      </div>
    </>
  );
}
