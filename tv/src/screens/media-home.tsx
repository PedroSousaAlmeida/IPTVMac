import { memo, useMemo, useState } from 'react';
import type { Movie, Series } from '../api';
import {
  countByCategory,
  filterCatalog,
  getProgress,
  removeFromRecent,
  resumePosition,
  toggleFavorite,
  useCatalog,
  useContinueWatching,
  useFavorites,
  useProgress,
  useRecent,
} from '../data';
import { Backdrop } from '../ui/backdrop';
import { formatCount, formatDuration, formatRating, formatRuntime, fraction } from '../ui/format';
import { moveInList } from '../ui/grid-nav';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints, type Hint } from '../ui/key-hints';
import { PosterCard, SeeAllCard } from '../ui/poster-card';
import { ShelfRow } from '../ui/shelf-row';
import { StatusMessage } from '../ui/status-message';
import { TvButton } from '../ui/tv-button';
import { indexById, resolveIds, type SectionId } from './browse-sections';
import {
  SHELF_LIMIT,
  buildShelves,
  columnFor,
  hasSeeAll,
  headsByCategory,
  sectionOfShelf,
  type Shelf,
  type ShelfId,
} from './home-rows';
import { useHero } from './use-hero';

type MediaKind = 'movie' | 'series';
type ItemOf<K extends MediaKind> = K extends 'movie' ? Movie : Series;

interface Cell<T> {
  item: T;
  /** 0–1 nas fileiras "continuar"/"recentes". */
  progress?: number;
}

/** Células de categoria criadas sob demanda (só fileiras montadas), uma vez por catálogo. */
const headCells = new WeakMap<readonly object[], readonly Cell<object>[]>();

function cellsOfHead<T extends object>(head: readonly T[]): readonly Cell<T>[] {
  const hit = headCells.get(head) as readonly Cell<T>[] | undefined;
  if (hit) return hit;
  const cells = head.map((item) => ({ item }));
  headCells.set(head, cells);
  return cells;
}

interface MediaHomeProps<K extends MediaKind> {
  kind: K;
  active: boolean;
  /** Aba visível (escondida, não pede detalhes do destaque). */
  visible: boolean;
  onOpen: (item: ItemOf<K>) => void;
  onPlayMovie: (movie: Movie, startAt: number) => void;
  onFocusTabs: () => void;
  onSeeAll: (section: SectionId) => void;
  onSearch: () => void;
}

type Zone = 'hero' | 'rows';
type HeroActionId = 'play' | 'details' | 'favorite';

/** Geometria fixa (1920x1080): nada é medido no DOM. */
const GUTTER = 96;
const STRIDE = 224;
const ROW_HEIGHT = 440;
/** Topo da área das fileiras; acima dela fica a informação do título em foco. */
const ROWS_TOP = 600;
/** No destaque as fileiras descem e só espiam por baixo. */
const HERO_PUSH = 150;

/**
 * Início de Filmes/Séries, no espírito Netflix/Apple TV: fundo em tela cheia do título em foco
 * (troca suave, com debounce, uma imagem só), informação à esquerda e fileiras horizontais.
 * Fileiras virtuais nos dois eixos: no máximo 3 fileiras x ~10 capas montadas, com 21 mil itens.
 */
export function MediaHome<K extends MediaKind>({
  kind,
  active,
  visible,
  onOpen,
  onPlayMovie,
  onFocusTabs,
  onSeeAll,
  onSearch,
}: MediaHomeProps<K>) {
  const catalog = useCatalog(kind);
  const items = catalog.items as readonly ItemOf<K>[];
  const favorites = useFavorites(kind);
  const continueEntries = useContinueWatching(kind);
  const recentEntries = useRecent(kind);

  const [zone, setZone] = useState<Zone>('hero');
  const [rowId, setRowId] = useState<ShelfId | null>(null);
  const [columns, setColumns] = useState<ReadonlyMap<ShelfId, number>>(() => new Map());
  const [heroAction, setHeroAction] = useState(0);

  const byId = useMemo(() => indexById(items), [items]);
  const counts = useMemo(() => countByCategory(items), [items]);
  // Ordenação em cache dentro de filterCatalog; um passe só monta o começo de cada categoria.
  const newest = useMemo(() => filterCatalog(items, { sort: 'recent' }), [items]);
  const heads = useMemo(() => headsByCategory(newest), [newest]);

  const continueCells = useMemo(
    (): Cell<ItemOf<K>>[] =>
      continueEntries.slice(0, SHELF_LIMIT).map((e) => ({
        item: e.item,
        progress: fraction(e.progress.position, e.progress.duration),
      })),
    [continueEntries],
  );
  const recentCells = useMemo(
    (): Cell<ItemOf<K>>[] =>
      recentEntries.slice(0, SHELF_LIMIT).map((e) => ({
        item: e.item,
        progress: e.progress.watched ? 0 : fraction(e.progress.position, e.progress.duration),
      })),
    [recentEntries],
  );
  const favoriteItems = useMemo(() => resolveIds(favorites.ids, byId), [favorites.ids, byId]);
  const favoriteCells = useMemo(
    (): Cell<ItemOf<K>>[] => favoriteItems.slice(0, SHELF_LIMIT).map((item) => ({ item })),
    [favoriteItems],
  );
  const newCells = useMemo(
    (): Cell<ItemOf<K>>[] => newest.slice(0, SHELF_LIMIT).map((item) => ({ item })),
    [newest],
  );

  const shelves = useMemo(
    () =>
      buildShelves({
        kind,
        categories: catalog.categories,
        counts,
        total: items.length,
        continueCount: continueEntries.length,
        favoritesCount: favoriteItems.length,
        recentCount: recentEntries.length,
      }),
    [
      kind,
      catalog.categories,
      counts,
      items.length,
      continueEntries.length,
      favoriteItems.length,
      recentEntries.length,
    ],
  );

  const cellsOf = (shelf: Shelf): readonly Cell<ItemOf<K>>[] => {
    switch (shelf.id) {
      case 'continue':
        return continueCells;
      case 'favorites':
        return favoriteCells;
      case 'recent':
        return recentCells;
      case 'new':
        return newCells;
      default: {
        const head = heads.get(shelf.id.slice(4));
        return head ? cellsOfHead(head) : [];
      }
    }
  };
  const countOf = (shelf: Shelf, cells: readonly unknown[]) =>
    cells.length + (hasSeeAll(shelf, cells.length) ? 1 : 0);

  // O foco é guardado pelo id da fileira: "Continuar"/"Favoritos" aparecendo ou sumindo não
  // empurram o foco para outra fileira.
  const foundRow = rowId === null ? -1 : shelves.findIndex((s) => s.id === rowId);
  const rowIndex = Math.max(0, foundRow);
  const shelf = shelves[rowIndex];
  const rowCells = shelf ? cellsOf(shelf) : [];
  const rowCount = shelf ? countOf(shelf, rowCells) : 0;
  const column = shelf ? columnFor(columns, shelf.id, rowCount) : 0;
  const onSeeAllCard = column >= rowCells.length;

  if (zone === 'rows' && shelves.length === 0) setZone('hero');
  // A fileira do foco sumiu (ex.: tirou o último favorito): o foco adota a que ficou no lugar,
  // senão a antiga, ao reaparecer, puxaria o foco de volta para ela.
  if (rowId !== null && foundRow === -1 && shelf) setRowId(shelf.id);

  const featured = newCells[0]?.item;
  // No cartão "Ver todos" o destaque fica no último título da fileira (não pisca para o vazio).
  const focusedItem: ItemOf<K> | undefined =
    zone === 'hero'
      ? featured
      : (rowCells[Math.min(column, rowCells.length - 1)]?.item ?? featured);
  const hero = useHero(kind, visible ? focusedItem : undefined);
  const heroProgress = useProgress('movie', kind === 'movie' && focusedItem ? focusedItem.id : -1);
  const resumeAt = kind === 'movie' ? resumePosition(heroProgress) : 0;
  const heroFavorite = focusedItem ? favorites.set.has(focusedItem.id) : false;

  const heroActions: { id: HeroActionId; label: string; icon?: string; primary?: boolean }[] =
    kind === 'movie'
      ? [
          {
            id: 'play',
            label: resumeAt > 0 ? `Continuar de ${formatDuration(resumeAt)}` : 'Assistir',
            icon: '▶',
            primary: true,
          },
          { id: 'details', label: 'Detalhes' },
          {
            id: 'favorite',
            label: heroFavorite ? 'Favorito' : 'Favoritar',
            icon: heroFavorite ? '♥' : '♡',
          },
        ]
      : [
          { id: 'details', label: 'Ver episódios', icon: '▶', primary: true },
          {
            id: 'favorite',
            label: heroFavorite ? 'Favorito' : 'Favoritar',
            icon: heroFavorite ? '♥' : '♡',
          },
        ];
  const safeHeroAction = Math.min(heroAction, heroActions.length - 1);

  const play = (item: ItemOf<K> | undefined) => {
    if (!item) return;
    if (kind === 'movie') {
      // Retoma de onde parou (progresso deste filme, não necessariamente o do destaque).
      onPlayMovie(item as Movie, resumePosition(getProgress('movie', item.id)));
    } else onOpen(item);
  };

  const runHero = (id: HeroActionId) => {
    if (!featured) return;
    if (id === 'play') play(featured);
    else if (id === 'details') onOpen(featured);
    else toggleFavorite(kind, featured.id);
  };

  const setColumn = (id: ShelfId, value: number) => {
    const next = new Map(columns);
    next.set(id, value);
    setColumns(next);
  };

  const goRow = (index: number) => {
    const target = shelves[index];
    if (target) setRowId(target.id);
  };

  const leaveRows = () => {
    setZone('hero');
    setRowId(shelves[0]?.id ?? null);
  };

  const retryShown = catalog.status === 'error' && items.length === 0;
  // Lista sem filmes/séries (comum em lista só de TV ao vivo): mensagem, sem botões mortos.
  const emptyShown = catalog.status === 'ready' && items.length === 0;

  useRemoteKeys((key) => {
    if (retryShown) {
      if (key.action === 'ok') void catalog.refresh();
      else if (key.action === 'up' || key.action === 'back') onFocusTabs();
      return true;
    }
    if (emptyShown) {
      if (key.action === 'up' || key.action === 'back') {
        onFocusTabs();
        return true;
      }
      return false;
    }
    if (key.action === 'blue') {
      onSearch();
      return true;
    }
    if (zone === 'hero') {
      switch (key.action) {
        case 'left':
        case 'right': {
          const move = moveInList(safeHeroAction, heroActions.length, key.action, 'horizontal');
          if ('index' in move) setHeroAction(move.index);
          return true;
        }
        case 'down':
          if (shelves.length > 0) {
            setRowId(shelves[0]?.id ?? null);
            setZone('rows');
          }
          return true;
        case 'up':
        case 'back':
          onFocusTabs();
          return true;
        case 'ok': {
          const action = heroActions[safeHeroAction];
          if (action) runHero(action.id);
          return true;
        }
        case 'play':
        case 'playPause':
          play(featured);
          return true;
        case 'yellow':
          if (featured) toggleFavorite(kind, featured.id);
          return true;
        default:
          return false;
      }
    }

    if (!shelf) return false;
    const focusedCell = onSeeAllCard ? undefined : rowCells[column];
    switch (key.action) {
      case 'up':
        if (rowIndex === 0) setZone('hero');
        else goRow(rowIndex - 1);
        return true;
      case 'down':
        goRow(Math.min(shelves.length - 1, rowIndex + 1));
        return true;
      case 'channelUp':
      case 'channelDown': {
        const step = key.action === 'channelDown' ? 3 : -3;
        goRow(Math.min(Math.max(0, rowIndex + step), shelves.length - 1));
        return true;
      }
      case 'left':
      case 'right': {
        const move = moveInList(column, rowCount, key.action, 'horizontal');
        if ('index' in move) setColumn(shelf.id, move.index);
        return true;
      }
      case 'ok':
        if (focusedCell) onOpen(focusedCell.item);
        else onSeeAll(sectionOfShelf(shelf.id));
        return true;
      case 'play':
      case 'playPause':
        if (focusedCell) play(focusedCell.item);
        return true;
      case 'yellow':
        if (focusedCell) toggleFavorite(kind, focusedCell.item.id);
        return true;
      case 'red':
        // Só esconde da lista: progresso e "visto" continuam; volta se tocar de novo.
        if (shelf.id === 'recent' && focusedCell) removeFromRecent(kind, focusedCell.item.id);
        return true;
      case 'back':
        leaveRows();
        return true;
      default:
        return false;
    }
  }, active);

  if (catalog.status === 'loading' && items.length === 0) {
    return (
      <div className="tv-home-screen">
        <StatusMessage
          loading
          title={kind === 'movie' ? 'Carregando filmes…' : 'Carregando séries…'}
          text="Na primeira vez pode demorar um pouco; depois abre na hora."
          style={{ height: 1080 }}
        />
      </div>
    );
  }
  if (retryShown) {
    return (
      <div className="tv-home-screen">
        <StatusMessage
          error
          title="Não foi possível carregar o catálogo"
          text={catalog.error ?? 'Verifique a internet e tente de novo.'}
          style={{ height: 1080 }}
        >
          <TvButton
            label="Tentar de novo"
            primary
            focused={active}
            onClick={() => {
              void catalog.refresh();
            }}
          />
        </StatusMessage>
      </div>
    );
  }
  if (emptyShown) {
    return (
      <div className="tv-home-screen">
        <StatusMessage
          title={kind === 'movie' ? 'Nenhum filme nesta lista' : 'Nenhuma série nesta lista'}
          text="O provedor não mandou nada aqui. Veja as outras abas ou troque de lista na aba Conta."
          style={{ height: 1080 }}
        />
      </div>
    );
  }

  const info = hero.info;
  const series: Series | undefined = kind === 'series' ? focusedItem : undefined;
  const rating = info?.rating ?? focusedItem?.rating;
  const year = info?.year ?? series?.year;
  const genre = info?.genre ?? series?.genre;
  const runtime = info?.durationSecs ? formatRuntime(info.durationSecs) : '';
  const plot = info?.plot ?? series?.plot;

  // Fileiras montadas: a de cima (sai pelo topo na animação), a do foco e a de baixo (só o
  // título aparece, mas as capas já estão prontas ao descer). No destaque só a primeira aparece.
  const firstRow = Math.max(0, rowIndex - 1);
  const lastRow = Math.min(shelves.length, rowIndex + (zone === 'hero' ? 1 : 2));
  const trackY = -rowIndex * ROW_HEIGHT + (zone === 'hero' ? HERO_PUSH : 0);
  const rowsFocused = active && zone === 'rows';

  const hints: Hint[] = [
    { key: 'ok', label: onSeeAllCard ? 'Ver todos' : 'Abrir' },
    ...(shelf?.id === 'recent' && !onSeeAllCard
      ? [{ key: 'red' as const, label: 'Remover dos recentes' }]
      : []),
    { key: 'yellow', label: 'Favoritar' },
    { key: 'blue', label: 'Buscar' },
    { key: 'back', label: 'Topo' },
  ];

  return (
    <div className="tv-home-screen">
      <Backdrop src={hero.backdropUrl} shade="hero" />

      <div className={`tv-hero${zone === 'hero' ? ' is-hero' : ''}`}>
        {focusedItem && (
          <>
            <h1 className="tv-hero-title tv-clamp-2">{focusedItem.name}</h1>
            <div className="tv-meta tv-hero-meta">
              {rating !== undefined && rating > 0 && (
                <span className="tv-rating">★ {formatRating(rating)}</span>
              )}
              {year !== undefined && <span>{year}</span>}
              {runtime && <span>{runtime}</span>}
              {genre && (
                <span className="tv-ellipsis" style={{ maxWidth: 620 }}>
                  {genre}
                </span>
              )}
              {resumeAt > 0 && <span>Parou em {formatDuration(resumeAt)}</span>}
            </div>
            <p className="tv-hero-plot">
              <span className="tv-clamp-2" style={{ WebkitLineClamp: 3 }}>
                {plot ?? ''}
              </span>
            </p>
          </>
        )}
        <div className="tv-hero-slot">
          {zone === 'hero' ? (
            <div className="tv-row">
              {heroActions.map((action, index) => (
                <TvButton
                  key={action.id}
                  label={action.label}
                  {...(action.icon ? { icon: action.icon } : {})}
                  primary={action.primary === true}
                  focused={active && index === safeHeroAction}
                  onClick={() => {
                    setHeroAction(index);
                    runHero(action.id);
                  }}
                />
              ))}
            </div>
          ) : (
            <KeyHints hints={hints} />
          )}
        </div>
      </div>

      <div className="tv-shelves" style={{ top: ROWS_TOP }}>
        <div className="tv-shelves-track" style={{ transform: `translate3d(0, ${trackY}px, 0)` }}>
          {shelves.slice(firstRow, lastRow).map((s, offset) => {
            const index = firstRow + offset;
            const cells = cellsOf(s);
            const count = countOf(s, cells);
            const rowFocused = rowsFocused && index === rowIndex;
            const col = columnFor(columns, s.id, count);
            return (
              <div key={s.id} className="tv-shelf-slot" style={{ top: index * ROW_HEIGHT }}>
                <ShelfRow
                  title={s.title}
                  detail={`${formatCount(s.total)} ${s.total === 1 ? 'título' : 'títulos'}`}
                  itemCount={count}
                  focusIndex={col}
                  focused={rowFocused}
                  stride={STRIDE}
                  width={1920 - GUTTER}
                  itemKey={(i) => cells[i]?.item.id ?? 'ver-todos'}
                  renderItem={(i) => {
                    const cell = cells[i];
                    const cellFocused = rowFocused && i === col;
                    if (!cell) return <SeeAllCard total={s.total} focused={cellFocused} />;
                    return (
                      <HomeCell
                        kind={kind}
                        item={cell.item}
                        progress={cell.progress}
                        favorite={favorites.set.has(cell.item.id)}
                        focused={cellFocused}
                      />
                    );
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface HomeCellProps {
  kind: MediaKind;
  item: Movie | Series;
  progress: number | undefined;
  favorite: boolean;
  focused: boolean;
}

/** Capa da fileira. Filme lê o próprio progresso (só as capas montadas assinam). */
const HomeCell = memo(function HomeCell({
  kind,
  item,
  progress,
  favorite,
  focused,
}: HomeCellProps) {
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
      caption="focus"
    />
  );
});
