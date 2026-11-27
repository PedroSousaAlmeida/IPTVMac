import { useMemo, useState } from 'react';
import type { Movie, Series } from '../api';
import {
  countByCategory,
  filterCatalog,
  removeFromRecent,
  toggleFavorite,
  type CatalogSort,
  useCatalog,
  useContinueWatching,
  useFavorites,
  useProgress,
  useRecent,
} from '../data';
import { fraction } from '../ui/format';
import { moveInGrid, moveInList, pageInList } from '../ui/grid-nav';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { OnscreenKeyboard } from '../ui/onscreen-keyboard';
import { PosterCard } from '../ui/poster-card';
import { SideList } from '../ui/side-list';
import { StatusMessage } from '../ui/status-message';
import { TvButton } from '../ui/tv-button';
import { useDebounced } from '../ui/use-debounced';
import { VirtualGrid } from '../ui/virtual-grid';
import { ChoiceMenu } from '../ui/choice-menu';
import {
  buildSidebar,
  categoryOf,
  indexById,
  resolveIds,
  sidebarIndexOf,
  type SectionId,
} from './browse-sections';
import { loadSort, saveSort, sectionIsSortable, sortLabel, sortOptions } from './sort-options';

type MediaKind = 'movie' | 'series';
type ItemOf<K extends MediaKind> = K extends 'movie' ? Movie : Series;

interface MediaGridProps<K extends MediaKind> {
  kind: K;
  /** Dono do controle agora (aba visível, sem detalhes/player por cima, foco fora das abas). */
  active: boolean;
  onOpen: (item: ItemOf<K>) => void;
  /** Seta para cima no topo: foco vai para as abas. */
  onFocusTabs: () => void;
  /** Voltar na barra lateral: de volta ao Início (fileiras). */
  onBack: () => void;
  /** Seção aberta ao entrar ("Ver todos" de uma fileira, ou a busca). */
  initialSection: SectionId;
  /** Abre já com o teclado da busca. */
  startTyping?: boolean;
}

interface Cell<T> {
  item: T;
  /** 0–1 nas listas "continuar"/"recentes". */
  progress?: number;
}

type Zone = 'sidebar' | 'content';

const COLUMNS = 6;
const COLUMN_WIDTH = 228;
const ROW_HEIGHT = 400;
const GRID_HEIGHT = 780;
const SIDEBAR_HEIGHT = 876;

/**
 * "Ver todos" de Filmes/Séries: barra lateral (listas pessoais + categorias) e grade virtual
 * de capas. Só ~20 células montadas, com 21 mil itens.
 */
export function MediaGrid<K extends MediaKind>({
  kind,
  active,
  onOpen,
  onFocusTabs,
  onBack,
  initialSection,
  startTyping = false,
}: MediaGridProps<K>) {
  const catalog = useCatalog(kind);
  const items = catalog.items as readonly ItemOf<K>[];
  const favorites = useFavorites(kind);
  const continueEntries = useContinueWatching(kind);
  const recentEntries = useRecent(kind);

  // Entrando por "Ver todos", o foco já cai nas capas (a lista foi escolhida na fileira).
  const [zone, setZone] = useState<Zone>(startTyping ? 'sidebar' : 'content');
  const [sidebarId, setSidebarId] = useState<SectionId>(initialSection);
  const [contentIndex, setContentIndex] = useState(0);
  const [query, setQuery] = useState('');
  const [typing, setTyping] = useState(startTyping);
  const [sort, setSort] = useState<CatalogSort>(() => loadSort(kind));
  const [sortMenu, setSortMenu] = useState(false);
  const debouncedQuery = useDebounced(query, 250);

  const counts = useMemo(() => countByCategory(items), [items]);
  const byId = useMemo(() => indexById(items), [items]);
  const sidebar = useMemo(
    () =>
      buildSidebar({
        live: false,
        categories: catalog.categories,
        counts,
        total: items.length,
        continueCount: continueEntries.length,
        favoritesCount: resolveIds(favorites.ids, byId).length,
        recentCount: recentEntries.length,
        query: debouncedQuery,
      }),
    [
      catalog.categories,
      counts,
      items.length,
      continueEntries.length,
      favorites.ids,
      byId,
      recentEntries.length,
      debouncedQuery,
    ],
  );

  const safeSidebarIndex = sidebarIndexOf(sidebar, sidebarId);
  const setSidebarIndex = (index: number) => {
    setSidebarId(sidebar[index]?.id ?? 'all');
  };
  // Segurar a seta pela barra lateral não refiltra 21 mil itens a cada passo.
  const focusedSection: SectionId = sidebar[safeSidebarIndex]?.id ?? 'all';
  const debouncedSection = useDebounced(focusedSection, 150);
  // →/OK confirma a seção na hora, sem esperar o debounce (senão a tecla era engolida).
  const [confirmedSection, setConfirmedSection] = useState<SectionId | null>(initialSection);
  const section = confirmedSection === focusedSection ? focusedSection : debouncedSection;

  const cells = useMemo((): Cell<ItemOf<K>>[] => {
    switch (section) {
      case 'continue':
        return continueEntries.map((e) => ({
          item: e.item,
          progress: fraction(e.progress.position, e.progress.duration),
        }));
      case 'recent':
        return recentEntries.map((e) => ({
          item: e.item,
          progress: e.progress.watched ? 0 : fraction(e.progress.position, e.progress.duration),
        }));
      case 'favorites':
        return resolveIds(favorites.ids, byId).map((item) => ({ item }));
      case 'search':
        return debouncedQuery
          ? filterCatalog(items, { query: debouncedQuery, sort }).map((item) => ({ item }))
          : [];
      default:
        return filterCatalog(items, { categoryId: categoryOf(section), sort }).map((item) => ({
          item,
        }));
    }
  }, [section, continueEntries, recentEntries, favorites.ids, byId, items, debouncedQuery, sort]);

  const safeContentIndex = Math.min(contentIndex, Math.max(0, cells.length - 1));
  const focusedCell = cells[safeContentIndex];
  const sectionLabel = sidebar.find((e) => e.id === section)?.label ?? 'Todos';
  const retryShown = catalog.status === 'error' && items.length === 0;
  const sortable = sectionIsSortable(section);

  // Lista atual ficou vazia com o foco nela (tirou o último favorito/recente, terminou o único
  // "continuar"): o foco volta para a barra lateral em vez de sumir.
  if (zone === 'content' && cells.length === 0) setZone('sidebar');

  const openSearch = () => {
    setSidebarId('search');
    setContentIndex(0);
    setZone('sidebar');
    setTyping(true);
  };

  useRemoteKeys(
    (key) => {
      if (key.action === 'green') {
        // Ordenar só onde a ordem é escolhível (Continuar/Recentes/Favoritos têm ordem própria).
        if (sortable) setSortMenu(true);
        return true;
      }
      if (zone === 'sidebar') {
        switch (key.action) {
          case 'up':
          case 'down': {
            const move = moveInList(safeSidebarIndex, sidebar.length, key.action);
            if ('index' in move) {
              setSidebarIndex(move.index);
              setContentIndex(0);
            } else if (move.edge === 'up') onFocusTabs();
            return true;
          }
          case 'channelUp':
          case 'channelDown':
            setSidebarIndex(
              pageInList(safeSidebarIndex, sidebar.length, 8, key.action === 'channelDown'),
            );
            setContentIndex(0);
            return true;
          case 'right':
          case 'ok':
            if (retryShown) {
              void catalog.refresh();
              return true;
            }
            if (focusedSection === 'search' && (key.action === 'ok' || !debouncedQuery)) {
              setTyping(true);
              return true;
            }
            if (focusedSection !== section) {
              setConfirmedSection(focusedSection);
              setZone('content');
            } else if (cells.length > 0) setZone('content');
            return true;
          case 'back':
            onBack();
            return true;
          case 'blue':
            openSearch();
            return true;
          default:
            return false;
        }
      }

      // Conteúdo
      switch (key.action) {
        case 'up':
        case 'down':
        case 'left':
        case 'right': {
          const move = moveInGrid(safeContentIndex, cells.length, COLUMNS, key.action);
          if ('index' in move) setContentIndex(move.index);
          else if (move.edge === 'left' || move.edge === 'up') {
            if (move.edge === 'up') onFocusTabs();
            else setZone('sidebar');
          }
          return true;
        }
        case 'channelUp':
        case 'channelDown':
          setContentIndex(
            pageInList(safeContentIndex, cells.length, COLUMNS * 2, key.action === 'channelDown'),
          );
          return true;
        case 'ok':
          if (focusedCell) onOpen(focusedCell.item);
          return true;
        case 'yellow':
          if (focusedCell) toggleFavorite(kind, focusedCell.item.id);
          return true;
        case 'red':
          // Só esconde da lista: progresso e "visto" continuam; volta se tocar de novo.
          if (section === 'recent' && focusedCell) removeFromRecent(kind, focusedCell.item.id);
          return true;
        case 'blue':
          openSearch();
          return true;
        case 'back':
          setZone('sidebar');
          return true;
        default:
          return false;
      }
    },
    active && !typing && !sortMenu,
  );

  return (
    <div className="tv-col tv-grid-screen">
      <div className="tv-row tv-fill" style={{ alignItems: 'flex-start' }}>
        <div style={{ width: 472, paddingLeft: 72, paddingRight: 24, height: SIDEBAR_HEIGHT }}>
          <SideList
            items={sidebar}
            index={safeSidebarIndex}
            focused={active && zone === 'sidebar' && !retryShown}
            selectedId={section}
            height={SIDEBAR_HEIGHT}
            onPick={(i) => {
              setSidebarIndex(i);
              setContentIndex(0);
            }}
          />
        </div>

        <div className="tv-col tv-fill" style={{ paddingLeft: 32, height: SIDEBAR_HEIGHT }}>
          <div className="tv-row" style={{ height: 96 }}>
            <h2 className="tv-title tv-ellipsis" style={{ maxWidth: 1000 }}>
              {sectionLabel}
            </h2>
            <span className="tv-dim" style={{ marginLeft: 24, fontSize: 26 }}>
              {cells.length > 0
                ? `${cells.length} ${cells.length === 1 ? 'título' : 'títulos'}`
                : ''}
            </span>
            {sortable && cells.length > 1 && (
              <span className="tv-dim" style={{ marginLeft: 24, fontSize: 22 }}>
                · {sortLabel(kind, sort)}
              </span>
            )}
            {catalog.refreshing && (
              <span
                className="tv-dim"
                style={{ marginLeft: 'auto', marginRight: 72, fontSize: 22 }}
              >
                Atualizando catálogo…
              </span>
            )}
          </div>
          {renderContent()}
        </div>
      </div>

      <div style={{ height: 72, padding: '0 72px' }}>
        <KeyHints
          hints={
            zone === 'content'
              ? [
                  { key: 'ok', label: 'Abrir' },
                  ...(section === 'recent'
                    ? [{ key: 'red' as const, label: 'Remover dos recentes' }]
                    : []),
                  { key: 'yellow', label: 'Favoritar' },
                  ...(sortable ? [{ key: 'green' as const, label: 'Ordenar' }] : []),
                  { key: 'blue', label: 'Buscar' },
                  { key: 'channel', label: 'Página' },
                  { key: 'back', label: 'Categorias' },
                ]
              : [
                  { key: 'arrows', label: 'Escolher' },
                  { key: 'ok', label: 'Abrir lista' },
                  ...(sortable ? [{ key: 'green' as const, label: 'Ordenar' }] : []),
                  { key: 'blue', label: 'Buscar' },
                  { key: 'back', label: 'Início' },
                ]
          }
        />
      </div>

      {sortMenu && (
        <ChoiceMenu
          title="Ordenar por"
          choices={sortOptions(kind)}
          selected={sort}
          onPick={(next) => {
            setSort(next);
            saveSort(kind, next);
            setContentIndex(0);
            setSortMenu(false);
          }}
          onClose={() => {
            setSortMenu(false);
          }}
        />
      )}

      {typing && (
        <OnscreenKeyboard
          label={kind === 'movie' ? 'Buscar filmes' : 'Buscar séries'}
          value={query}
          placeholder="Nome do título"
          onChange={(value) => {
            setQuery(value);
            setContentIndex(0);
          }}
          onClose={() => {
            setTyping(false);
          }}
        />
      )}
    </div>
  );

  function renderContent() {
    if (catalog.status === 'loading' && items.length === 0) {
      return (
        <StatusMessage
          loading
          title={kind === 'movie' ? 'Carregando filmes…' : 'Carregando séries…'}
          text="Na primeira vez pode demorar um pouco; depois abre na hora."
          style={{ height: GRID_HEIGHT }}
        />
      );
    }
    if (retryShown) {
      return (
        <StatusMessage
          error
          title="Não foi possível carregar o catálogo"
          text={catalog.error ?? 'Verifique a internet e tente de novo.'}
          style={{ height: GRID_HEIGHT }}
        >
          <TvButton
            label="Tentar de novo"
            primary
            focused={active && zone === 'sidebar'}
            onClick={() => {
              void catalog.refresh();
            }}
          />
        </StatusMessage>
      );
    }
    if (cells.length === 0) {
      return (
        <StatusMessage
          title={section === 'search' && !debouncedQuery ? 'Buscar' : 'Nada por aqui'}
          text={
            section === 'search'
              ? debouncedQuery
                ? `Nenhum título com "${debouncedQuery}".`
                : 'Aperte OK para digitar o nome.'
              : 'Esta lista está vazia.'
          }
          style={{ height: GRID_HEIGHT }}
        />
      );
    }
    return (
      <VirtualGrid
        itemCount={cells.length}
        columns={COLUMNS}
        columnWidth={COLUMN_WIDTH}
        rowHeight={ROW_HEIGHT}
        height={GRID_HEIGHT}
        anchorRow={0}
        paddingTop={20}
        paddingLeft={14}
        focusIndex={safeContentIndex}
        itemKey={(i) => cells[i]?.item.id ?? i}
        renderItem={(i) => {
          const cell = cells[i];
          if (!cell) return null;
          return (
            <MediaCell
              kind={kind}
              item={cell.item}
              progress={cell.progress}
              favorite={favorites.set.has(cell.item.id)}
              focused={active && zone === 'content' && i === safeContentIndex}
            />
          );
        }}
      />
    );
  }
}

interface MediaCellProps {
  kind: MediaKind;
  item: Movie | Series;
  progress: number | undefined;
  favorite: boolean;
  focused: boolean;
}

/** Capa da grade. Filme lê o próprio progresso (só as ~20 células montadas assinam). */
function MediaCell({ kind, item, progress, favorite, focused }: MediaCellProps) {
  const own = useProgress('movie', kind === 'movie' ? item.id : -1);
  const ownFraction = own && !own.watched ? fraction(own.position, own.duration) : undefined;
  return (
    <PosterCard
      title={item.name}
      posterUrl={item.posterUrl}
      rating={item.rating}
      focused={focused}
      favorite={favorite}
      watched={kind === 'movie' && own?.watched === true}
      progress={progress ?? ownFraction}
    />
  );
}
