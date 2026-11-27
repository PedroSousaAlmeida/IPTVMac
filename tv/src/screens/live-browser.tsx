import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { LiveChannel } from '../api';
import {
  countByCategory,
  filterCatalog,
  toggleFavorite,
  type CatalogSort,
  useCatalog,
  useFavorites,
  useLastChannel,
} from '../data';
import { formatClock, fraction } from '../ui/format';
import { moveInList, pageInList } from '../ui/grid-nav';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { KeyHints } from '../ui/key-hints';
import { LazyImage } from '../ui/lazy-image';
import { OnscreenKeyboard } from '../ui/onscreen-keyboard';
import { SideList } from '../ui/side-list';
import { StatusMessage } from '../ui/status-message';
import { TvButton } from '../ui/tv-button';
import { useDebounced } from '../ui/use-debounced';
import { VirtualGrid } from '../ui/virtual-grid';
import {
  buildSidebar,
  categoryOf,
  findChannelByNumber,
  indexById,
  resolveIds,
  sidebarIndexOf,
  type SectionId,
} from './browse-sections';
import { ChoiceMenu } from '../ui/choice-menu';
import { loadSort, saveSort, sectionIsSortable, sortLabel, sortOptions } from './sort-options';
import { useNowNext, useClock } from './use-epg';

interface LiveBrowserProps {
  active: boolean;
  onPlay: (channels: readonly LiveChannel[], index: number) => void;
  onFocusTabs: () => void;
}

type Zone = 'sidebar' | 'content';

const ROW_HEIGHT = 108;
const LIST_HEIGHT = 780;
const SIDEBAR_HEIGHT = 876;
const DIGIT_TIMEOUT_MS = 1200;

/** TV ao vivo: barra lateral + lista virtual de canais com guia agora/a seguir. */
export function LiveBrowser({ active, onPlay, onFocusTabs }: LiveBrowserProps) {
  const catalog = useCatalog('live');
  const channels = catalog.items;
  const favorites = useFavorites('live');
  const { lastChannel, recentChannels } = useLastChannel();
  const clock = useClock();

  const [zone, setZone] = useState<Zone>('sidebar');
  const [sidebarId, setSidebarId] = useState<SectionId>('all');
  const [contentIndex, setContentIndex] = useState(0);
  const [query, setQuery] = useState('');
  const [typing, setTyping] = useState(false);
  const [sort, setSort] = useState<CatalogSort>(() => loadSort('live'));
  const [sortMenu, setSortMenu] = useState(false);
  const [digits, setDigits] = useState('');
  const digitTimer = useRef<number | undefined>(undefined);
  const debouncedQuery = useDebounced(query, 250);

  const byId = useMemo(() => indexById(channels), [channels]);
  const counts = useMemo(() => countByCategory(channels), [channels]);
  const favoriteChannels = useMemo(() => resolveIds(favorites.ids, byId), [favorites.ids, byId]);
  const recent = useMemo(() => resolveIds(recentChannels, byId), [recentChannels, byId]);
  const last = lastChannel === undefined ? undefined : byId.get(lastChannel);

  const sidebar = useMemo(
    () =>
      buildSidebar({
        live: true,
        categories: catalog.categories,
        counts,
        total: channels.length,
        continueCount: last ? 1 : 0,
        favoritesCount: favoriteChannels.length,
        recentCount: recent.length,
        query: debouncedQuery,
      }),
    [
      catalog.categories,
      counts,
      channels.length,
      last,
      favoriteChannels.length,
      recent.length,
      debouncedQuery,
    ],
  );

  const safeSidebarIndex = sidebarIndexOf(sidebar, sidebarId);
  const setSidebarIndex = (index: number) => {
    setSidebarId(sidebar[index]?.id ?? 'all');
  };
  const focusedSection: SectionId = sidebar[safeSidebarIndex]?.id ?? 'all';
  const debouncedSection = useDebounced(focusedSection, 150);
  // →/OK confirma a seção na hora, sem esperar o debounce (senão a tecla era engolida).
  const [confirmedSection, setConfirmedSection] = useState<SectionId | null>(null);
  const section = confirmedSection === focusedSection ? focusedSection : debouncedSection;

  const list = useMemo((): readonly LiveChannel[] => {
    switch (section) {
      case 'continue':
        return last ? [last] : [];
      case 'favorites':
        return favoriteChannels;
      case 'recent':
        return recent;
      case 'search':
        return debouncedQuery ? filterCatalog(channels, { query: debouncedQuery, sort }) : [];
      default:
        return filterCatalog(channels, { categoryId: categoryOf(section), sort });
    }
  }, [section, last, favoriteChannels, recent, channels, debouncedQuery, sort]);

  const safeContentIndex = Math.min(contentIndex, Math.max(0, list.length - 1));
  const focusedChannel = list[safeContentIndex];
  const sectionLabel = sidebar.find((e) => e.id === section)?.label ?? 'Todos os canais';
  const retryShown = catalog.status === 'error' && channels.length === 0;
  const sortable = sectionIsSortable(section);

  // Lista atual ficou vazia com o foco nela (ex.: tirou o último favorito): foco volta à barra.
  if (zone === 'content' && list.length === 0) setZone('sidebar');

  // Número digitado vale só para a lista em que foi digitado: perdeu o controle (outra aba,
  // player, teclado, ordenação) ou trocou de seção, descarta.
  useEffect(
    () => () => {
      window.clearTimeout(digitTimer.current);
      setDigits('');
    },
    [active, typing, sortMenu, section],
  );

  const typeDigit = (digit: number) => {
    const next = (digits + String(digit)).slice(-4);
    setDigits(next);
    window.clearTimeout(digitTimer.current);
    digitTimer.current = window.setTimeout(() => {
      setDigits('');
      const index = findChannelByNumber(list, next);
      if (index >= 0) {
        setContentIndex(index);
        setZone('content');
      }
    }, DIGIT_TIMEOUT_MS);
  };

  const openSearch = () => {
    setSidebarId('search');
    setContentIndex(0);
    setZone('sidebar');
    setTyping(true);
  };

  useRemoteKeys(
    (key) => {
      if (key.action === 'digit' && key.digit !== undefined) {
        typeDigit(key.digit);
        return true;
      }
      if (key.action === 'blue') {
        openSearch();
        return true;
      }
      if (key.action === 'green') {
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
            } else if (list.length > 0) setZone('content');
            return true;
          case 'back':
            onFocusTabs();
            return true;
          default:
            return false;
        }
      }

      switch (key.action) {
        case 'up':
        case 'down': {
          const move = moveInList(safeContentIndex, list.length, key.action);
          if ('index' in move) setContentIndex(move.index);
          else if (move.edge === 'up') onFocusTabs();
          return true;
        }
        case 'channelUp':
        case 'channelDown':
          setContentIndex(
            pageInList(safeContentIndex, list.length, 6, key.action === 'channelDown'),
          );
          return true;
        case 'left':
        case 'back':
          setZone('sidebar');
          return true;
        case 'ok':
        case 'play':
        case 'playPause':
          if (focusedChannel) onPlay(list, safeContentIndex);
          return true;
        case 'yellow':
          if (focusedChannel) toggleFavorite('live', focusedChannel.id);
          return true;
        default:
          return false;
      }
    },
    active && !typing && !sortMenu,
  );

  return (
    <div className="tv-col" style={{ height: 948 }}>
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
            <h2 className="tv-title tv-ellipsis" style={{ maxWidth: 900 }}>
              {sectionLabel}
            </h2>
            <span className="tv-dim" style={{ marginLeft: 24, fontSize: 26 }}>
              {list.length > 0 ? `${list.length} ${list.length === 1 ? 'canal' : 'canais'}` : ''}
            </span>
            {sortable && list.length > 1 && (
              <span className="tv-dim" style={{ marginLeft: 24, fontSize: 22 }}>
                · {sortLabel('live', sort)}
              </span>
            )}
            {digits && (
              <span
                className="tv-eyebrow"
                style={{ marginLeft: 'auto', marginRight: 72, fontSize: 40 }}
              >
                Canal {digits}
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
                  { key: 'ok', label: 'Assistir' },
                  ...(sortable ? [{ key: 'green' as const, label: 'Ordenar' }] : []),
                  { key: 'digits', label: 'Ir para o canal' },
                  { key: 'yellow', label: 'Favoritar' },
                  { key: 'blue', label: 'Buscar' },
                  { key: 'back', label: 'Categorias' },
                ]
              : [
                  { key: 'arrows', label: 'Escolher' },
                  { key: 'ok', label: 'Abrir lista' },
                  ...(sortable ? [{ key: 'green' as const, label: 'Ordenar' }] : []),
                  { key: 'digits', label: 'Ir para o canal' },
                  { key: 'blue', label: 'Buscar' },
                ]
          }
        />
      </div>

      {sortMenu && (
        <ChoiceMenu
          title="Ordenar canais por"
          choices={sortOptions('live')}
          selected={sort}
          onPick={(next) => {
            setSort(next);
            saveSort('live', next);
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
          label="Buscar canais"
          value={query}
          placeholder="Nome do canal"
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
    if (catalog.status === 'loading' && channels.length === 0) {
      return <StatusMessage loading title="Carregando canais…" style={{ height: LIST_HEIGHT }} />;
    }
    if (retryShown) {
      return (
        <StatusMessage
          error
          title="Não foi possível carregar os canais"
          text={catalog.error ?? 'Verifique a internet e tente de novo.'}
          style={{ height: LIST_HEIGHT }}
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
    if (list.length === 0) {
      return (
        <StatusMessage
          title={section === 'search' && !debouncedQuery ? 'Buscar' : 'Nada por aqui'}
          text={
            section === 'search'
              ? debouncedQuery
                ? `Nenhum canal com "${debouncedQuery}".`
                : 'Aperte OK para digitar o nome.'
              : 'Esta lista está vazia.'
          }
          style={{ height: LIST_HEIGHT }}
        />
      );
    }
    return (
      <div className="tv-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ width: 880 }}>
          <VirtualGrid
            itemCount={list.length}
            columns={1}
            rowHeight={ROW_HEIGHT}
            height={LIST_HEIGHT}
            anchorRow={3}
            paddingTop={8}
            focusIndex={safeContentIndex}
            itemKey={(i) => list[i]?.id ?? i}
            renderItem={(i) => {
              const channel = list[i];
              if (!channel) return null;
              return (
                <ChannelRow
                  channel={channel}
                  clock={clock}
                  favorite={favorites.set.has(channel.id)}
                  focused={active && zone === 'content' && i === safeContentIndex}
                />
              );
            }}
          />
        </div>
        {focusedChannel && <ChannelPanel channel={focusedChannel} clock={clock} />}
      </div>
    );
  }
}

interface ChannelRowProps {
  channel: LiveChannel;
  clock: number;
  favorite: boolean;
  focused: boolean;
}

/** Linha do canal: número, logo, nome e o programa de agora (guia pedido só para linhas montadas). */
const ChannelRow = memo(function ChannelRow({
  channel,
  clock,
  favorite,
  focused,
}: ChannelRowProps) {
  const epg = useNowNext(channel, clock);
  const now = epg?.now;
  return (
    <div
      className="tv-row"
      style={{
        height: ROW_HEIGHT - 12,
        padding: '0 20px',
        borderRadius: 10,
        background: focused ? 'var(--tungsten)' : 'var(--velvet-raised)',
        color: focused ? 'var(--on-tungsten)' : 'var(--screen)',
        transform: focused ? 'scale(1.02)' : undefined,
        transition: 'transform 120ms ease-out',
      }}
    >
      <div
        style={{ width: 84, fontSize: 30, fontWeight: 700, textAlign: 'right', marginRight: 20 }}
      >
        {channel.number ?? ''}
      </div>
      <div
        style={{
          position: 'relative',
          width: 120,
          height: 68,
          marginRight: 24,
          borderRadius: 6,
          overflow: 'hidden',
          background: 'rgba(0,0,0,0.35)',
          flex: '0 0 auto',
        }}
      >
        <LazyImage src={channel.logoUrl} fallback="" className="tv-logo" />
      </div>
      <div className="tv-col tv-fill">
        <div className="tv-ellipsis" style={{ fontSize: 30, fontWeight: 600 }}>
          {favorite ? '♥ ' : ''}
          {channel.name}
        </div>
        <div className="tv-ellipsis" style={{ fontSize: 22, opacity: 0.8 }}>
          {now ? `${formatClock(now.start)} · ${now.title}` : ' '}
        </div>
      </div>
    </div>
  );
});

/** Painel à direita: guia do canal em foco (agora, progresso, a seguir). */
function ChannelPanel({ channel, clock }: { channel: LiveChannel; clock: number }) {
  const epg = useNowNext(channel, clock);
  return (
    <div className="tv-col" style={{ width: 500, paddingLeft: 40, paddingRight: 72 }}>
      <div
        style={{
          position: 'relative',
          width: 240,
          height: 136,
          borderRadius: 10,
          overflow: 'hidden',
          background: 'var(--velvet-raised)',
          marginBottom: 24,
        }}
      >
        <LazyImage src={channel.logoUrl} fallback={channel.name} className="tv-logo" />
      </div>
      <h3 className="tv-section" style={{ marginBottom: 24 }}>
        {channel.number !== undefined ? `${channel.number} · ` : ''}
        {channel.name}
      </h3>
      {epg?.now ? (
        <>
          <div className="tv-eyebrow">Agora</div>
          <div style={{ fontSize: 30, fontWeight: 600, margin: '8px 0' }} className="tv-clamp-2">
            {epg.now.title}
          </div>
          <div className="tv-dim" style={{ fontSize: 22 }}>
            {formatClock(epg.now.start)} – {formatClock(epg.now.end)}
          </div>
          <div className="tv-progress" style={{ position: 'relative', margin: '12px 0 20px' }}>
            <div
              className="tv-progress-fill"
              style={{
                width: `${Math.round(fraction(clock - epg.now.start, epg.now.end - epg.now.start) * 100)}%`,
              }}
            />
          </div>
          {epg.now.description && (
            <p className="tv-dim" style={{ fontSize: 22, margin: '0 0 24px' }}>
              <span className="tv-clamp-2" style={{ WebkitLineClamp: 4 }}>
                {epg.now.description}
              </span>
            </p>
          )}
        </>
      ) : (
        <div className="tv-dim" style={{ fontSize: 24 }}>
          {epg ? 'Sem guia para este canal.' : 'Carregando guia…'}
        </div>
      )}
      {epg?.next && (
        <>
          <div className="tv-eyebrow" style={{ marginTop: 8 }}>
            A seguir · {formatClock(epg.next.start)}
          </div>
          <div style={{ fontSize: 26, marginTop: 8 }} className="tv-clamp-2">
            {epg.next.title}
          </div>
        </>
      )}
    </div>
  );
}
