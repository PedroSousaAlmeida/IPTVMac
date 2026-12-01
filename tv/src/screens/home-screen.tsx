import { useState } from 'react';
import type { LiveChannel, Movie, Series } from '../api';
import { useSession } from '../data';
import { FAILOVER_ACTIONS, FailoverBanner, type FailoverAction } from '../ui/failover-banner';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { HOME_TABS, TopTabs, type HomeTab } from '../ui/top-tabs';
import { AccountPanel } from './account-panel';
import { LiveBrowser } from './live-browser';
import { MediaBrowser } from './media-browser';

interface HomeScreenProps {
  /** false quando há detalhes/player/diálogo por cima. */
  active: boolean;
  /** false quando está escondido sob detalhes/player/Minhas listas: nada de pedir o destaque. */
  visible: boolean;
  onOpenMovie: (movie: Movie) => void;
  onOpenSeries: (series: Series) => void;
  /** Assistir direto do destaque (startAt em segundos; 0 = do começo). */
  onPlayMovie: (movie: Movie, startAt: number) => void;
  onPlayLive: (channels: readonly LiveChannel[], index: number) => void;
  /** Minhas listas (trocar de conta/lista). */
  onOpenLists: () => void;
  onExit: () => void;
}

/** Altura da barra de abas; telas sem destaque (TV ao vivo, Conta) começam abaixo dela. */
const TABS_HEIGHT = 132;

/**
 * Início: abas Filmes | Séries | TV ao vivo | Conta por cima do conteúdo (em Filmes/Séries elas
 * flutuam sobre o destaque). Cada aba é montada na primeira visita e fica montada (escondida)
 * depois, para voltar exatamente onde estava; só a visível tem o controle.
 */
export function HomeScreen({
  active,
  visible,
  onOpenMovie,
  onOpenSeries,
  onPlayMovie,
  onPlayLive,
  onOpenLists,
  onExit,
}: HomeScreenProps) {
  const { activeList, accounts, failover, returnToPreferred, dismissFailover } = useSession();
  const [tab, setTab] = useState<HomeTab>('movie');
  const [visited, setVisited] = useState<ReadonlySet<HomeTab>>(() => new Set<HomeTab>(['movie']));
  const [tabsFocused, setTabsFocused] = useState(false);
  const [tabFocus, setTabFocus] = useState(0);
  /** Foco no aviso de failover (▲ a partir das abas), ou null. */
  const [bannerFocus, setBannerFocus] = useState<number | null>(null);
  const bannerShown = failover !== null && !failover.hidden;
  const bannerFocused = bannerShown && bannerFocus !== null;

  const runBanner = (action: FailoverAction) => {
    setBannerFocus(null);
    if (action === 'return') returnToPreferred();
    else dismissFailover();
  };

  const select = (next: HomeTab) => {
    setTab(next);
    if (!visited.has(next)) setVisited(new Set(visited).add(next));
  };

  const focusTabs = () => {
    setTabFocus(HOME_TABS.findIndex((t) => t.id === tab));
    setTabsFocused(true);
  };

  useRemoteKeys(
    (key) => {
      switch (key.action) {
        case 'left':
        case 'right':
          setBannerFocus(key.action === 'left' ? 0 : FAILOVER_ACTIONS.length - 1);
          return true;
        case 'ok': {
          const action = FAILOVER_ACTIONS[bannerFocus ?? 0];
          if (action) runBanner(action);
          return true;
        }
        case 'down':
        case 'back':
          setBannerFocus(null);
          return true;
        default:
          return false;
      }
    },
    active && tabsFocused && bannerFocused,
  );

  useRemoteKeys(
    (key) => {
      switch (key.action) {
        case 'up':
          if (!bannerShown) return false;
          setBannerFocus(0);
          return true;
        case 'left':
          setTabFocus(Math.max(0, tabFocus - 1));
          return true;
        case 'right':
          setTabFocus(Math.min(HOME_TABS.length - 1, tabFocus + 1));
          return true;
        case 'ok':
        case 'down': {
          const next = HOME_TABS[tabFocus];
          if (next) select(next.id);
          setTabsFocused(false);
          return true;
        }
        case 'red':
          onOpenLists();
          return true;
        case 'back':
          onExit();
          return true;
        default:
          return false;
      }
    },
    active && tabsFocused && !bannerFocused,
  );

  const contentActive = active && !tabsFocused;
  const below = { display: 'block', paddingTop: TABS_HEIGHT, height: 1080 } as const;
  const hidden = { display: 'none' } as const;

  return (
    <div className="tv-home">
      {visited.has('movie') && (
        <div style={tab === 'movie' ? { display: 'block' } : hidden}>
          <MediaBrowser
            kind="movie"
            active={contentActive && tab === 'movie'}
            visible={visible && tab === 'movie'}
            onOpen={onOpenMovie}
            onPlayMovie={onPlayMovie}
            onFocusTabs={focusTabs}
          />
        </div>
      )}
      {visited.has('series') && (
        <div style={tab === 'series' ? { display: 'block' } : hidden}>
          <MediaBrowser
            kind="series"
            active={contentActive && tab === 'series'}
            visible={visible && tab === 'series'}
            onOpen={onOpenSeries}
            onPlayMovie={onPlayMovie}
            onFocusTabs={focusTabs}
          />
        </div>
      )}
      {visited.has('live') && (
        <div style={tab === 'live' ? below : hidden}>
          <LiveBrowser
            active={contentActive && tab === 'live'}
            onPlay={onPlayLive}
            onFocusTabs={focusTabs}
          />
        </div>
      )}
      {tab === 'account' && (
        <div style={below}>
          <AccountPanel active={contentActive} onFocusTabs={focusTabs} onOpenLists={onOpenLists} />
        </div>
      )}

      <TopTabs
        selected={tab}
        focusIndex={active && tabsFocused ? tabFocus : null}
        listName={activeList?.name ?? null}
        onSelect={(next) => {
          select(next);
          setTabsFocused(false);
        }}
      />
      <FailoverBanner
        notice={failover}
        accounts={accounts}
        focusIndex={active && tabsFocused && bannerFocused ? bannerFocus : null}
        hint={active && tabsFocused ? '▲' : undefined}
        onAction={runBanner}
      />
    </div>
  );
}
