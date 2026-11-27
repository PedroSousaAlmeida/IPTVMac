import { useState } from 'react';
import type { LiveChannel, Movie, Series } from '../api';
import { useRemoteKeys } from '../ui/key-dispatcher';
import { HOME_TABS, TopTabs, type HomeTab } from '../ui/top-tabs';
import { AccountPanel } from './account-panel';
import { LiveBrowser } from './live-browser';
import { MediaBrowser } from './media-browser';

interface HomeScreenProps {
  /** false quando há detalhes/player/diálogo por cima. */
  active: boolean;
  onOpenMovie: (movie: Movie) => void;
  onOpenSeries: (series: Series) => void;
  onPlayLive: (channels: readonly LiveChannel[], index: number) => void;
  onLogout: () => void;
  onExit: () => void;
}

/**
 * Início: abas Filmes | Séries | TV ao vivo | Conta. Cada aba é montada na primeira visita e
 * fica montada (escondida) depois, para voltar exatamente onde estava; só a visível tem o controle.
 */
export function HomeScreen({
  active,
  onOpenMovie,
  onOpenSeries,
  onPlayLive,
  onLogout,
  onExit,
}: HomeScreenProps) {
  const [tab, setTab] = useState<HomeTab>('movie');
  const [visited, setVisited] = useState<ReadonlySet<HomeTab>>(() => new Set<HomeTab>(['movie']));
  const [tabsFocused, setTabsFocused] = useState(false);
  const [tabFocus, setTabFocus] = useState(0);

  const select = (next: HomeTab) => {
    setTab(next);
    if (!visited.has(next)) setVisited(new Set(visited).add(next));
  };

  const focusTabs = () => {
    setTabFocus(HOME_TABS.findIndex((t) => t.id === tab));
    setTabsFocused(true);
  };

  useRemoteKeys((key) => {
    switch (key.action) {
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
      case 'back':
        onExit();
        return true;
      default:
        return false;
    }
  }, active && tabsFocused);

  const contentActive = active && !tabsFocused;

  return (
    <div className="tv-col" style={{ height: 1080 }}>
      <TopTabs
        selected={tab}
        focusIndex={active && tabsFocused ? tabFocus : null}
        onSelect={(next) => {
          select(next);
          setTabsFocused(false);
        }}
      />
      {visited.has('movie') && (
        <div style={{ display: tab === 'movie' ? 'block' : 'none' }}>
          <MediaBrowser
            kind="movie"
            active={contentActive && tab === 'movie'}
            onOpen={onOpenMovie}
            onFocusTabs={focusTabs}
          />
        </div>
      )}
      {visited.has('series') && (
        <div style={{ display: tab === 'series' ? 'block' : 'none' }}>
          <MediaBrowser
            kind="series"
            active={contentActive && tab === 'series'}
            onOpen={onOpenSeries}
            onFocusTabs={focusTabs}
          />
        </div>
      )}
      {visited.has('live') && (
        <div style={{ display: tab === 'live' ? 'block' : 'none' }}>
          <LiveBrowser
            active={contentActive && tab === 'live'}
            onPlay={onPlayLive}
            onFocusTabs={focusTabs}
          />
        </div>
      )}
      {tab === 'account' && (
        <AccountPanel active={contentActive} onFocusTabs={focusTabs} onLogout={onLogout} />
      )}
    </div>
  );
}
